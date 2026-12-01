import { useEffect, useState, useRef } from 'react';

// APIが返す請求1件の形を定義し、表示に使う項目や型を確認できるようにする。
type Claim = {
  id: number;
  claim_amount: number;
  purchase_date: string;
  store_name: string | null;
  memo: string | null;
  is_settled: 0 | 1;
  is_own_claim: boolean;
  has_receipt_image: 0 | 1;
};

type ClaimItem = {
  id: number;
  item_name: string;
  item_claim_amount: number;
};

export default function ClaimHistory() {
  // 一覧・読み込み・エラーを別々に保持し、取得中と0件を区別できるようにする。
  const [claims, setClaims] = useState<Claim[]>([]);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [selectedClaim, setSelectedClaim] = useState<Claim | null>(null);
  const detailDialogRef = useRef<HTMLDialogElement>(null);
  const [claimItems, setClaimItems] = useState<ClaimItem[]>([]);

  useEffect(() => {
    const controller = new AbortController();

    // 画面を開いたときに履歴を取得し、DBに保存されている請求を表示できるようにする。
    async function loadClaims() {
      try {
        const response = await fetch('/api/claims', {
          signal: controller.signal,
        });

        // 失敗時の応答を請求一覧として扱わないよう、本文を読む前に結果を確認する。
        if (!response.ok) {
          setErrorMessage(
            response.status === 401
              ? 'ログインの有効期限切れ'
              : '請求履歴の取得エラー',
          );
          return;
        }

        const data: {
          authenticated: boolean;
          claims: Claim[];
        } = await response.json();

        // 取得した請求一覧を保持し、月を切り替える際に再取得せず絞り込めるようにする。
        setClaims(data.claims);
      } catch (error) {
        // 画面を離れたことによる中止は、利用者に知らせるエラーとして扱わない。
        if (controller.signal.aborted) return;

        console.error('請求履歴の読み込みに失敗しました。', error);
        setErrorMessage('請求履歴の取得エラー');
      } finally {
        // 成功・失敗どちらでも読み込み表示を終える。画面を離れた後は更新しない。
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    void loadClaims();

    // 画面を離れた後に古い通信が残らないよう、取得を中止する。
    return () => controller.abort();
  }, []);

  // 支出日から年月を取り出し、取得済みの請求だけで月の候補と絞り込み結果を作る。
  const months = [...new Set(claims.map((claim) => claim.purchase_date.slice(0, 7)))]
    .sort()
    .reverse();
  // 選択月と一致する請求を残し、支出日が新しい順のまま表示できるようにする。
  const visibleClaims = selectedMonth
    ? claims.filter((claim) => claim.purchase_date.slice(0, 7) === selectedMonth)
    : claims;

  // 明細は請求を選んだときに取得し、一覧の初期表示で全件分を読み込まずに済むようにする。
  const selectedClaimId = selectedClaim?.id;
  useEffect(() => {
    if (selectedClaimId === undefined) return;

    const controller = new AbortController();

    async function loadClaimItems() {
      try {
        const response = await fetch(`/api/claims/${selectedClaimId}/items`, {
          signal: controller.signal,
        });

        if (response.ok) {
          const data = await response.json();
          setClaimItems(data.items);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('商品履歴の読み込みに失敗しました。', error);
      }
    }

    void loadClaimItems();

    // 詳細を閉じたり別の請求を選んだりしたときに、前の明細の取得を中止して古い通信を残さない。
    return () => controller.abort();
  }, [selectedClaimId]);

  return (
    <section aria-labelledby="history-title">
      <h1 id="history-title">請求履歴</h1>

      <div className="field history-filter">
        <label htmlFor="claim-month">支出月で絞り込み</label>
        <select
          id="claim-month"
          value={selectedMonth}
          onChange={(event) => setSelectedMonth(event.currentTarget.value)}
          disabled={isLoading || months.length === 0}
        >
          <option value="">すべての月</option>
          {months.map((month) => {
            const [year, monthNumber] = month.split('-');
            return (
              <option key={month} value={month}>
                {year}年{Number(monthNumber)}月
              </option>
            );
          })}
        </select>
      </div>

      <div aria-busy={isLoading}>
        {isLoading && (
          <p className="panel" role="status">
            請求履歴の読み込み中…
          </p>
        )}
        {errorMessage && (
          <p className="panel form-message" role="alert">
            {errorMessage}
          </p>
        )}

        {!isLoading &&
          !errorMessage &&
          (visibleClaims.length === 0 ? (
            <p className="panel">請求履歴なし</p>
          ) : (
            // ラベルと本文を分け、金額を本文の高さの中央にそろえる。
            <ul className="history-list">
              {visibleClaims.map((claim) => {
                const isSettled = claim.is_settled === 1;
                const statusClassName = isSettled
                  ? 'history-item__status--settled'
                  : 'history-item__status--unsettled';
                const isOwnClaim = claim.is_own_claim;
                const directionClassName = isOwnClaim
                  ? 'history-item__direction--outgoing'
                  : 'history-item__direction--incoming';

                return (
                  <li
                    className="panel history-item"
                    key={claim.id}
                    onClick={() => {
                      setSelectedClaim(claim);
                      detailDialogRef.current?.showModal();
                    }}
                  >
                    <div className="history-item__badges">
                      <span className={`history-item__badge ${statusClassName}`}>
                        {isSettled ? '精算済み' : '未精算'}
                      </span>
                      <span className={`history-item__badge ${directionClassName}`}>
                        {isOwnClaim ? '相手への請求' : '相手からの請求'}
                      </span>
                    </div>
                    <div className="history-item__body">
                      <div className="history-item__details">
                        <time dateTime={claim.purchase_date}>
                          {claim.purchase_date}
                        </time>
                        <span className="history-item__name">
                          {claim.store_name ?? '店舗名なし'}
                        </span>
                        {claim.memo && (
                          <p className="history-item__memo">{claim.memo}</p>
                        )}
                      </div>
                      <strong className="history-item__amount">
                        {claim.claim_amount.toLocaleString('ja-JP')}円
                      </strong>
                    </div>
                  </li>
                );
              })}
            </ul>
          ))}
      </div>
      <dialog
        aria-labelledby="claim-detail-title"
        ref={detailDialogRef}
        onClose={() => {
          // 次に開いた請求の読み込み中に、前の明細が表示されないよう選択と明細を消す。
          setSelectedClaim(null);
          setClaimItems([]);
        }}
      >
        <h2 id="claim-detail-title">詳細</h2>
         <section aria-labelledby="claim-receipt-title">
          <h3 id="claim-receipt-title">レシート画像</h3>
          {selectedClaim && (selectedClaim.has_receipt_image === 1 ? (
          <img
            src={`/api/claims/${selectedClaim.id}/receipt`}
            alt="レシート画像"
            style={{ maxWidth: '100%', height: 'auto' }}
          />
        ) : (
            <p>レシート画像なし</p>
          )
        )}
        </section>
        {selectedClaim && (
          <p>店舗名： {selectedClaim.store_name ?? '店舗名なし'}</p>
        )}
        {selectedClaim && (
          <p>請求金額： {selectedClaim.claim_amount.toLocaleString('ja-JP')}円</p>
        )}
        <ul>
          {claimItems.map((item) => {
            return (
              <li key={item.id}>
                {item.item_name} {item.item_claim_amount.toLocaleString('ja-JP')}円
              </li>
            );
          })}
        </ul>
        <form method="dialog">
          <button type="submit">閉じる</button>
        </form>
      </dialog>
    </section>
  );
}
