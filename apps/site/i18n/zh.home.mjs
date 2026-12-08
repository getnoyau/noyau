// SPDX-License-Identifier: AGPL-3.0-only
// Simplified Chinese copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "开源 · 自托管 · 多用户", title: "你的 AI 智能体专属的自托管工作区。", accent: "自托管工作区", lead: "在你自己的机器上运行 Claude Code、Codex 等 25+ 种 AI 引擎：一个人用或团队协作，从电脑到手机都能掌控。" },
    jobs: {
      kicker: "为真实工作而生", title: "从第一条提示词", accent: "到分支合并。",
      lead: "开发者看到的是分支、Pull Request 和 CI，其他人看到的是用通俗语言描述的同一份进度：由你在初始设置时选择的配置决定。",
      items: {
        board: ["看板", "每张卡片都关联着自己的分支。", "智能体工作时，分支、Pull Request、CI 和评审结果都会显示在卡片上，卡片也会自动流转。"],
        plans: ["计划", "晚上交给它。", "描述任务、确认拆分出的各个部分，Noyau 会在你设定的时间窗口内执行。"],
        review: ["评审", "由另一个模型检查成果。", "每次改动送到你面前之前，都会先由另一个引擎评审，并按严重程度列出待修复的问题。"],
        browser: ["任务浏览器", "会上网办事的智能体。", "智能体操作真实浏览器，你在一旁实时观看。可以在页面上留条备注，也可以一键接管。"],
        multichat: ["多会话", "四个会话，一块屏幕。", "并排跟进多个项目的智能体，旁边的窗格还能放笔记、看板或日历。"],
        team: ["团队", "一台服务器，服务整个团队。", "账号、SSO 和沙箱都跑在你自己的硬件上。每个人都有自己的智能体，密钥始终在你手里。"],
      },
    },
    trust: {
      kicker: "完全属于你", title: "无需盲目信任。", accent: "亲自验证。",
      items: [
        ["自托管", "Noyau 运行在你的电脑或服务器上。你的代码、提示词和记忆从不经过我们的服务器。"],
        ["开源", "AGPL-3.0。安装之前，你可以阅读每一行代码、fork 或审计。"],
        ["已签名", "经过签名和公证的桌面应用、签名的发布标签，以及拒绝一切未签名内容的安装程序。"],
        ["免费", "在你自己的硬件上，所有功能全部免费。唯一的付费选项是 Noyau Connect：无需 VPN 的远程访问。"],
      ],
    },
    compareCta: "查看完整对比",
  },
  scenes: {
    section: { kicker: "产品", title: "看看它如何工作。", accent: "一幕一幕。" },
    label: "Noyau 分幕演示", play: "播放", pause: "暂停",
    tabs: [["cockpit", "智能体"], ["models", "任意引擎"], ["board", "Git 看板"], ["plans", "夜间计划"], ["multi", "多会话"], ["browser", "任务浏览器"]],
    caps: {
      models: ["会话中途切换引擎。", "换一个模型或引擎，会话的记忆依然保留。"],
      board: ["看板跟踪代码。", "每张卡片都有分支、PR、CI 和另一个模型的评审。"],
      plans: ["今晚描述，明早查看。", "Noyau 把任务拆成多个部分，在你睡觉时执行。"],
      multi: ["四个窗格，自由组合。", "来自不同项目的会话，旁边再放一个模块。"],
      browser: ["智能体操作真实浏览器。", "实时观看、留下备注，或随时接管。"],
    },
  },
};
