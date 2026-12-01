import { Router } from 'express'
import { requireSession } from './requireSession.ts'
import OpenAI from 'openai';
import { upload } from './receiptUpload.ts'

export const receiptRoutes = Router();

// AIへのプロンプト
const receiptReadPrompt = `レシート画像から、店舗名、購入日、商品名と商品ごとの金額、印字された最終税込合計を読み取ってください。

                          【返す項目】
                          - storeName は店舗名、purchaseDate は購入日、totalAmount は印字された最終税込合計です。
                          - 購入日は YYYY-MM-DD 形式、金額は円単位の整数で返してください。
                          - 店舗名・購入日・最終税込合計のうち、読み取れない項目は null にしてください。
                          - totalAmount には印字された金額を入れてください。明細から計算した金額で置き換えないでください。
                          - items には、商品名とその行の金額を両方読み取れた商品だけを、レシートの上から順に入れてください。
                          - 各商品は name と amount を返してください。小計、合計、税額、値引き、支払方法の行は商品に含めないでください。

                          【商品金額の決め方】
                          1. 商品行に税込額が印字されている場合は、その金額を使ってください。
                          2. 商品行が税抜表示の場合は、税率の記載や軽減税率マークを使って、商品を税率ごとに分けてください。税率が確認できない商品は推測で分類しないでください。
                          3. 税率ごとに、商品行の税抜額を合計し、レシートに印字された税抜小計と一致するか確認してください。一致した場合は、同じ税率の印字税額を以下の方法で配分してください。
                            - 各商品の税抜額に税率を掛け、1円未満を切り捨てた額を仮の税額としてください。
                            - 印字税額から仮の税額の合計を引いて、配分する残りの金額を求めてください。
                            - 残りがある場合は、切り捨てた小数部分が大きい商品から順に、1商品につき最大1円を足してください。小数部分が同じなら、レシートの上にある商品を優先してください。
                            - 各商品の税抜額に、配分した税額を足した金額を、その商品の税込額としてください。
                          4. 配分後、税率ごとの税額が印字税額と一致し、全商品の税込額の合計が印字された最終税込合計と一致することを確認してください。両方一致した場合だけ、税抜表示だった商品の amount に計算した税込額を入れてください。
                          5. 明細・税率・税抜小計・税額・最終税込合計を確認できない場合や、照合結果が一致しない場合は、税抜表示だった商品も行に印字された金額のまま返してください。レシート全体の値引きを商品に配分したり、合計を合わせるために商品金額を調整したりしないでください。`

// レシート画像から店舗名や明細を抽出し、確認・修正できる入力値としてフォームに返す。
receiptRoutes.post(
  '/read',
  requireSession,
  upload.single('receipt'),
  async (req, res, next) => {
    if (!req.file) {
      res.status(400).json({ message: 'ファイルが添付されていません' });
      return;
    } else {
      console.log(req.file?.originalname);

      // 画像のバイト列をMIMEタイプ付きのデータURLに変換し、画像入力として送れるようにする。
      const imageBase64 = req.file.buffer.toString('base64');
      const imageDataUrl = `data:${req.file.mimetype};base64,${imageBase64}`;

      try {
        // 読み取り指示と画像を一緒に送り、請求入力に使う項目を抽出する。
        const openai = new OpenAI();
        const result = await openai.responses.create({
          model: 'gpt-6.1-terra',
          // 読み取り結果の項目と型を固定し、請求フォームから値を取り出せるようにする。
          text: {
            format: {
              type: 'json_schema',
              name: 'receipt',
              strict: true,
              schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  storeName: { type: ['string', 'null'] },
                  purchaseDate: { type: ['string', 'null'] },
                  totalAmount: { type: ['integer', 'null'] },
                  items: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        name: { type: 'string' },
                        amount: { type: 'integer' },
                      },
                      required: ['name', 'amount'],
                    },
                  },
                },
                required: ['storeName', 'purchaseDate', 'totalAmount', 'items'],
              },
            },
          },
          input: [
            {
              role: 'user',
              content: [
                {
                  type: 'input_text',
                  text: receiptReadPrompt,
                },
                { type: 'input_image', image_url: imageDataUrl, detail: 'high' },
              ],
            },
          ],
        });

        // 解析が完了した結果だけを、フォームが使えるJSONとして返す。
        if (result.status !== 'completed' || !result.output_text) {
          res.status(502).json({ message: 'レシートの読み取り失敗' });
          return;
        }

        const receipt = JSON.parse(result.output_text);
        res.status(200).json(receipt);
      } catch (error) {
        next(error);
      }
    }
  },
);