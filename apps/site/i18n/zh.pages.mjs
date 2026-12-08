// SPDX-License-Identifier: AGPL-3.0-only
// Simplified Chinese copy of the plugins and contact pages, translated from their English blocks.
export default {
  plugins: {
    nav: "插件",
    title: "插件 · Noyau",
    description: "用经过签名的社区插件扩展 Noyau：Ed25519 校验的插件目录、固定的 Git commit、明确的权限声明，以及开放的 TypeScript/JS SDK。",
    eyebrow: "插件生态",
    h1: "用签名的社区插件扩展 Noyau。",
    lead: "添加自定义面板、项目标签页、智能体工具、工作流钩子和外部集成。安装之前，一切都会经过 Ed25519 签名校验和明确的权限确认。",
    ctaPrimary: "开发插件",
    ctaSecondary: "在 GitHub 上浏览插件库",
    trustTitle: "安全优先的设计",
    trust: [
      ["Ed25519 签名索引", "在提供任何插件之前，Noyau 都会用内置公钥校验 index.json.sig。"],
      ["固定且不可变的 commit", "每个版本都指向一个 40 位的 commit 哈希，绝不指向会变动的分支。"],
      ["明确的权限", "笔记、文件、网络主机和工具都在 noyau-plugin.json 中声明，并在安装前展示给你。"],
      ["仅源码，可审计", "没有不透明的二进制文件或压缩混淆代码：每个文件都是经过 CI 检查的可读源码。"],
    ],
    catalogTitle: "插件能带来什么",
    catalogLead: "在“管理 › 插件 › 安装 › Noyau 插件目录”中安装，或直接从任意 Git 仓库安装。",
    buildTitle: "三步发布一个插件",
    buildLead: "从官方示例起步，在本地校验，然后向签名插件目录提交 pull request。",
    steps: [
      [
        "搭建并校验",
        "从 examples/plugins/hello 起步，在 noyau-plugin.json 中声明权限，然后运行 npx noyau-plugin validate。",
      ],
      ["在 Noyau 中实测", "在“管理 › 插件 › 安装 › Git”中直接安装你的 Git 仓库，在自己的机器上测试。"],
      [
        "发布到签名插件目录",
        "在 getnoyau/noyau-plugins 提交 PR，附上固定的 40 位 commit 哈希。CI 会自动校验并签名索引。",
      ],
    ],
    cmd: "npx noyau-plugin validate",
  },
  contact: {
    title: "联系我们 · Noyau",
    description: "联系 Noyau 团队，咨询 Enterprise 商业授权、OIDC SSO 部署、支持合同、白标方案或加入 Noyau Connect 候补名单。",
    eyebrow: "联系我们",
    h1: "和 Noyau 团队聊聊。",
    lead: "Enterprise 商业授权、OIDC SSO 与沙箱化团队部署、SLA 支持或 Noyau Connect 候补名单，我们都会直接回复你。",
    whyTitle: "团队为什么选择 Noyau Enterprise",
    why: [
      ["标准 OIDC SSO 与通行密钥", "开箱即可对接 Authentik、Keycloak、Okta、Microsoft Entra ID 或 Google Workspace。"],
      ["Linux bwrap 沙箱与审计日志", "在你自己的 Linux 服务器上隔离每位成员的智能体，并保留不可篡改的管理审计日志。"],
      [
        "不绑定云厂商，不按席位加价",
        "自托管在你的基础设施上，使用你自己的 Claude、Codex、Gemini 或本地 Ollama 模型。",
      ],
      ["商业授权与 SLA 支持", "免除 AGPL 的网络使用义务，支持白标品牌定制，并获得工程团队的直接支持。"],
    ],
    form: {
      topic: "主题",
      topics: [
        ["enterprise", "Enterprise（商业授权、SSO、支持、白标）"],
        ["waitlist", "Noyau Connect 候补名单"],
        ["support", "技术问题 / 部署"],
        ["other", "其他咨询"],
      ],
      name: "姓名",
      email: "工作邮箱",
      company: "公司 / 组织",
      teamSize: "团队规模",
      teamSizes: ["1–5", "6–20", "21–100", "100+"],
      message: "有什么可以帮你？",
      placeholder: "介绍一下你的团队、身份提供方（Okta、Entra、Keycloak…）或部署目标。",
      submit: "发送消息",
      sending: "发送中…",
      success: "消息已收到，我们会尽快通过邮件回复你。",
    },
  },
};
