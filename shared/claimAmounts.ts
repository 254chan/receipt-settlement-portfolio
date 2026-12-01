export type ChargeType = 'full' | 'half';
export type TaxRate = 0 | 8 | 10;
export type ClaimItemInput = {
  name: string;
  amount: number;
  chargeType: ChargeType;
  taxRate: TaxRate;
};

// 税を加えた金額を商品ごとに四捨五入し、画面と登録APIで同じ請求額を使う。
export function calculateItemClaim(items: ClaimItemInput[]) {
  let total = 0n;
  let full = 0n;
  let half = 0n;
  const lines = items.map((item) => {
    // 税込額の四捨五入を整数演算で行い、小数の計算誤差で丸めがずれないようにする。
    const taxed = (BigInt(item.amount) * BigInt(100 + item.taxRate) + 50n) / 100n;
    total += taxed;

    if (item.chargeType === 'full') {
      full += taxed;
      return { ...item, claimAmount: Number(taxed) };
    }

    // 折半対象を足してから半分にし、前の累計との差を記録して明細の合計を請求額と一致させる。
    const previousShare = (half + 1n) / 2n;
    half += taxed;
    const share = (half + 1n) / 2n - previousShare;
    return { ...item, claimAmount: Number(share) };
  });

  // JSONと画面で整数を正確に扱える範囲を超えた場合は無効とする。
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;

  return { totalAmount: Number(total), claimAmount: Number(full + (half + 1n) / 2n), lines };
}

// 全体請求の処理を共通化
export function calculateTotalClaimAmount(expenseAmount:number, chargeType:ChargeType){
  return chargeType === 'half' ? Math.round(expenseAmount/2) : expenseAmount;
}