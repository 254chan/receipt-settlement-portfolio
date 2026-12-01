import { DatabaseSync } from 'node:sqlite';
import type { ClaimItemInput } from '../../shared/claimAmounts.ts';

// 実行ディレクトリのSQLiteファイルを開き、請求やセッションを再起動後も参照できるようにする。
export const db = new DatabaseSync('./receipt-settlement.db');

// ログインIDをキーにユーザーと保存済みハッシュを取得し、ログイン時の照合に使う。
export function findUserByLoginId(loginId: string) {
  return db.prepare(`
    SELECT id, display_name, password_hash
    FROM users
    WHERE login_id = ?
  `).get(loginId);
}

// ユーザーの所属ペアを取得し、請求の登録や照会をそのペア内に限定できるようにする。
export function findPairByUserId(userId: number) {
  return db.prepare(`
    SELECT pair_id
    FROM users
    WHERE id = ?
  `).get(userId);
}

// 2人の間の未精算請求を一方向ずつ合計し、相殺に使う金額を取得する。
export function findUnsettledClaimTotal(
  claimantId: number,
  recipientId: number,
): number {
  // 対象が0件のときも数値で相殺できるよう、SUMが返すNULLを0円に置き換える。
  const row = db.prepare(`
    SELECT COALESCE(SUM(claim_amount), 0) AS total
    FROM claims
    WHERE claimant_id = ?
      AND recipient_id = ?
      AND is_settled = 0
  `).get(claimantId, recipientId);

  if (typeof row?.total !== 'number') {
    throw new Error('未精算請求の合計取得に失敗');
  }

  return row.total;
}

// 指定したペア内の請求一覧を取得する。
// 他のペアの請求を含めないよう、請求者と請求先の両方の所属ペアを確認する。
// 支出日とIDの降順で返し、同じ支出日の履歴も順序が安定するようにする。
export function findClaimsByPairId(pairId: number) {
  return db.prepare(`
    SELECT claims.id, claims.claim_amount, claims.purchase_date, claims.store_name, claims.memo,
      claims.is_settled, claims.claimant_id, claims.receipt_image_key IS NOT NULL AS has_receipt_image
    FROM claims
    JOIN users AS claimant ON claimant.id = claims.claimant_id
    JOIN users AS recipient ON recipient.id = claims.recipient_id
    WHERE claimant.pair_id = ? AND recipient.pair_id = ?
    ORDER BY claims.purchase_date DESC, claims.id DESC
  `).all(pairId, pairId);
}

// 同じペアの相手のIDと表示名を取得し、請求登録と請求先の表示で同じ相手を使えるようにする。
export function findPartnerByPairId(pairId: number, userId: number) {
  return db.prepare(`
    SELECT id, display_name
    FROM users
    WHERE pair_id = ?
      AND id <> ?
  `).get(pairId, userId);
}

type ClaimInput = {
  claimantId: number;
  recipientId: number;
  expenseAmount: number;
  claimAmount: number;
  expenseDate: string;
  storeName: string | null;
  expenseMemo?: string;
  requestId?: string;
  receiptImageKey?: string;
} & (
  | { type: 'total' }
  | { type: 'items'; lines: Array<ClaimItemInput & { claimAmount: number }> }
);

