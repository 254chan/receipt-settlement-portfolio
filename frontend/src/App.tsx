import { useEffect, useState, type ReactNode } from 'react';
import LoginForm from './LoginForm';
import './App.css';
import Home from './Home';
import ClaimForm from './ClaimForm';
import ClaimHistory from './ClaimHistory';

// セッション確認APIから取得したIDと表示名を保持し、ログイン後の画面で使えるようにする。
type SessionUser = {
  id: number;
  displayName: string;
};

// セッションの状態ごとにデータの形を分け、ログイン済みの場合だけユーザー情報を参照できるようにする。
type SessionState =
  | { status: 'checking' | 'signedOut' | 'error' }
  | { status: 'signedIn'; user: SessionUser; partnerDisplayName: string | null };

// 各画面のラベルとアイコンをまとめ、PCとスマホのナビで同じ組み合わせを使う。
const navigationItems = [
  { page: 'home', label: 'ホーム', iconPath: 'M3 11l9-8 9 8M5 9.2V21h14V9.2' },
  { page: 'claim', label: '登録', iconPath: 'M4 20l1-5L16 4l4 4L9 19l-5 1zM13.5 6.5l4 4' },
  { page: 'claimHistory', label: '履歴', iconPath: 'M6 3h14v18H6zM4 7h4M4 12h4M4 17h4M11 9h5M11 13h5' },
] as const;

function App() {
  const [session, setSession] = useState<SessionState>({ status: 'checking' });
  const [checkCount, setCheckCount] = useState(0);
  // 表示中の画面を保持し、ボタン操作に応じて表示を切り替えるために使う。
  const [currentPage, setCurrentPage] =
    useState<'home' | 'claim' | 'claimHistory'>('home');
  const [hasScrolled, setHasScrolled] = useState(false);

  // メニューで別画面に切り替えるときは先頭へ戻し、移動元のスクロール位置を引き継がないようにする。
  function navigateFromHeader(page: typeof currentPage) {
    if (page === currentPage) return;

    setCurrentPage(page);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // 初回表示とスクロール時に位置を確認し、先頭を離れたときだけヘッダーの背景を透かせるようにする。
  useEffect(() => {
    function updateScrollState() {
      setHasScrolled(window.scrollY > 0);
    }

    updateScrollState();
    window.addEventListener('scroll', updateScrollState, { passive: true });
    return () => window.removeEventListener('scroll', updateScrollState);
  }, []);

  // 確認中の表示に戻してcheckCountを進め、ログイン直後や再試行時にCookieの有効性を確認し直す。
  function requestSessionCheck() {
    setSession({ status: 'checking' });
    setCheckCount((count) => count + 1);
  }

  // 初回表示時と checkCount が変わったときに、Cookieでログイン状態を確認する。
  useEffect(() => {
    const controller = new AbortController();

    async function checkSession() {
      try {
        const response = await fetch('/api/session', {
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        // 有効なセッションがなければ、ログインフォームを表示する。
        if (response.status === 401) {
          setSession({ status: 'signedOut' });
          return;
        }

        if (!response.ok) {
          throw new Error('セッション確認に失敗しました。');
        }

        const data = await response.json();
        if (controller.signal.aborted) return;

        // 応答にログイン状態とユーザー情報がそろっているか確認する。
        if (
          data?.authenticated !== true ||
          typeof data.user?.id !== 'number' ||
          typeof data.user?.displayName !== 'string'
        ) {
          throw new Error('セッションの応答形式が違います。');
        }

        // 相手の表示名を保持し、取得できない場合もログイン後の画面を開けるようにする。
        setSession({
          status: 'signedIn',
          user: data.user,
          partnerDisplayName: typeof data.partnerDisplayName === 'string' ? data.partnerDisplayName : null,
        });
      } catch {
        if (!controller.signal.aborted) {
          setSession({ status: 'error' });
        }
      }
    }

    void checkSession();

    // Appが画面から外れるときや、確認をやり直すときは古い通信を中止する。
    return () => controller.abort();
  }, [checkCount]);

  // セッション確認の結果から画面を選び、ログイン状態に合った操作だけを表示する。
  let sessionContent: ReactNode;

  switch (session.status) {
    case 'checking':
      sessionContent = <p role="status">ログイン状態を確認中…</p>;
      break;

    case 'signedOut':
      sessionContent = <LoginForm onLoginSuccess={requestSessionCheck} />;
      break;

    case 'signedIn':
      // ログイン後の表示を現在の画面に合わせる。
      // 各画面に切り替え用の関数を渡し、ボタンから移動できるようにする。
      if (currentPage === 'claim') {
        sessionContent = (
          <ClaimForm
            partnerDisplayName={session.partnerDisplayName}
            onBackHome={() => setCurrentPage('home')}
            onCreateClaimHistory={() => setCurrentPage('claimHistory')}
          />
        );
      } else if (currentPage === 'claimHistory') {
        sessionContent = <ClaimHistory />;
      } else {
        sessionContent = (
          <Home displayName={session.user.displayName} />
        );
      }
      break;

    case 'error':
      sessionContent = (
        <>
          <p role="alert">ログイン状態の確認エラー</p>
          <button type="button" onClick={requestSessionCheck}>
            再試行
          </button>
        </>
      );
      break;
  }

  async function handleLogout(){
    try{
      const response = await fetch('/api/logout', {
      method: 'POST',
    });
    if (!response.ok){
      throw new Error('ログアウト失敗');
    }
    setCurrentPage('home');
    setSession({ status: 'signedOut' });
    }catch(error){
      window.alert('ログアウト失敗')
    }
  };

  // ログイン後だけ共通メニューを表示し、各画面から同じ場所で移動できるようにする。
  return (
    <div className={session.status === 'signedIn' ? 'app app--signed-in' : 'app'}>
      <header className="app-header" data-scrolled={hasScrolled}>
        <div className="app-header__inner">
          <span className="app-brand">PairReceipt🧾</span>
          {session.status === 'signedIn' && (
            <div className="app-header__controls">
              <nav className="app-nav" aria-label="メインメニュー">
                {navigationItems.map(({ page, label, iconPath }) => (
                  <button
                    key={page}
                    type="button"
                    aria-current={currentPage === page ? 'page' : undefined}
                    onClick={() => navigateFromHeader(page)}
                  >
                    <svg
                      className="app-nav__icon"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path d={iconPath} />
                    </svg>
                    {label}
                  </button>
                ))}
              </nav>
              <button type="button" className="app-logout" 
              onClick={handleLogout}>
                <svg
                  className="app-logout__icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M9 5H4v14h5M14 8l4 4-4 4M8 12h10" />
                </svg>
                ログアウト
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="app-main">{sessionContent}</main>
    </div>
  );
}

export default App;
