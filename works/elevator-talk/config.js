// AIフィードバック用の中継サーバー（Cloudflare Workers）のURL。
// 空のままだと、フィードバックボタンは押せない状態になります。
window.ELEVATOR_TALK_CONFIG = {
  feedbackEndpoint: "https://elevator-talk-feedback.8810shiota.workers.dev/",
  // 対話モード（試作）を表示するか。中継サーバーを会話対応版に更新してから true にする。
  // false のままでも、URL の最後に ?dialogue を付けると表示される（公開前の確認用）。
  dialogueEnabled: false
};