// 請求と明細を一括で保存し、途中の失敗や再送で請求だけが重複しないようにする。
export function insertClaim(input: ClaimInput) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const saved = db.prepare(`
      INSERT INTO claims (
        claim_type, claimant_id, recipient_id, total_amount,
        claim_amount, purchase_date, store_name, memo, request_id , receipt_image_key
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(claimant_id, request_id) DO NOTHING
    `).run(
      input.type, input.claimantId, input.recipientId, input.expenseAmount, input.claimAmount,
      input.expenseDate, input.storeName?.trim() || null, input.expenseMemo?.trim() || null,
      input.requestId ?? null,
      input.receiptImageKey ?? null,
    );

    const wasClaimInserted = Number(saved.changes) > 0;

    // 親の請求が新規に保存された場合だけ、そのIDに明細を結び付けて再送時の重複を防ぐ。
    if (input.type === 'items' && wasClaimInserted) {
      const addLine = db.prepare(`
        INSERT INTO claim_items (claim_id, item_name, amount, tax_rate, charge_type, item_claim_amount)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const line of input.lines) {
        addLine.run(saved.lastInsertRowid, line.name, line.amount, line.taxRate, line.chargeType, line.claimAmount);
      }
    }
    db.exec('COMMIT');
    return wasClaimInserted;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// 精算を1件保存し、対象の請求をひも付けるために精算IDを返す。
export function insertSettlement(
  settlementAmount: number,
  payerId: number | null,
  payeeId: number | null,
) {
  const settledAt = new Date().toISOString();

  const saved = db.prepare(`
    INSERT INTO settlements (settled_at, settlement_amount, payer_id, payee_id)
    VALUES (?, ?, ?, ?)
  `).run(settledAt, settlementAmount, payerId, payeeId);

  return saved.lastInsertRowid;
}

// 一方向の未精算請求だけを精算IDにひも付け、過去の精算記録を保持する。
export function markClaimsSettled(
  settlementId: number | bigint,
  claimantId: number,
  recipientId: number,
) {
  db.prepare(`
    UPDATE claims
    SET is_settled = 1,
      settlement_id = ?
    WHERE claimant_id = ?
      AND recipient_id = ?
      AND is_settled = 0
  `).run(settlementId, claimantId, recipientId);
}

// 相殺額の計算から両方向の請求の更新までを一つのトランザクションで行い、集計と更新の対象をそろえる。
export function completeSettlement(userId: number, partnerId: number) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const totalToReceive = findUnsettledClaimTotal(userId, partnerId);
    const totalToPay = findUnsettledClaimTotal(partnerId, userId);
    const balance = totalToReceive - totalToPay;

    // 対象のない精算は作成せず、支払いがある場合は入金を確認できる受取側に確定を任せる。
    if (totalToReceive === 0 && totalToPay === 0) {
      db.exec('ROLLBACK');
      return 'noUnsettledClaims';
    } else if (balance < 0) {
      db.exec('ROLLBACK');
      return 'payerCannotSettle';
    }

    // 同額の請求を相殺するときは送金が発生しないため、支払側と受取側のIDは空欄で記録する。
    const payerId = balance === 0 ? null : partnerId;
    const payeeId = balance === 0 ? null : userId;

    const settlementId = insertSettlement(balance, payerId, payeeId);
    markClaimsSettled(settlementId, userId, partnerId);
    markClaimsSettled(settlementId, partnerId, userId);

    db.exec('COMMIT');
    return 'completed';
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// 履歴の詳細に登録時の請求額を表示できるよう、商品ごとに保存された請求額を取得する。
export function findClaimItemsByClaimId(claimId: number) {
  return db.prepare(`
    SELECT id, item_name, item_claim_amount
    FROM claim_items
    WHERE claim_id = ?
  `).all(claimId);
}

export function findClaimReceiptImage(claimId:number, pairId:number){
  return db.prepare(`
    SELECT claims.receipt_image_key
    FROM claims
    JOIN users AS claimant ON claimant.id = claims.claimant_id
    JOIN users AS recipient ON recipient.id = claims.recipient_id
    WHERE claimant.pair_id = ? AND recipient.pair_id = ? AND claims.id= ?
  `).get(pairId, pairId, claimId);
}

// ペアの識別子を保存し、同じペアのユーザーをまとめて検索できるようにする。
db.exec(`
  CREATE TABLE IF NOT EXISTS pairs (
    id INTEGER PRIMARY KEY
  );
`);

// ユーザー情報とペアIDを保存し、本人確認と請求先の特定に使う。
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    login_id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    pair_id INTEGER NOT NULL REFERENCES pairs(id)
  );
`);

// 精算額と支払側・受取側を記録するテーブルを用意し、対象の請求を同じ精算に紐付けられるようにする。
db.exec(`
  CREATE TABLE IF NOT EXISTS settlements (
    id INTEGER PRIMARY KEY,
    settled_at TEXT NOT NULL,
    settlement_amount INTEGER NOT NULL
      CHECK (typeof(settlement_amount) = 'integer' AND settlement_amount >= 0),
    payer_id INTEGER REFERENCES users(id),
    payee_id INTEGER REFERENCES users(id)
  );
`);

// 請求の基本情報を保存するテーブルを作成し、新規DBでも請求を登録・参照できるようにする。
db.exec(`
  CREATE TABLE IF NOT EXISTS claims (
    id INTEGER PRIMARY KEY,
    claim_type TEXT NOT NULL CHECK (claim_type IN ('total', 'items')),
    claimant_id INTEGER NOT NULL REFERENCES users(id),
    recipient_id INTEGER NOT NULL REFERENCES users(id),
    total_amount INTEGER NOT NULL
      CHECK (typeof(total_amount) = 'integer' AND total_amount > 0),
    claim_amount INTEGER NOT NULL
      CHECK (typeof(claim_amount) = 'integer' AND claim_amount > 0),
    purchase_date TEXT NOT NULL,
    store_name TEXT,
    memo TEXT,
    request_id TEXT,
    receipt_image_key TEXT,
    is_settled INTEGER NOT NULL DEFAULT 0 CHECK (is_settled IN (0, 1)),
    settlement_id INTEGER REFERENCES settlements(id),
    CHECK (
      (is_settled = 0 AND settlement_id IS NULL)
      OR (is_settled = 1 AND settlement_id IS NOT NULL)
    )
  );
`);

// 旧カラムの値を店舗名へ移してから列を削除する。途中で失敗しても履歴を失わないよう、一括で適用する。
db.exec('BEGIN IMMEDIATE');
try {
  const claimColumns = db.prepare('PRAGMA table_info(claims)').all();
  if (claimColumns.some((column) => column.name === 'expense_name')) {
    db.exec(`
      UPDATE claims
      SET store_name = expense_name
      WHERE (store_name IS NULL OR TRIM(store_name) = '')
        AND expense_name IS NOT NULL
        AND TRIM(expense_name) <> '';

      ALTER TABLE claims DROP COLUMN expense_name;
    `);
  }
  // 請求者ごとに登録操作を一意にし、同じ要求が届いても重複を防ぐ。
  if (!claimColumns.some((column) => column.name === 'request_id')) {
    db.exec('ALTER TABLE claims ADD COLUMN request_id TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS claims_request_id ON claims (claimant_id, request_id)');
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

const claimItemColumns = `(
    id INTEGER PRIMARY KEY,
    claim_id INTEGER NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
    item_name TEXT NOT NULL,
    amount INTEGER NOT NULL
      CHECK (typeof(amount) = 'integer' AND amount > 0),
    tax_rate INTEGER NOT NULL CHECK (tax_rate IN (0, 8, 10)),
    charge_type TEXT NOT NULL CHECK (charge_type IN ('full', 'half')),
    item_claim_amount INTEGER NOT NULL
      CHECK (typeof(item_claim_amount) = 'integer' AND item_claim_amount >= 0)
  )`;

// 折半で0円になる行を保存できるよう、既存の明細を保ったまま制約を更新する。
db.exec('BEGIN IMMEDIATE');
try {
  const existingItems = db.prepare(
    "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'claim_items'",
  ).get();
  if (!existingItems) {
    db.exec(`CREATE TABLE claim_items ${claimItemColumns}`);
  } else if (typeof existingItems.sql === 'string' && /item_claim_amount\s*>\s*0/.test(existingItems.sql)) {
    db.exec(`
      CREATE TABLE claim_items_new ${claimItemColumns};
      INSERT INTO claim_items_new (id, claim_id, item_name, amount, tax_rate, charge_type, item_claim_amount)
        SELECT id, claim_id, item_name, amount, tax_rate, charge_type, item_claim_amount FROM claim_items;
      DROP TABLE claim_items;
      ALTER TABLE claim_items_new RENAME TO claim_items;
    `);
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

// トークンのハッシュと期限を保存するテーブルを用意し、リクエストごとにセッションを検証できるようにする。
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT NOT NULL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);
