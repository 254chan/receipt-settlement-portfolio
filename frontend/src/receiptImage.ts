const heicMimeType = /^image\/hei[cf](?:-sequence)?$/i;
const heicExtension = /\.hei[cf]$/i;

// 形式の手がかりを確認し、通常のJPEGやPNGの選択時にはデコーダーを読み込まないようにする。
export function mayNeedReceiptConversion(file: File) {
  return heicMimeType.test(file.type) || heicExtension.test(file.name) ||
    !file.type || file.type === 'application/octet-stream';
}

// HEIC・HEIFをブラウザーでJPEGに変換し、読取APIと履歴表示で扱える形式にそろえる。
export async function convertReceiptImage(file: File): Promise<File> {
  const { heicTo, isHeic } = await import('heic-to/csp');
  if (!await isHeic(file)) {
    // 拡張子とファイル形式がずれる場合もあるため、実際のデータを確認してから送信する。
    if (heicMimeType.test(file.type) || (heicExtension.test(file.name) && !file.type.startsWith('image/'))) {
      throw new Error('HEIC・HEIFの画像データなし');
    }
    return file;
  }

  const jpeg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.9 });
  if (jpeg.type !== 'image/jpeg' || jpeg.size === 0) {
    throw new Error('JPEG画像の生成失敗');
  }

  const name = file.name.replace(/\.[^.]+$/, '') || 'receipt';
  return new File([jpeg], `${name}.jpg`, { type: 'image/jpeg' });
}
