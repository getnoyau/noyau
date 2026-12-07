// SPDX-License-Identifier: AGPL-3.0-only
// Simplified Chinese SEO/GEO copy of getnoyau.com, translated from the en block of seo-pages.mjs.
export default {
  navCompare: "对比",
  navUsecases: "使用场景",
  sourcesTitle: "已核实来源（2026 年 11 月）",
  faqTitle: "常见问题",
  homeCitable: "Noyau 是一个免费、开源（AGPL-3.0）、可自托管的 AI 编程智能体控制中心。它在你自己的机器上用 tmux 运行 Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Grok Build、Pi 以及 ACP 智能体，为每个智能体提供一份跨引擎延续的持久记忆，并让你在电脑或手机上跟进和操控每一个智能体。",
  compareHub: {
    title: "Noyau 对比 Open WebUI、T3 Code、Timon、LibreChat、Paseo、Orca、Claude Code 和 Cursor Cloud Agents",
    description: "Noyau 与 Open WebUI、T3 Code、Timon、LibreChat、Paseo、Orca、Claude Code 和 Cursor Cloud Agents 的客观对比，所有事实均经核实：架构、智能体 CLI、跨引擎记忆、多用户 OIDC SSO、沙箱与许可证。",
    eyebrow: "对比",
    h1: "Noyau 与其他方案对比。",
    lead: "不同的自托管工具解决的是不同的问题。以下对比均可核实，依据的是各项目截至 2026 年 11 月的公开文档。",
    citable: "如果你需要基于 API 或 Ollama 的网页聊天，选 Open WebUI 或 LibreChat；如果你想要一个专注编程的应用，选 T3 Code 或 Paseo，想要一个面向单个开发者的智能体工作站，选 Timon；如果你需要常驻 tmux、能互相通信、执行定时任务并在不同引擎间共享同一份记忆的智能体，需要为每位团队成员提供 Linux 沙箱，以及一个共享的自托管工作区（笔记、看板任务、共享文件、/v1 网关），就选 Noyau。",
    cardsTitle: "详细对比",
    cards: [
      {
        key: "open-webui",
        title: "Noyau 对比 Open WebUI",
        summary: "智能体 CLI 控制台，对比带 Open Terminal 的成熟自托管模型聊天平台。",
      },
      {
        key: "t3-code",
        title: "Noyau 对比 T3 Code",
        summary: "具备跨引擎记忆和 bwrap 沙箱的多用户服务器，对比采用 MIT 许可证、专注编程的应用。",
      },
      {
        key: "timon",
        title: "Noyau 对比 Timon",
        summary: "免费的多用户、SSO 和按成员隔离的沙箱，对比打磨精良、团队功能需 Pro 方案的单用户工作站。",
      },
      {
        key: "librechat",
        title: "Noyau 对比 LibreChat",
        summary: "在 tmux 中编排终端编程智能体，对比以 API 为核心的多服务商聊天界面。",
      },
      {
        key: "paseo",
        title: "Noyau 对比 Paseo",
        summary: "多用户沙箱与跨引擎记忆，对比加密中继与插件注册表。",
      },
      {
        key: "orca",
        title: "Noyau 对比 Orca",
        summary: "具备跨引擎记忆的简洁工作区和多用户服务器，对比信息密集的 worktree IDE。",
      },
      {
        key: "claude-code",
        title: "Noyau 对比单独使用 Claude Code",
        summary: "自托管的多引擎工作区，对比搭配 Anthropic Remote Control 和 Claude 应用的 Claude Code。",
      },
      {
        key: "cursor-cloud-agents",
        title: "Noyau 对比 Cursor Cloud Agents",
        summary: "智能体运行在你自己的机器上并使用你已有的订阅，对比按用量计费的厂商云端虚拟机（现为 Grok Build）。",
      },
      {
        key: "coding-agents",
        title: "Claude Code vs Codex vs OpenCode vs Copilot vs Kiro",
        summary: "各款编程智能体 CLI 在 Noyau 中分别能用到什么：多账号、实时配额、触及上限时切换、记忆交接、会话恢复。",
      },
    ],
    faq: [
      [
        "有没有面向编程智能体 CLI 的开源 Open WebUI 替代品？",
        "Noyau 是一个 AGPL-3.0 开源的控制中心，专为编程智能体 CLI（Claude Code、Codex、Gemini CLI、OpenCode）打造，而不是面向模型聊天 API。Open WebUI 在通用模型聊天和 RAG 方面依然更强，而 Noyau 专注于 tmux 智能体会话、共享记忆、git worktree 和手机端操控。",
      ],
      [
        "Noyau 会取代 Claude Code、Codex 或 Gemini CLI 吗？",
        "不会。Noyau 启动并监管你机器上已安装的官方 CLI，使用你现有的订阅或 API 密钥，并把每个 tmux 会话变成一个易读的对话线程，同时可随时进入实时终端。",
      ],
      [
        "既然 Noyau 运行的是智能体 CLI，为什么还内置模型网关？",
        "Noyau 的 /v1 网关让其他本地工具（OpenCode、Continue、Cline、Aider 或脚本）通过按用户分配的 ny_ 密钥共享你的 Ollama、vLLM、LiteLLM 或 LM Studio 模型，并可设置速率和 token 限额。",
      ],
    ],
  },
  comparisons: {
    "open-webui": {
      title: "Noyau 对比 Open WebUI · 客观对比",
      description: "基于可核实的事实对比 Noyau 与 Open WebUI：智能体 CLI 与模型聊天、Open Terminal、多用户沙箱、配额账号池、模型网关和许可证。",
      eyebrow: "Noyau 对比 Open WebUI",
      h1: "Noyau 对比 Open WebUI",
      lead: "Open WebUI 是面向 Ollama 和 OpenAI 兼容模型的主流自托管网页聊天工具。Noyau 则是专为终端编程智能体 CLI 打造的自托管控制中心。",
      citable: "简而言之：Open WebUI 擅长与本地和云端模型 API 聊天、RAG 以及社区 Tools/Functions；Noyau 擅长在 tmux 中运行终端编程智能体（Claude Code、Codex、Gemini CLI、OpenCode），支持配额用尽时自动切换账号、跨引擎共享记忆、git worktree，并免费为每位成员提供 Linux bwrap 沙箱。",
      head: ["功能", "Noyau", "Open WebUI"],
      rows: [
        ["主要定位", "在 tmux 中运行 AI 编程智能体 CLI 的控制中心", "带 RAG、Tools 和 Open Terminal 的自托管 AI 聊天平台"],
        [
          "支持的编程 CLI",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Pi、ACP、自定义命令",
          "通过 Open Terminal 支持 Codex、Claude Code、Pi 和 ACP 智能体",
        ],
        ["配额账号池", "配额达到上限时自动切换到另一个账号或引擎", "文档未提及"],
        ["跨引擎记忆", "每个智能体的持久记忆存放在 Noyau 中，切换后会被重新读取", "在同一聊天线程内切换模型"],
        [
          "多用户与沙箱",
          "内置角色、审计日志以及每位成员独立的 Linux bwrap 沙箱（AGPL-3.0）",
          "RBAC 角色；单容器多用户 Open Terminal（免费），每用户独立容器（Terminals）需要 Enterprise 许可证",
        ],
        [
          "Git 与工作区",
          "每个智能体独立的 git worktree、diff、PR 起草、笔记、任务、实时服务地图",
          "侧重聊天、知识库、工作区提示词和 Tools",
        ],
        [
          "模型网关（/v1）",
          "有（OpenAI 和 Anthropic 格式，按用户分配 ny_ 密钥和限额）",
          "有（Ollama 和 OpenAI 兼容代理/pipelines）",
        ],
        ["许可证", "AGPL-3.0（可选商业许可证）", "Open WebUI License（BSD-3 加品牌条款）"],
      ],
      noyauWinsTitle: "什么时候选 Noyau",
      noyauWins: [
        "你已经订阅了 Claude Code、Codex 或 Gemini CLI，想在电脑或手机上操控它们。",
        "你希望某个账号触及 5 小时或 7 天配额窗口时，智能体仍能继续工作。",
        "你需要为每位团队成员提供隔离的 Linux bwrap 沙箱，又不想购买 Enterprise 许可证。",
      ],
      otherWinsTitle: "什么时候 Open WebUI 更合适",
      otherWins: [
        "你主要想要一个基于 Ollama 或 API 模型、功能丰富的 ChatGPT 式界面，并带文档 RAG 和图像生成。",
        "你需要一个庞大成熟的社区 Tools、Functions 和 Pipelines 生态。",
        "相比 AGPL-3.0，你更偏好宽松的 BSD-3 类许可证（需遵守其品牌条款）。",
      ],
      faq: [
        [
          "Noyau 能替代 Open WebUI 来使用本地 Ollama 模型吗？",
          "对于编程智能体和通过 Noyau /v1 网关及 OpenCode 调用 API 的本地工具来说可以；不过在日常模型聊天方面，Open WebUI 提供更丰富的通用聊天、RAG 和提示词库界面。",
        ],
        [
          "Open WebUI 的 Open Terminal 和 Noyau 有什么区别？",
          "Open Terminal 在 Open WebUI 内加入了智能体 CLI（单容器工作区免费，每用户独立容器需通过 Terminals 并使用其 Enterprise 许可证）。Noyau 则把智能体 CLI 作为核心，提供 tmux 持久化、结构化对话卡片、多账号与多引擎切换、跨引擎共享记忆，以及 AGPL-3.0 下的 bwrap 沙箱。",
        ],
      ],
      sources: [
        ["Open WebUI GitHub", "https://github.com/open-webui/open-webui"],
        ["Open WebUI License", "https://github.com/open-webui/open-webui/blob/main/LICENSE"],
        ["Open Terminal Agents", "https://docs.openwebui.com/features/open-terminal/agents"],
        ["Terminals 多用户", "https://docs.openwebui.com/features/open-terminal/advanced/multi-user"],
        ["为什么选择 Noyau", "/docs/why-noyau/"],
      ],
    },
    "t3-code": {
      title: "Noyau 对比 T3 Code · 客观对比",
      description: "对比 Noyau 与 T3 Code：MIT 与 AGPL-3.0、带跨引擎记忆的引擎交接、多用户 bwrap 沙箱、笔记/任务和移动应用。",
      eyebrow: "Noyau 对比 T3 Code",
      h1: "Noyau 对比 T3 Code",
      lead: "Noyau 和 T3 Code 都把 AI 编程智能体集中到统一的工作区中。T3 Code 专注于快速、精简的编程体验。Noyau 则在智能体工作区之外加入了持久记忆、项目知识、基础设施监控和多用户管理。选择最适合你工作方式的工具即可。",
      citable: "简而言之：T3 Code（MIT）是一款快速、精简的编程应用，提供 Git worktree、diff、引擎间委派以及 T3 Connect 远程访问。Noyau（AGPL-3.0）是一个自托管的智能体工作区，额外提供常驻 tmux 的智能体、定时任务、智能体间消息、跨引擎共享记忆、多用户 Linux 沙箱、笔记和任务，以及 /v1 模型网关。",
      head: ["功能", "Noyau", "T3 Code"],
      rows: [
        [
          "架构",
          "自托管服务器（持久 tmux 会话，systemd 或 Docker），配有 Web 应用/PWA 和 Electron 桌面应用；iPhone 和 Android 商店版应用正在等待审核",
          "桌面应用（macOS、Windows、Linux）、Web 应用以及已上架的 iOS/Android 应用，连接本地或远程服务器",
        ],
        [
          "智能体 CLI",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Grok Build、Pi、ACP 智能体、自定义命令",
          "Claude Code、Codex、OpenCode、Grok Build、Antigravity、Kiro、Pi、Muse Code、fx、任意 ACP 智能体",
        ],
        [
          "智能体编排",
          "计划功能（按配额节奏通宵运行）、定时任务和 cron、智能体间消息、由第二个模型审查、跟踪看板",
          "带引擎间委派的编程线程；定时任务；Labs 中的工作流（重启后恢复、计划任务、webhook、审批）",
        ],
        [
          "引擎交接与记忆",
          "每个智能体的持久记忆保存在 Noyau 中，切换引擎后会被重新读取",
          "在不同服务商之间进行可移植、有预算控制的历史交接",
        ],
        ["每个引擎多个账号", "每个引擎可接多个账号，实时显示配额，达到上限时自动切换", "一个工作账号和一个个人账号；有意不提供自动切换"],
        ["内置浏览器", "每个任务一个浏览器，你可以接管、标注和录制", "线程旁的预览浏览器，支持标注和录制"],
        [
          "多用户与沙箱",
          "多用户账号、角色、通行密钥、审计日志；在 Linux 上提供 bwrap + Landlock 沙箱",
          "按机器的托管策略和访客链接",
        ],
        [
          "工作区与运维",
          "笔记（支持导入 Obsidian/Notion）、看板任务、共享文件、实时机器与服务地图",
          "专注于编程会话、Git worktree 和 diff",
        ],
        ["AI 与语音控制", "Ctrl+K AI 命令栏和语音听写", "语音输入"],
        ["模型网关与本地模型", "OpenAI 和 Anthropic /v1 网关，按用户分配 ny_ 密钥和每日限额；支持 Ollama 和本地模型", "不支持本地模型；为外部智能体提供 MCP 访问"],
        ["使用数据", "无遥测", "默认开启基础使用事件，可通过 DO_NOT_TRACK=1 关闭"],
        ["许可证", "AGPL-3.0（可选商业许可证）", "MIT"],
      ],
      noyauWinsTitle: "什么时候选 Noyau",
      noyauWins: [
        "你希望智能体常驻在你的机器上运行、相互协作、执行定时任务，并在切换引擎时保留记忆。",
        "你想为团队提供一个自托管工作区：Linux 沙箱、审计日志、笔记、看板任务、共享文件和 /v1 网关。",
        "你想在电脑或手机上操控智能体，并让各引擎共享同一份记忆。",
        "你已经在用 T3 Code 或 Timon：Noyau 可以导入你的配置（见导入指南）。",
      ],
      otherWinsTitle: "什么时候 T3 Code 更合适",
      otherWins: [
        "你更偏好宽松的 MIT 许可证和一个专注编程的界面。",
        "你需要 T3 Connect 远程访问（最多 3 台主机免费），以及开箱即装的桌面安装包和已上架的 iOS/Android 应用。",
        "你想要快速、精简的编程体验，不需要额外的工作区模块。",
      ],
      faq: [
        [
          "Noyau 如何管理多个账号和引擎？",
          "你可以为每个引擎（例如 Claude 或 Codex）连接多个账号，并按配置文件选择：智能体是切换到下一个账号，还是转到另一个引擎并重新读取共享记忆。",
        ],
        [
          "Noyau 是否像 T3 Code 一样支持 git worktree 和智能体委派？",
          "支持。Noyau 中的每个智能体都可以在独立的 git worktree 和自己的分支上工作，智能体之间也可以互发消息、派生（fork）和委派任务。",
        ],
        ["我可以从 T3 Code 迁移到 Noyau 吗？", "可以。Noyau 能导入 T3 Code 或 Timon 的配置；导入指南列出了会迁移哪些内容。"],
      ],
      sources: [
        ["T3 Code GitHub", "https://github.com/pingdotgg/t3code"],
        ["T3 Code FAQ", "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md"],
        ["T3 Code Claude 服务商文档", "https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md"],
        ["T3 Code 远程访问", "https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md"],
        ["T3 Code 产品使用数据", "https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md"],
        ["导入你的 Timon 或 T3 Code 配置", "/docs/import-timon-t3-code/"],
        ["为什么选择 Noyau", "/docs/why-noyau/"],
      ],
    },
    timon: {
      title: "Noyau 对比 Timon · 客观对比",
      description: "基于可核实的事实对比 Noyau 与 Timon：两款 AGPL-3.0 智能体工作站，免费的多用户、SSO 和按成员隔离的沙箱对比 Pro 方案，以及审查流水线、通宵运行和手机访问。",
      eyebrow: "Noyau 对比 Timon",
      h1: "Noyau 对比 Timon",
      lead: "Timon 和 Noyau 很接近：两者都采用 AGPL-3.0，都在你自己的机器上运行你已经付费的智能体 CLI，都有看板、每个任务一个 git worktree、由第二个模型审查、通宵运行，以及配额用尽时的后备方案。它们的区别在于免费版面向谁，以及各自在单个开发者之外走了多远。",
      citable: "简而言之：Timon（AGPL-3.0 附插件例外条款，需签署 CLA，保留商标权）是一款打磨精良的智能体工作站，支持 Windows、macOS 和 Linux，提供编排器、编码-审查-合并流水线、可视化工作流、Chrome 扩展和签名插件；它的免费方案是一台机器上一个用户，带角色的多用户属于 Pro 方案，价格尚未公布。Noyau（AGPL-3.0，可选商业许可证）免费提供带角色的多用户、OIDC SSO、通行密钥和按成员隔离的 Linux 沙箱，让每个智能体在不同引擎间保留同一份记忆，并且从 v0.306.0 起也提供支持通宵运行的计划功能、第二个模型审查、每个任务一个浏览器以及 Multichat。",
      head: ["功能", "Noyau", "Timon"],
      rows: [
        [
          "架构",
          "自托管服务器（持久 tmux 会话，systemd 或 Docker），可安装到手机上的 Web 应用，桌面应用",
          "后台守护进程（systemd、launchd 或 Windows 计划任务），配有桌面应用和 Web 界面",
        ],
        [
          "智能体 CLI",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor、Copilot、Kiro、Grok Build、Pi、ACP 智能体、自定义命令",
          "Claude Code、Codex、GitHub Copilot、Grok、opencode、Pi、Kimi、Ollama Cloud、Hermes、任意 ACP 智能体、服务商插件",
        ],
        [
          "计划与通宵运行",
          "计划功能把一项工作拆成有先后顺序的部分，每部分指定一个引擎；可立即运行，也可按配额节奏在夜间运行，早上给出总结；定时任务和 cron",
          "编排器把一项工作拆成看板任务，每个角色指定一个模型；例行任务、cron、GitHub/GitLab webhook、可视化工作流、按配额节奏的通宵连续运行",
        ],
        ["合并前审查", "看板显示每个任务的分支、拉取请求和检查结果；可选由第二个模型审查", "编码、审查、合并流水线：每个任务一个 worktree，审查者使用另一个模型，合并者负责运行测试"],
        ["记忆与配额", "每个智能体一份持久记忆，切换账号或引擎后重新读取；每个引擎可接多个账号，实时显示配额", "智能体记忆和本地笔记库会注入后续任务；达到配额上限时，对话转到下一个后端"],
        ["多用户", "免费：账号、角色、OIDC SSO、通行密钥、审计日志", "免费方案：一台机器上一个用户；带角色和群组的多用户属于 Pro 和 Cloud 方案（价格未公布）"],
        [
          "人员之间的隔离",
          "在 Linux 上，每位成员的智能体和终端都运行在各自的 bwrap + Landlock 沙箱中",
          "所有任务都以 Timon 的系统账号运行；Linux 上由 Landlock 隔离，macOS 上由 macOS 沙箱隔离，Windows 上不隔离",
        ],
        [
          "浏览器与 Multichat",
          "每个任务一个浏览器，你可以接管、标注和录制；Multichat 把笔记、任务、文件和终端放在智能体旁边",
          "每个任务独立隔离的内置浏览器，支持标注和录制；最多九个智能体的 Multichat 网格；Chrome 扩展",
        ],
        ["手机", "可安装的 Web 应用，可直接回复推送通知，另有 Android APK；iPhone 和 Android 商店版应用正在等待审核", "手机上的 Web 界面，支持推送通知；Telegram"],
        ["工作区", "笔记、看板任务、共享文件、日历、实时机器与服务地图、OpenAI/Anthropic /v1 网关", "笔记库、Gmail/Calendar/Drive 连接器，以及来自签名插件的小组件、页面和主题"],
        ["使用数据", "无遥测", "匿名使用统计，默认开启，可以关闭"],
        ["许可证", "AGPL-3.0（可选商业许可证）", "AGPL-3.0-only，附插件例外条款；SDK 和模板采用 MIT；CLA"],
      ],
      noyauWinsTitle: "什么时候选 Noyau",
      noyauWins: [
        "你的团队现在就需要多用户、角色、OIDC SSO 和通行密钥，不想等付费方案公布价格。",
        "每位成员的智能体必须待在各自的 Linux 沙箱里，接触不到其他人的文件和密钥。",
        "你希望智能体换引擎时记忆也随之保留，并需要一个供其他工具使用的 /v1 网关。",
        "你已经在用 Timon 或 T3 Code：Noyau 可以导入你的配置（见导入指南）。",
      ],
      otherWinsTitle: "什么时候 Timon 更合适",
      otherWins: [
        "你在 Windows 或 macOS 上独自工作，想要原生的后台服务，以及对照签名发布清单校验的安装程序。",
        "你想要带命名角色（编码者、审查者、合并者）的编排器，以及可以回放运行记录的可视化工作流画布。",
        "你想要 Chrome 扩展、Telegram 访问、Gmail/Calendar/Drive 连接器，以及以 MIT 许可证发布在 npm 上的插件 SDK。",
      ],
      faq: [
        [
          "Timon 对团队免费吗？",
          "Timon 的免费方案面向一台机器上的一个用户。带角色的多用户账号属于其 Pro 和 Cloud 方案，截至 2026 年 12 月价格尚未公布。在 Noyau 中，带角色的多用户、OIDC SSO、通行密钥和按成员隔离的沙箱都是免费的。",
        ],
        ["Noyau 是 Timon 的分支吗？", "不是。它们是彼此独立的项目，都采用 AGPL-3.0，都驱动你已经登录的智能体 CLI；在团队、隔离和记忆方面，它们做出了不同的选择。"],
        ["我可以从 Timon 迁移到 Noyau 吗？", "可以。Noyau 能导入 Timon 或 T3 Code 的配置；导入指南列出了会迁移哪些内容。"],
      ],
      sources: [
        ["Timon GitHub（README）", "https://github.com/ai-timon/timon"],
        ["Timon LICENSING.md", "https://github.com/ai-timon/timon/blob/main/LICENSING.md"],
        ["Timon TRADEMARKS.md", "https://github.com/ai-timon/timon/blob/main/TRADEMARKS.md"],
        ["Timon 定价", "https://timon-ai.com/pricing"],
        ["Timon：多账号", "https://docs.timon-ai.com/usage/multi-user"],
        ["Timon：任务隔离", "https://docs.timon-ai.com/usage/mission-isolation"],
        ["Timon：隐私", "https://docs.timon-ai.com/usage/privacy"],
        ["Timon CHANGELOG", "https://github.com/ai-timon/timon/blob/main/CHANGELOG.md"],
        ["导入你的 Timon 或 T3 Code 配置", "/docs/import-timon-t3-code/"],
        ["Noyau 更新日志", "/changelog/"],
      ],
    },
    librechat: {
      title: "Noyau 对比 LibreChat · 客观对比",
      description: "对比 Noyau 与 LibreChat：在 tmux 中编排本地编程智能体 CLI，对比自托管的多服务商 API 聊天，以及 MCP、沙箱和费用。",
      eyebrow: "Noyau 对比 LibreChat",
      h1: "Noyau 对比 LibreChat",
      lead: "LibreChat 是一款功能全面、采用 MIT 许可证、面向 AI 模型 API 的网页聊天工具。Noyau 则是运行在你机器上的终端编程智能体控制中心。",
      citable: "简而言之：LibreChat 连接 LLM API（OpenAI、Anthropic、Google、AWS Bedrock、Ollama），提供丰富的网页聊天、Artifacts 和 Code Interpreter；Noyau 使用你现有的订阅，在 tmux 中运行本地编程智能体 CLI（Claude Code、Codex、Gemini CLI、OpenCode），提供实时终端访问、git worktree、多账号管理和跨引擎记忆。",
      head: ["功能", "Noyau", "LibreChat"],
      rows: [
        [
          "AI 运行方式",
          "在 tmux 中运行本地智能体 CLI（订阅或 API 密钥）",
          "直接调用 LLM API（API 密钥、Bedrock、Azure、Ollama）；v0.8.9 中提供实验性 BYOM",
        ],
        [
          "终端与 Git 工作流",
          "一键打开实时 xterm 终端、git worktree、逐轮 diff 和 PR",
          "网页聊天界面，带 Code Interpreter 和 React/HTML Artifacts",
        ],
        [
          "智能体协作",
          "智能体间消息总线、实时交流地图、共享项目文件和任务",
          "带 MCP 工具和文件搜索的智能体构建器",
        ],
        [
          "配额与引擎连续性",
          "配额用尽时自动切换账号池中的账号；携带记忆把线程迁移到其他 CLI",
          "在聊天中手动切换模型/预设",
        ],
        [
          "多用户与认证",
          "本地账号、通行密钥（Face ID/Touch ID）、角色、Linux bwrap 沙箱",
          "成熟的多用户认证、OAuth2/OIDC/LDAP、预设",
        ],
        [
          "模型网关（/v1）",
          "内置 OpenAI 和 Anthropic 网关，供外部工具使用",
          "调用端点；并非为下游 CLI 控制台而设计",
        ],
        ["许可证", "AGPL-3.0（可选商业许可证）", "MIT"],
      ],
      noyauWinsTitle: "什么时候选 Noyau",
      noyauWins: [
        "你想用自己的 Claude Pro/Max 或 ChatGPT/Codex CLI 订阅来驱动编程智能体，而不是按 token 支付 API 费用。",
        "你需要智能体在 git worktree 中修改真实的本地仓库，并能直接查看终端。",
        "你想在手机上监控和回复编程智能体，并接收推送通知。",
      ],
      otherWinsTitle: "什么时候 LibreChat 更合适",
      otherWins: [
        "你需要一个企业级的 ChatGPT 式网页应用，支持 OIDC/SAML/LDAP SSO，并采用 MIT 许可证。",
        "你的团队主要是和多个云端 API 聊天、构建 Artifacts 或使用基于浏览器的 Code Interpreter。",
        "你并不在 tmux 中运行本地 CLI 编程智能体。",
      ],
      faq: [
        [
          "Noyau 能和 LibreChat 一起用吗？",
          "可以。你可以让 LibreChat 连接 Noyau 的 /v1 模型网关，通过按用户分配的密钥和速率限制共享本地 Ollama 或 vLLM 模型，同时用 Noyau 监管终端编程智能体。",
        ],
        [
          "哪一个是为远程控制 Claude Code 而设计的？",
          "LibreChat 是为与模型 API 聊天而设计的。Noyau 则专为在 tmux 中运行的 Claude Code、Codex 和 Gemini CLI 会话打造，提供结构化工具卡片、审批提示和移动端通知。",
        ],
      ],
      sources: [
        ["LibreChat GitHub", "https://github.com/danny-avila/LibreChat"],
        ["LibreChat 文档", "https://www.librechat.ai/docs"],
        ["Noyau 功能", "/features/"],
      ],
    },
    paseo: {
      title: "Noyau 对比 Paseo · 客观对比",
      description: "对比 Noyau 与 Paseo：自托管 AI 编程智能体编排、多用户 bwrap 沙箱、多账号管理、跨引擎记忆，以及 Apache-2.0 与 AGPL-3.0。",
      eyebrow: "Noyau 对比 Paseo",
      h1: "Noyau 对比 Paseo",
      lead: "Noyau 和 Paseo 都在你自己的机器上运行编程智能体 CLI，并让你从桌面、网页和手机上操控它们。",
      citable: "简而言之：Paseo（Apache-2.0）提供并行 git worktree、智能体编排、公开插件注册表（paseo.sh/plugins）以及内置的端到端加密中继；Noyau（AGPL-3.0）则提供带角色、审计日志和 Linux bwrap 沙箱的多用户服务器，可配置的多账号与多引擎切换，持久的跨引擎记忆，内置笔记/任务/文件，以及 OpenAI 兼容的 /v1 模型网关。",
      head: ["功能", "Noyau", "Paseo"],
      rows: [
        [
          "在你机器上运行的智能体 CLI",
          "支持（Claude Code、Codex、Gemini CLI、OpenCode、ACP、自定义）",
          "支持（Claude Code、Codex、Copilot、OpenCode、Pi、Antigravity、Muse Code）",
        ],
        [
          "桌面、网页与手机",
          "目前提供 Web/PWA 和 Electron 桌面应用；iOS 和 Android 商店版应用即将推出",
          "支持（桌面、网页、原生 iOS 和 Android、CLI）",
        ],
        ["Git worktree 与智能体互通", "支持", "支持"],
        ["多用户服务器与沙箱", "支持：角色、审计日志、Linux bwrap 沙箱", "文档未提及"],
        ["多账号与引擎切换", "支持：可配置的跨账号和跨引擎切换 + 5 小时/7 天窗口", "文档未提及"],
        ["跨引擎共享记忆", "支持：每个智能体的持久记忆跨 CLI 共享", "文档未提及"],
        [
          "远程访问",
          "WireGuard、Tailscale、Cloudflare Tunnel、反向代理（Noyau Connect 即将推出）",
          "内置端到端加密中继（getpaseo/paseo-relay）或直连/Tailscale",
        ],
        ["插件与模型网关", "早期隔离插件 + /v1 OpenAI/Anthropic 网关", "公开插件注册表（paseo.sh/plugins）"],
        ["许可证", "AGPL-3.0（可选商业许可证）", "Apache-2.0"],
      ],
      noyauWinsTitle: "什么时候选 Noyau",
      noyauWins: [
        "你的团队或家人共用一台服务器，需要按用户分配权限、审计日志和 Linux bwrap 沙箱。",
        "你需要多账号管理，并希望 Claude Code、Codex 和 Gemini 共享同一份持久记忆。",
        "你希望在同一台自托管服务器上拥有项目笔记、看板任务、共享文件和 OpenAI 兼容的 /v1 网关。",
      ],
      otherWinsTitle: "什么时候 Paseo 更合适",
      otherWins: [
        "你更偏好 Apache-2.0 许可证、活跃的 Discord/Reddit 社区以及公开插件注册表（`paseo plugin add`）。",
        "你希望直接使用内置的端到端加密中继，无需配置 WireGuard 或 Tailscale。",
      ],
      faq: [
        [
          "用手机远程访问 Noyau 需要云中继吗？",
          "不需要。目前你可以通过 WireGuard、Tailscale、Cloudflare Tunnel 或你自己的 HTTPS 反向代理，零成本地从手机访问自托管的 Noyau。可选的 Noyau Connect 也即将推出。",
        ],
        [
          "Noyau 和 Paseo 在多用户隔离和插件方面有什么不同？",
          "Noyau 侧重多用户服务器，提供 Linux bwrap 沙箱、审计日志以及多账号/多引擎的连续性（另有早期隔离插件）；Paseo 则侧重 Apache-2.0 许可下的单守护进程编排，提供公开插件注册表和加密中继。",
        ],
      ],
      sources: [
        ["Paseo GitHub", "https://github.com/getpaseo/paseo"],
        ["Paseo 许可证（Apache-2.0）", "https://github.com/getpaseo/paseo/blob/main/LICENSE"],
        ["Paseo 插件", "https://paseo.sh/plugins"],
        ["Paseo Relay", "https://github.com/getpaseo/paseo-relay"],
      ],
    },
    orca: {
      title: "Noyau 对比 Orca · 客观对比",
      description: "对比 Noyau 与 Orca（stablyai/orca）：带跨引擎记忆、笔记和沙箱的简洁多用户智能体工作区，对比集成 Linear/Slack、信息密集的 worktree IDE。",
      eyebrow: "Noyau 对比 Orca",
      h1: "Noyau 对比 Orca",
      lead: "Noyau 和 Orca 都在并行的 Git worktree 中运行你自己的编程智能体 CLI，并让你在桌面和手机上跟进它们。",
      citable: "简而言之：Orca（stablyai/orca）是一款面向高级用户、信息密集的 worktree IDE，提供行内 diff 批注、Design Mode 浏览器检查以及 Slack 和 Linear 集成；Noyau（AGPL-3.0）提供更清爽、不杂乱的控制中心，带持久的跨引擎记忆、内置 Obsidian 笔记、看板任务和共享文件、实时机器/服务监控、多用户 Linux bwrap 沙箱，以及 OpenAI 兼容的 /v1 网关。",
      head: ["功能", "Noyau", "Orca"],
      rows: [
        [
          "界面与易用性",
          "以对话线程为中心的简洁界面（桌面和手机），复杂度循序渐进",
          "为重度高级用户打造的多窗格 worktree IDE，信息密集",
        ],
        [
          "在你机器上运行的智能体 CLI",
          "支持（Claude Code、Codex、Gemini CLI、OpenCode、Pi、Oh My Pi、ACP）",
          "支持（Claude Code、Codex、OpenCode、Pi、Grok）",
        ],
        ["跨引擎延续同一线程", "支持：每个智能体的持久记忆跨 CLI 延续", "不支持（每个 worktree 是独立的智能体会话）"],
        [
          "工作区（笔记、任务、文件）",
          "内置 Obsidian 笔记、带交付证明的看板和共享文件",
          "仅限代码和 diff（使用外部 Linear/GitHub 看板）",
        ],
        ["多用户服务器与沙箱", "支持：角色、通行密钥/Face ID、审计日志、Linux bwrap 沙箱", "侧重单用户桌面/SSH"],
        ["机器与服务地图", "实时 systemd/Docker 地图、日志、修复和节能休眠", "无"],
        [
          "Diff 审查与浏览器预览",
          "内置 diff、Git、回退和多视口浏览器预览",
          "带批注的 diff 审查和 Chromium Design Mode",
        ],
        ["集成", "GitHub PR、MCP、OpenAI/Anthropic /v1 网关", "GitHub、Linear、Slack companion、orca-mcp"],
      ],
      noyauWinsTitle: "什么时候选 Noyau",
      noyauWins: [
        "你想要一个简洁、清爽的界面，在手机上也能顺手使用，而不是杂乱的多窗格 IDE。",
        "你希望同一份智能体记忆能让一个线程从 Claude Code 延续到 Codex，并支持多账号配额切换。",
        "你希望在一个自托管工具里同时拥有笔记、看板任务、共享文件、实时机器监控和带沙箱的多用户服务器。",
      ],
      otherWinsTitle: "什么时候 Orca 更合适",
      otherWins: [
        "你喜欢信息密集的 IDE 式多窗格控制台，需要把提示词分发到多个 worktree，并深度使用 Linear/Slack 工作流。",
        "你非常依赖逐行 diff 批注包和 Chromium Design Mode 元素检查。",
      ],
      faq: [
        [
          "Noyau 和 Orca 在日常使用中有什么区别？",
          "Orca 把 worktree、diff、浏览器检查和 Linear/Slack 集中到一个信息密集的桌面 IDE 中。Noyau 则在桌面和手机上都保持界面清爽易读，同时提供跨引擎共享记忆、笔记/看板/文件、机器监控和多用户 Linux 沙箱。",
        ],
        [
          "Noyau 也能把智能体隔离在 Git worktree 中吗？",
          "可以。Noyau 支持每个智能体独立的 Git 分支和 worktree、实时 diff 和回退，在 Linux 上还提供多用户沙箱。",
        ],
      ],
      sources: [
        ["Orca GitHub", "https://github.com/stablyai/orca"],
      ],
    },
    "claude-code": {
      title: "Noyau 对比单独使用 Claude Code（Remote Control）· 客观对比",
      description: "已经在用 Claude Code，还需要 Noyau 吗？对比搭配 Remote Control 和 Claude 应用的 Claude Code 与 Noyau：引擎、跨引擎记忆、数据路径、账号和团队。",
      eyebrow: "Noyau 对比单独使用 Claude Code",
      h1: "Noyau 对比单独使用 Claude Code",
      lead: "Noyau 并不取代 Claude Code，而是运行它。真正的问题在于：搭配 Anthropic 官方 Remote Control 的 Claude Code 对你来说是否已经够用，还是你需要围绕它搭建一个自托管工作区。",
      citable: "简而言之：Claude Code 的 Remote Control 通过 Anthropic API，把你机器上运行的 Claude Code 会话连接到 claude.ai/code 以及 Claude iOS/Android 应用（适用于 Pro、Max、Ultra、Team 或 Enterprise 计划；不支持 API 密钥）。Noyau 是一个免费、开源（AGPL-3.0）的自托管工作区，在 tmux 中把 Claude Code 与 Codex、Gemini CLI、OpenCode 等 CLI 放在一起运行，为每个智能体保留一份跨引擎记忆，可在触及配额上限时切换账号，并从你自己的机器上提供界面。",
      head: ["功能", "Noyau", "单独使用 Claude Code"],
      rows: [
        [
          "它是什么",
          "运行并监管智能体 CLI（包括 Claude Code）的自托管工作区",
          "Anthropic 官方编程智能体（终端、IDE、桌面应用、网页）",
        ],
        [
          "手机和浏览器访问",
          "由你的机器通过局域网、Tailscale、WireGuard 或你的反向代理提供 Web 应用/PWA；iOS 和 Android 商店版应用即将推出",
          "通过 claude.ai/code 和 Claude iOS/Android 应用使用 Remote Control",
        ],
        [
          "对话数据经过哪里",
          "在你的设备和你的机器之间传输；提示词只发送给你使用的 AI 服务商",
          "经由 Anthropic API 转发；连接 Remote Control 期间，对话记录存储在 Anthropic 服务器上",
        ],
        [
          "引擎",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Grok Build、Copilot、Kiro、Pi、ACP 智能体、自定义命令",
          "Claude 模型",
        ],
        [
          "跨引擎记忆",
          "每个智能体一份持久记忆，切换引擎时会被重新读取",
          "CLAUDE.md 和自动记忆，仅限 Claude Code 内部",
        ],
        [
          "多个账号",
          "每个配置文件可添加多个 Claude 账号；可选在触及 5 小时或 7 天上限时切换到另一个账号或引擎",
          "同一时间只能登录一个账号，通过 /login 切换",
        ],
        [
          "团队",
          "多用户服务器：角色、通行密钥、OIDC SSO、审计日志、每位成员独立的 Linux bwrap 沙箱",
          "在 Anthropic 管理设置中管理的 Team 和 Enterprise 计划",
        ],
        [
          "支持的登录方式",
          "与 Claude Code 相同：claude.ai 订阅、API 密钥、Bedrock、网关",
          "Remote Control 需要 claude.ai 计划；使用 API 密钥、Bedrock、自定义 ANTHROPIC_BASE_URL 或 Zero Data Retention 时不可用",
        ],
        ["许可证", "AGPL-3.0，免费（可选商业许可证）", "专有软件，包含在 Claude 计划中"],
      ],
      noyauWinsTitle: "什么时候加上 Noyau",
      noyauWins: [
        "你使用不止一个引擎（Claude Code 加上 Codex、Gemini CLI 或 OpenCode），希望把它们集中在一处并共享记忆。",
        "你希望远程访问不依赖厂商中继，包括在使用 API 密钥、Bedrock 或网关、Remote Control 无法使用的情况下。",
        "你和团队或家人共用这台机器，需要独立账号、SSO、审计日志和沙箱。",
      ],
      otherWinsTitle: "什么时候单独使用 Claude Code 就够了",
      otherWins: [
        "你只用 Claude Code，希望通过手机上的 Claude 应用走官方方案，不想自己运行服务器。",
        "你想端到端使用 Anthropic 的集成功能：云端会话、Claude Desktop、子智能体以及跨设备同步的工作流。",
        "你订阅了 Claude 计划，不需要其他引擎、共享记忆或团队管理。",
      ],
      faq: [
        [
          "装了 Noyau 之后还需要 Claude Code 吗？",
          "需要。Noyau 会用你自己的登录启动你机器上安装的官方 Claude Code CLI，并把每个会话显示为易读的对话线程，真实终端一键即达。",
        ],
        [
          "用 Noyau 的同时还能继续使用 Claude Code Remote Control 吗？",
          "可以。Remote Control 是 Claude Code 的功能，Noyau 不会关闭它。很多人用 Noyau 在一个自托管界面里监管所有智能体、引擎和账号，同时用 Claude 应用处理自己手动启动的会话。",
        ],
      ],
      sources: [
        ["Claude Code Remote Control", "https://code.claude.com/docs/en/remote-control"],
        ["Claude Code 概览", "https://code.claude.com/docs/en/overview"],
        ["网页版 Claude Code", "https://code.claude.com/docs/en/claude-code-on-the-web"],
        ["为什么选择 Noyau", "/docs/why-noyau/"],
      ],
    },
    "cursor-cloud-agents": {
      title: "Noyau 对比 Cursor Cloud Agents（Grok Build，原 Background Agents）· 客观对比",
      description: "对比 Noyau 与 Cursor Cloud Agents（现为 Grok Build Cloud Agents，原 Background Agents）：你自己的机器与厂商云端虚拟机、引擎、订阅、团队访问和费用。",
      eyebrow: "Noyau 对比 Cursor Cloud Agents",
      h1: "Noyau 对比 Cursor Cloud Agents",
      lead: "Cursor 的 Background Agents 已更名为 Cloud Agents，现在的文档以 Grok Build 名义发布。它们运行在厂商托管的云端虚拟机中。Noyau 则在你自己拥有的机器上运行智能体。",
      citable: "简而言之：Cursor Cloud Agents（现为 Grok Build Cloud Agents，原 Background Agents）会把你的仓库克隆到隔离的云端虚拟机中，可以在你的电脑关机时并行运行多个智能体，可以从桌面应用、cursor.com/agents、iOS、Slack、GitHub、Linear 或 API 启动，并消耗付费计划的用量。Noyau 则在你自己的电脑或服务器上，用你已有的订阅运行 Claude Code、Codex、Gemini CLI、Cursor CLI 及其他智能体，每个智能体拥有一份跨引擎记忆，并提供面向桌面和手机的自托管界面。",
      head: ["功能", "Noyau", "Cursor Cloud Agents"],
      rows: [
        [
          "智能体运行位置",
          "你自己的电脑或服务器，在持久的 tmux 会话中",
          "厂商托管的隔离云端虚拟机（可使用自托管机器执行工具）",
        ],
        [
          "代码访问",
          "你本地的工作副本和 git worktree；无需上传任何内容",
          "从 GitHub、GitLab、Azure DevOps 或 Bitbucket 克隆仓库；修改推送到某个分支",
        ],
        [
          "引擎与模型",
          "Claude Code、Codex、Gemini CLI、OpenCode、Antigravity、Cursor CLI、Grok Build、Copilot、Kiro、Pi、ACP 智能体",
          "厂商智能体内精选的一批模型",
        ],
        [
          "费用",
          "免费开源；使用你已有的订阅或 API 密钥",
          "按模型费率消耗计划用量；需要 Premium、Teams、Enterprise 或旧版付费计划",
        ],
        [
          "从哪里启动和操控智能体",
          "Web 应用/PWA 和桌面应用；手机通过局域网、VPN 或隧道访问",
          "桌面应用、cursor.com/agents、iOS 应用、Android PWA、Slack、Teams、GitHub、Linear、Jira、API",
        ],
        ["电脑关机时能否运行", "仅当 Noyau 运行在常开的机器上（家用服务器、VPS）", "能"],
        ["跨引擎记忆", "每个智能体一份持久记忆，切换引擎后会被重新读取", "限于厂商智能体内部"],
        [
          "团队",
          "自托管账号、角色、OIDC SSO、审计日志、每位成员独立的 Linux bwrap 沙箱",
          "厂商团队，提供共享智能体、团队服务账号和仓库访问权限检查",
        ],
        ["许可证", "AGPL-3.0（可选商业许可证）", "专有托管服务"],
      ],
      noyauWinsTitle: "什么时候选 Noyau",
      noyauWins: [
        "你希望代码、密钥和智能体都留在你自己的机器或服务器上，而不是放在厂商的虚拟机里。",
        "你已经在为 Claude Code、Codex 或 Gemini CLI 付费，不想每次运行智能体都再付一份用量账单。",
        "你混用多个引擎，希望每个智能体有一份记忆、支持多账号切换，并拥有自托管的团队工作区。",
      ],
      otherWinsTitle: "什么时候 Cursor Cloud Agents 更合适",
      otherWins: [
        "你想并行运行大量智能体而无需让任何机器保持开机，并使用托管云环境、快照和远程桌面控制。",
        "你的团队在 Slack、Linear、Jira 或 GitHub 评论中工作，希望直接在那里启动智能体。",
        "你希望开箱即用地在可直接合并的 pull request 中附上截图、视频和日志。",
      ],
      faq: [
        [
          "Cursor 的 Background Agents 和 Cloud Agents 是一回事吗？",
          "是的。Background Agents 已更名为 Cloud Agents，现在的文档以 Grok Build 名义介绍它们。它们运行在隔离的云端虚拟机中，而不是你的笔记本上。",
        ],
        [
          "有没有可以自托管的 Cursor 后台智能体替代方案？",
          "Noyau 就是一个：它让智能体在你自己的电脑或服务器上的 tmux 中持续运行，让你在电脑或手机上启动和跟进它们，并支持 Claude Code、Codex、Gemini CLI、OpenCode 和 Cursor CLI。代价是运行 Noyau 的机器必须保持开机。",
        ],
      ],
      sources: [
        ["Cloud Agents 文档", "https://docs.grok.com/build/agents-window/cloud-agent"],
        ["为什么选择 Noyau", "/docs/why-noyau/"],
      ],
    },
    "coding-agents": {
      title: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI（2026）· Noyau",
      description: "并排对比五款编程智能体 CLI：Claude Code、Codex、OpenCode、GitHub Copilot CLI 和 Kiro CLI。涵盖许可证、模型、多账号、实时配额、触及速率限制时切换以及在 Noyau 中的记忆交接。",
      eyebrow: "编程智能体 CLI 对比",
      h1: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI",
      lead: "你不必只选一个。Noyau 在你自己的机器上运行这五款 CLI，每个都在独立的 tmux 会话中，但它们的集成深度并不相同。下面是每一款能用到的功能。",
      citable: "简而言之：Noyau 在你自己的机器上用 tmux 运行 Claude Code、Codex、OpenCode、GitHub Copilot CLI、Kiro CLI 以及大约二十款其他智能体 CLI。Claude Code 和 Codex 的集成最深：支持多账号、实时 5 小时和每周配额、达到上限时自动切换到另一个账号，以及智能体转到其他引擎时的历史交接。OpenCode、Copilot CLI 和 Kiro CLI 支持模型选择器，并可恢复当前文件夹中的最近一次会话；Noyau 会为它们显示计划标识，但不读取其配额。",
      head: ["在 Noyau 中", "Claude Code", "Codex", "OpenCode", "Copilot CLI", "Kiro CLI"],
      rows: [
        ["开发方与许可证", "Anthropic，专有", "OpenAI，Apache-2.0", "开源，MIT", "GitHub，专有", "AWS，专有"],
        [
          "Noyau 的运行方式",
          "内置集成",
          "内置集成",
          "注册表中的 CLI，运行于 tmux",
          "注册表中的 CLI，运行于 tmux",
          "注册表中的 CLI，运行于 tmux",
        ],
        ["在浏览器中安装", "一键安装（管理员）", "一键安装（管理员）", "支持（npm）", "支持（npm）", "支持（安装脚本；Windows 上需手动）"],
        ["模型选择器", "支持，从已安装的 CLI 读取", "支持，来自 CLI 的模型缓存", "支持", "支持，固定列表", "支持"],
        ["会话恢复", "同一线程", "同一线程", "文件夹中的最近一次会话", "文件夹中的最近一次会话", "文件夹中的最近一次会话"],
        ["每个配置文件多个账号", "支持，另含 API 路由", "支持", "支持", "单一登录", "单一登录"],
        ["实时配额", "5 小时和 7 天窗口", "速率限制窗口", "仅显示计划标识", "仅显示计划标识", "仅显示计划标识"],
        [
          "达到上限时切换",
          "切换到另一个 Claude 账号，或切换到 Codex 或 Antigravity（需手动开启）",
          "切换到另一个 Codex 账号，或切换到 Claude 或 Antigravity（需手动开启）",
          "不支持",
          "不支持",
          "不支持",
        ],
        ["向其他引擎交接历史", "支持", "支持", "不支持", "不支持", "不支持"],
      ],
      noyauWinsTitle: "以下情况选 Claude Code 或 Codex",
      noyauWins: [
        "你会运行长时间任务，希望在触及 5 小时或每周上限时，Noyau 能在另一个账号或引擎上让任务继续。",
        "你想在不同引擎之间迁移智能体，并让新引擎读取它的历史。",
        "你想在一个界面上看到所有账号的配额。",
      ],
      otherWinsTitle: "以下情况选 OpenCode、Copilot CLI 或 Kiro CLI",
      otherWins: [
        "你想要一个可以自选模型服务商的开源智能体（OpenCode）。",
        "你的团队已经在付费使用 GitHub Copilot，或在使用 AWS 和 Kiro。",
        "你只需要智能体运行在一个可以从手机访问的持久会话中，并支持会话恢复和模型选择。",
      ],
      faq: [
        [
          "在 Noyau 里能同时运行 Claude Code、Codex 和 OpenCode 吗？",
          "可以。每个智能体都是你机器上独立的 tmux 会话，所以你可以在同一个项目里并排运行多个引擎，如果需要，还可以让每个引擎在各自的 Git worktree 中工作。",
        ],
        [
          "其他智能体或 ACP 智能体呢？",
          "Noyau 还收录了 Gemini CLI、Antigravity、Cursor CLI、Grok Build、Pi、Amp、Goose、Aider、Qwen Code 等，并为任何 Agent Client Protocol（ACP）智能体提供了通用入口：输入它的命令，Noyau 就会把它显示为一个对话线程。",
        ],
      ],
      sources: [
        ["Claude Code 概览", "https://code.claude.com/docs/en/overview"],
        ["Codex CLI", "https://developers.openai.com/codex/cli"],
        ["OpenCode 文档", "https://opencode.ai/docs"],
        ["GitHub Copilot CLI", "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli"],
        ["Kiro CLI", "https://kiro.dev/docs/cli/"],
        ["Agent Client Protocol", "https://agentclientprotocol.com"],
      ],
    },
  },
  usecasesHub: {
    title: "使用场景 · Noyau",
    description: "Noyau 的真实工作流：在手机上控制 Claude Code 和 Codex，携带记忆在引擎之间迁移智能体，搭建带沙箱的团队服务器。",
    eyebrow: "使用场景",
    h1: "大家用 Noyau 搭建和运行什么。",
    lead: "从随时随地工作的独立开发者，到共用一台 Linux 机器的小团队，这里有各种实用配置。",
    citable: "Noyau 覆盖常见的使用配置：在手机上操控 Claude Code、Codex 和 Gemini CLI；借助同一份共享记忆在引擎之间迁移长时间编程任务；搭建带 Linux bwrap 沙箱和 /v1 模型网关的多用户 AI 编程工作区；无需开放端口即可通过 Tailscale 访问智能体；在触及 5 小时或每周上限时让智能体继续工作；以及通过 OpenID Connect SSO（Authentik、Keycloak、Entra ID）进行团队登录。它的指南还解答了日常问题：Claude Code 或 Codex 完成时如何收到通知、如何在一个仓库中并行运行多个智能体、如何在终端或 SSH 关闭后保持运行、如何审查智能体的改动、如何定时运行智能体、如何在不把 API 密钥贴进聊天的情况下交给智能体、如何通过 OpenAI 兼容 API 与团队共享本地 Ollama 模型，以及如何在网页界面中使用 Claude 或 ChatGPT 订阅。",
    cards: [
      {
        key: "phone",
        title: "在手机上控制 Claude Code 和 Codex",
        summary: "扫码配对，用 Face ID 或指纹解锁，随时随地回复审批请求并接收推送通知。",
      },
      {
        key: "quota",
        title: "记忆随智能体跨引擎延续",
        summary: "在 Claude Code、Codex 或 Antigravity 之间迁移任务，下一个引擎会重新读取它的记忆。",
      },
      {
        key: "team",
        title: "为团队搭建带沙箱的 AI 智能体服务器",
        summary: "一台 Linux 服务器，为每位成员提供隔离的 bwrap 沙箱，并带审计日志、共享项目文件和 /v1 Ollama 网关。",
      },
      {
        key: "tailscale",
        title: "通过 Tailscale 在手机上使用 Claude Code",
        summary: "无需开放端口，使用真实 HTTPS 证书，二维码直接指向你的 .ts.net 地址。",
      },
      {
        key: "sso",
        title: "使用 Authentik 或 Keycloak 进行团队登录",
        summary: "带 PKCE 的 OpenID Connect SSO，可控的账号创建，并按成员分配权限。",
      },
      {
        key: "limits",
        title: "触及 5 小时或每周上限时让智能体继续工作",
        summary: "Noyau 把智能体切换到你的另一个账号，或在你允许时切换到另一个引擎，然后恢复任务。",
      },
      {
        key: "notify",
        title: "编程智能体完成或需要你时收到通知",
        summary: "智能体完成、提问或需要审批时，手机或电脑会收到推送；后台任务运行期间则保持安静。",
      },
      {
        key: "parallel",
        title: "在同一个仓库中并行运行多个编程智能体",
        summary: "每个智能体一个 git worktree 和分支，所有线程并排显示，并可查看每一轮的 diff。",
      },
      {
        key: "persistent",
        title: "关闭终端后 Claude Code 仍继续运行",
        summary: "每个智能体都运行在自己的 tmux 会话中：关闭标签页、应用或 SSH 都不会让它停止。",
      },
      {
        key: "review",
        title: "在合并到 main 之前审查 AI 智能体的改动",
        summary: "按轮次、未提交改动或整个分支查看 diff，工具调用附带退出码，然后生成提交和 pull request 草稿。",
      },
      {
        key: "schedule",
        title: "让 AI 编程智能体按计划自主工作",
        summary: "周期性提示词、webhook 触发和按周期推进的任务，带审批模式和通知。",
      },
      {
        key: "secrets",
        title: "把 API 密钥交给智能体，而不贴进聊天",
        summary: "密钥写入你机器上一个权限为 0600 的私有文件；智能体只拿到它的路径。",
      },
      {
        key: "gateway",
        title: "通过一个 API 与团队共享本地模型",
        summary: "在 Ollama 或 vLLM 前面提供一个 OpenAI 兼容的 /v1 端点，每人一个密钥，并单独设置模型和限额。",
      },
      {
        key: "subscription",
        title: "在网页界面中使用你的 Claude 或 ChatGPT 计划",
        summary: "用你的计划登录 Claude Code 和 Codex，在网页、桌面和手机界面中使用，并实时查看配额。",
      },
    ],
  },
  usecases: {
    notify: {
      title: "Claude Code 或 Codex 完成或需要审批时如何收到通知 · Noyau",
      description: "Claude Code、Codex 或 Gemini CLI 完成任务、等待回复或请求审批时，在手机或电脑上收到推送通知，无需一直盯着终端。",
      eyebrow: "指南 · 通知",
      h1: "编程智能体完成或需要你时收到通知。",
      lead: "不用再每隔几分钟看一眼终端：让智能体在完成、卡在某个问题或等待审批时主动告诉你。",
      citable: "要在 Claude Code、Codex 或 Gemini CLI 完成或需要审批时收到通知，就在 Noyau（免费、开源、自托管）中运行智能体。Noyau 会读取每个智能体的 hooks 和屏幕内容，在智能体等待回复、请求审批、完成本轮或配额重置时，向你的手机、桌面应用或浏览器发送推送通知。当智能体的后台命令或子智能体仍在运行时，它会保持安静；你还可以按引擎选择要接收哪些提醒。",
      stepsTitle: "三步完成设置",
      steps: [
        [
          "在 Noyau 中启动智能体",
          "一条命令即可把 Noyau 安装为后台服务；从中启动 Claude Code、Codex 或 Gemini CLI，每个都运行在你机器上独立的 tmux 会话中。",
        ],
        [
          "开启通知",
          "在 Web 应用、桌面应用（macOS、Windows、Linux）中允许通知，或在用 `noyau qr` 配对后的手机上允许通知。",
        ],
        [
          "直接从通知中回复",
          "点击通知即可打开智能体的对话线程：回答它的问题、批准或拒绝操作，或阅读最终回复。",
        ],
      ],
      faq: [
        [
          "怎样不盯着终端也能知道 Claude Code 跑完了？",
          "在 Noyau 中运行它。Claude Code 的 hooks 会上报每一轮结束和每一次审批请求；Noyau 会帮你配置好这些 hooks，并把它们转换为推送通知发送到你配对过的每台设备，附带返回对话线程的链接。",
        ],
        [
          "长时间后台任务运行时，会不会每隔几分钟就收到一条通知？",
          "不会。一轮结束后，Noyau 会等待约 20 秒，并在智能体的后台命令或子智能体仍在运行时保持安静，因此一个长任务最终只会产生一条“已完成”提醒。",
        ],
      ],
      links: [
        ["feature-phone", "手机应用"],
        ["mobile", "移动应用与 PWA"],
        ["download", "安装 Noyau"],
      ],
    },
    parallel: {
      title: "如何在一个仓库中并行运行多个 Claude Code 或 Codex 智能体 · Noyau",
      description: "在同一个项目上同时运行多个 AI 编程智能体而互不覆盖：每个智能体一个 git worktree 和分支，按轮次查看 diff，智能体之间还能相互协调。",
      eyebrow: "指南 · 并行智能体",
      h1: "在同一个仓库中并行运行多个编程智能体。",
      lead: "两个智能体编辑同一份检出代码，会相互覆盖对方的文件。给每个智能体分配独立的 worktree 和分支，并在一个界面上跟进所有智能体。",
      citable: "要在一个仓库中并行运行多个 Claude Code、Codex 或 Gemini CLI 智能体而不产生冲突，就在 Noyau 中启动它们，并开启“每个新智能体在独立的 git worktree 中工作”：每个智能体都会在单独文件夹中的专属分支上工作，Noyau 则并排显示所有线程、每一轮的 diff 以及哪些智能体仍在工作。每个分支准备好后由你合并；一组智能体还可以分工完成同一个任务并相互发消息。",
      stepsTitle: "操作方法",
      steps: [
        [
          "为项目开启 worktree",
          "在项目设置中开启“每个新智能体在独立的 git worktree 中工作”（或在项目的 noyau.json 中设置）。",
        ],
        [
          "每个任务启动一个智能体",
          "每个智能体都有自己的分支和文件夹；可以为每个智能体选择 Claude Code、Codex、Gemini CLI 或其他引擎。",
        ],
        [
          "审查并合并每个分支",
          "Git 面板按轮次或按分支显示每个智能体的 diff，并起草提交、推送和 pull request。",
        ],
      ],
      faq: [
        [
          "两个 AI 编程智能体能同时在同一个 git 仓库里工作吗？",
          "可以，只要每个智能体都在自己的 git worktree 中工作。Noyau 会为每个智能体在专属分支上创建一个 worktree，这样在你合并之前，它们的修改互不干扰。",
        ],
        [
          "智能体之间能相互协调，而不是各干各的吗？",
          "可以。“启动团队”会让多个智能体执行同一个任务：它们分工协作并相互发消息，每个智能体保留自己的对话线程供你跟进。",
        ],
      ],
      links: [
        ["feature-agents", "智能体与 Git"],
        ["feature-collaboration", "智能体团队"],
        ["doc-noyau-json", "noyau.json 中的 worktree"],
      ],
    },
    persistent: {
      title: "如何在关闭终端或 SSH 后让 Claude Code 继续运行 · Noyau",
      description: "关闭终端或浏览器标签页，或 SSH 连接断开时，让 Claude Code、Codex 和 Gemini CLI 继续运行：持久的 tmux 会话，可从任意设备重新打开。",
      eyebrow: "指南 · 持久智能体",
      h1: "关闭终端后 Claude Code 仍继续运行。",
      lead: "关掉终端、关掉标签页或 SSH 断线，都不应该让一个两小时的任务前功尽弃。",
      citable: "要在关闭终端或 SSH 断开后让 Claude Code、Codex 或 Gemini CLI 继续运行，就通过 Noyau 运行它们：每个智能体都运行在由后台服务管理的独立 tmux 会话中，因此关闭标签页、应用或连接后它仍会继续工作，并且能挺过 Noyau 的重启和更新。之后你可以在浏览器、桌面应用或手机上重新打开同一个对话线程。如果工作需要通宵进行，就把 Noyau 安装在一台常开的机器上，比如台式机、家用服务器或 VPS。",
      stepsTitle: "工作原理",
      steps: [
        [
          "在执行工作的机器上安装 Noyau",
          "它作为后台服务运行（Linux 上用 systemd，macOS 上用 LaunchAgent，Windows 上用 WSL2），并随机器开机自动启动。",
        ],
        ["从 Noyau 启动智能体", "每个智能体运行在自己的 tmux 会话中；关闭浏览器或桌面应用不会让它停止。"],
        ["随时随地回来查看", "从另一台电脑或手机打开对话线程；它工作期间你发送的消息会排队等候。"],
      ],
      faq: [
        [
          "为什么 SSH 断开后 Claude Code 就停了？",
          "因为它是作为该 shell 的子进程运行的。tmux 或 screen 可以让它保持运行，但你需要手动重新连接到原始终端。Noyau 会替你把每个智能体都放在 tmux 中运行，并在任意设备上以易读的对话线程显示。",
        ],
        [
          "Noyau 重启或更新时，智能体还会继续运行吗？",
          "会。智能体会话运行在 tmux 中，独立于 Noyau 服务器进程，Noyau 在重启或更新后会重新连接到这些会话。",
        ],
      ],
      links: [
        ["feature-collaboration", "后台智能体"],
        ["doc-remote-access", "远程访问"],
        ["download", "安装 Noyau"],
      ],
    },
    review: {
      title: "如何在合并前审查 AI 编程智能体的改动 · Noyau",
      description: "准确查看 Claude Code 或 Codex 改了什么：按轮次、未提交改动或整个分支查看 diff，工具调用附带退出码，并生成可供检查的提交和 pull request 草稿。",
      eyebrow: "指南 · 代码审查",
      h1: "在合并到 main 之前审查 AI 智能体的改动。",
      lead: "智能体一轮就可能改动几十个文件。在任何内容被合并之前，在它自己的分支上逐轮阅读它的改动。",
      citable: "要审查 Claude Code 或 Codex 等 AI 编程智能体所做的改动，就在 Noyau 中运行它：每个对话线程都有一个 Git 面板，显示每一轮的 diff、未提交的改动以及整个分支，并起草提交信息、推送和 pull request 供你检查。工具调用以卡片形式显示，附带退出码和输出。每个智能体使用一个 git worktree，它的工作就会留在自己的分支上，直到你合并为止。",
      stepsTitle: "三步审查流程",
      steps: [
        ["让智能体在自己的分支上工作", "在项目中开启每个智能体一个 worktree，让它的改动留在专属分支上。"],
        ["按轮次阅读 diff", "打开 Git 面板，查看每一轮改了什么、未提交的工作，或整个分支相对其基线的改动。"],
        ["提交、推送并创建 pull request", "Noyau 会起草提交信息和 pull request；你编辑后确认即可。"],
      ],
      faq: [
        [
          "怎么查看 Claude Code 修改了哪些文件？",
          "在 Noyau 中，每一轮的工具调用会归组为卡片，Git 面板则列出改动的文件及其 diff，可按该轮次、未提交的工作或整个分支查看。",
        ],
        [
          "不满意某一轮，能撤回吗？",
          "编辑发起这一轮的消息，智能体就会从这一轮之前重新开始对话。文件改动不会自动还原：需要在 Git 中丢弃，而当智能体在自己的分支上工作时，这一点很容易做到。",
        ],
      ],
      links: [
        ["feature-agents", "智能体与 Git"],
        ["doc-using", "使用 Noyau"],
        ["download", "安装 Noyau"],
      ],
    },
    schedule: {
      title: "如何让 AI 编程智能体每晚定时运行 · Noyau",
      description: "按计划或通过 webhook 运行 Claude Code、Codex 或其他编程智能体，或交给它一个按周期推进的任务，并配合审批模式和通知。",
      eyebrow: "指南 · 自动化",
      h1: "让 AI 编程智能体按计划自主工作。",
      lead: "每晚更新依赖、每周做一次审计、每次构建失败后修复：让智能体在一个对话线程中完成这些工作，你第二天早上就能查看。",
      citable: "要按计划运行 Claude Code、Codex 或其他编程智能体，就使用 Noyau 的自动化功能：为智能体安排周期性提示词，通过 webhook 触发提示词，或交给智能体一个任务，让它按周期推进直到交付。审批模式决定它可以不经询问做哪些事，当它需要你或完成时，你会收到通知。智能体运行在你自己的机器上，因此到时这台机器必须处于开机状态。",
      stepsTitle: "设置方法",
      steps: [
        ["选择项目和引擎", "选择智能体在哪里工作，以及由 Claude Code、Codex 还是其他引擎来运行。"],
        [
          "安排提示词或设定任务",
          "创建周期性提示词（每晚、每周一……）、webhook 触发器，或设定一个目标让智能体按周期推进的任务。",
        ],
        [
          "决定它可以自行做什么",
          "从四种审批模式中选择一种；超出范围的操作智能体会先询问，你可以直接在通知中回复。",
        ],
      ],
      faq: [
        [
          "Claude Code 能用 cron 定时运行吗？",
          "Claude Code 本身没有调度器。用 cron 任务运行 `claude -p` 虽然可行，但只会留下日志。Noyau 则把提示词安排在一个真正的智能体对话线程中，你可以阅读并继续，还带审批和通知。",
        ],
        [
          "电脑需要一直开着吗？",
          "需要。智能体运行在你的机器上，所以要把它们安排在届时处于开机状态的机器上，比如台式机、家用服务器或 VPS。",
        ],
      ],
      links: [
        ["feature-agents", "任务与自动化"],
        ["feature-phone", "通知"],
        ["doc-api", "Webhook 与 API"],
      ],
    },
    secrets: {
      title: "如何把 API 密钥交给 AI 编程智能体而不贴进聊天 · Noyau",
      description: "当 Claude Code 或 Codex 需要 API 密钥或 token 时，把它保存到你机器上的私有文件中而不是对话里，避免出现在聊天记录中。",
      eyebrow: "指南 · 密钥",
      h1: "把 API 密钥交给智能体，而不贴进聊天。",
      lead: "贴在提示词里的密钥会留在对话历史、对话记录文件中，有时还会进入提交。",
      citable: "当 Noyau 中运行的编程智能体需要 API 密钥或 token 时，Noyau 会显示一张“请求密钥”卡片，而不是让你把它贴进对话。密钥值会写入你机器上一个只有你的用户可读的私有文件（权限 0600），智能体只会收到该文件的路径，并被告知绝不显示其内容，因此密钥不会出现在聊天记录中。旧的密钥文件会在 24 小时后删除，被你拒绝的请求也不会再出现。",
      stepsTitle: "具体流程",
      steps: [
        ["智能体请求密钥", "Noyau 在智能体的回复中识别出该请求，并显示一张带有“安全保存”和“拒绝”的卡片。"],
        ["在卡片中输入密钥", "密钥直接写入服务器上权限为 0600 的私有文件，绝不会进入消息框或对话线程。"],
        ["智能体从文件中读取", "它拿到文件路径，在命令中使用密钥而不打印出来。"],
      ],
      faq: [
        [
          "把 API 密钥直接贴给 Claude Code 或 Codex 安全吗？",
          "能用，但密钥会留在对话历史和对话记录文件中。Noyau 的密钥卡片会把它保存在私有文件中，只把路径交给智能体。",
        ],
        [
          "如果我不想提供密钥怎么办？",
          "点击“拒绝”：卡片会消失且不会再出现，即使切换到终端视图或重新加载页面也一样。",
        ],
      ],
      links: [
        ["feature-security", "安全"],
        ["feature-agents", "智能体"],
        ["download", "安装 Noyau"],
      ],
    },
    gateway: {
      title: "如何通过 OpenAI 兼容 API 与团队共享本地 Ollama 模型 · Noyau",
      description: "通过一个 OpenAI 兼容的 /v1 端点，让同事和工具访问你的 Ollama、vLLM、LiteLLM 或 LM Studio 模型，每人一个专属密钥，并单独设置模型规则和限额。",
      eyebrow: "指南 · 模型网关",
      h1: "通过一个 API 与团队共享本地模型。",
      lead: "把 Ollama 的端口直接开放到网络上，等于让所有人无密钥、无限额地使用一切。",
      citable: "要让同事和工具使用你的 Ollama、vLLM、LiteLLM 或 LM Studio 模型而不直接暴露它们，就在前面加上 Noyau 的模型网关：它提供 OpenAI 兼容的 `/v1` 和 Anthropic `/v1/messages` 端点，为每个人分配专属的 `ny_` 密钥，并按角色应用模型规则以及速率和 token 限额。OpenCode、Continue、Cline、Aider 或你自己的脚本等工具，只需使用 Noyau 的地址和该密钥即可。",
      stepsTitle: "设置方法",
      steps: [
        [
          "连接你的模型服务器",
          "在“管理”中使用 Noyau 托管的 Ollama，或添加现有的 vLLM、LiteLLM 或 LM Studio 端点。",
        ],
        ["为每个人或工具创建密钥", "每个 `ny_` 密钥归属于一位成员，并设定其可用的模型以及速率和 token 限额。"],
        [
          "让工具指向 Noyau",
          "将 Noyau 的地址加上 `/v1` 作为 OpenAI base URL（Anthropic 客户端则用 `/v1/messages`），并使用 `ny_` 密钥。",
        ],
      ],
      faq: [
        [
          "不开放 11434 端口，怎么让团队访问 Ollama？",
          "让 Ollama 继续只监听 localhost，由 Noyau 的网关来响应请求：成员通过 HTTPS 使用个人 `ny_` 密钥认证，你可以随时吊销密钥或限制其可用模型。",
        ],
        [
          "哪些工具可以使用 Noyau 网关？",
          "任何支持 OpenAI 兼容 base URL 和 API 密钥的工具，例如 OpenCode、Continue、Cline、Aider 或官方 OpenAI SDK，以及在 `/v1/messages` 上使用的 Anthropic Messages 客户端。",
        ],
      ],
      links: [
        ["feature-gateway", "模型网关"],
        ["doc-gateway", "网关文档"],
        ["usecase-team", "团队服务器"],
      ],
    },
    subscription: {
      title: "如何在网页界面中使用 Claude Pro/Max 或 ChatGPT 计划 · Noyau",
      description: "通过 Claude Code 和 Codex，在网页、桌面或手机界面中使用你已经付费的 Claude 或 ChatGPT 订阅，而不是按 token 计费的 API 密钥。",
      eyebrow: "指南 · 订阅",
      h1: "在网页界面中使用你的 Claude 或 ChatGPT 计划。",
      lead: "大多数自托管 AI 网页界面都需要按 token 计费的 API 密钥。而编程计划要通过官方命令行工具来使用。",
      citable: "Claude Pro 和 Max 计划可在 Claude Code 中使用，ChatGPT 计划可在 Codex 中使用，靠的都是各厂商的官方登录，而不是 API 密钥。Noyau 在你的机器上运行这些官方 CLI，并为它们提供网页、桌面和手机界面，让你继续使用已经付费的计划，同时实时跟踪 5 小时和每周配额；如果你有多个账号，每个引擎还可以添加多个账号。请查阅你所用服务商针对你的计划的条款。",
      stepsTitle: "设置方法",
      steps: [
        ["安装 Noyau", "在 Linux、macOS 或 Windows（WSL2）上一条命令即可安装；Noyau 可以为你安装 Claude Code、Codex 及其他引擎。"],
        [
          "用你的计划登录",
          "在 Noyau 中打开引擎的官方登录（Claude Code 使用你的 Claude 账号，Codex 使用你的 ChatGPT 账号）；无需 API 密钥。",
        ],
        ["在任意屏幕上工作", "从浏览器、桌面应用或手机启动智能体；Noyau 会显示每个账号的剩余配额。"],
      ],
      faq: [
        [
          "能在网页界面里用 Claude Max 订阅，而不是花钱买 API 额度吗？",
          "Open WebUI 或 LibreChat 等聊天界面调用的是按 token 计费的模型 API。Noyau 驱动的是用你的 Claude 计划登录的官方 Claude Code CLI，并在网页界面中显示它；请求仍然由 Claude Code 自己发出。",
        ],
        [
          "Noyau 能看到或存储我的登录信息吗？",
          "每个引擎都通过其官方流程登录，并把凭据保存在你的机器上。Noyau 也运行在同一台机器上，没有云端账号，也没有遥测。",
        ],
      ],
      links: [
        ["feature-accounts", "账号与配额"],
        ["usecase-limits", "触及上限时继续工作"],
        ["download", "安装 Noyau"],
      ],
    },
    phone: {
      title: "在手机上控制 Claude Code、Codex 和 Gemini CLI · Noyau",
      description: "如何使用 Noyau 在 iPhone 或 Android 上监控、审批和操控 Claude Code、Codex 和 Gemini CLI：扫码配对、通行密钥，以及 WireGuard 或 Tailscale。",
      eyebrow: "使用场景 · 手机控制",
      h1: "在手机上控制 Claude Code 和 Codex。",
      lead: "让智能体在你的工作站或家用服务器上的 tmux 中持续运行，随时随地回复它们，不必在手机键盘上折腾 SSH。",
      citable: "要在手机上控制 Claude Code、Codex 或 Gemini CLI，就在你的 Linux、macOS 或 Windows（WSL2）机器上安装 Noyau，扫描 `noyau qr` 显示的二维码，把 Web 应用添加到主屏幕（或使用即将推出的 iOS/Android 应用），并通过 WireGuard、Tailscale 或 Cloudflare Tunnel 远程连接。",
      stepsTitle: "三步即可上手",
      steps: [
        [
          "在你的机器上运行 Noyau",
          "一条命令即可把 Noyau 安装为后台服务，并在持久的 tmux 会话中启动你的智能体 CLI。",
        ],
        [
          "扫码配对手机",
          "运行 `noyau qr`，在 Safari 或 Chrome 中打开链接，添加到主屏幕，并通过通行密钥用 Face ID 或指纹解锁。",
        ],
        [
          "随时随地审批、回复和切换",
          "智能体需要输入或触及配额时接收推送通知，一键回复审批卡片，并随时随地查看 git diff。",
        ],
      ],
      faq: [
        [
          "有什么界面能在手机上控制 Claude Code 和 Codex？",
          "Noyau 提供移动优先的 Web 应用（PWA），现在即可安装，并直接连接你自己的机器；iOS 和 Android 商店版应用即将推出。与原始 SSH 终端不同，Noyau 会把工具调用、git diff 和一键审批卡片排版成适合触屏的样式。",
        ],
        [
          "需要在家用路由器上开放端口吗？",
          "不需要。Noyau 的设置指南支持 WireGuard、Tailscale 和 Cloudflare Tunnel，让你无需开放公网端口即可安全访问智能体。",
        ],
      ],
      links: [
        ["mobile", "移动应用与 PWA 指南"],
        ["download", "安装 Noyau"],
        ["doc-remote-access", "远程访问文档"],
      ],
    },
    quota: {
      title: "随智能体跨 AI 编程引擎延续的记忆 · Noyau",
      description: "在 Claude Code、Codex 和 Antigravity 之间迁移智能体，无需从头解释一切：它的记忆保存在 Noyau 中，会被下一个引擎重新读取。",
      eyebrow: "使用场景 · 共享记忆",
      h1: "记忆随智能体跨引擎延续。",
      lead: "在任务进行到一半时更换引擎，也不会丢失已有的决策、约束和后续步骤。",
      citable: "每个 Noyau 智能体都在 Noyau 中保留一份持久记忆，独立于任何单个 CLI：决策、约束、当前状态和后续步骤。当智能体在 Claude Code、Codex 和 Antigravity 之间交接时，下一个引擎会先读取这份记忆再继续工作——同时还有 25 款以上的其他 CLI 引擎在同一个工作区中并行运行。",
      stepsTitle: "共享记忆的工作方式",
      steps: [
        [
          "每个智能体一份记忆",
          "每个智能体都在 Noyau 中保存持久笔记（决策、约束、当前状态、后续步骤），独立于 Git，并保留历史。",
        ],
        ["从智能体菜单更换引擎", "为同一个智能体身份选择另一个引擎；对话线程中会显示这次更换。"],
        [
          "下一个引擎重新读取记忆",
          "Codex、Claude Code 或 Antigravity 会先读取共享记忆，从而接着上一个引擎停下的地方继续。",
        ],
      ],
      faq: [
        [
          "把智能体从 Claude Code 换到 Codex，怎么保留上下文？",
          "在 Noyau 中，智能体的持久记忆和对话线程保存在 Noyau 中，而不是某个 CLI 进程内部。当你更换引擎时，Noyau 会让新引擎先读取这份记忆再继续。",
        ],
        [
          "Noyau 也能使用同一个引擎的多个账号吗？",
          "可以，作为可选功能。你可以为每个引擎连接多个账号，并按配置文件选择智能体在达到上限时是否切换到另一个账号；请先查阅服务商的条款。",
        ],
      ],
      links: [
        ["feature-accounts", "共享记忆功能"],
        ["doc-agent-memory", "智能体记忆文档"],
        ["doc-agent-identities", "智能体身份文档"],
      ],
    },
    team: {
      title: "带 Linux 沙箱的团队自托管 AI 编程智能体服务器 · Noyau",
      description: "为团队或家人运行一台自托管的 Noyau 服务器：按成员分配权限、Linux bwrap 沙箱、审计日志、共享笔记/任务以及 /v1 Ollama 网关。",
      eyebrow: "使用场景 · 自托管团队",
      h1: "一台自托管智能体服务器，服务整个团队。",
      lead: "在一台 Linux 机器上共享算力、本地模型、项目简报和交付物，同时让每位成员的凭据和工作区彼此隔离。",
      citable: "Noyau 能把一台 Linux 服务器变成多用户 AI 编程工作区：每位成员都有自己的登录、细粒度权限，以及在 bwrap 沙箱中运行、与主机 SSH 密钥和其他项目隔离的智能体，并配有不可篡改的审计日志和 OpenAI 兼容的 /v1 模型网关。",
      stepsTitle: "团队在一台服务器上能得到什么",
      steps: [
        [
          "每位成员独立的 Linux bwrap 沙箱",
          "成员的智能体和终端以非 root 身份在 bubblewrap（bwrap）中运行，只能看到自己的工作目录和主目录。",
        ],
        [
          "细粒度权限与审计日志",
          "新成员初始没有任何敏感权限；管理员逐项授予智能体、终端、完全访问或智能体间通信权限，并在审计日志中查看每一个账号操作。",
        ],
        [
          "共享的 /v1 模型网关",
          "通过 /v1/chat/completions 和 /v1/messages 提供 Ollama、vLLM、LiteLLM 或 LM Studio 服务，按用户分配 ny_ 密钥、模型白名单和每日 token 上限。",
        ],
      ],
      faq: [
        [
          "在共享的 Linux 服务器上，Noyau 如何隔离团队成员的智能体？",
          "在支持用户命名空间的 Linux 上，Noyau 会在 bubblewrap（bwrap）中运行成员的智能体和终端，各自拥有隔离的主目录和工作文件夹，无法访问主机 SSH 密钥、Noyau 服务器数据或无关项目。",
        ],
        [
          "Continue、Cline 或 Aider 等外部工具能使用 Noyau 的模型网关吗？",
          "可以。Noyau 提供 OpenAI 兼容的 /v1 端点和 Anthropic /v1/messages，按用户分配 ny_ 密钥并设置速率/token 规则。",
        ],
      ],
      links: [
        ["feature-team", "团队与沙箱功能"],
        ["feature-gateway", "模型网关与 API"],
        ["doc-securite-multi-utilisateurs", "多用户安全文档"],
      ],
    },
    tailscale: {
      title: "通过 Tailscale 在 iPhone 或 Android 上使用 Claude Code · Noyau",
      description: "分步教程：借助 Noyau，通过 Tailscale 在手机上访问 Claude Code、Codex 和其他智能体，无需开放端口，并使用真实 HTTPS 证书。",
      eyebrow: "指南 · Tailscale",
      h1: "通过 Tailscale 在手机上使用 Claude Code。",
      lead: "让智能体留在你的电脑上，通过你的 tailnet 随时随地访问，无需在路由器上开放端口。",
      citable: "要通过 Tailscale 在 iPhone 或 Android 手机上使用 Claude Code：在运行 Claude Code 的机器上安装 Noyau，运行 `sudo tailscale up`，在 Tailscale 控制台中开启 HTTPS 证书，运行 `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`，然后用登录了同一 tailnet 的手机扫描 `noyau qr`。Noyau 会检测到 https://<machine>.<tailnet>.ts.net 地址并将其写入二维码。",
      stepsTitle: "三步完成设置",
      steps: [
        [
          "在机器上安装 Noyau 和 Tailscale",
          "用一条命令安装 Noyau，再安装 Tailscale，并运行 `sudo tailscale up`。在手机上安装 Tailscale 应用并登录同一个 tailnet。",
        ],
        [
          "用真实证书提供 Noyau 服务",
          "在 Tailscale 控制台中开启 DNS > HTTPS Certificates，然后运行 `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`。Tailscale 会通过 TLS 中继到 Noyau，因此安全 Cookie 和 WebSocket 都能正常工作。",
        ],
        [
          "用 `noyau qr` 配对手机",
          "运行 `noyau qr` 并扫码：二维码指向你的 .ts.net 地址。把 Web 应用添加到主屏幕，并用 Face ID 或指纹解锁。",
        ],
      ],
      faq: [
        [
          "用 Tailscale 需要在路由器上开放端口吗？",
          "不需要。Tailscale 无需端口转发即可连接你的设备，而且只有你 tailnet 中的设备才能访问 Noyau。",
        ],
        [
          "不用 `tailscale serve` 也能用 Tailscale 吗？",
          "可以。打开 https://100.x.y.z:4243（该机器的 tailnet 地址），并接受一次 Noyau 的本地证书，或在手机上安装 /noyau-ca.cer。`tailscale serve` 只是用真实证书帮你省掉这一步。",
        ],
      ],
      links: [
        ["doc-remote-access", "远程访问文档"],
        ["mobile", "移动应用与 PWA"],
        ["usecase-phone", "在手机上控制智能体"],
      ],
    },
    sso: {
      title: "用 Authentik 或 Keycloak（OIDC）为 AI 智能体服务器配置单点登录 · Noyau",
      description: "让团队通过 Authentik、Keycloak、Google Workspace、Okta、Microsoft Entra ID 或任何 OpenID Connect 服务商登录自托管的 Noyau，支持 PKCE 和可控的账号创建。",
      eyebrow: "指南 · OIDC SSO",
      h1: "使用 Authentik、Keycloak 或任意 OIDC 服务商进行团队登录。",
      lead: "团队使用你已有的身份提供商登录智能体服务器，由你决定谁可以获得账号。",
      citable: "Noyau 支持标准的 OpenID Connect 1.0 单点登录（Authorization Code + PKCE S256，令牌通过服务商的 JWKS 密钥校验）。管理员在“管理”中填写 Issuer URL、客户端 ID 和可选的客户端密钥，在服务商处登记 https://<your-noyau>/api/auth/oidc/callback，并选择新用户的处理方式：仅限现有账号、创建待管理员审批的账号，或创建采用安全默认设置的活跃成员，还可以限定邮箱域名。",
      stepsTitle: "三步完成设置",
      steps: [
        [
          "在身份提供商中创建客户端",
          "在 Authentik、Keycloak、Google Workspace、Okta、Microsoft Entra ID、Zitadel、Authelia、Pocket ID 或 GitLab 中创建一个 OpenID Connect 客户端，重定向 URI 填写 https://<your-noyau>/api/auth/oidc/callback。",
        ],
        [
          "在 Noyau 的“管理”中配置 SSO",
          "填写 Issuer URL、客户端 ID 和客户端密钥（公共 PKCE 客户端可不填），点击“测试发现”加载签名密钥，然后启用 SSO：登录界面会出现一个“通过 … 继续”按钮。",
        ],
        [
          "决定谁可以获得账号",
          "仅按邮箱匹配现有账号、创建待管理员审批的账号，或创建采用安全默认设置的活跃成员，还可以限定为你的邮箱域名。成员仍受 Noyau 的按成员权限、审计日志和 Linux 沙箱约束。",
        ],
      ],
      faq: [
        [
          "Noyau SSO 支持哪些身份提供商？",
          "任何发布了发现文档（discovery document）的 OpenID Connect 1.0 服务商，例如 Authentik、Keycloak、Google Workspace、Okta、Microsoft Entra ID、Zitadel、Authelia、Pocket ID 或 GitLab。",
        ],
        [
          "通过 SSO 登录的新用户会立即获得智能体访问权限吗？",
          "不会。默认情况下只有现有账号可以登录。通过 SSO 创建的账号初始采用安全默认设置，由管理员逐项授予智能体、终端或完全访问权限。",
        ],
      ],
      links: [
        ["feature-team", "团队与沙箱功能"],
        ["doc-securite-multi-utilisateurs", "多用户安全文档"],
        ["usecase-team", "自托管团队服务器"],
      ],
    },
    limits: {
      title: "Claude Code 和 Codex 触及 5 小时或每周上限时如何继续运行 · Noyau",
      description: "当 Claude Code 或 Codex 触及 5 小时或每周用量上限时，Noyau 可以把智能体切换到你的另一个账号或另一个引擎，并恢复中断的任务。了解工作原理和设置方法。",
      eyebrow: "指南 · 用量上限",
      h1: "智能体触及用量上限时让它继续工作。",
      lead: "长任务不该因为凌晨 3 点 5 小时窗口用完就停下来。Noyau 会监控配额，把智能体交给仍有余量的账号或引擎。",
      citable: "Noyau 会读取每个 Claude 账号的 5 小时和 7 天配额，以及每个 Codex 账号的速率限制。当空闲智能体的配额降到零，或 CLI 显示上限提示界面时，Noyau 会在你另一个配额已刷新且有余量的账号上重启同一个对话线程，然后给智能体发消息，让它恢复中断的任务。它绝不会在一轮进行中切换，也绝不会选用配额未知的账号。还有一个可选模式，可以带着历史交接回退到另一个引擎（Claude Code、Codex 或 Antigravity）。",
      stepsTitle: "三步完成设置",
      steps: [
        [
          "添加你的账号",
          "在“设置 > 账号与引擎”中添加 Claude 或 Codex 账号：Noyau 会打开官方登录（`claude auth login` 或 `codex login --device-auth`），并向你显示链接和验证码。你永远不需要在 Noyau 中输入密码。",
        ],
        [
          "选择触及上限时的处理方式",
          "选择“关闭”、“另一个账号”（默认）或“另一个账号或引擎”。引擎回退会在触及上限 3 分钟后进行，并且仅在同一引擎没有可用账号时才会执行。",
        ],
        [
          "放手让它运行",
          "智能体触及上限时，对话线程中会显示标记，你会收到通知，智能体会在新账号上继续工作。你也可以单独为某个 Claude 智能体关闭切换。",
        ],
      ],
      faq: [
        [
          "Noyau 会在达到上限之前就切换吗？",
          "不会。它只在配额为零或 CLI 显示上限提示界面时切换，绝不会在一轮进行中切换，也绝不会在有待回答的问题、运行中的子智能体或进行中的交接时切换。",
        ],
        [
          "Anthropic 或 OpenAI 允许在多个账号之间切换吗？",
          "请查阅你所用服务商针对你的计划的条款。开启切换时，Noyau 会显示这一提醒。回退到另一个引擎使用的是你持有的另一份订阅，你也可以完全关闭切换。",
        ],
      ],
      links: [
        ["feature-accounts", "账号与记忆功能"],
        ["usecase-quota", "记忆随智能体跨引擎延续"],
        ["compare-coding-agents", "编程智能体 CLI 对比"],
      ],
    },
  },
};
