import express from 'express';
import { db } from './db.ts';
import { settlementRouter } from './settlementRoutes.ts'
import { authRouter } from './authRoutes.ts'
import { claimRoutes } from './claimRoutes.ts'
import { receiptRoutes } from './receiptRoutes.ts'

const app = express();

// JSONで送られたログイン情報や請求内容を各ルートで req.body から読めるようにする。
app.use(express.json());

// 精算APIへのリクエストを専用Routerへ渡し、server.tsから精算処理を分離する。
app.use('/api/settlements',settlementRouter);
app.use('/api',authRouter);
app.use('/api',claimRoutes);
app.use('/api/receipts',receiptRoutes);

// SQLiteで簡単なSQLを実行し、APIとデータベースの両方が動いているか確認する。
app.get('/api/health', (_req, res) => {
  const database = db.prepare('SELECT 1 AS ok').get();

  res.json({ status: 'ok', database });
});

// ルートの登録を終えたら、ViteからのAPIリクエストを受け付ける。
app.listen(3000, '127.0.0.1');
