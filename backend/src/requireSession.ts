import type { RequestHandler } from 'express';
import { readSessionToken, findSessionUser } from './session.ts';

// Cookieからログイン中のユーザーを確認し、認証が必要なルートで同じ処理を使えるようにする。
export const requireSession: RequestHandler = (req, res, next) => {
  // ログイン状態に応じた応答が再利用されないよう、キャッシュへの保存を止める。
  res.set('Cache-Control', 'no-store');

  // Cookieが複数届くことがあるため、セッション用の名前で絞り込んで値を取り出す。
  const sessionToken = readSessionToken(req.get('Cookie'));

  // Cookieがあっても期限切れの場合があるため、DBで有効なセッションか確認する。
  const user = findSessionUser(sessionToken);

  // ユーザーIDを確認できなければ、請求の取得へ進ませないよう401を返す。
  if (!user || typeof user.id !== 'number') {
    res.status(401).json({ authenticated: false });
    return;
  }

  // 後続のルートが確認済みのユーザーIDを使えるよう、情報を渡して次の処理へ進む。
  res.locals.user = user;
  next();
};