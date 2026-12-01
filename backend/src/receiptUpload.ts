import multer from 'multer';

// レシート画像をメモリで受け取り、大きすぎる画像の読み込みを途中で止める。
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10_000_001 },
});