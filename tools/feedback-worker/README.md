# Elevator Talk フィードバック用 Worker

Elevator Talk（`works/elevator-talk/`、公開中：https://salty-en-jp.github.io/Portfolio-website/works/elevator-talk/ ）から呼ばれ、Gemini API に英文を送ってフィードバックを返す中継サーバーです。
APIキーをWebページに置かないために使います。

## セットアップ（Cloudflare の管理画面）

画面の名前は変わることがあります。

1. **Workers & Pages** → **作成** → **Worker を作成**（Hello World のひな形でよい）→ 名前を `elevator-talk-feedback` にしてデプロイ
2. **コードを編集** を開き、中身を `worker.js` の内容に置き換えて **デプロイ**
3. **設定** → **変数とシークレット** で次を追加
   - `GEMINI_API_KEY`：種類を **シークレット** にして、Google AI Studio で発行したAPIキーを貼る
   - `GEMINI_MODEL`（任意）：Google AI Studio で使えるモデル名。未設定なら `gemini-3.5-flash-lite`
4. Worker のURL（`https://elevator-talk-feedback.<アカウント名>.workers.dev`）を `works/elevator-talk/config.js` の `feedbackEndpoint` に書く

## 対話モード用に更新する（2026-11-30 版）

対話モード（試作）のために、会話の API を足しました。いつものフィードバックはそのまま使えます。

1. Cloudflare の管理画面で `elevator-talk-feedback` を開き、**コードを編集** で中身を新しい `worker.js` に置き換えて **デプロイ**（変数とシークレットはそのまま）
2. 公開中の Elevator Talk に `?dialogue` を付けて開き（`https://salty-en-jp.github.io/Portfolio-website/works/elevator-talk/?dialogue`）、「対話モード」タブで 2F まで乗ってみる
3. 相手が話しかけてきて、返事を送ると「到着しました」まで進めば成功。`works/elevator-talk/config.js` の `dialogueEnabled` を `true` にすると、`?dialogue` なしでもタブが出る

会話の API（`mode: "chat"`）は、次を受け取って、相手の返事と、学習者の発言の判定を返します。

- 受け取る：`action`（open／reply／close）、`role`（相手の役のキー。中身はサーバー側で決めている）、`floor`、`dest`、`history`（直近12件まで、1件300文字まで）、`facilities`（近くの階の施設。8件まで、ID は `f数字` だけ）
- 返す：`reply`（相手のことば）、`judge`（`relevant`：相手の話に応じた返事か、`expressions`：本人が実際に書いた言い回しだけ、`facility_id`：受け取った施設の ID だけ、`asked_about_facility`）

1回の乗車で AI を呼ぶ回数は、行き先までの階数＋1回（相手から話しかけるとき）です。Google AI Studio の無料枠の残りに気をつけてください。

## 守り

- `https://salty-en-jp.github.io` 以外のページからの呼び出しは拒否する
- 1回に送れる文章は1200文字まで
- 返ってきた内容は件数と長さを切り詰めてから返す

使われすぎを防ぐため、Google AI Studio 側でも利用状況を時々確認してください。
必要なら Cloudflare の管理画面で、この Worker への回数制限（レート制限）ルールを追加します。
