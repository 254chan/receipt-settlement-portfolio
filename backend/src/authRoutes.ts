import { Router } from 'express'
import { requireSession } from './requireSession.ts'
import { verifyPassword } from './password.ts'
import { 
    findPairByUserId,
    findPartnerByPairId,
    findUserByLoginId 
} from './db.ts'
import { 
    readSessionToken,
    deleteSession,
    SESSION_COOKIE_NAME,
    createSession,
} from './session.ts'

// 認証関連APIをまとめて登録し、server.tsから認証処理を分離するため
export const authRouter = Router();

// IDとパスワードを照合し、本人と確認できた場合に後続のリクエストで使うセッションを発行する。
authRouter.post('/login', async (req, res, next) => {
  try {
    const { loginId, password } = req.body ?? {};

    // 空欄や想定外の型を先に弾き、無効な入力でDB検索やパスワード照合に進むのを防ぐ。
    if (
      typeof loginId !== 'string' ||
      typeof password !== 'string' ||
      loginId.trim() === '' ||
      password === ''
    ) {
      res.status(400).json({ message: 'ログインIDとパスワードを入力してください' });
      return;
    }

    // 保存済みハッシュがある場合に、入力されたパスワードがそのユーザーのものか照合する。
    const user = findUserByLoginId(loginId.trim());
    const storedHash = user?.password_hash;
    const isValid =
      typeof storedHash === 'string' &&
      await verifyPassword(password, storedHash);

    // 照合に成功し、セッションに紐付けるユーザーIDが取得できた場合だけ発行に進む。
    if (!isValid || typeof user?.id !== 'number') {
      res.status(401).json({ message: 'ログインIDまたはパスワードが正しくありません' });
      return;
    }

    const { sessionToken, expiresAt } = createSession(user.id);

    // トークンをCookieで渡し、ブラウザが次回以降のAPIリクエストで送れるようにする。
    // JavaScriptからの読み取りや送信先を制限し、Cookieの期限をDBの有効期限とそろえる。
    res.cookie(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/api',
      expires: expiresAt,
    });

    res.status(200).json({ credentialsValid: true });
  } catch (error) {
    // DBなどの予期しないエラーは、Expressのエラー処理に渡す。
    next(error);
  }
});

// ブラウザを再読み込みしたときなどに、Cookieからログイン状態を確認できるようにする。
authRouter.get('/session', requireSession, (_req, res, next) => {
  try {
    const user = res.locals.user;

    // ログインした本人のペアから相手の表示名を取得し、登録画面で請求先を確認できるようにする。
    const pair = findPairByUserId(user.id);
    const partner = typeof pair?.pair_id === 'number'
      ? findPartnerByPairId(pair.pair_id, user.id)
      : undefined;
    const partnerDisplayName = typeof partner?.display_name === 'string'
      ? partner.display_name
      : null;
    res.status(200).json({ authenticated: true, user, partnerDisplayName });
  } catch (error) {
    // セッション検索中の予期しないエラーは、Expressのエラー処理に渡す。
    next(error);
  }
});

authRouter.post('/logout' , (req, res, next) => {
  try{
    // ログイン状態に応じた応答が再利用されないよう、キャッシュへの保存を止める。
    res.set('Cache-Control', 'no-store');

    // Cookieが複数届くことがあるため、セッション用の名前で絞り込んで値を取り出す。
    const sessionToken = readSessionToken(req.get('Cookie'));
    
    // DBのセッションを削除し、ログアウト後に同じトークンで認証できないようにする。
    deleteSession(sessionToken);

    // ブラウザに残ったトークンを削除し、以降の通信で送信されないようにする。
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/api',
    });

    res.status(204).end();

  }catch (error){
    next(error);
  }
});