import { useEffect, useState } from 'react';

type HomeProps = {
  displayName: string;
};

type SettlementSummary = {
  amount: number;
  direction: 'receive' | 'pay' | 'even';
  hasUnsettledClaims: boolean;
};

const amountLabels = {
  receive: '受け取る金額',
  pay: '支払う金額',
  even: '精算額',
};

export default function Home({ displayName }: HomeProps) {
  // 集計結果と通信エラーを別に保持し、未取得の表示と取得に失敗した表示を区別する。
  const [settlementSummary, setSettlementSummary] =
    useState<SettlementSummary | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [summaryRefreshCount, setSummaryRefreshCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    // ホームを開いたときに相殺結果を取得し、ログイン中のユーザーから見た精算額を表示する。
    async function loadSettlementSummary() {
      try {
        const response = await fetch('/api/settlements/summary', {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error('精算額の取得失敗');
        }

        const summary: SettlementSummary = await response.json();

        if (!controller.signal.aborted) {
          setSettlementSummary(summary);
        }
      } catch {
        // 画面を離れたときの通信中断を、取得エラーとして表示しないようにする。
        if (!controller.signal.aborted) {
          setHasLoadError(true);
        }
      }
    }

    void loadSettlementSummary();

    // ホームを離れたときに取得を中断し、表示を終えた画面への更新を防ぐ。
    return () => controller.abort();
  }, [summaryRefreshCount]);

  // APIが返す支払・受取の区分を見出しに変換し、自分が支払うか受け取るかを伝える。
  const amountLabel = settlementSummary
    ? amountLabels[settlementSummary.direction]
    : '精算額';

  const formattedAmount = settlementSummary
    ? `${settlementSummary.amount.toLocaleString('ja-JP')}円`
    : '—';

  // 未精算の請求があるときに精算を有効にする。差額がある場合は入金を確認できる受取側に限る。
  function canSettle(summary: SettlementSummary | null) {
    if (summary === null) {
      return false;
    } else if (!summary.hasUnsettledClaims) {
      return false;
    } else if (summary.direction === 'pay') {
      return false;
    } else {
      return true;
    }
  }

  const canCompleteSettlement = canSettle(settlementSummary);

  async function handleCompleteSettlement() {
    // 確定後は取り消せないため、APIを呼ぶ前に利用者の確認を取る。
    const confirmed = window.confirm(`${formattedAmount}を受け取りましたか？\n※確定後の取り消し不可`);
    if (!confirmed) {
      return false;
    }

    const response = await fetch('/api/settlements/complete', {
      method: 'POST',
    });

    // 確定に成功したら集計を取り直し、最新の未精算額とボタンの状態を表示する。
    if (response.ok) {
      setSummaryRefreshCount((summaryRefreshCount) => summaryRefreshCount + 1);
    }
  }

  return (
    <section className="panel home-panel" aria-labelledby="home-title">
      <h1 id="home-title">ホーム</h1>
      <p>ようこそ、{displayName}さん</p>

      <div className="settlement-summary">
        <span>{amountLabel}</span>
        <strong>{formattedAmount}</strong>
      </div>
      {hasLoadError && <p role="alert">精算額の取得失敗</p>}
      <button
        type="button"
        disabled={!canCompleteSettlement}
        onClick={handleCompleteSettlement}
      >
        精算完了
      </button>
    </section>
  );
}
