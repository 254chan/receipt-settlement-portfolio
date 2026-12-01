import { useState, type SyntheticEvent } from 'react';

// ログイン成功をApp.tsxへ通知し、発行されたセッションでログイン状態を確認し直せるようにする。
type LoginFormProps = {
  onLoginSuccess: () => void;
};

export default function LoginForm({ onLoginSuccess }: LoginFormProps) {
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    // フォーム送信によるページ遷移を止め、入力値を取り出す。
    event.preventDefault();

    const formData = new FormData(event.currentTarget);
    const loginId = formData.get('loginId');
    const password = formData.get('password');

    // 前回のエラー表示を消して、同じ入力の連続送信を防ぐために処理中の状態に切り替える。
    setMessage('');
    setIsSubmitting(true);

    try {
      // 入力されたIDとパスワードをJSONでログインAPIに送る。
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginId, password }),
      });

      // 応答をJSONとして読み取り、形式が異なる場合も共通のエラー表示に進めるようにする。
      const data: { credentialsValid?: unknown; message?: unknown } | null =
        await response.json().catch(() => null);

      if (response.status === 200 && data?.credentialsValid === true) {
        // App.tsx にログイン成功を伝え、セッションを確認し直してもらう。
        onLoginSuccess();
      } else if (
        (response.status === 400 || response.status === 401) &&
        typeof data?.message === 'string'
      ) {
        setMessage(data.message);
      } else {
        setMessage('ログインの確認エラー');
      }
    } catch {
      setMessage('サーバーへの接続エラー');
    } finally {
      // 成功・失敗のどちらでも送信中の状態を解除し、失敗後に再送信できるようにする。
      setIsSubmitting(false);
    }
  }

  return (
    <section className="login-panel panel" aria-labelledby="login-heading">
      <h1 id="login-heading">ログイン</h1>

      <form className="form-layout" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="login-id">ログインID</label>
          <input id="login-id" name="loginId" autoComplete="username" required />
        </div>
        <div className="field">
          <label htmlFor="login-password">パスワード</label>
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        <p className="form-message" role="status">{message}</p>
        <button className="button-primary" type="submit" disabled={isSubmitting}>
          {isSubmitting ? '確認中…' : 'ログイン'}
        </button>
      </form>
    </section>
  );
}
