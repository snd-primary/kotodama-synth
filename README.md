# 言霊 KOTODAMA SYNTH

ことばで音色をつくるシンセサイザー。「霧の朝の汽笛」「もっと暗く」のように書くと、LLM がシンセのパラメータを決め、ノブがその値まで動いて音が変わる。

**ことばの解釈は LLM に任せ、値が正しいかどうかはコードで保証する。** これがこのアプリの設計の中心。

## 構成

- [Void](https://void.cloud)（Vite + Hono → Cloudflare Workers）＋ Solid
- `void/ai`：Workers AI の `@cf/meta/llama-3.3-70b-instruct-fp8-fast` を JSON Schema モードで呼ぶ
- `void/db`（D1）：共有用のパッチ保存
- `void/kv`：IP ごとのレート制限
- 音は全部ブラウザの Web Audio（サーバーはパラメータの JSON を返すだけ）

```
ことば ──▶ /api/tune ──▶ Workers AI（JSON Schema 強制）
                │
                ▼
     parseModelOutput  読めなければ 1 回だけ再試行
                │
                ▼
       sanitizePatch   範囲外→端に寄せる／型ゆれ→直す／不明→元に戻す／無音→戻す
                │      （直した内容は UI に「LLM の出力を n 件補正」として見せる）
                ▼
   ブラウザ：ノブが新しい値へ動き、それを追って Web Audio の音が変わる
```

## LLM を信用しない箇所

| 箇所 | 対策 |
| --- | --- |
| パラメータの範囲 | `src/patch.ts` の `SPEC` が唯一の定義。JSON Schema、補正、プロンプトの説明、UI のノブはすべてここから作る |
| 危ない値 | delay の feedback は 0.85 まで（発振防止）、出力段にリミッター、全音源が 0 なら osc1 を戻す |
| 壊れた応答 | コードフェンス付き・包み忘れにも対応。読めないときだけエラー内容を添えて 1 回再試行 |
| コメント文字列 | 制御文字を除去し、長さを切る。表示はテキストノードのみ |
| クライアントが送るパッチ | API の入力も保存時も読み出し時も `sanitizePatch` を通す |
| 利用枠 | IP ごとに 8 回/分・80 回/日（KV。結果整合なので目安）。Workers AI の上限は 429 で返す |

## 開発

Node.js 24.22 以上が必要。

```sh
npm install
npx void cloudflare login   # Workers AI はローカルにシミュレーターがないので、開発中もアカウントが必要
npm run dev
npm test                    # 補正・解析・再試行・レート制限・補間のテスト
npm run typecheck
```

## デプロイ

```sh
npx void deploy --platform cloudflare
```

D1・KV・Workers AI のバインディングはコードの import から推論され、デプロイ時に作られる。

## 操作

- 指示欄に書いて「鳴らす」。例のチップでも OK
- 朱色のノブ＝直前の指示で LLM が動かしたもの。手で触ると朱色が消える
- ノブはドラッグ（Shift で微調整）、矢印キー、ダブルクリックで初期値
- PC キーボード：A〜; で演奏、W E T Y U O P が黒鍵、Z / X でオクターブ
- 履歴をクリックするとその音に戻る。「この音を共有」で URL を発行
