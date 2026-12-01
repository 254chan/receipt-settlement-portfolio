import { Router } from 'express'
import { requireSession } from './requireSession.ts'
import { 
    findPairByUserId,
    findPartnerByPairId,
    findUnsettledClaimTotal,
    completeSettlement,
} from './db.ts'

// 精算APIをまとめて登録し、server.tsから精算処理を分離するため
export const settlementRouter = Router();

// ログイン中の人から見た相殺額と方向を返し、ホームで支払側か受取側かを表示できるようにする。
settlementRouter.get('/summary', requireSession, (_req, res, next) => {
  try {
    // ログイン中のユーザーから相手を特定し、そのペアの請求だけを集計する。
    const user = res.locals.user;
    const pair = findPairByUserId(user.id);

    if (!pair || typeof pair.pair_id !== 'number') {
      res.status(403).json({ message: '所属ペアの確認失敗' });
      return;
    }

    const partner = findPartnerByPairId(pair.pair_id, user.id);

    if (!partner || typeof partner.id !== 'number') {
      res.status(403).json({ message: 'ペア相手の確認失敗' });
      return;
    }

    // 受取分と支払分を別々に集計し、差額から自分の支払・受取を判定する。
    const totalToReceive = findUnsettledClaimTotal(user.id, partner.id);
    const totalToPay = findUnsettledClaimTotal(partner.id, user.id);
    const balance = totalToReceive - totalToPay;

    let direction: 'receive' | 'pay' | 'even' = 'even';

    if (balance > 0) {
      direction = 'receive';
    } else if (balance < 0) {
      direction = 'pay';
    }

    // 方向と金額を別々に返し、ホームで負の金額を表示せずに済むようにする。
    // 差額が0円でも同額の請求が残る場合があるため、未精算の有無も返す。
    res.status(200).json({
      amount: Math.abs(balance),
      direction,
      hasUnsettledClaims: totalToReceive > 0 || totalToPay > 0,
    });
  } catch (error) {
    next(error);
  }
});

// 認証済みユーザーのペアで精算を確定し、他のペアの請求が更新されないようにする。
settlementRouter.post('/complete', requireSession, (_req, res, next) => {
  try {
    const user = res.locals.user;
    const pair = findPairByUserId(user.id);
    if (!pair || typeof pair.pair_id !== 'number') {
      res.status(403).json({ message: 'ペアが見つかりません' });
      return;
    }

    const partner = findPartnerByPairId(pair.pair_id, user.id);
    if (!partner || typeof partner.id !== 'number') {
      res.status(403).json({ message: 'パートナーが見つかりません' });
      return;
    }

    const result = completeSettlement(user.id, partner.id);

    // 精算対象がない場合と操作権限がない場合を呼び出し元で区別できるよう、ステータスを分ける。
    if (result === 'noUnsettledClaims') {
      res.status(409).json({ message: '未精算の請求なし' });
      return;
    } else if (result === 'payerCannotSettle') {
      res.status(403).json({ message: '受取側のみ精算可能' });
      return;
    } else {
      res.status(204).end();
    }
  } catch (error) {
    next(error);
  }
});