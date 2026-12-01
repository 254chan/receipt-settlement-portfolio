import { createHash, randomBytes } from 'node:crypto';
import { db } from './db.ts';

// Cookieの発行と読み取りで名前が食い違わないよう、共通の定数にする。
export const SESSION_COOKIE_NAME = 'receipt_session';

// ログイン状態が無期限に続かないよう、有効期間を7日間に設定する。
// Date.now() はミリ秒を返すため、7日間もミリ秒で表す。
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

// 発行時と確認時に同じハッシュ値を作り、DBに保存した値と照合できるようにする。
function hashSessionToken(sessionToken: string) {
  return createHash('sha256').update(sessionToken).digest('hex');
}

// IDとパスワードの確認後、次回以降のリクエストでログイン状態を確認できるようにする。
export function createSession(userId: number) {
  // 第三者が推測しにくいトークンを作り、Cookieに入れられる文字列に変換する。
  const sessionToken = randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(sessionToken);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  // DBから値が漏れても、その値をそのままCookieに使えないようハッシュを保存する。
  // 後で誰のセッションか、有効期限内かを確認できるようにユーザーIDと期限も保存する。
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (?, ?, ?)
  `).run(tokenHash, userId, expiresAt.toISOString());

  // server.ts がCookieの値と有効期限を設定できるよう、発行したトークンと期限を返す。
  return { sessionToken, expiresAt };
}

// Cookieのトークンから有効なセッションを引き、認証が必要なAPIで利用者を特定できるようにする。
export function findSessionUser(sessionToken: string | undefined) {
  // 発行したトークンは16進数64文字なので、空や形式違いならDBを検索する前に終了する。
  if (!sessionToken || !/^[0-9a-f]{64}$/.test(sessionToken)) {
    return undefined;
  }

  // DBに保存した値と照合できるよう、受け取ったトークンも同じ方法でハッシュ化する。
  const tokenHash = hashSessionToken(sessionToken);

  // DBに保存した有効期限と比較できるよう、現在時刻も同じUTCの文字列形式にそろえる。
  const now = new Date().toISOString();

  // 期限切れのセッションを除外し、有効なセッションに紐づくユーザー情報を取得する。
  return db.prepare(`
    SELECT users.id, users.display_name AS displayName
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
      AND sessions.expires_at > ?
  `).get(tokenHash, now);
}

export function deleteSession(sessionToken: string | undefined){
   // 空や形式違いなら、DBの削除処理へ進まず終了する。
  if (!sessionToken || !/^[0-9a-f]{64}$/.test(sessionToken)) {
    return undefined;
  } 

   // DBに保存した値と照合できるよう、受け取ったトークンも同じ方法でハッシュ化する。
  const tokenHash = hashSessionToken(sessionToken);

  // 現在のセッションを削除し、ログアウト後に同じトークンで認証できないようにする。
  return db.prepare(`
    DELETE FROM sessions
    WHERE token_hash = ?
  `).run(tokenHash);
}

// Cookieからセッショントークンを取り出し、認証とログアウトで同じ処理を使えるようにする。
export function readSessionToken(cookieHeader: string | undefined){
  const cookiePrefix = `${SESSION_COOKIE_NAME}=`;
  const sessionToken = cookieHeader
    ?.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(cookiePrefix))
    ?.slice(cookiePrefix.length);

    return sessionToken
}