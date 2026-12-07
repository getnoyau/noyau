// SPDX-License-Identifier: AGPL-3.0-only
// Japanese SEO/GEO copy of getnoyau.com, translated from the en block of seo-pages.mjs.
export default {
  navCompare: "比較",
  navUsecases: "活用例",
  sourcesTitle: "確認済みの情報源（2026年11月）",
  faqTitle: "よくある質問",
  homeCitable: "Noyau は、AI コーディングエージェントのための無料・オープンソース（AGPL-3.0）のセルフホスト型コマンドセンターです。Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Grok Build、Pi、ACP エージェントをあなたのマシン上の tmux で実行し、各エージェントにエンジンをまたいで引き継がれる永続メモリを 1 つずつ持たせ、デスクトップやスマートフォンからすべてのエージェントを見守り、指示できます。",
  compareHub: {
    title: "Noyau と Open WebUI・T3 Code・Timon・LibreChat・Paseo・Orca・Claude Code・Cursor Cloud Agents の比較",
    description: "Noyau を Open WebUI、T3 Code、Timon、LibreChat、Paseo、Orca、Claude Code、Cursor Cloud Agents と公平に比較。アーキテクチャ、エージェント CLI、エンジン横断メモリ、マルチユーザー OIDC SSO、サンドボックス、ライセンスをファクトチェック済みの情報で解説します。",
    eyebrow: "比較",
    h1: "Noyau と代替ツールの比較。",
    lead: "セルフホスト型ツールは、それぞれ解決する課題が異なります。以下は、2026年11月時点の各プロジェクトの公開ドキュメントに基づく、検証可能な比較です。",
    citable: "API や Ollama を使った Web チャットなら Open WebUI か LibreChat を、コーディングに特化したアプリなら T3 Code か Paseo を、1 人の開発者向けのエージェントワークステーションなら Timon を選びましょう。Noyau が向いているのは、互いにやり取りし、スケジュールされたミッションを実行し、エンジンをまたいで 1 つのメモリを保持する永続的な tmux エージェント、チームメンバーごとの Linux サンドボックス、そして共有のセルフホスト型ワークスペース（ノート、Kanban タスク、共有ファイル、/v1 ゲートウェイ）が欲しい場合です。",
    cardsTitle: "詳細な比較",
    cards: [
      {
        key: "open-webui",
        title: "Noyau vs Open WebUI",
        summary: "エージェント CLI のコックピットと、Open Terminal を備えた成熟したセルフホスト型モデルチャット基盤。",
      },
      {
        key: "t3-code",
        title: "Noyau vs T3 Code",
        summary: "エンジン横断メモリと bwrap サンドボックスを備えたマルチユーザーサーバーと、MIT ライセンスのコーディング特化アプリ。",
      },
      {
        key: "timon",
        title: "Noyau vs Timon",
        summary: "無料のマルチユーザー、SSO、メンバーごとのサンドボックスと、チーム向けに Pro プランを用意した完成度の高いシングルユーザー用ワークステーション。",
      },
      {
        key: "librechat",
        title: "Noyau vs LibreChat",
        summary: "tmux でのターミナル型コーディングエージェントのオーケストレーションと、API ファーストのマルチプロバイダー対応チャット画面。",
      },
      {
        key: "paseo",
        title: "Noyau vs Paseo",
        summary: "マルチユーザーサンドボックスとエンジン横断メモリ、対する暗号化リレーとプラグインレジストリ。",
      },
      {
        key: "orca",
        title: "Noyau vs Orca",
        summary: "エンジン横断メモリとマルチユーザーサーバーを備えた落ち着いたワークスペースと、情報密度の高い worktree IDE。",
      },
      {
        key: "claude-code",
        title: "Noyau vs Claude Code 単体",
        summary: "セルフホスト型のマルチエンジン対応ワークスペースと、Anthropic の Remote Control および Claude アプリを使う Claude Code。",
      },
      {
        key: "cursor-cloud-agents",
        title: "Noyau vs Cursor Cloud Agents",
        summary: "自分のサブスクリプションを使って自分のマシンで動くエージェントと、従量課金のベンダー管理クラウド VM（現 Grok Build）。",
      },
      {
        key: "coding-agents",
        title: "Claude Code vs Codex vs OpenCode vs Copilot vs Kiro",
        summary: "Noyau 上で各コーディングエージェント CLI が使える機能：アカウント、リアルタイムのクォータ、上限時の切り替え、メモリの引き継ぎ、再開。",
      },
    ],
    faq: [
      [
        "コーディングエージェント CLI 向けの Open WebUI に代わるオープンソースツールはありますか？",
        "Noyau は、モデルのチャット API ではなく、コーディングエージェント CLI（Claude Code、Codex、Gemini CLI、OpenCode）専用に作られた AGPL-3.0 のオープンソース型コマンドセンターです。汎用的なモデルチャットや RAG では Open WebUI のほうが強力ですが、Noyau は tmux のエージェントセッション、共有メモリ、git worktree、スマートフォンからの操作に重点を置いています。",
      ],
      [
        "Noyau は Claude Code、Codex、Gemini CLI の代わりになりますか？",
        "いいえ。Noyau は、あなたのマシンにすでにインストールされている公式 CLI を、既存のサブスクリプションや API キーで起動・監視し、各 tmux セッションを読みやすいスレッドとして表示します。実際のターミナルにもリアルタイムでアクセスできます。",
      ],
      [
        "エージェント CLI を動かすツールなのに、なぜ Noyau にはモデルゲートウェイがあるのですか？",
        "Noyau の /v1 ゲートウェイを使うと、他のローカルツール（OpenCode、Continue、Cline、Aider やスクリプト）から、ユーザーごとの ny_ キーとレート・トークン上限付きで、Ollama、vLLM、LiteLLM、LM Studio のモデルを共有できます。",
      ],
    ],
  },
  comparisons: {
    "open-webui": {
      title: "Noyau vs Open WebUI · 公平な比較",
      description: "Noyau と Open WebUI を検証可能な事実で比較。エージェント CLI とモデルチャット、Open Terminal、マルチユーザーのサンドボックス、クォータのプール、モデルゲートウェイ、ライセンスの違いを解説します。",
      eyebrow: "Noyau vs Open WebUI",
      h1: "Noyau vs Open WebUI",
      lead: "Open WebUI は、Ollama や OpenAI 互換モデル向けのセルフホスト型 Web チャットの定番です。Noyau は、ターミナル型コーディングエージェント CLI 専用に作られたセルフホスト型コマンドセンターです。",
      citable: "要約：Open WebUI は、ローカルおよびクラウドのモデル API とのチャット、RAG、コミュニティ製の Tools/Functions に優れています。Noyau は、ターミナル型コーディングエージェント（Claude Code、Codex、Gemini CLI、OpenCode）を tmux で実行することに優れており、クォータ到達時のアカウント自動切り替え、エンジン横断の共有メモリ、git worktree、メンバーごとの無料の Linux bwrap サンドボックスを備えています。",
      head: ["機能", "Noyau", "Open WebUI"],
      rows: [
        ["主な用途", "tmux で動く AI コーディングエージェント CLI のコマンドセンター", "RAG、Tools、Open Terminal を備えたセルフホスト型 AI チャット基盤"],
        [
          "対応するコーディング CLI",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Pi、ACP、カスタムコマンド",
          "Open Terminal 経由の Codex、Claude Code、Pi、ACP エージェント",
        ],
        ["クォータのアカウントプール", "クォータ上限で別のアカウントまたはエンジンへ自動切り替え", "記載なし"],
        ["エンジン横断メモリ", "エージェントごとの永続メモリを Noyau に保存し、切り替え後に読み戻す", "チャットスレッド内でのモデル切り替え"],
        [
          "マルチユーザーとサンドボックス",
          "ロール、監査ログ、メンバーごとの Linux bwrap サンドボックスを標準搭載（AGPL-3.0）",
          "RBAC ロール。単一コンテナのマルチユーザー Open Terminal は無料、ユーザーごとに分離したコンテナ（Terminals）には Enterprise ライセンスが必要",
        ],
        [
          "Git とワークスペース",
          "エージェントごとの git worktree、差分、PR の下書き、ノート、タスク、リアルタイムのサービスマップ",
          "チャット、ナレッジベース、ワークスペースのプロンプト、Tools が中心",
        ],
        [
          "モデルゲートウェイ（/v1）",
          "あり（OpenAI と Anthropic 形式、ユーザーごとの ny_ キーと上限）",
          "あり（Ollama と OpenAI 互換のプロキシ/パイプライン）",
        ],
        ["ライセンス", "AGPL-3.0（商用ライセンスも選択可）", "Open WebUI License（ブランディング条項付きの BSD-3）"],
      ],
      noyauWinsTitle: "Noyau を選ぶべきケース",
      noyauWins: [
        "Claude Code、Codex、Gemini CLI のサブスクリプションをすでに契約していて、デスクトップやスマートフォンから操作したい。",
        "1 つのアカウントが 5 時間または 7 日間のクォータ枠に達しても、エージェントに作業を続けさせたい。",
        "Enterprise ライセンスなしで、チームメンバーごとに分離された Linux bwrap サンドボックスが必要。",
      ],
      otherWinsTitle: "Open WebUI が優れているケース",
      otherWins: [
        "Ollama や API のモデルを、ドキュメント RAG や画像生成を備えた ChatGPT 風の充実した画面で主に使いたい。",
        "コミュニティ製の Tools、Functions、Pipelines からなる大規模で成熟したエコシステムを使いたい。",
        "AGPL-3.0 よりも、BSD-3 系の寛容なライセンス（ブランディング条項付き）を好む。",
      ],
      faq: [
        [
          "ローカルの Ollama モデル用に Open WebUI の代わりとして Noyau を使えますか？",
          "コーディングエージェントや、Noyau の /v1 ゲートウェイと OpenCode を介したローカル API の利用であれば可能です。ただし、日常的なモデルとのチャットについては、Open WebUI のほうが汎用チャット、RAG、プロンプトライブラリの UI が充実しています。",
        ],
        [
          "Open WebUI の Open Terminal と Noyau はどう違いますか？",
          "Open Terminal は Open WebUI の中にエージェント CLI を追加する機能です（単一コンテナのワークスペースは無料、Terminals によるユーザーごとの分離コンテナは Enterprise ライセンスが必要）。Noyau はエージェント CLI そのものを中核に据え、tmux による永続化、構造化された会話カード、複数アカウント・複数エンジンの切り替え、エンジン横断の共有メモリ、AGPL-3.0 の bwrap サンドボックスを提供します。",
        ],
      ],
      sources: [
        ["Open WebUI GitHub", "https://github.com/open-webui/open-webui"],
        ["Open WebUI License", "https://github.com/open-webui/open-webui/blob/main/LICENSE"],
        ["Open Terminal Agents", "https://docs.openwebui.com/features/open-terminal/agents"],
        ["Terminals Multi-User", "https://docs.openwebui.com/features/open-terminal/advanced/multi-user"],
        ["Noyau を選ぶ理由", "/docs/why-noyau/"],
      ],
    },
    "t3-code": {
      title: "Noyau vs T3 Code · 公平な比較",
      description: "Noyau と T3 Code を比較。MIT と AGPL-3.0、エンジン横断メモリによる引き継ぎ、マルチユーザーの bwrap サンドボックス、ノート/タスク、モバイルアプリの違いを解説します。",
      eyebrow: "Noyau vs T3 Code",
      h1: "Noyau vs T3 Code",
      lead: "Noyau と T3 Code は、どちらも AI コーディングエージェントを 1 つのワークスペースにまとめるツールです。T3 Code は高速で無駄のないコーディング体験に特化しています。Noyau は、永続メモリ、プロジェクトのナレッジ、インフラ監視、マルチユーザー管理でエージェントのワークスペースを拡張します。自分の働き方に合うツールを選んでください。",
      citable: "要約：T3 Code（MIT）は、Git worktree、差分、エンジン間の委任、T3 Connect によるリモートアクセスを備えた、高速で無駄のないコーディングアプリです。Noyau（AGPL-3.0）はセルフホスト型のエージェントワークスペースで、永続的な tmux エージェント、スケジュールされたミッション、エージェント間メッセージ、エンジン間で共有されるメモリ、マルチユーザーの Linux サンドボックス、ノートとタスク、/v1 モデルゲートウェイを備えています。",
      head: ["機能", "Noyau", "T3 Code"],
      rows: [
        [
          "アーキテクチャ",
          "セルフホスト型サーバー（永続的な tmux セッション、systemd または Docker）と Web アプリ/PWA、Electron 製デスクトップアプリ。iPhone と Android のストアアプリは審査待ち",
          "ローカルまたはリモートのサーバーに接続するデスクトップアプリ（macOS、Windows、Linux）、Web アプリ、公開済みの iOS/Android アプリ",
        ],
        [
          "エージェント CLI",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Grok Build、Pi、ACP エージェント、カスタムコマンド",
          "Claude Code、Codex、OpenCode、Grok Build、Antigravity、Kiro、Pi、Muse Code、fx、任意の ACP エージェント",
        ],
        [
          "エージェントのオーケストレーション",
          "クォータに合わせて夜間に進めるプラン、スケジュールされたミッションと cron、エージェント間メッセージ、別のモデルによるレビュー、進捗ボード",
          "エンジン間の委任ができるコーディングスレッド。スケジュールされたタスク。Labs でのワークフロー（再起動後の再開、スケジュール、webhook、承認）",
        ],
        [
          "エンジンの引き継ぎとメモリ",
          "エージェントごとの永続メモリを Noyau に保存し、エンジン切り替え後に読み戻す",
          "プロバイダー間で持ち運べる、容量を抑えた履歴の引き継ぎ",
        ],
        [
          "エンジンごとの複数アカウント",
          "エンジンごとに複数アカウント、リアルタイムのクォータ、上限到達時の自動切り替え",
          "仕事用と個人用のアカウント。自動切り替えは意図的に非搭載",
        ],
        [
          "内蔵ブラウザ",
          "ミッションごとのブラウザ。操作を引き継ぎ、注釈を付け、録画できる",
          "スレッドの横に表示するプレビューブラウザ。注釈と録画に対応",
        ],
        [
          "マルチユーザーとサンドボックス",
          "マルチユーザーアカウント、ロール、パスキー、監査ログ。Linux では bwrap + Landlock サンドボックス",
          "マシンごとの管理ポリシーとゲストリンク",
        ],
        [
          "ワークスペースと運用",
          "ノート（Obsidian/Notion からインポート）、Kanban タスク、共有ファイル、マシンとサービスのリアルタイムマップ",
          "コーディングセッション、Git worktree、差分に特化",
        ],
        ["AI と音声による操作", "Ctrl+K の AI コマンドバーと音声入力", "音声入力"],
        [
          "モデルゲートウェイとローカルモデル",
          "ユーザーごとの ny_ キーと日次上限付きの OpenAI & Anthropic /v1 ゲートウェイ。Ollama とローカルモデル",
          "ローカルモデルなし。外部エージェント向けの MCP アクセス",
        ],
        ["利用データ", "テレメトリなし", "基本的な利用イベントがデフォルトで有効。DO_NOT_TRACK=1 で無効化"],
        ["ライセンス", "AGPL-3.0（商用ライセンスも選択可）", "MIT"],
      ],
      noyauWinsTitle: "Noyau を選ぶべきケース",
      noyauWins: [
        "自分のマシン上で動き続け、互いに協力し、スケジュールされたミッションを実行し、エンジンを変えてもメモリを保持するエージェントが欲しい。",
        "Linux サンドボックス、監査ログ、ノート、Kanban タスク、共有ファイル、/v1 ゲートウェイを備えた、チーム用のセルフホスト型ワークスペースを 1 つにまとめたい。",
        "エンジン間で共有される 1 つのメモリを使いながら、デスクトップやスマートフォンからエージェントを操作したい。",
        "すでに T3 Code や Timon を使っている。Noyau はその設定をインポートできる（インポートガイドを参照）。",
      ],
      otherWinsTitle: "T3 Code が優れているケース",
      otherWins: [
        "寛容な MIT ライセンスと、コーディング専用のインターフェースを好む。",
        "T3 Connect によるリモートアクセス（3 ホストまで無料）、すぐにインストールできるデスクトップ版バイナリ、公開済みの iOS/Android ストアアプリが欲しい。",
        "追加のワークスペース機能なしで、高速で無駄のないコーディング体験が欲しい。",
      ],
      faq: [
        [
          "Noyau では複数のアカウントやエンジンをどう管理しますか？",
          "エンジン（Claude や Codex など）ごとに複数のアカウントを接続でき、プロファイルごとに、エージェントが次のアカウントへ切り替えるか、共有メモリを読み戻しながら別のエンジンへ移るかを選べます。",
        ],
        [
          "Noyau は T3 Code のように git worktree やエージェントへの委任に対応していますか？",
          "はい。Noyau の各エージェントは、専用ブランチ上の分離された git worktree で作業でき、エージェント同士でメッセージを送り合ったり、フォークしたり、タスクを委任したりできます。",
        ],
        [
          "T3 Code から Noyau へ移行できますか？",
          "はい。Noyau は T3 Code や Timon の設定をインポートできます。引き継がれる内容はインポートガイドに記載しています。",
        ],
      ],
      sources: [
        ["T3 Code GitHub", "https://github.com/pingdotgg/t3code"],
        ["T3 Code FAQ", "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md"],
        ["T3 Code の Claude プロバイダー ドキュメント", "https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md"],
        ["T3 Code のリモートアクセス", "https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md"],
        ["T3 Code の製品利用データ", "https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md"],
        ["Timon や T3 Code の設定をインポートする", "/docs/import-timon-t3-code/"],
        ["Noyau を選ぶ理由", "/docs/why-noyau/"],
      ],
    },
    timon: {
      title: "Noyau vs Timon · 公平な比較",
      description: "Noyau と Timon を検証可能な事実で比較。どちらも AGPL-3.0 のエージェントワークステーションで、SSO とメンバーごとのサンドボックス付きの無料マルチユーザーと Pro プラン、レビューのパイプライン、夜間実行、スマートフォンからのアクセスの違いを解説します。",
      eyebrow: "Noyau vs Timon",
      h1: "Noyau vs Timon",
      lead: "Timon と Noyau はよく似ています。どちらも AGPL-3.0 で、すでに料金を払っているエージェント CLI を自分のマシンで動かし、Kanban ボード、タスクごとの git worktree、レビュー用の別モデル、夜間実行、クォータが尽きたときの切り替えを備えています。違いは、無料版が誰のためのものか、そして 1 人の開発者の枠をどこまで超えるかにあります。",
      citable: "要約：Timon（プラグイン例外付きの AGPL-3.0、CLA、商標は留保）は、Windows、macOS、Linux 向けの完成度の高いエージェントワークステーションで、オーケストレーター、コード・レビュー・マージのパイプライン、ビジュアルワークフロー、Chrome 拡張機能、署名付きプラグインを備えています。無料プランは 1 台のマシンで 1 ユーザーまでで、ロール付きのマルチユーザーは価格未公表の Pro プランに含まれます。Noyau（AGPL-3.0、商用ライセンスも選択可）は、ロール付きのマルチユーザー、OIDC SSO、パスキー、メンバーごとの Linux サンドボックスを無料で提供し、エンジンをまたいでエージェントごとに 1 つのメモリを保持します。さらに v0.306.0 からは、夜間実行に対応したプラン、別のモデルによるレビュー、ミッションごとのブラウザ、Multichat も備えています。",
      head: ["機能", "Noyau", "Timon"],
      rows: [
        [
          "アーキテクチャ",
          "セルフホスト型サーバー（永続的な tmux セッション、systemd または Docker）、スマートフォンにインストールできる Web アプリ、デスクトップアプリ",
          "バックグラウンドデーモン（systemd、launchd、または Windows のスケジュールされたタスク）とデスクトップアプリ、Web インターフェース",
        ],
        [
          "エージェント CLI",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Grok Build、Pi、ACP エージェント、カスタムコマンド",
          "Claude Code、Codex、GitHub Copilot、Grok、opencode、Pi、Kimi、Ollama Cloud、Hermes、任意の ACP エージェント、プロバイダープラグイン",
        ],
        [
          "計画と夜間実行",
          "プランが作業を順序付きのパートに分け、それぞれにエンジンを割り当てる。すぐに実行するか、クォータのペースに合わせて夜間に実行し、朝にまとめを届ける。スケジュールされたミッションと cron",
          "オーケストレーターが作業をロールごとのモデル付きで Kanban タスクに分割。ルーティン、cron、GitHub/GitLab の webhook、ビジュアルワークフロー、クォータに合わせた夜間のシリーズ実行",
        ],
        [
          "マージ前のレビュー",
          "ボードに各タスクのブランチ、プルリクエスト、チェックを表示。別のモデルによるレビューも選択可",
          "コード・レビュー・マージのパイプライン：タスクごとに 1 つの worktree、別モデルのレビュアー、テストを実行するマージ担当",
        ],
        [
          "メモリとクォータ",
          "エージェントごとに 1 つの永続メモリを持ち、アカウントやエンジンの切り替え後に読み戻す。エンジンごとに複数アカウント、リアルタイムのクォータ",
          "エージェントのメモリとローカルのノート保管庫を以降のミッションに注入。クォータ上限で会話を次のバックエンドへ移す",
        ],
        [
          "複数ユーザー",
          "無料：アカウント、ロール、OIDC SSO、パスキー、監査ログ",
          "無料プラン：1 台のマシンで 1 ユーザー。ロールとグループ付きのマルチユーザーは Pro と Cloud（価格未公表）",
        ],
        [
          "ユーザー間の分離",
          "Linux では、各メンバーのエージェントとターミナルがそれぞれ専用の bwrap + Landlock サンドボックスで動く",
          "すべてのミッションが Timon の OS アカウントで動く。Linux では Landlock、macOS では macOS サンドボックスで制限され、Windows では制限なし",
        ],
        [
          "ブラウザと Multichat",
          "ミッションごとのブラウザ。操作を引き継ぎ、注釈を付け、録画できる。エージェントの横にノート、タスク、ファイル、ターミナルを並べる Multichat",
          "ミッションごとに分離された内蔵ブラウザ（注釈と録画に対応）。最大 9 エージェントの Multichat グリッド。Chrome 拡張機能",
        ],
        [
          "スマートフォン",
          "インストールできる Web アプリ（通知から返信可能）、Android APK。iPhone と Android のストアアプリは審査待ち",
          "スマートフォンで使える Web インターフェースとプッシュ通知。Telegram",
        ],
        [
          "ワークスペース",
          "ノート、Kanban タスク、共有ファイル、カレンダー、マシンとサービスのリアルタイムマップ、OpenAI/Anthropic /v1 ゲートウェイ",
          "ノート保管庫、Gmail/Calendar/Drive コネクター、署名付きプラグインによるウィジェット、ページ、テーマ",
        ],
        ["利用データ", "テレメトリなし", "匿名の利用統計。デフォルトで有効、無効化も可能"],
        ["ライセンス", "AGPL-3.0（商用ライセンスも選択可）", "プラグイン例外付きの AGPL-3.0-only。SDK とテンプレートは MIT。CLA"],
      ],
      noyauWinsTitle: "Noyau を選ぶべきケース",
      noyauWins: [
        "有料プランの価格発表を待たずに、今すぐチームで複数ユーザー、ロール、OIDC SSO、パスキーを使いたい。",
        "各メンバーのエージェントを、他のメンバーのファイルやキーから切り離した専用の Linux サンドボックスに閉じ込めたい。",
        "エンジンを変えてもエージェントのメモリが引き継がれ、他のツール向けの /v1 ゲートウェイも欲しい。",
        "すでに Timon や T3 Code を使っている。Noyau はその設定をインポートできる（インポートガイドを参照）。",
      ],
      otherWinsTitle: "Timon が優れているケース",
      otherWins: [
        "Windows や macOS で 1 人で作業し、ネイティブのバックグラウンドサービスと、署名付きのリリース一覧で検証されるインストーラーが欲しい。",
        "名前付きのロール（コーダー、レビュアー、マージ担当）を持つオーケストレーターと、実行を再生できるビジュアルワークフローのキャンバスが欲しい。",
        "Chrome 拡張機能、Telegram からのアクセス、Gmail/Calendar/Drive コネクター、npm で MIT ライセンスとして公開されたプラグイン SDK が欲しい。",
      ],
      faq: [
        [
          "Timon はチームで無料で使えますか？",
          "Timon の無料プランは、1 台のマシンで 1 ユーザー向けです。ロール付きのマルチユーザーアカウントは Pro と Cloud プランに含まれ、2026年12月時点で価格は公表されていません。Noyau では、ロール付きの複数ユーザー、OIDC SSO、パスキー、メンバーごとのサンドボックスを無料で使えます。",
        ],
        [
          "Noyau は Timon のフォークですか？",
          "いいえ。どちらも AGPL-3.0 を採用し、すでにサインインしているエージェント CLI を操作する独立したプロジェクトですが、チーム、分離、メモリについて異なる設計を選んでいます。",
        ],
        [
          "Timon から Noyau へ移行できますか？",
          "はい。Noyau は Timon や T3 Code の設定をインポートできます。引き継がれる内容はインポートガイドに記載しています。",
        ],
      ],
      sources: [
        ["Timon GitHub（README）", "https://github.com/ai-timon/timon"],
        ["Timon LICENSING.md", "https://github.com/ai-timon/timon/blob/main/LICENSING.md"],
        ["Timon TRADEMARKS.md", "https://github.com/ai-timon/timon/blob/main/TRADEMARKS.md"],
        ["Timon の料金", "https://timon-ai.com/pricing"],
        ["Timon：複数アカウント", "https://docs.timon-ai.com/usage/multi-user"],
        ["Timon：ミッションの分離", "https://docs.timon-ai.com/usage/mission-isolation"],
        ["Timon：プライバシー", "https://docs.timon-ai.com/usage/privacy"],
        ["Timon CHANGELOG", "https://github.com/ai-timon/timon/blob/main/CHANGELOG.md"],
        ["Timon や T3 Code の設定をインポートする", "/docs/import-timon-t3-code/"],
        ["Noyau の変更履歴", "/changelog/"],
      ],
    },
    librechat: {
      title: "Noyau vs LibreChat · 公平な比較",
      description: "Noyau と LibreChat を比較。ローカルのコーディングエージェント CLI を tmux で動かすオーケストレーションと、セルフホスト型マルチプロバイダー API チャット、MCP、サンドボックス、料金の違いを解説します。",
      eyebrow: "Noyau vs LibreChat",
      h1: "Noyau vs LibreChat",
      lead: "LibreChat は、AI モデル API 向けの多機能な MIT ライセンスの Web チャットです。Noyau は、あなたのマシンで動くターミナル型コーディングエージェントのためのコマンドセンターです。",
      citable: "要約：LibreChat は LLM API（OpenAI、Anthropic、Google、AWS Bedrock、Ollama）に接続し、充実した Web チャット、Artifacts、Code Interpreter を提供します。Noyau は、ローカルのコーディングエージェント CLI（Claude Code、Codex、Gemini CLI、OpenCode）を既存のサブスクリプションで tmux 上で実行し、リアルタイムのターミナルアクセス、git worktree、複数アカウント管理、エンジン横断メモリを提供します。",
      head: ["機能", "Noyau", "LibreChat"],
      rows: [
        [
          "AI の動かし方",
          "ローカルのエージェント CLI を tmux で実行（サブスクリプションまたは API キー）",
          "LLM API を直接呼び出す（API キー、Bedrock、Azure、Ollama）。v0.8.9 で実験的な BYOM",
        ],
        [
          "ターミナルと Git のワークフロー",
          "ワンクリックでリアルタイムの xterm ターミナル、git worktree、ターンごとの差分と PR",
          "Code Interpreter と React/HTML Artifacts を備えた Web チャット UI",
        ],
        [
          "エージェント間の連携",
          "エージェント間メッセージバス、やり取りのリアルタイムマップ、プロジェクトの共有ファイルとタスク",
          "MCP ツールとファイル検索を備えた Agents ビルダー",
        ],
        [
          "クォータとエンジンの継続性",
          "クォータ到達時にプールしたアカウントへ自動切り替え。メモリごとスレッドを別の CLI へ移動",
          "チャット内でモデル/プリセットを手動で切り替え",
        ],
        [
          "マルチユーザーと認証",
          "ローカルアカウント、パスキー（Face ID/Touch ID）、ロール、Linux bwrap サンドボックス",
          "成熟したマルチユーザー認証、OAuth2/OIDC/LDAP、プリセット",
        ],
        [
          "モデルゲートウェイ（/v1）",
          "外部ツール向けの OpenAI & Anthropic ゲートウェイを内蔵",
          "エンドポイントを利用する側。下流の CLI コックピットとしては設計されていない",
        ],
        ["ライセンス", "AGPL-3.0（商用ライセンスも選択可）", "MIT"],
      ],
      noyauWinsTitle: "Noyau を選ぶべきケース",
      noyauWins: [
        "コーディングエージェントに、トークン単位の API 料金ではなく Claude Pro/Max や ChatGPT/Codex CLI のサブスクリプションを使いたい。",
        "エージェントに git worktree 上で実際のローカルリポジトリを編集させ、ターミナルで直接確認したい。",
        "プッシュ通知を受け取りながら、スマートフォンからコーディングエージェントを監視・返信したい。",
      ],
      otherWinsTitle: "LibreChat が優れているケース",
      otherWins: [
        "OIDC/SAML/LDAP による SSO と MIT ライセンスを備えた、エンタープライズ対応の ChatGPT 風 Web アプリが欲しい。",
        "チームが主に複数のクラウド API とチャットしたり、Artifacts を作成したり、ブラウザ上の Code Interpreter を使ったりしている。",
        "ローカルの CLI コーディングエージェントを tmux で動かしていない。",
      ],
      faq: [
        [
          "Noyau と LibreChat は併用できますか？",
          "はい。LibreChat の接続先を Noyau の /v1 モデルゲートウェイに向ければ、ユーザーごとのキーとレート上限付きでローカルの Ollama や vLLM のモデルを共有しつつ、Noyau でターミナル型コーディングエージェントを監視できます。",
        ],
        [
          "Claude Code をリモートで操作するために作られているのはどちらですか？",
          "LibreChat はモデル API とのチャット向けに作られています。Noyau は tmux で動く Claude Code、Codex、Gemini CLI のセッション専用に設計されており、構造化されたツールカード、承認プロンプト、モバイル通知を備えています。",
        ],
      ],
      sources: [
        ["LibreChat GitHub", "https://github.com/danny-avila/LibreChat"],
        ["LibreChat ドキュメント", "https://www.librechat.ai/docs"],
        ["Noyau の機能", "/features/"],
      ],
    },
    paseo: {
      title: "Noyau vs Paseo · 公平な比較",
      description: "Noyau と Paseo を比較。セルフホスト型 AI コーディングエージェントのオーケストレーション、マルチユーザーの bwrap サンドボックス、複数アカウント管理、エンジン横断メモリ、Apache-2.0 と AGPL-3.0 の違いを解説します。",
      eyebrow: "Noyau vs Paseo",
      h1: "Noyau vs Paseo",
      lead: "Noyau と Paseo は、どちらもコーディングエージェント CLI をあなた自身のマシンで実行し、デスクトップ、Web、モバイルから操作できるツールです。",
      citable: "要約：Paseo（Apache-2.0）は、並列の git worktree、エージェントのオーケストレーション、公開プラグインレジストリ（paseo.sh/plugins）、エンドツーエンド暗号化リレーを標準で提供します。Noyau（AGPL-3.0）は、ロール、監査ログ、Linux bwrap サンドボックスを備えたマルチユーザーサーバー、設定可能な複数アカウント・複数エンジンの切り替え、エンジン横断の永続メモリ、内蔵のノート/タスク/ファイル、OpenAI 互換の /v1 モデルゲートウェイを追加で提供します。",
      head: ["機能", "Noyau", "Paseo"],
      rows: [
        [
          "自分のマシンで動くエージェント CLI",
          "あり（Claude Code、Codex、Gemini CLI、OpenCode、ACP、カスタム）",
          "あり（Claude Code、Codex、Copilot、OpenCode、Pi、Antigravity、Muse Code）",
        ],
        [
          "デスクトップ、Web、モバイル",
          "現在は Web/PWA と Electron 製デスクトップ。iOS と Android のストアアプリは近日公開",
          "あり（デスクトップ、Web、ネイティブ iOS と Android、CLI）",
        ],
        ["git worktree とエージェント間連携", "あり", "あり"],
        ["マルチユーザーサーバーとサンドボックス", "あり：ロール、監査ログ、Linux bwrap サンドボックス", "記載なし"],
        ["複数アカウントとエンジンの切り替え", "あり：アカウントとエンジンをまたぐ設定可能な切り替え + 5 時間/7 日間の枠", "記載なし"],
        ["エンジン横断の共有メモリ", "あり：CLI をまたいで使えるエージェントごとの永続メモリ", "記載なし"],
        [
          "リモートアクセス",
          "WireGuard、Tailscale、Cloudflare Tunnel、リバースプロキシ（Noyau Connect は近日公開）",
          "エンドツーエンド暗号化リレーを内蔵（getpaseo/paseo-relay）、または直接接続/Tailscale",
        ],
        ["プラグインとモデルゲートウェイ", "初期段階の分離型プラグイン + /v1 OpenAI/Anthropic ゲートウェイ", "公開プラグインレジストリ（paseo.sh/plugins）"],
        ["ライセンス", "AGPL-3.0（商用ライセンスも選択可）", "Apache-2.0"],
      ],
      noyauWinsTitle: "Noyau を選ぶべきケース",
      noyauWins: [
        "1 台のサーバーをチームや家族で共有しており、ユーザーごとの権限、監査ログ、Linux bwrap サンドボックスが必要。",
        "複数アカウントを管理し、Claude Code、Codex、Gemini の間で 1 つの永続メモリを共有したい。",
        "プロジェクトのノート、Kanban タスク、共有ファイル、OpenAI 互換の /v1 ゲートウェイを同じセルフホスト型サーバーで使いたい。",
      ],
      otherWinsTitle: "Paseo が優れているケース",
      otherWins: [
        "Apache-2.0 ライセンス、活発な Discord/Reddit コミュニティ、公開プラグインレジストリ（`paseo plugin add`）を好む。",
        "WireGuard や Tailscale を設定せずに、すぐ使えるエンドツーエンド暗号化リレーが欲しい。",
      ],
      faq: [
        [
          "スマートフォンからリモートで使うのに、Noyau はクラウドのリレーが必要ですか？",
          "いいえ。現在でも、WireGuard、Tailscale、Cloudflare Tunnel、または独自の HTTPS リバースプロキシを使えば、セルフホストした Noyau にスマートフォンから無料でアクセスできます。オプションの Noyau Connect も近日公開予定です。",
        ],
        [
          "Noyau と Paseo では、マルチユーザーの分離とプラグインの扱いがどう違いますか？",
          "Noyau は、Linux bwrap サンドボックス、監査ログ、複数アカウント・複数エンジンでの継続性（初期段階の分離型プラグインあり）を備えたマルチユーザーサーバーに重点を置いています。一方 Paseo は、公開プラグインレジストリと暗号化リレーを備えた、Apache-2.0 の単一デーモンによるオーケストレーションに重点を置いています。",
        ],
      ],
      sources: [
        ["Paseo GitHub", "https://github.com/getpaseo/paseo"],
        ["Paseo のライセンス（Apache-2.0）", "https://github.com/getpaseo/paseo/blob/main/LICENSE"],
        ["Paseo Plugins", "https://paseo.sh/plugins"],
        ["Paseo Relay", "https://github.com/getpaseo/paseo-relay"],
      ],
    },
    orca: {
      title: "Noyau vs Orca · 公平な比較",
      description: "Noyau と Orca（stablyai/orca）を比較。エンジン横断メモリ、ノート、サンドボックスを備えた落ち着いたマルチユーザー型エージェントワークスペースと、Linear/Slack 連携を備えた情報密度の高い worktree IDE の違いを解説します。",
      eyebrow: "Noyau vs Orca",
      h1: "Noyau vs Orca",
      lead: "Noyau と Orca は、どちらも自分のコーディングエージェント CLI を並列の Git worktree で実行し、デスクトップやモバイルから進捗を追えるツールです。",
      citable: "要約：Orca（stablyai/orca）は、インラインの差分注釈、Design Mode によるブラウザ要素の検査、Slack と Linear の連携を備えた、パワーユーザー向けの情報密度の高い worktree IDE です。Noyau（AGPL-3.0）は、より落ち着いた、すっきりしたコマンドセンターで、エンジン横断の永続メモリ、内蔵の Obsidian ノート、Kanban タスクと共有ファイル、マシン/サービスのリアルタイム監視、マルチユーザーの Linux bwrap サンドボックス、OpenAI 互換の /v1 ゲートウェイを提供します。",
      head: ["機能", "Noyau", "Orca"],
      rows: [
        [
          "インターフェースと使い勝手",
          "スレッド中心のすっきりした UI（デスクトップとモバイル）、必要に応じて段階的に高度な機能へ",
          "ヘビーなパワーユーザー向けの、情報密度の高いマルチペイン worktree IDE",
        ],
        [
          "自分のマシンで動くエージェント CLI",
          "あり（Claude Code、Codex、Gemini CLI、OpenCode、Pi、Oh My Pi、ACP）",
          "あり（Claude Code、Codex、OpenCode、Pi、Grok）",
        ],
        ["エンジンをまたいだ同一スレッド", "あり：エージェントごとの永続メモリが CLI をまたいで引き継がれる", "なし（worktree ごとに別々のエージェントセッション）"],
        [
          "ワークスペース（ノート、タスク、ファイル）",
          "内蔵の Obsidian ノート、証跡付きの Kanban、共有ファイル",
          "コードと差分のみ（外部の Linear/GitHub ボード）",
        ],
        ["マルチユーザーサーバーとサンドボックス", "あり：ロール、パスキー/Face ID、監査ログ、Linux bwrap サンドボックス", "シングルユーザーのデスクトップ/SSH が中心"],
        ["マシンとサービスのマップ", "systemd/Docker のリアルタイムマップ、ログ、修復、エコスリープ", "なし"],
        [
          "差分レビューとブラウザプレビュー",
          "内蔵の差分表示、Git、巻き戻し、複数ビューポートのブラウザプレビュー",
          "注釈付きの差分レビューと Chromium の Design Mode",
        ],
        ["連携", "GitHub PR、MCP、OpenAI/Anthropic /v1 ゲートウェイ", "GitHub、Linear、Slack コンパニオン、orca-mcp"],
      ],
      noyauWinsTitle: "Noyau を選ぶべきケース",
      noyauWins: [
        "ごちゃごちゃしたマルチペイン IDE ではなく、スマートフォンからも快適に使える、すっきりと落ち着いたインターフェースが欲しい。",
        "Claude Code から Codex へとスレッドに付いていく 1 つのエージェントメモリと、複数アカウントでのクォータ切り替えが欲しい。",
        "ノート、Kanban タスク、共有ファイル、マシンのリアルタイム監視、サンドボックス化されたマルチユーザーサーバーを、1 つのセルフホスト型ツールにまとめたい。",
      ],
      otherWinsTitle: "Orca が優れているケース",
      otherWins: [
        "worktree をまたいでプロンプトを一斉に展開できる、IDE 風の情報密度の高いマルチペインのコックピットや、Linear/Slack と深く連携したワークフローが好き。",
        "行単位の差分注釈のまとめや、Chromium の Design Mode による要素検査を多用する。",
      ],
      faq: [
        [
          "Noyau と Orca は日常的な使い勝手がどう違いますか？",
          "Orca は、worktree、差分、ブラウザ検査、Linear/Slack を情報密度の高いデスクトップ IDE に詰め込んでいます。Noyau は、デスクトップでもスマートフォンでも落ち着いた読みやすい UI を保ちつつ、エンジン横断の共有メモリ、ノート/Kanban/ファイル、マシン監視、マルチユーザーの Linux サンドボックスを備えています。",
        ],
        [
          "Noyau でもエージェントを Git worktree で分離できますか？",
          "はい。Noyau はエージェントごとの Git ブランチと worktree、リアルタイムの差分、巻き戻しに対応しており、Linux ではマルチユーザーのサンドボックスも利用できます。",
        ],
      ],
      sources: [
        ["Orca GitHub", "https://github.com/stablyai/orca"],
      ],
    },
    "claude-code": {
      title: "Noyau vs Claude Code 単体（Remote Control）· 公平な比較",
      description: "Claude Code をすでに使っているなら Noyau は必要？ Remote Control と Claude アプリを使う Claude Code と Noyau を、エンジン、エンジン横断メモリ、データの経路、アカウント、チーム利用の観点で比較します。",
      eyebrow: "Noyau vs Claude Code 単体",
      h1: "Noyau vs Claude Code 単体",
      lead: "Noyau は Claude Code の代わりではなく、Claude Code を動かすツールです。本当の問題は、Anthropic 純正の Remote Control 付き Claude Code で十分か、それともその周りにセルフホスト型のワークスペースが欲しいか、という点です。",
      citable: "要約：Claude Code の Remote Control は、あなたのマシンで動く Claude Code セッションを、Anthropic API を経由して claude.ai/code や Claude の iOS/Android アプリに接続します（Pro、Max、Ultra、Team、Enterprise プランが対象。API キーでは使えません）。Noyau は無料・オープンソース（AGPL-3.0）のセルフホスト型ワークスペースで、Claude Code を Codex、Gemini CLI、OpenCode などの CLI と並べて tmux で実行し、エンジンをまたいでエージェントごとに 1 つのメモリを保持し、クォータ上限でアカウントを切り替えられ、インターフェースはあなた自身のマシンから配信されます。",
      head: ["機能", "Noyau", "Claude Code 単体"],
      rows: [
        [
          "概要",
          "Claude Code を含むエージェント CLI を実行・監視するセルフホスト型ワークスペース",
          "Anthropic 公式のコーディングエージェント（ターミナル、IDE、デスクトップアプリ、Web）",
        ],
        [
          "スマートフォンとブラウザからのアクセス",
          "あなたのマシンが LAN、Tailscale、WireGuard、リバースプロキシ経由で配信する Web アプリ/PWA。iOS と Android のストアアプリは近日公開",
          "claude.ai/code と Claude の iOS/Android アプリからの Remote Control",
        ],
        [
          "会話データの経路",
          "あなたのデバイスとマシンの間のみ。プロンプトは利用中の AI プロバイダーにだけ送られる",
          "Anthropic API を経由。Remote Control の接続中は、トランスクリプトが Anthropic のサーバーに保存される",
        ],
        [
          "エンジン",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Grok Build、Copilot、Kiro、Pi、ACP エージェント、カスタムコマンド",
          "Claude モデル",
        ],
        [
          "エンジン横断メモリ",
          "エージェントごとに 1 つの永続メモリ。エンジンを変えると読み戻される",
          "Claude Code 内の CLAUDE.md と自動メモリ",
        ],
        [
          "複数アカウント",
          "プロファイルごとに複数の Claude アカウント。5 時間または 7 日間の上限で別のアカウントやエンジンへ切り替え可能（任意）",
          "一度に 1 つのログイン。/login で切り替え",
        ],
        [
          "チーム",
          "マルチユーザーサーバー：ロール、パスキー、OIDC SSO、監査ログ、メンバーごとの Linux bwrap サンドボックス",
          "Anthropic の管理設定で管理する Team および Enterprise プラン",
        ],
        [
          "対応するログイン方法",
          "Claude Code が使えるものすべて：claude.ai のサブスクリプション、API キー、Bedrock、ゲートウェイ",
          "Remote Control には claude.ai のプランが必要。API キー、Bedrock、カスタムの ANTHROPIC_BASE_URL、Zero Data Retention では利用不可",
        ],
        ["ライセンス", "AGPL-3.0、無料（商用ライセンスも選択可）", "プロプライエタリ、Claude の各プランに含まれる"],
      ],
      noyauWinsTitle: "Noyau を追加すべきケース",
      noyauWins: [
        "複数のエンジン（Claude Code に加えて Codex、Gemini CLI、OpenCode）を使っており、共有メモリ付きで 1 か所にまとめたい。",
        "ベンダーのリレーに依存しないリモートアクセスが欲しい。Remote Control が使えない API キー、Bedrock、ゲートウェイの環境も含めて。",
        "マシンをチームや家族と共有しており、個別のアカウント、SSO、監査ログ、サンドボックスが必要。",
      ],
      otherWinsTitle: "Claude Code 単体で十分なケース",
      otherWins: [
        "Claude Code しか使わず、サーバーを運用せずにスマートフォンの Claude アプリから公式の方法で使いたい。",
        "クラウドセッション、Claude Desktop、デバイス間で同期されるサブエージェントやワークフローなど、Anthropic の統合機能を一貫して使いたい。",
        "Claude のプランを契約しており、他のエンジン、共有メモリ、チーム管理は必要ない。",
      ],
      faq: [
        [
          "Noyau をインストールしても Claude Code は必要ですか？",
          "はい。Noyau は、あなたのマシンにインストールされた公式の Claude Code CLI をあなた自身のログインで起動し、各セッションを読みやすいスレッドとして表示します。実際のターミナルにもワンクリックでアクセスできます。",
        ],
        [
          "Noyau と一緒に Claude Code の Remote Control も使い続けられますか？",
          "はい。Remote Control は Claude Code の機能であり、Noyau がそれを無効にすることはありません。すべてのエージェント、エンジン、アカウントを 1 つのセルフホスト型インターフェースで監視するために Noyau を使い、自分で開始したセッションには Claude アプリを使う、という人も多くいます。",
        ],
      ],
      sources: [
        ["Claude Code Remote Control", "https://code.claude.com/docs/en/remote-control"],
        ["Claude Code の概要", "https://code.claude.com/docs/en/overview"],
        ["Claude Code on the web", "https://code.claude.com/docs/en/claude-code-on-the-web"],
        ["Noyau を選ぶ理由", "/docs/why-noyau/"],
      ],
    },
    "cursor-cloud-agents": {
      title: "Noyau vs Cursor Cloud Agents（Grok Build、旧 Background Agents）· 公平な比較",
      description: "Noyau と Cursor Cloud Agents（現 Grok Build Cloud Agents、旧 Background Agents）を比較。自分のマシンかベンダーのクラウド VM か、エンジン、サブスクリプション、チームでの利用、コストの違いを解説します。",
      eyebrow: "Noyau vs Cursor Cloud Agents",
      h1: "Noyau vs Cursor Cloud Agents",
      lead: "Cursor の Background Agents は Cloud Agents になり、現在は Grok Build の名前でドキュメント化されています。ベンダーが管理するクラウド VM で動作します。Noyau は、あなたが所有するマシンでエージェントを動かします。",
      citable: "要約：Cursor Cloud Agents（現 Grok Build Cloud Agents、旧 Background Agents）は、リポジトリを分離されたクラウド VM にクローンし、コンピューターの電源が切れていても多数のエージェントを並列で実行できます。デスクトップアプリ、cursor.com/agents、iOS、Slack、GitHub、Linear、API から開始でき、有料プランの利用枠を消費します。Noyau は、Claude Code、Codex、Gemini CLI、Cursor CLI などのエージェントを、すでに契約しているサブスクリプションであなた自身のコンピューターやサーバー上で実行し、エンジンをまたいでエージェントごとに 1 つのメモリを保持し、デスクトップとスマートフォン向けのセルフホスト型インターフェースを提供します。",
      head: ["機能", "Noyau", "Cursor Cloud Agents"],
      rows: [
        [
          "エージェントの実行場所",
          "あなた自身のコンピューターまたはサーバー上の永続的な tmux セッション",
          "ベンダーが管理する分離されたクラウド VM（ツール実行用にセルフホストのマシンも利用可）",
        ],
        [
          "コードへのアクセス",
          "ローカルの作業コピーと git worktree。アップロード不要",
          "GitHub、GitLab、Azure DevOps、Bitbucket からクローンしたリポジトリ。変更はブランチにプッシュ",
        ],
        [
          "エンジンとモデル",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor CLI、Grok Build、Copilot、Kiro、Pi、ACP エージェント",
          "ベンダーのエージェント内で選定されたモデル",
        ],
        [
          "コスト",
          "無料のオープンソース。すでに持っているサブスクリプションや API キーを利用",
          "モデルの料金でプランの利用枠を消費。Premium、Teams、Enterprise、または旧有料プランが必要",
        ],
        [
          "エージェントを開始・操作する場所",
          "Web アプリ/PWA とデスクトップアプリ。スマートフォンからは LAN、VPN、トンネル経由",
          "デスクトップアプリ、cursor.com/agents、iOS アプリ、Android PWA、Slack、Teams、GitHub、Linear、Jira、API",
        ],
        ["コンピューターの電源オフ時の実行", "Noyau を常時稼働のマシン（自宅サーバー、VPS）で動かしている場合のみ", "可能"],
        ["エンジン横断メモリ", "エージェントごとに 1 つの永続メモリ。エンジン変更後に読み戻される", "ベンダーのエージェント内のみ"],
        [
          "チーム",
          "セルフホスト型のアカウント、ロール、OIDC SSO、監査ログ、メンバーごとの Linux bwrap サンドボックス",
          "共有エージェント、チームのサービスアカウント、リポジトリへのアクセスチェックを備えたベンダーのチーム機能",
        ],
        ["ライセンス", "AGPL-3.0（商用ライセンスも選択可）", "プロプライエタリなホスト型サービス"],
      ],
      noyauWinsTitle: "Noyau を選ぶべきケース",
      noyauWins: [
        "コード、シークレット、エージェントをベンダーの VM ではなく、自分のマシンやサーバーに置いておきたい。",
        "すでに Claude Code、Codex、Gemini CLI を契約しており、エージェントを実行するたびに別途利用料を払いたくない。",
        "複数のエンジンを併用し、エージェントごとに 1 つのメモリ、複数アカウントの切り替え、セルフホスト型のチームワークスペースが欲しい。",
      ],
      otherWinsTitle: "Cursor Cloud Agents が優れているケース",
      otherWins: [
        "マシンを起動しておかなくても、管理されたクラウド環境、スナップショット、リモートデスクトップ操作で多数のエージェントを並列実行したい。",
        "チームが Slack、Linear、Jira、GitHub のコメントで作業しており、その場でエージェントを開始したい。",
        "スクリーンショット、動画、ログが添付された、すぐにマージできるプルリクエストを標準で受け取りたい。",
      ],
      faq: [
        [
          "Cursor の Background Agents と Cloud Agents は同じものですか？",
          "はい。Background Agents は Cloud Agents に名称変更され、現在のドキュメントでは Grok Build の名前で紹介されています。ノート PC ではなく、分離されたクラウド VM で動作します。",
        ],
        [
          "Cursor の Background Agents に代わるセルフホスト型ツールはありますか？",
          "Noyau がその 1 つです。あなた自身のコンピューターやサーバー上の tmux でエージェントを動かし続け、デスクトップやスマートフォンから開始・確認でき、Claude Code、Codex、Gemini CLI、OpenCode、Cursor CLI に対応しています。ただし、Noyau を動かすマシンは起動したままにしておく必要があります。",
        ],
      ],
      sources: [
        ["Cloud Agents ドキュメント", "https://docs.grok.com/build/agents-window/cloud-agent"],
        ["Noyau を選ぶ理由", "/docs/why-noyau/"],
      ],
    },
    "coding-agents": {
      title: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI 徹底比較（2026年）· Noyau",
      description: "5 つのコーディングエージェント CLI（Claude Code、Codex、OpenCode、GitHub Copilot CLI、Kiro CLI）を並べて比較。ライセンス、モデル、複数アカウント、リアルタイムのクォータ、レート上限時の切り替え、Noyau でのメモリの引き継ぎを解説します。",
      eyebrow: "コーディングエージェント CLI の比較",
      h1: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI",
      lead: "どれか 1 つに絞る必要はありません。Noyau は 5 つすべてをあなたのマシン上で、それぞれ専用の tmux セッションで実行します。ただし、統合の深さは同じではありません。それぞれで何ができるかをまとめました。",
      citable: "要約：Noyau は、Claude Code、Codex、OpenCode、GitHub Copilot CLI、Kiro CLI のほか、約 20 種類のエージェント CLI をあなたのマシン上の tmux で実行します。最も深く統合されているのは Claude Code と Codex で、複数アカウント、5 時間および週次のリアルタイムのクォータ、上限到達時の別アカウントへの自動切り替え、エージェントが別のエンジンへ移る際の履歴の引き継ぎに対応しています。OpenCode、Copilot CLI、Kiro CLI はモデル選択と、フォルダ内の最新セッションの再開に対応しています。Noyau はこれらのプランバッジを表示しますが、クォータは読み取りません。",
      head: ["Noyau での対応", "Claude Code", "Codex", "OpenCode", "Copilot CLI", "Kiro CLI"],
      rows: [
        ["開発元とライセンス", "Anthropic、プロプライエタリ", "OpenAI、Apache-2.0", "オープンソース、MIT", "GitHub、プロプライエタリ", "AWS、プロプライエタリ"],
        [
          "Noyau での実行方法",
          "組み込みの統合",
          "組み込みの統合",
          "レジストリの CLI を tmux で実行",
          "レジストリの CLI を tmux で実行",
          "レジストリの CLI を tmux で実行",
        ],
        ["ブラウザからのインストール", "ワンクリック（管理者）", "ワンクリック（管理者）", "可能（npm）", "可能（npm）", "可能（インストールスクリプト。Windows では手動）"],
        ["モデル選択", "あり、インストール済み CLI から読み取り", "あり、CLI のモデルキャッシュから", "あり", "あり、固定リスト", "あり"],
        ["再開", "同じスレッド", "同じスレッド", "フォルダ内の最新セッション", "フォルダ内の最新セッション", "フォルダ内の最新セッション"],
        ["プロファイルごとの複数アカウント", "あり、API ルーターにも対応", "あり", "あり", "ログインは 1 つ", "ログインは 1 つ"],
        ["リアルタイムのクォータ", "5 時間枠と 7 日間枠", "レート上限の枠", "プランバッジのみ", "プランバッジのみ", "プランバッジのみ"],
        [
          "上限到達時の切り替え",
          "別の Claude アカウント、または Codex や Antigravity へ（オプトイン）",
          "別の Codex アカウント、または Claude や Antigravity へ（オプトイン）",
          "なし",
          "なし",
          "なし",
        ],
        ["別エンジンへの履歴の引き継ぎ", "あり", "あり", "なし", "なし", "なし"],
      ],
      noyauWinsTitle: "Claude Code か Codex を選ぶべきケース",
      noyauWins: [
        "長時間のタスクを実行し、5 時間または週次の上限に達したときに、Noyau に別のアカウントやエンジンで作業を続けさせたい。",
        "エージェントをエンジン間で移動し、新しいエンジンに履歴を読み戻させたい。",
        "すべてのアカウントのクォータを 1 つの画面で確認したい。",
      ],
      otherWinsTitle: "OpenCode、Copilot CLI、Kiro CLI を選ぶべきケース",
      otherWins: [
        "モデルプロバイダーを自由に選べるオープンソースのエージェントが欲しい（OpenCode）。",
        "チームがすでに GitHub Copilot を契約している、または AWS と Kiro を使っている。",
        "スマートフォンからアクセスできる永続セッションでエージェントを動かせれば十分で、再開とモデル選択があればよい。",
      ],
      faq: [
        [
          "Noyau で Claude Code、Codex、OpenCode を同時に動かせますか？",
          "はい。各エージェントはあなたのマシン上で独立した tmux セッションとして動くため、同じプロジェクト内で複数のエンジンを並べて実行できます。必要であれば、それぞれを専用の Git worktree で動かすことも可能です。",
        ],
        [
          "ほかのエージェントや ACP エージェントには対応していますか？",
          "Noyau は Gemini CLI、Antigravity、Cursor CLI、Grok Build、Pi、Amp、Goose、Aider、Qwen Code などにも対応しており、Agent Client Protocol（ACP）に対応した任意のエージェント向けの汎用エントリもあります。コマンドを入力するだけで、Noyau がそのエージェントをスレッドとして表示します。",
        ],
      ],
      sources: [
        ["Claude Code の概要", "https://code.claude.com/docs/en/overview"],
        ["Codex CLI", "https://developers.openai.com/codex/cli"],
        ["OpenCode ドキュメント", "https://opencode.ai/docs"],
        ["GitHub Copilot CLI", "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli"],
        ["Kiro CLI", "https://kiro.dev/docs/cli/"],
        ["Agent Client Protocol", "https://agentclientprotocol.com"],
      ],
    },
  },
  usecasesHub: {
    title: "活用例 · Noyau",
    description: "Noyau の実践的な使い方。スマートフォンから Claude Code や Codex を操作する、メモリごとエージェントをエンジン間で移動する、サンドボックス化されたチーム用サーバーを運用する、などのワークフローを紹介します。",
    eyebrow: "活用例",
    h1: "Noyau でできること、動かしているもの。",
    lead: "外出先で作業する個人開発者から、1 台の Linux マシンを共有する小規模チームまで、実践的な構成を紹介します。",
    citable: "Noyau は、よくある構成をカバーしています。スマートフォンから Claude Code、Codex、Gemini CLI を操作する、1 つの共有メモリで長いコーディングタスクをエンジン間で移す、Linux bwrap サンドボックスと /v1 モデルゲートウェイを備えたマルチユーザーの AI コーディングワークスペースをホストする、ポートを開けずに Tailscale 経由でエージェントにアクセスする、5 時間または週次の上限でもエージェントを止めない、OpenID Connect SSO（Authentik、Keycloak、Entra ID）でチームがサインインする、といったものです。ガイドでは日常的な作業にも答えています。Claude Code や Codex の完了通知を受け取る、1 つのリポジトリで複数のエージェントを並列実行する、ターミナルや SSH を閉じた後もエージェントを動かし続ける、エージェントの変更内容をレビューする、エージェントをスケジュール実行する、チャットに貼り付けずに API キーを渡す、OpenAI 互換 API でローカルの Ollama モデルをチームと共有する、Claude や ChatGPT のサブスクリプションを Web インターフェースで使う、などです。",
    cards: [
      {
        key: "phone",
        title: "スマートフォンから Claude Code と Codex を操作",
        summary: "QR コードでペアリングし、Face ID や指紋でロックを解除。どこからでも承認プロンプトに応答し、プッシュ通知を受け取れます。",
      },
      {
        key: "quota",
        title: "メモリがエンジンをまたいでエージェントに付いていく",
        summary: "タスクを Claude Code、Codex、Antigravity の間で移動すると、次のエンジンがそのメモリを読み戻します。",
      },
      {
        key: "team",
        title: "チーム用のサンドボックス化された AI エージェントサーバーをホスト",
        summary: "メンバーごとに分離された bwrap サンドボックス、監査ログ、プロジェクトの共有ファイル、/v1 Ollama ゲートウェイを備えた 1 台の Linux サーバー。",
      },
      {
        key: "tailscale",
        title: "Tailscale 経由でスマートフォンから Claude Code を使う",
        summary: "ポートの開放は不要。正式な HTTPS 証明書と、.ts.net アドレスをあらかじめ指す QR コードを使います。",
      },
      {
        key: "sso",
        title: "Authentik や Keycloak でチームサインイン",
        summary: "PKCE 対応の OpenID Connect SSO、アカウント作成の制御、メンバーごとの権限。",
      },
      {
        key: "limits",
        title: "5 時間または週次の上限でもエージェントを止めない",
        summary: "Noyau がエージェントを別のアカウント、または許可していれば別のエンジンに移し、タスクを再開します。",
      },
      {
        key: "notify",
        title: "コーディングエージェントの完了や確認待ちを通知で受け取る",
        summary: "エージェントが完了したとき、質問したとき、承認が必要なときにスマートフォンやデスクトップへプッシュ通知。バックグラウンドジョブの実行中は通知しません。",
      },
      {
        key: "parallel",
        title: "同じリポジトリで複数のコーディングエージェントを並列実行",
        summary: "エージェントごとに 1 つの git worktree とブランチ。すべてのスレッドを並べて表示し、ターンごとの差分を確認できます。",
      },
      {
        key: "persistent",
        title: "ターミナルを閉じても Claude Code を動かし続ける",
        summary: "各エージェントは専用の tmux セッションで動くため、タブやアプリ、SSH を閉じても止まりません。",
      },
      {
        key: "review",
        title: "AI エージェントの変更を main に入る前にレビュー",
        summary: "ターンごと、未コミット、ブランチ単位の差分、終了コード付きのツール呼び出し、そしてコミットとプルリクエストの下書き。",
      },
      {
        key: "schedule",
        title: "AI コーディングエージェントを自動でスケジュール実行",
        summary: "定期実行のプロンプト、webhook トリガー、サイクルで進むミッションを、承認モードと通知付きで実行します。",
      },
      {
        key: "secrets",
        title: "チャットに貼り付けずにエージェントへ API キーを渡す",
        summary: "キーはあなたのマシン上の 0600 の非公開ファイルに保存され、エージェントにはそのパスだけが渡されます。",
      },
      {
        key: "gateway",
        title: "ローカルモデルを 1 つの API でチームと共有",
        summary: "Ollama や vLLM の前に置く OpenAI 互換の /v1 エンドポイント 1 つで、メンバーごとにキー、モデル、上限を設定できます。",
      },
      {
        key: "subscription",
        title: "Claude や ChatGPT のプランを Web インターフェースで使う",
        summary: "あなたのプランでサインインした Claude Code と Codex を、リアルタイムのクォータ表示付きの Web、デスクトップ、スマートフォンのインターフェースで。",
      },
    ],
  },
  usecases: {
    notify: {
      title: "Claude Code や Codex の完了・承認待ちを通知で受け取る方法 · Noyau",
      description: "Claude Code、Codex、Gemini CLI が完了したとき、回答を待っているとき、承認を求めているときに、ターミナルを見張らなくてもスマートフォンやデスクトップにプッシュ通知を受け取れます。",
      eyebrow: "ガイド · 通知",
      h1: "コーディングエージェントの完了や確認待ちを通知で受け取る。",
      lead: "数分おきにターミナルを確認するのはもうやめましょう。作業が終わったとき、質問で止まったとき、承認を待っているときは、エージェントのほうから知らせてくれます。",
      citable: "Claude Code、Codex、Gemini CLI の完了時や承認が必要なときに通知を受け取るには、エージェントを Noyau（無料、オープンソース、セルフホスト型）の中で実行します。Noyau は各エージェントのフックと画面を読み取り、エージェントが回答を待っているとき、承認を求めているとき、ターンを終えたとき、またはクォータがリセットされたときに、スマートフォン、デスクトップアプリ、ブラウザへプッシュ通知を送ります。エージェントのバックグラウンドコマンドやサブエージェントが実行中の間は通知せず、受け取るアラートはエンジンごとに選べます。",
      stepsTitle: "3 ステップで設定",
      steps: [
        [
          "Noyau でエージェントを起動する",
          "コマンド 1 つで Noyau がバックグラウンドサービスとしてインストールされます。そこから Claude Code、Codex、Gemini CLI を起動すると、それぞれがあなたのマシン上の専用 tmux セッションで動きます。",
        ],
        [
          "通知をオンにする",
          "Web アプリ、デスクトップアプリ（macOS、Windows、Linux）、または `noyau qr` でペアリングしたスマートフォンで通知を許可します。",
        ],
        [
          "通知から応答する",
          "通知をタップするとエージェントのスレッドが開きます。質問に答える、操作を承認または拒否する、最終的な返信を読む、といった対応ができます。",
        ],
      ],
      faq: [
        [
          "ターミナルを見張らずに Claude Code の完了を知るにはどうすればいいですか？",
          "Noyau の中で実行してください。Claude Code のフックは各ターンの終了と承認リクエストを通知します。Noyau がそのフックを自動で設定し、ペアリングしたすべてのデバイスへ、スレッドへのリンク付きのプッシュ通知に変換します。",
        ],
        [
          "長いバックグラウンドジョブの間、数分おきに通知が来ることはありますか？",
          "いいえ。Noyau はターン終了後に約 20 秒待ち、エージェントのバックグラウンドコマンドやサブエージェントが実行中の間は通知しないため、長いジョブは「完了」のアラート 1 回で終わります。",
        ],
      ],
      links: [
        ["feature-phone", "スマートフォンアプリ"],
        ["mobile", "モバイルアプリと PWA"],
        ["download", "Noyau をインストール"],
      ],
    },
    parallel: {
      title: "1 つのリポジトリで Claude Code や Codex のエージェントを並列実行する方法 · Noyau",
      description: "同じプロジェクトで複数の AI コーディングエージェントを、互いに上書きさせずに同時実行。エージェントごとに 1 つの git worktree とブランチ、ターンごとの差分、エージェント同士の連携を実現します。",
      eyebrow: "ガイド · 並列エージェント",
      h1: "同じリポジトリで複数のコーディングエージェントを並列実行する。",
      lead: "2 つのエージェントが同じチェックアウトを編集すると、互いのファイルを上書きしてしまいます。それぞれに専用の worktree とブランチを与え、すべてを 1 つの画面で追いましょう。",
      citable: "1 つのリポジトリで複数の Claude Code、Codex、Gemini CLI エージェントを競合なく並列実行するには、「新しいエージェントごとに専用の git worktree で作業する」をオンにして Noyau で起動します。各エージェントは別フォルダの専用ブランチで作業し、Noyau はすべてのスレッドを並べて表示し、ターンごとの差分と、まだ作業中のエージェントを示します。各ブランチは準備ができたらマージでき、エージェントのチームで 1 つのミッションを分担し、互いにメッセージを送り合うこともできます。",
      stepsTitle: "手順",
      steps: [
        [
          "プロジェクトで worktree をオンにする",
          "プロジェクト設定で「新しいエージェントごとに専用の git worktree で作業する」をオンにします（またはプロジェクトの noyau.json で設定します）。",
        ],
        [
          "タスクごとに 1 つのエージェントを起動する",
          "各エージェントに専用のブランチとフォルダが割り当てられます。エージェントごとに Claude Code、Codex、Gemini CLI などのエンジンを選べます。",
        ],
        [
          "各ブランチをレビューしてマージする",
          "Git パネルに各エージェントのターンごと・ブランチごとの差分が表示され、コミット、プッシュ、プルリクエストの下書きが作成されます。",
        ],
      ],
      faq: [
        [
          "2 つの AI コーディングエージェントを同じ git リポジトリで同時に動かせますか？",
          "はい、それぞれが専用の git worktree で作業すれば可能です。Noyau はエージェントごとに専用ブランチ上の worktree を作成するため、マージするまで編集内容が混ざることはありません。",
        ],
        [
          "エージェント同士がばらばらに作業するのではなく、連携させることはできますか？",
          "はい。「チームを起動」を使うと、1 つのミッションに複数のエージェントが割り当てられます。エージェントは作業を分担して互いにメッセージを送り合い、それぞれが追跡できる独自のスレッドを持ちます。",
        ],
      ],
      links: [
        ["feature-agents", "エージェントと Git"],
        ["feature-collaboration", "エージェントのチーム"],
        ["doc-noyau-json", "noyau.json での worktree 設定"],
      ],
    },
    persistent: {
      title: "ターミナルや SSH を閉じても Claude Code を動かし続ける方法 · Noyau",
      description: "ターミナルやブラウザのタブを閉じても、SSH 接続が切れても、Claude Code、Codex、Gemini CLI を動かし続けられます。永続的な tmux セッションで、どのデバイスからでも再開できます。",
      eyebrow: "ガイド · 永続エージェント",
      h1: "ターミナルを閉じても Claude Code を動かし続ける。",
      lead: "ターミナルやタブを閉じたり、SSH 接続が切れたりしただけで、2 時間かかるタスクが止まるべきではありません。",
      citable: "ターミナルを閉じたり SSH 接続が切れたりした後も Claude Code、Codex、Gemini CLI を動かし続けるには、Noyau 経由で実行します。各エージェントはバックグラウンドサービスが管理する専用の tmux セッションで動くため、タブやアプリ、接続を閉じても作業を続け、Noyau の再起動やアップデートの後も残ります。同じスレッドは、後からブラウザ、デスクトップアプリ、スマートフォンで再び開けます。夜通し続ける必要がある作業には、デスクトップ PC、自宅サーバー、VPS など、常時稼働しているマシンに Noyau をインストールしてください。",
      stepsTitle: "仕組み",
      steps: [
        [
          "作業を行うマシンに Noyau をインストールする",
          "バックグラウンドサービス（Linux では systemd、macOS では LaunchAgent、Windows では WSL2）として動作し、マシンの起動時に自動で再起動します。",
        ],
        ["Noyau からエージェントを起動する", "各エージェントは専用の tmux セッションで動くため、ブラウザやデスクトップアプリを閉じても止まりません。"],
        ["どこからでも戻ってくる", "別のコンピューターやスマートフォンからスレッドを開けます。作業中に送ったメッセージは順番を待って処理されます。"],
      ],
      faq: [
        [
          "SSH セッションが切断されると Claude Code が止まるのはなぜですか？",
          "Claude Code がそのシェルの子プロセスとして動いているためです。tmux や screen を使えば動かし続けられますが、生のターミナルに手動で再接続する必要があります。Noyau はすべてのエージェントを自動で tmux 上で実行し、どのデバイスでも読みやすいスレッドとして表示します。",
        ],
        [
          "Noyau が再起動やアップデートをしても、エージェントは動き続けますか？",
          "はい。エージェントのセッションは Noyau のサーバープロセスの外にある tmux 内で動いており、Noyau は再起動やアップデートの後にそれらへ再接続します。",
        ],
      ],
      links: [
        ["feature-collaboration", "バックグラウンドエージェント"],
        ["doc-remote-access", "リモートアクセス"],
        ["download", "Noyau をインストール"],
      ],
    },
    review: {
      title: "AI コーディングエージェントの変更をマージ前にレビューする方法 · Noyau",
      description: "Claude Code や Codex が何を変更したかを正確に確認。ターンごと・未コミット・ブランチ全体の差分、終了コード付きのツール呼び出し、確認用のコミットとプルリクエストの下書きを提供します。",
      eyebrow: "ガイド · コードレビュー",
      h1: "AI エージェントの変更を main に入る前にレビューする。",
      lead: "エージェントは 1 ターンで数十ものファイルに手を入れることがあります。何もマージされる前に、専用ブランチ上でターンごとに変更を確認しましょう。",
      citable: "Claude Code や Codex などの AI コーディングエージェントが行った変更をレビューするには、Noyau で実行します。各スレッドには Git パネルがあり、ターンごとの差分、未コミットの変更、ブランチ全体を表示し、確認用のコミットメッセージ、プッシュ、プルリクエストの下書きを作成します。ツール呼び出しは、終了コードと出力付きのカードとして表示されます。エージェントごとに 1 つの git worktree を使えば、作業はマージするまで専用ブランチ上に留まります。",
      stepsTitle: "3 ステップのレビューフロー",
      steps: [
        ["エージェントを専用ブランチで作業させる", "プロジェクトでエージェントごとの worktree をオンにすると、変更が専用ブランチに留まります。"],
        ["ターンごとの差分を読む", "Git パネルを開くと、各ターンの変更内容、未コミットの作業、ベースと比較したブランチ全体を確認できます。"],
        ["コミット、プッシュし、プルリクエストを作成する", "Noyau がコミットメッセージとプルリクエストの下書きを作成するので、編集して確定します。"],
      ],
      faq: [
        [
          "Claude Code がどのファイルを変更したかを確認するには？",
          "Noyau では、各ターンのツール呼び出しがカードにまとめられ、Git パネルにはそのターン、未コミットの作業、ブランチ全体のそれぞれについて、変更されたファイルと差分が一覧表示されます。",
        ],
        [
          "気に入らないターンを取り消せますか？",
          "そのターンのきっかけになったメッセージを編集すると、エージェントはその直前から会話をやり直します。ファイルの変更は自動では元に戻らないため、Git から破棄してください。エージェントが専用ブランチで作業していれば、簡単に破棄できます。",
        ],
      ],
      links: [
        ["feature-agents", "エージェントと Git"],
        ["doc-using", "Noyau の使い方"],
        ["download", "Noyau をインストール"],
      ],
    },
    schedule: {
      title: "AI コーディングエージェントを毎晩自動実行するスケジュール設定方法 · Noyau",
      description: "Claude Code、Codex などのコーディングエージェントを、スケジュールや webhook で実行したり、サイクルで進めるミッションを与えたりできます。承認モードと通知にも対応しています。",
      eyebrow: "ガイド · 自動化",
      h1: "AI コーディングエージェントを自動でスケジュール実行する。",
      lead: "夜間の依存関係の更新、週次の監査、ビルド失敗のたびの修正。エージェントに実行させ、翌朝スレッドで結果を読みましょう。",
      citable: "Claude Code、Codex などのコーディングエージェントをスケジュール実行するには、Noyau の自動化機能を使います。エージェントに定期実行のプロンプトを設定する、webhook からプロンプトを起動する、または成果を出すまでサイクルで取り組むミッションを与える、のいずれかが可能です。承認モードによって確認なしで実行できる範囲が決まり、対応が必要なときや完了時には通知が届きます。エージェントはあなた自身のマシンで動くため、その時刻にマシンが起動している必要があります。",
      stepsTitle: "設定方法",
      steps: [
        ["プロジェクトとエンジンを選ぶ", "エージェントが作業する場所と、Claude Code、Codex などどのエンジンで実行するかを選びます。"],
        [
          "プロンプトをスケジュールするか、ミッションを設定する",
          "定期実行のプロンプト（毎晩、毎週月曜日など）、webhook トリガー、またはエージェントがサイクルで追求する目標付きのミッションを作成します。",
        ],
        [
          "単独で実行できる範囲を決める",
          "4 つの承認モードから 1 つを選びます。範囲外の操作はエージェントが事前に確認し、あなたは通知から応答できます。",
        ],
      ],
      faq: [
        [
          "Claude Code を cron でスケジュール実行できますか？",
          "Claude Code 自体にはスケジューラーがありません。`claude -p` を実行する cron ジョブでも動きますが、残るのはログだけです。Noyau はプロンプトを、読んで続きを指示できる本物のエージェントスレッドとしてスケジュールし、承認と通知にも対応します。",
        ],
        [
          "コンピューターは起動したままにしておく必要がありますか？",
          "はい。エージェントはあなたのマシンで動くため、デスクトップ PC、自宅サーバー、VPS など、その時刻に起動しているマシンでスケジュールしてください。",
        ],
      ],
      links: [
        ["feature-agents", "ミッションと自動化"],
        ["feature-phone", "通知"],
        ["doc-api", "webhook と API"],
      ],
    },
    secrets: {
      title: "チャットに貼り付けずに AI コーディングエージェントへ API キーを渡す方法 · Noyau",
      description: "Claude Code や Codex が API キーやトークンを求めてきたら、会話ではなくマシン上の非公開ファイルに保存して、チャット履歴に残らないようにしましょう。",
      eyebrow: "ガイド · シークレット",
      h1: "チャットに貼り付けずにエージェントへ API キーを渡す。",
      lead: "プロンプトに貼り付けたキーは、会話履歴やトランスクリプトファイル、ときにはコミットにまで残ってしまいます。",
      citable: "Noyau で動くコーディングエージェントが API キーやトークンを求めると、Noyau は会話に貼り付けさせる代わりに「シークレットの要求」カードを表示します。値はあなたのマシン上の、あなたのユーザーだけが読める非公開ファイル（パーミッション 0600）に書き込まれ、エージェントにはファイルのパスと、決して表示しないようにという指示だけが渡されるため、キーはチャット履歴に残りません。古いキーファイルは 24 時間後に削除され、拒否したリクエストは非表示のままになります。",
      stepsTitle: "処理の流れ",
      steps: [
        ["エージェントがキーを求める", "Noyau がエージェントの返信内の要求を認識し、「安全に保存」と「拒否」のボタンがあるカードを表示します。"],
        ["カードにキーを入力する", "キーはサーバー上の 0600 の非公開ファイルに直接保存され、メッセージ欄やスレッドには一切入りません。"],
        ["エージェントがファイルから読み取る", "エージェントはファイルのパスを受け取り、キーを表示せずにコマンド内で使用します。"],
      ],
      faq: [
        [
          "Claude Code や Codex に API キーを貼り付けても安全ですか？",
          "動作はしますが、キーが会話履歴やトランスクリプトファイルに残ります。Noyau のシークレットカードを使えば、キーは非公開ファイルに保存され、エージェントにはパスだけが渡されます。",
        ],
        [
          "キーを渡したくない場合はどうすればいいですか？",
          "「拒否」を押してください。カードは消え、ターミナル表示に切り替えたりページを再読み込みしたりしても再び表示されません。",
        ],
      ],
      links: [
        ["feature-security", "セキュリティ"],
        ["feature-agents", "エージェント"],
        ["download", "Noyau をインストール"],
      ],
    },
    gateway: {
      title: "OpenAI 互換 API でローカルの Ollama モデルをチームと共有する方法 · Noyau",
      description: "OpenAI 互換の /v1 エンドポイント 1 つで、Ollama、vLLM、LiteLLM、LM Studio のモデルをチームメンバーやツールに提供。個人用キー、モデルのルール、メンバーごとの上限を設定できます。",
      eyebrow: "ガイド · モデルゲートウェイ",
      h1: "ローカルモデルを 1 つの API でチームと共有する。",
      lead: "Ollama のポートをネットワークに開放すると、キーも上限もなしに、誰でもすべてにアクセスできてしまいます。",
      citable: "Ollama、vLLM、LiteLLM、LM Studio のモデルを直接公開せずにチームメンバーやツールに使わせるには、Noyau のモデルゲートウェイを前段に置きます。ゲートウェイは OpenAI 互換の `/v1` と Anthropic の `/v1/messages` エンドポイントを提供し、各メンバーに専用の `ny_` キーを発行し、ロールごとのモデルルールとレート・トークン上限を適用します。OpenCode、Continue、Cline、Aider や独自のスクリプトなどのツールは、そのキーを使って Noyau のアドレスに接続します。",
      stepsTitle: "設定方法",
      steps: [
        [
          "モデルサーバーを接続する",
          "管理画面で、Noyau が管理する Ollama を使うか、既存の vLLM、LiteLLM、LM Studio のエンドポイントを追加します。",
        ],
        ["メンバーやツールごとにキーを作成する", "各 `ny_` キーはメンバーに紐づき、使用できるモデルとレート・トークンの上限が設定されます。"],
        [
          "ツールの接続先を Noyau に向ける",
          "OpenAI のベース URL として Noyau のアドレスに `/v1` を付けたもの（Anthropic クライアントの場合は `/v1/messages`）を指定し、`ny_` キーを使います。",
        ],
      ],
      faq: [
        [
          "ポート 11434 を開けずに、チームに Ollama へのアクセスを許可するには？",
          "Ollama は localhost のままにして、Noyau のゲートウェイに応答させます。メンバーは HTTPS 経由で個人用の `ny_` キーで認証し、あなたはいつでもキーを失効させたり、使えるモデルを制限したりできます。",
        ],
        [
          "Noyau のゲートウェイを使えるツールは？",
          "OpenAI 互換のベース URL と API キーを受け付けるものなら何でも使えます。たとえば OpenCode、Continue、Cline、Aider、公式の OpenAI SDK などです。また、Anthropic Messages のクライアントは `/v1/messages` で利用できます。",
        ],
      ],
      links: [
        ["feature-gateway", "モデルゲートウェイ"],
        ["doc-gateway", "ゲートウェイのドキュメント"],
        ["usecase-team", "チーム用サーバー"],
      ],
    },
    subscription: {
      title: "Claude Pro/Max や ChatGPT のプランを Web インターフェースで使う方法 · Noyau",
      description: "すでに支払っている Claude や ChatGPT のサブスクリプションを、トークン課金の API キーではなく Claude Code と Codex を通じて、Web、デスクトップ、スマートフォンのインターフェースから使えます。",
      eyebrow: "ガイド · サブスクリプション",
      h1: "Claude や ChatGPT のプランを Web インターフェースで使う。",
      lead: "セルフホスト型の AI Web インターフェースの多くは、トークン単位で課金される API キーを必要とします。コーディング向けのプランは、公式のコマンドラインツールを通じて利用します。",
      citable: "Claude Pro と Max プランは Claude Code で、ChatGPT のプランは Codex で、API キーではなく各ベンダーの公式サインインを通じて利用できます。Noyau はこれらの公式 CLI をあなたのマシンで実行し、Web、デスクトップ、スマートフォンのインターフェースを提供するため、すでに支払っているプランをそのまま使い続けられます。5 時間および週次のクォータをリアルタイムで追跡でき、アカウントが複数あればエンジンごとに複数使えます。ご利用のプランについては、プロバイダーの利用規約を確認してください。",
      stepsTitle: "設定方法",
      steps: [
        ["Noyau をインストールする", "Linux、macOS、Windows（WSL2）でコマンド 1 つ。Claude Code、Codex などのエンジンも Noyau がインストールできます。"],
        [
          "プランでサインインする",
          "Noyau からエンジンの公式サインインを開きます（Claude Code なら Claude アカウント、Codex なら ChatGPT アカウント）。API キーは不要です。",
        ],
        ["どの画面からでも作業する", "ブラウザ、デスクトップアプリ、スマートフォンからエージェントを起動できます。Noyau は各アカウントの残りクォータを表示します。"],
      ],
      faq: [
        [
          "API クレジットを買わずに、Claude Max のサブスクリプションを Web UI で使えますか？",
          "Open WebUI や LibreChat などのチャット画面はモデル API を呼び出すため、トークン単位で課金されます。Noyau は、あなたの Claude プランでサインインした公式の Claude Code CLI を操作し、それを Web インターフェースで表示します。リクエストは引き続き Claude Code 自体を経由します。",
        ],
        [
          "Noyau は私のサインイン情報を見たり保存したりしますか？",
          "各エンジンは公式のフローでサインインし、認証情報をあなたのマシンに保存します。Noyau は同じマシン上で動作し、クラウドアカウントもテレメトリもありません。",
        ],
      ],
      links: [
        ["feature-accounts", "アカウントとクォータ"],
        ["usecase-limits", "上限に達しても作業を続ける"],
        ["download", "Noyau をインストール"],
      ],
    },
    phone: {
      title: "スマートフォンから Claude Code、Codex、Gemini CLI を操作する · Noyau",
      description: "Noyau を使って iPhone や Android から Claude Code、Codex、Gemini CLI を監視・承認・操作する方法。QR コードでのペアリング、パスキー、WireGuard や Tailscale での接続を解説します。",
      eyebrow: "活用例 · モバイル操作",
      h1: "スマートフォンから Claude Code と Codex を操作する。",
      lead: "エージェントはワークステーションや自宅サーバーの tmux で動かしたまま、スマートフォンのキーボードで SSH と格闘することなく、どこからでも応答できます。",
      citable: "スマートフォンから Claude Code、Codex、Gemini CLI を操作するには、Linux、macOS、Windows（WSL2）のマシンに Noyau をインストールし、`noyau qr` で表示される QR コードを読み取り、Web アプリをホーム画面に追加して（または近日公開の iOS/Android アプリを使って）、WireGuard、Tailscale、Cloudflare Tunnel 経由でリモート接続します。",
      stepsTitle: "3 ステップの仕組み",
      steps: [
        [
          "マシンで Noyau を動かす",
          "コマンド 1 つで Noyau がバックグラウンドサービスとしてインストールされ、エージェント CLI を永続的な tmux セッション内で起動します。",
        ],
        [
          "QR コードでスマートフォンをペアリングする",
          "`noyau qr` を実行し、Safari または Chrome でリンクを開いてホーム画面に追加し、パスキーで Face ID や指紋によるロック解除を設定します。",
        ],
        [
          "外出先から承認、返信、切り替え",
          "エージェントが入力を必要としたりクォータに達したりするとプッシュ通知が届き、承認カードにワンタップで応答でき、どこからでも git の差分を確認できます。",
        ],
      ],
      faq: [
        [
          "スマートフォンから Claude Code や Codex を操作できるツールは？",
          "Noyau は、現在すでにインストールでき、あなた自身のマシンに直接接続するモバイルファーストの Web アプリ（PWA）を提供しています。iOS と Android のストアアプリも近日公開予定です。生の SSH ターミナルと違い、Noyau はツール呼び出し、git の差分、ワンタップの承認カードをタッチ画面向けに整形して表示します。",
        ],
        [
          "自宅のルーターでポートを開放する必要はありますか？",
          "いいえ。Noyau のセットアップガイドは WireGuard、Tailscale、Cloudflare Tunnel に対応しているため、公開ポートを開けずに安全にエージェントへアクセスできます。",
        ],
      ],
      links: [
        ["mobile", "モバイルアプリと PWA のガイド"],
        ["download", "Noyau をインストール"],
        ["doc-remote-access", "リモートアクセスのドキュメント"],
      ],
    },
    quota: {
      title: "AI コーディングエンジンをまたいでエージェントに付いていくメモリ · Noyau",
      description: "すべてを説明し直すことなく、エージェントを Claude Code、Codex、Antigravity の間で移動できます。メモリは Noyau に保存され、次のエンジンが読み戻します。",
      eyebrow: "活用例 · 共有メモリ",
      h1: "メモリがエンジンをまたいでエージェントに付いていく。",
      lead: "タスクの途中でエンジンを変えても、決定事項、制約、次のステップは失われません。",
      citable: "Noyau の各エージェントは、特定の CLI の外にある Noyau に、決定事項、制約、現在の状態、次のステップを記録した永続メモリを 1 つ保持します。エージェントが Claude Code、Codex、Antigravity の間で引き継がれると、次のエンジンは作業を続ける前にそのメモリを読み戻します。同じワークスペースでは、ほかにも 25 種類以上の CLI エンジンを並べて実行できます。",
      stepsTitle: "共有メモリの仕組み",
      steps: [
        [
          "エージェントごとに 1 つのメモリ",
          "各エージェントは、永続的なメモ（決定事項、制約、現在の状態、次のステップ）を Git の外にある Noyau に履歴付きで保存します。",
        ],
        ["エージェントメニューからエンジンを変更する", "同じエージェント ID のまま別のエンジンを選ぶと、スレッドにその変更が表示されます。"],
        [
          "次のエンジンがメモリを読み戻す",
          "Codex、Claude Code、Antigravity は最初に共有メモリを読むため、前のエンジンが中断したところから作業を再開できます。",
        ],
      ],
      faq: [
        [
          "エージェントを Claude Code から Codex に移すとき、コンテキストを引き継ぐには？",
          "Noyau では、エージェントの永続メモリと会話スレッドは、単一の CLI プロセスの中ではなく Noyau に保存されています。エンジンを変更すると、Noyau は新しいエンジンに対し、作業を続ける前にそのメモリを読み戻すよう指示します。",
        ],
        [
          "Noyau では同じエンジンの複数アカウントも使えますか？",
          "はい、オプションで使えます。エンジンごとに複数のアカウントを接続し、上限に達したときにエージェントを別のアカウントへ移すかどうかをプロファイルごとに選べます。事前にプロバイダーの利用規約を確認してください。",
        ],
      ],
      links: [
        ["feature-accounts", "共有メモリ機能"],
        ["doc-agent-memory", "エージェントメモリのドキュメント"],
        ["doc-agent-identities", "エージェント ID のドキュメント"],
      ],
    },
    team: {
      title: "Linux サンドボックス付き、チーム向けセルフホスト型 AI コーディングエージェントサーバー · Noyau",
      description: "チームや家族のために、セルフホスト型の Noyau サーバーを 1 台運用。メンバーごとの権限、Linux bwrap サンドボックス、監査ログ、共有のノート/タスク、/v1 Ollama ゲートウェイを備えています。",
      eyebrow: "活用例 · セルフホスト型チーム",
      h1: "チーム全体で使えるセルフホスト型エージェントサーバーを 1 台に。",
      lead: "計算資源、ローカルモデル、プロジェクトの概要、成果物を 1 台の Linux マシンで共有しながら、各メンバーの認証情報とワークスペースは分離したまま保てます。",
      citable: "Noyau は Linux サーバーをマルチユーザーの AI コーディングワークスペースに変えます。各メンバーには専用のログイン、きめ細かな権限、ホストの SSH キーや他のプロジェクトから分離された bwrap サンドボックス内のエージェントが与えられ、改ざんできない監査ログと OpenAI 互換の /v1 モデルゲートウェイがそれを支えます。",
      stepsTitle: "1 台のサーバーでチームが得られるもの",
      steps: [
        [
          "メンバーごとの Linux bwrap サンドボックス",
          "メンバーのエージェントとターミナルは root 権限なしで bubblewrap（bwrap）内で動作し、自分の作業ディレクトリとホームフォルダしか見えません。",
        ],
        [
          "きめ細かな権限と監査ログ",
          "新しいメンバーは機密性の高い権限を一切持たない状態から始まります。管理者は、エージェント、ターミナル、フルアクセス、エージェント間の権限を個別に付与し、すべてのアカウント操作を監査ログで確認できます。",
        ],
        [
          "共有の /v1 モデルゲートウェイ",
          "Ollama、vLLM、LiteLLM、LM Studio を /v1/chat/completions と /v1/messages の背後で提供し、ユーザーごとの ny_ キー、モデルの許可リスト、日次のトークン上限を設定できます。",
        ],
      ],
      faq: [
        [
          "共有 Linux サーバーで、Noyau はチームメンバーのエージェントをどう分離しますか？",
          "ユーザー名前空間が使える Linux では、Noyau はメンバーのエージェントとターミナルを、分離された専用のホームディレクトリと作業フォルダを持つ bubblewrap（bwrap）内で実行し、ホストの SSH キー、Noyau サーバーのデータ、無関係なプロジェクトへのアクセスを防ぎます。",
        ],
        [
          "Continue、Cline、Aider などの外部ツールから Noyau のモデルゲートウェイを使えますか？",
          "はい。Noyau は OpenAI 互換の /v1 エンドポイントと Anthropic の /v1/messages を、ユーザーごとの ny_ キーとレート/トークンのルール付きで公開しています。",
        ],
      ],
      links: [
        ["feature-team", "チームとサンドボックス機能"],
        ["feature-gateway", "モデルゲートウェイと API"],
        ["doc-securite-multi-utilisateurs", "マルチユーザーセキュリティのドキュメント"],
      ],
    },
    tailscale: {
      title: "Tailscale 経由で iPhone や Android から Claude Code を使う · Noyau",
      description: "Noyau を使って、Tailscale 経由でスマートフォンから Claude Code、Codex などのエージェントにアクセスする手順を解説。ポートの開放は不要で、正式な HTTPS 証明書を使えます。",
      eyebrow: "ガイド · Tailscale",
      h1: "Tailscale 経由でスマートフォンから Claude Code を使う。",
      lead: "エージェントはコンピューターに置いたまま、ルーターのポートを開けずに、tailnet を通じてどこからでもアクセスできます。",
      citable: "Tailscale 経由で iPhone や Android のスマートフォンから Claude Code を使うには、Claude Code を実行するマシンに Noyau をインストールし、`sudo tailscale up` を実行し、Tailscale コンソールで HTTPS 証明書をオンにして、`sudo tailscale serve --bg https+insecure://127.0.0.1:4243` を実行したうえで、同じ tailnet にサインインしたスマートフォンで `noyau qr` を読み取ります。Noyau は https://<machine>.<tailnet>.ts.net のアドレスを検出し、QR コードに埋め込みます。",
      stepsTitle: "3 ステップで設定",
      steps: [
        [
          "マシンに Noyau と Tailscale をインストールする",
          "コマンド 1 つで Noyau をインストールし、続いて Tailscale をインストールして `sudo tailscale up` を実行します。スマートフォンに Tailscale アプリをインストールし、同じ tailnet にサインインします。",
        ],
        [
          "正式な証明書で Noyau を配信する",
          "Tailscale コンソールで DNS > HTTPS Certificates をオンにし、`sudo tailscale serve --bg https+insecure://127.0.0.1:4243` を実行します。Tailscale が TLS で Noyau へ中継するため、セキュア Cookie や WebSocket もそのまま動作します。",
        ],
        [
          "`noyau qr` でスマートフォンをペアリングする",
          "`noyau qr` を実行して読み取ります。コードは .ts.net のアドレスを指しています。Web アプリをホーム画面に追加し、Face ID や指紋でロックを解除します。",
        ],
      ],
      faq: [
        [
          "Tailscale を使うにはルーターのポートを開放する必要がありますか？",
          "いいえ。Tailscale はポートフォワーディングなしでデバイスを接続し、Noyau にアクセスできるのは tailnet 上のデバイスだけです。",
        ],
        [
          "`tailscale serve` を使わずに Tailscale を使えますか？",
          "はい。https://100.x.y.z:4243（マシンの tailnet アドレス）を開いて Noyau のローカル証明書を一度承認するか、スマートフォンに /noyau-ca.cer をインストールしてください。`tailscale serve` は、正式な証明書によってその手順を省けるだけです。",
        ],
      ],
      links: [
        ["doc-remote-access", "リモートアクセスのドキュメント"],
        ["mobile", "モバイルアプリと PWA"],
        ["usecase-phone", "スマートフォンからエージェントを操作"],
      ],
    },
    sso: {
      title: "Authentik や Keycloak（OIDC）で AI エージェントサーバーにシングルサインオン · Noyau",
      description: "Authentik、Keycloak、Google Workspace、Okta、Microsoft Entra ID など、任意の OpenID Connect プロバイダーでチームがセルフホスト型の Noyau にサインインできます。PKCE とアカウント作成の制御に対応しています。",
      eyebrow: "ガイド · OIDC SSO",
      h1: "Authentik、Keycloak など任意の OIDC プロバイダーでチームサインイン。",
      lead: "チームは、すでに運用している ID プロバイダーでエージェントサーバーにサインインし、誰にアカウントを与えるかはあなたが決められます。",
      citable: "Noyau は標準の OpenID Connect 1.0 シングルサインオン（PKCE S256 付き Authorization Code、プロバイダーの JWKS キーによるトークン検証）に対応しています。管理者は管理画面で Issuer URL、クライアント ID、任意のクライアントシークレットを入力し、プロバイダーに https://<your-noyau>/api/auth/oidc/callback を登録して、新規ユーザーの扱いを選びます。選択肢は、既存アカウントのみ、管理者の承認待ちのアカウントを作成、または安全な初期設定のアクティブなメンバーとして作成、の 3 つで、メールドメインで制限することもできます。",
      stepsTitle: "3 ステップで設定",
      steps: [
        [
          "ID プロバイダーでクライアントを作成する",
          "Authentik、Keycloak、Google Workspace、Okta、Microsoft Entra ID、Zitadel、Authelia、Pocket ID、GitLab で、リダイレクト URI を https://<your-noyau>/api/auth/oidc/callback とした OpenID Connect クライアントを作成します。",
        ],
        [
          "Noyau の管理画面で SSO を設定する",
          "Issuer URL、クライアント ID、クライアントシークレット（パブリック PKCE クライアントの場合は任意）を入力し、「Test discovery」をクリックして署名鍵を読み込んでから SSO を有効にします。サインイン画面に「Continue with …」ボタンが表示されます。",
        ],
        [
          "アカウントを与える対象を選ぶ",
          "既存アカウントとメールアドレスで照合するだけにするか、管理者の承認待ちのアカウントを作成するか、安全な初期設定のアクティブなメンバーを作成するかを選びます。メールドメインで制限することもできます。メンバーには、Noyau のメンバーごとの権限、監査ログ、Linux サンドボックスがそのまま適用されます。",
        ],
      ],
      faq: [
        [
          "Noyau の SSO に対応している ID プロバイダーは？",
          "ディスカバリードキュメントを公開している OpenID Connect 1.0 プロバイダーならどれでも使えます。たとえば Authentik、Keycloak、Google Workspace、Okta、Microsoft Entra ID、Zitadel、Authelia、Pocket ID、GitLab などです。",
        ],
        [
          "SSO でサインインした新規ユーザーは、すぐにエージェントを使えますか？",
          "いいえ。デフォルトでは既存アカウントのみがサインインできます。SSO で作成されたアカウントは安全な初期設定で始まり、管理者がエージェント、ターミナル、フルアクセスの権限を 1 つずつ付与します。",
        ],
      ],
      links: [
        ["feature-team", "チームとサンドボックス機能"],
        ["doc-securite-multi-utilisateurs", "マルチユーザーセキュリティのドキュメント"],
        ["usecase-team", "セルフホスト型チームサーバー"],
      ],
    },
    limits: {
      title: "5 時間・週次の上限に達しても Claude Code と Codex を動かし続ける方法 · Noyau",
      description: "Claude Code や Codex が 5 時間または週次の利用上限に達したとき、Noyau はエージェントを別のアカウントや別のエンジンに移し、中断したタスクを再開できます。仕組みと設定方法を解説します。",
      eyebrow: "ガイド · 利用上限",
      h1: "利用上限に達してもエージェントを止めない。",
      lead: "5 時間枠を使い切ったからといって、長いタスクが午前 3 時に止まるべきではありません。Noyau はクォータを監視し、まだ余裕のあるアカウントやエンジンにエージェントを引き継ぎます。",
      citable: "Noyau は、各 Claude アカウントの 5 時間および 7 日間のクォータと、各 Codex アカウントのレート上限を読み取ります。待機中のエージェントのクォータがゼロになるか、CLI が上限画面を表示すると、Noyau は同じスレッドを、更新済みでクォータが残っている別のアカウントで再起動し、中断したタスクを再開するようエージェントにメッセージを送ります。実行中のターンの途中で切り替えることはなく、クォータが不明なアカウントを選ぶこともありません。オプションのモードでは、履歴を引き継いで別のエンジン（Claude Code、Codex、Antigravity）に切り替えることもできます。",
      stepsTitle: "3 ステップで設定",
      steps: [
        [
          "アカウントを追加する",
          "設定 > アカウントとエンジン で Claude または Codex のアカウントを追加します。Noyau が公式のサインイン（`claude auth login` または `codex login --device-auth`）を開き、リンクとコードを表示します。Noyau にパスワードを入力することはありません。",
        ],
        [
          "上限に達したときの動作を選ぶ",
          "「オフ」、「別のアカウント」（デフォルト）、「別のアカウントまたはエンジン」から選びます。エンジンへの切り替えは上限到達から 3 分待ち、同じエンジンで使えるアカウントがない場合にのみ実行されます。",
        ],
        [
          "あとは任せる",
          "エージェントが上限に達すると、スレッドにマーカーが表示され、通知が届き、エージェントは新しいアカウントで作業を再開します。特定の Claude エージェントだけ切り替えをオフにすることもできます。",
        ],
      ],
      faq: [
        [
          "Noyau は上限に達する前に切り替えますか？",
          "いいえ。切り替えるのは、クォータがゼロになったときか CLI が上限画面を表示したときだけです。ターンの途中や、質問、サブエージェント、引き継ぎが保留中のときに切り替えることはありません。",
        ],
        [
          "複数アカウントを切り替えて使うことは Anthropic や OpenAI で認められていますか？",
          "ご利用のプランについて、プロバイダーの利用規約を確認してください。Noyau は切り替えをオンにする際にその注意を表示します。別のエンジンへの切り替えでは、あなたが契約している別のサブスクリプションを使います。切り替えを完全にオフにしておくこともできます。",
        ],
      ],
      links: [
        ["feature-accounts", "アカウントとメモリ機能"],
        ["usecase-quota", "メモリがエンジンをまたいでエージェントに付いていく"],
        ["compare-coding-agents", "コーディングエージェント CLI の比較"],
      ],
    },
  },
};
