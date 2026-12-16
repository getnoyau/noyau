// SPDX-License-Identifier: AGPL-3.0-only
// Japanese copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "AI エージェントの​ための、セルフホスト型​ワークスペース。", accent: "セルフホスト型​ワークスペース", lead: "Claude Code、Codex など 25 以上のエンジンを、自分のマシンで。" },
    demo: "デモを試す",
    platforms: { web: "スマホ用 Web アプリ" },
    points: { engines: "手持ちのサブスクで、どのエンジンでも。", review: "別のモデルが仕上がりをチェック。", browser: "Web を使いこなすエージェント。" },
    trust: ["オープンソース", "セルフホスト", "テレメトリゼロ"],
  },
  scenes: {
    label: "Noyau をシーンごとに", play: "再生", pause: "一時停止",
    caps: {
      merge: "全員をひとつの画面に。",
      away: "離れている間も、働き続ける。",
      quota: "上限に達したら、次のアカウントへ。",
      handoff: "エージェント同士で仕事を引き継ぐ。",
      phone: "スマホからでも。",
    },
    mergeLead: "どのエージェントも、エンジン、残りクォータ、待っていることまで一か所に。デスクからでもスマホからでも返答できます。",
    states: { working: "作業中", waiting: "確認待ち", done: "完了" },
    chat: { ask: "決済に Apple Pay を追加して。", did: "完了。テスト 48 件が成功。", ship: "公開して。", shipped: "プルリクエスト作成、CI 成功。" },
    plan: ["請求書を書き出す", "テストを書く", "コードをレビュー", "プルリクエストを作成"],
    quota: { before: "テスト 14 件が成功。次へ進みます。", note: "「個人」の上限に到達。「チーム」に切り替えました。", after: "同じスレッド、同じメモリで続けます。", accounts: ["個人", "チーム"] },
    handoff: { ask: "ドキュメントを公開しました。確認してもらえますか？", reply: "どちらの例も動きました。" },
    phone: { ask: "決済テストを実行しますか？", allow: "許可", deny: "拒否", reply: "実行中です。" },
  },
};
