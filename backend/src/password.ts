import { Buffer } from "node:buffer";
import { scrypt, timingSafeEqual } from "node:crypto";

// 保存済みのソルトで入力パスワードをハッシュ化し、元のパスワードを保存せずに本人確認する。
export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const [algorithm, saltHex, hashHex, extra] = storedHash.split("$");

  // 保存形式と長さを先に検証し、不正なデータを使ったハッシュ計算や比較を防ぐ。
  if (
    algorithm !== "scrypt" ||
    saltHex?.length !== 32 ||
    hashHex?.length !== 128 ||
    extra !== undefined ||
    /[^0-9a-f]/i.test(saltHex + hashHex)
  ) {
    return false;
  }

  // DBの16進文字列をバイト列に戻し、scryptの入力と比較対象に使えるようにする。
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");

  /*
   * scryptのコールバックをPromiseに変換し、計算結果をawaitで受け取れるようにする。
   * 計算エラーはrejectで呼び出し元に伝え、照合結果と区別できるようにする。
   */
  const actual = await new Promise<Buffer>((resolve, reject) => {
    scrypt(
      Buffer.from(password, "utf8"),
      salt,
      64,
      { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 },
      (error, hash) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(hash);
      },
    );
  });

  // 照合にかかる時間から一致する部分を推測されにくくするため、比較時間が内容に依存しない関数を使う。
  return timingSafeEqual(actual, expected);
}