import { randomUUID } from 'node:crypto';
import { 
  PutObjectCommand, 
  S3Client, 
  DeleteObjectCommand,
  GetObjectCommand } from '@aws-sdk/client-s3';

// S3クライアントを作成し、請求の登録ごとに同じクライアントを使う。
const s3 = new S3Client({});

export async function saveReceiptImage(file: Express.Multer.File): Promise<string> {
  // 環境変数から保存先を読み取り、設定がなければアップロード前に止める。
  const bucket = process.env.RECEIPT_BUCKET_NAME;
  if (!bucket) {
    throw new Error('レシート画像の保存先バケットが未設定');
  }

  // 同じファイル名の画像を複数登録しても上書きしないよう、一意のキーを作る。
  const receiptImageKey = `receipts/${randomUUID()}`;

  // 画像データをS3へ送り、保存に成功してからDBに記録するキーを返す。
  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: receiptImageKey,
    Body: file.buffer,
    ContentType: file.mimetype,
  }));

  return receiptImageKey;
}

export async function deleteReceiptImage(receiptImageKey: string): Promise<void> {
  // 環境変数から対象バケットを読み取り、設定がなければ削除前に止める。
  const bucket = process.env.RECEIPT_BUCKET_NAME;
  if (!bucket) {
    throw new Error('レシート画像の保存先バケットが未設定');
  }

  // 指定されたキーの画像を削除し、請求にひも付かなかった画像がS3に残るのを防ぐ。
  await s3.send(new DeleteObjectCommand({
    Bucket: bucket,
    Key: receiptImageKey,
  }));
}

export async function getReceiptImage(receiptImageKey: string){
  // 環境変数から対象バケットを読み取り、設定がなければ取得前に止める。
  const bucket = process.env.RECEIPT_BUCKET_NAME;
  if (!bucket) {
    throw new Error('レシート画像の保存先バケットが未設定');
  }

  // 指定されたキーの画像を取得
  const response = await s3.send(new GetObjectCommand({
    Bucket: bucket,
    Key: receiptImageKey,
  }));

    if (!response.Body){
    throw new Error('レシート画像の本体が欠落')
  } 
    const bytes = await response.Body.transformToByteArray()
    return {
  bytes,
  contentType: response.ContentType,
};
}