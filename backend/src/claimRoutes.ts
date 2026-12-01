import { Router, type Request } from 'express';
import { upload } from './receiptUpload.ts';
import {
  findPairByUserId,
  findClaimsByPairId,
  findPartnerByPairId,
  insertClaim,
  findClaimItemsByClaimId,
  findClaimReceiptImage,
} from './db.ts';
import {
  calculateItemClaim,
  calculateTotalClaimAmount,
  type ClaimItemInput,
} from '../../shared/claimAmounts.ts';
import { requireSession } from './requireSession.ts';
import {
  saveReceiptImage,
  deleteReceiptImage,
  getReceiptImage,
} from './receiptStorage.ts';

// 請求関連APIをまとめ、server.ts から請求処理を分離する。
export const claimRoutes = Router();

// 送信形式に応じて請求データを取り出し、呼び出し元が同じ入力チェックを使えるようにする。
function readClaimBody(req: Request) {
  if (!req.is('multipart/form-data')) {
    return { ok: true as const, body: req.body };
  }

  const claimJson = req.body?.claim;
  if (typeof claimJson !== 'string') {
    return {
      ok: false as const,
      message: '請求データの不足または形式不備',
    };
  }

  // claim欄のJSON文字列を復元し、形式が壊れていたら呼び出し元に理由を返す。
  try {
    return { ok: true as const, body: JSON.parse(claimJson) };
  } catch {
    return {
      ok: false as const,
      message: '請求データの形式不備',
    };
  }
}

// 実在する日付だけを受け付けるため、変換できない日付や別の日に補正された入力を弾く。
function isValidExpenseDate(expenseDate: string): boolean {
  const parsedExpenseDate = new Date(expenseDate + 'T00:00:00Z');

  if (Number.isNaN(parsedExpenseDate.getTime())) {
    return false;
  }

  if (parsedExpenseDate.toISOString().slice(0, 10) !== expenseDate) {
    return false;
  }

  return true;
}

// 請求の共通項目を確認し、ハンドラーが確認済みの値で登録処理を進められるようにする。
function validateClaimBody(claimBody: unknown) {
  if (claimBody === null || typeof claimBody !== 'object') {
    return {
      ok: false as const,
      message: '入力内容の不備',
    };
  }

  const fields = claimBody as Record<string, unknown>;

  const {
    // 以前の送信形式も受け付けるため、請求方式の既定値と旧項目名を引き継ぐ。
    claimType = 'total',
    expenseAmount,
    storeName = fields.expenseName,
    expenseDate,
    chargeType,
    expenseMemo,
    items: rawItems,
    requestId,
  } = fields;

  if (
    (claimType !== 'total' && claimType !== 'items') ||
    (storeName !== null && typeof storeName !== 'string') ||
    typeof expenseDate !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(expenseDate) ||
    (expenseMemo !== undefined && typeof expenseMemo !== 'string') ||
    (
      requestId !== undefined &&
      (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId))
    )
  ) {
    return {
      ok: false as const,
      message: '入力内容の不備',
    };
  }

  if (!isValidExpenseDate(expenseDate)) {
    return {
      ok: false as const,
      message: '支出日の不備',
    };
  }

  return {
    ok: true as const,
    data: {
      claimType,
      expenseAmount,
      storeName,
      expenseDate,
      chargeType,
      expenseMemo,
      rawItems,
      requestId,
    },
  };
}

// 明細を検証し、サーバー側で請求額を再計算できる入力だけを受け取る。
function readClaimItem(value: unknown): ClaimItemInput | null {
  if (value === null || typeof value !== 'object') return null;

  const { name, amount, chargeType, taxRate } = value as Record<string, unknown>;
  if (
    typeof name !== 'string' || !name.trim() ||
    typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 1 ||
    (chargeType !== 'full' && chargeType !== 'half') ||
    (taxRate !== 0 && taxRate !== 8 && taxRate !== 10)
  ) {
    return null;
  }

  return { name: name.trim(), amount, chargeType, taxRate };
}

// 認証済みユーザーの所属ペアを調べ、そのペアの請求だけを返す。
claimRoutes.get('/claims', requireSession, (_req, res, next) => {
  try {
    const user = res.locals.user;
    const pair = findPairByUserId(user.id);

    // 所属ペアが確認できない場合は、ペアを指定した請求の検索に進めないため403を返す。
    if (!pair || typeof pair.pair_id !== 'number') {
      res.status(403).json({ authenticated: false });
      return;
    }

    const claims = findClaimsByPairId(pair.pair_id);

    // 閲覧者が請求者かどうかを添え、履歴画面で請求の向きを表示できるようにする。
    const historyClaims = claims.map((claim) => ({
      ...claim,
      is_own_claim: claim.claimant_id === user.id,
    }));

    res.status(200).json({ authenticated: true, claims: historyClaims });
  } catch (error) {
    next(error);
  }
});

