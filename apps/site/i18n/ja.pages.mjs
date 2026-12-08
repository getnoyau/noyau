// SPDX-License-Identifier: AGPL-3.0-only
// Japanese copy of the plugins and contact pages, translated from their English blocks.
export default {
  plugins: {
    nav: "プラグイン",
    title: "プラグイン · Noyau",
    description: "署名付きコミュニティプラグインで Noyau を拡張。Ed25519 で検証されたカタログ、固定された Git コミット、明示的な権限、オープンな TypeScript/JS SDK。",
    eyebrow: "プラグインエコシステム",
    h1: "署名付きコミュニティプラグインで Noyau を拡張。",
    lead: "カスタムパネル、プロジェクトタブ、エージェントツール、ワークフローフック、外部連携を追加できます。すべて Ed25519 署名と明示的な権限で、インストール前に検証されます。",
    ctaPrimary: "プラグインを作る",
    ctaSecondary: "GitHub でレジストリを見る",
    trustTitle: "セキュリティを最優先に設計",
    trust: [
      ["Ed25519 署名付きインデックス", "Noyau はプラグインを提示する前に、組み込みの公開鍵で index.json.sig を検証します。"],
      ["固定された不変のコミット", "各バージョンは 40 文字のコミットハッシュを指し、動くブランチを指すことはありません。"],
      ["明示的な権限", "ノート、ファイル、ネットワークホスト、ツールは noyau-plugin.json で宣言され、インストール前に表示されます。"],
      ["ソースのみで監査可能", "中身の見えないバイナリや minify されたコードはありません。すべてのファイルが CI でチェックされた、読めるソースコードです。"],
    ],
    catalogTitle: "プラグインで追加できるもの",
    catalogLead: "管理画面の「プラグイン › インストール › Noyau カタログ」から、または任意の Git リポジトリから直接インストールできます。",
    buildTitle: "3 ステップでプラグインを公開",
    buildLead: "公式サンプルから始め、ローカルで検証し、署名付きカタログにプルリクエストを送ります。",
    steps: [
      [
        "ひな形を作って検証",
        "examples/plugins/hello から始め、noyau-plugin.json で権限を宣言して npx noyau-plugin validate を実行します。",
      ],
      ["Noyau で実際にテスト", "管理画面の「プラグイン › インストール › Git」から Git リポジトリを直接インストールし、自分のマシンでテストします。"],
      [
        "署名付きカタログに公開",
        "40 文字のコミットハッシュを固定して、getnoyau/noyau-plugins に PR を送ります。CI がインデックスを自動で検証・署名します。",
      ],
    ],
    cmd: "npx noyau-plugin validate",
  },
  contact: {
    title: "お問い合わせ · Noyau",
    description: "Enterprise ライセンス、OIDC SSO の導入、サポート契約、ホワイトラベル、Noyau Connect のウェイトリストについて、Noyau チームにお問い合わせください。",
    eyebrow: "お問い合わせ",
    h1: "Noyau チームに相談する",
    lead: "Enterprise ライセンス、OIDC SSO とサンドボックスを備えたチーム導入、SLA サポート、Noyau Connect のウェイトリスト。チームが直接お返事します。",
    whyTitle: "Noyau Enterprise が選ばれる理由",
    why: [
      ["標準の OIDC SSO とパスキー", "Authentik、Keycloak、Okta、Microsoft Entra ID、Google Workspace にすぐ接続できます。"],
      ["Linux bwrap サンドボックスと監査ログ", "自社の Linux サーバー上でメンバーごとにエージェントを隔離し、改ざんできない管理監査ログを残せます。"],
      [
        "クラウドロックインなし、シート課金の上乗せなし",
        "自社インフラでセルフホストし、手持ちの Claude、Codex、Gemini、またはローカルの Ollama モデルを使えます。",
      ],
      ["商用ライセンスと SLA サポート", "AGPL のネットワーク条項を解除し、ホワイトラベル対応とエンジニアによる直接サポートを受けられます。"],
    ],
    form: {
      topic: "お問い合わせ内容",
      topics: [
        ["enterprise", "Enterprise（ライセンス、SSO、サポート、ホワイトラベル）"],
        ["waitlist", "Noyau Connect のウェイトリスト"],
        ["support", "技術的な質問・導入"],
        ["other", "その他のお問い合わせ"],
      ],
      name: "氏名",
      email: "勤務先のメールアドレス",
      company: "会社名・団体名",
      teamSize: "チームの人数",
      teamSizes: ["1–5", "6–20", "21–100", "100+"],
      message: "ご用件",
      placeholder: "チームの状況、利用中の ID プロバイダー（Okta、Entra、Keycloak…）、導入の目的などをお書きください。",
      submit: "送信する",
      sending: "送信中…",
      success: "メッセージを受け付けました。追ってメールでご連絡します。",
    },
  },
};