// ログインを先に確認し、認証済みのリクエストだけ添付画像を読み込む。
claimRoutes.post('/claims', requireSession, upload.single('receipt'), async (req, res, next) => {
  try {
    const user = res.locals.user;

    const claimBodyResult = readClaimBody(req);
    if (claimBodyResult.ok === false) {
      res.status(400).json({ message: claimBodyResult.message });
      return;
    }

    const validatedClaim = validateClaimBody(claimBodyResult.body);
    if (validatedClaim.ok === false) {
      res.status(400).json({ message: validatedClaim.message });
      return;
    }

    const {
      claimType,
      expenseAmount,
      storeName,
      expenseDate,
      chargeType,
      expenseMemo,
      rawItems,
      requestId,
    } = validatedClaim.data;

    // ログイン中のユーザーの所属ペアから、請求先をサーバー側で特定する。
    const pair = findPairByUserId(user.id);
    if (!pair || typeof pair.pair_id !== 'number') {
      res.status(403).json({ message: '所属ペアの確認失敗' });
      return;
    }

    const partner = findPartnerByPairId(pair.pair_id, user.id);
    if (!partner || typeof partner.id !== 'number') {
      res.status(403).json({ message: '請求先の確認失敗' });
      return;
    }

    // 確認済みの請求者・請求先と支出情報をまとめ、両方の請求方式で同じ保存項目を使う。
    const common = {
      claimantId: user.id,
      recipientId: partner.id,
      expenseDate,
      storeName,
      expenseMemo,
      requestId,
    };

    // 方式ごとにデータを組み立て、分岐の後でまとめて保存する。
    let claimInput: Parameters<typeof insertClaim>[0];

    if (claimType === 'items') {
      if (!Array.isArray(rawItems) || !rawItems.length) {
        res.status(400).json({ message: '商品明細の入力が必要' });
        return;
      }

      const items: ClaimItemInput[] = [];
      for (const rawItem of rawItems) {
        const item = readClaimItem(rawItem);
        if (!item) {
          res.status(400).json({ message: '商品明細の入力内容に不備' });
          return;
        }
        items.push(item);
      }

      // 受け取った明細から金額を再計算し、保存する請求額をサーバー側で確定する。
      const amounts = calculateItemClaim(items);
      if (!amounts) {
        res.status(400).json({ message: '合計金額が入力可能な範囲を超過' });
        return;
      }

      claimInput = {
        ...common,
        type: 'items',
        expenseAmount: amounts.totalAmount,
        claimAmount: amounts.claimAmount,
        lines: amounts.lines,
      };
    } else {
      // 全体請求で使う金額と負担方法を確認し、計算関数に有効な値だけを渡す。
      if (
        typeof expenseAmount !== 'number' ||
        !Number.isSafeInteger(expenseAmount) ||
        expenseAmount < 1 ||
        (chargeType !== 'full' && chargeType !== 'half')
      ) {
        res.status(400).json({ message: '入力内容の不備' });
        return;
      }

      claimInput = {
        ...common,
        type: 'total',
        expenseAmount,
        claimAmount: calculateTotalClaimAmount(expenseAmount, chargeType),
      };
    }

    if (req.file) {
      claimInput.receiptImageKey = await saveReceiptImage(req.file);
    }

    let wasClaimInserted = false;
    try {
      wasClaimInserted = insertClaim(claimInput);
    } finally {
      // 保存失敗や再送で請求が追加されなかった場合は、ひも付かない画像を削除する。
      if (!wasClaimInserted && claimInput.receiptImageKey) {
        try {
          await deleteReceiptImage(claimInput.receiptImageKey);
        } catch (error) {
          console.error(
            '請求にひも付かなかったレシート画像の削除に失敗',
            claimInput.receiptImageKey,
            error,
          );
        }
      }
    }

    res.status(201).json({ message: '請求の登録完了' });
  } catch (error) {
    next(error);
  }
});

claimRoutes.get('/claims/:claimId/receipt', requireSession, async (req, res) => {
  const claimId = Number(req.params.claimId);

  if (!Number.isSafeInteger(claimId) || claimId <= 0) {
    res.status(400).json('請求IDが不正です');
    return;
  }

  const pair = findPairByUserId(res.locals.user.id);
  if (!pair || typeof pair.pair_id !== 'number') {
    res.status(403).json({ authenticated: false });
    return;
  }

  const claimReceipt = findClaimReceiptImage(claimId, pair.pair_id);
  if (!claimReceipt?.receipt_image_key || typeof claimReceipt.receipt_image_key !== 'string') {
    res.status(404).json('エラー');
    return;
  }

  const receiptImage = await getReceiptImage(claimReceipt.receipt_image_key);
  if (
    receiptImage.contentType === 'image/jpeg' ||
    receiptImage.contentType === 'image/png' ||
    receiptImage.contentType === 'image/webp' ||
    receiptImage.contentType === 'image/gif'
  ) {
    res.type(receiptImage.contentType);
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(receiptImage.bytes));
    return;
  }

  res.status(404).json('表示可能なレシート画像なし');
});

// 履歴で選択された請求の明細を返し、一覧では明細を取得せずに済むようにする。
claimRoutes.get('/claims/:claimId/items', requireSession, (req, res) => {
  const claimId = Number(req.params.claimId);

  if (!Number.isSafeInteger(claimId) || claimId <= 0) {
    res.status(400).json('請求IDが不正です');
    return;
  }

  const pair = findPairByUserId(res.locals.user.id);
  if (!pair || typeof pair.pair_id !== 'number') {
    res.status(403).json({ authenticated: false });
    return;
  }

  // 請求IDが指定されても他のペアの明細を返さないよう、所属ペアの請求一覧で照合する。
  const pairClaims = findClaimsByPairId(pair.pair_id);
  const hasClaim = pairClaims.some((claim) => claim.id === claimId);

  if (!hasClaim) {
    res.status(404).json('一致する請求が見つかりません');
    return;
  }

  const items = findClaimItemsByClaimId(claimId);
  res.json({ items });
});