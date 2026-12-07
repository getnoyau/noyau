// SPDX-License-Identifier: AGPL-3.0-only
// Simplified Chinese copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "开源 · 自托管 · 免费", title: "在一个驾驶舱里调度所有 AI 智能体。", accent: "一个驾驶舱", lead: "Claude Code、Codex、Gemini 等 25+ 个引擎在你自己的机器上并肩工作。随时跟进进度，只批准关键操作，在工位或手机上都能发布上线。" },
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
    section: { kicker: "产品", title: "看看它如何工作。", accent: "一幕一幕。", lead: "这是实时绘制的真实界面：你的智能体、它们的进度，以及等待你决定的事项。" },
    label: "Noyau 分幕演示", play: "播放", pause: "暂停",
    tabs: [["cockpit", "驾驶舱"], ["models", "任意引擎"], ["board", "Git 看板"], ["plans", "夜间计划"], ["multi", "多会话"], ["browser", "任务浏览器"]],
    caps: {
      cockpit: ["所有智能体，一个驾驶舱。", "会话居中，计划和改动在侧边。"],
      models: ["会话中途切换引擎。", "换一个模型或引擎，会话的记忆依然保留。"],
      board: ["看板跟踪代码。", "每张卡片都有分支、PR、CI 和另一个模型的评审。"],
      plans: ["今晚描述，明早查看。", "Noyau 把任务拆成多个部分，在你睡觉时执行。"],
      multi: ["四个窗格，自由组合。", "来自不同项目的会话，旁边再放一个模块。"],
      browser: ["智能体操作真实浏览器。", "实时观看、留下备注，或随时接管。"],
    },
    you: "你", today: "今天", message: "消息", effort: "高", agentsLabel: "智能体",
    status: { working: "工作中", waiting: "等你处理", done: "已完成" },
    agents: { checkout: "一键支付", e2e: "端到端测试", a11y: "无障碍", billing: "Stripe 计费", api: "公开 API v2", articles: "发布文章" },
    cockpit: { ask: "在结账流程里加上 Apple Pay 和 Google Pay，银行卡保留作为备选。", reply: "三种支付方式统一用一个 PaymentSheet，按钮在各平台使用原生样式。正在写测试。", done: "已完成，并在 iPhone 和 Pixel 上测试通过，包括深色模式。", overview: "概览", history: "历史", plan: "计划", steps: ["阅读结账流程", "添加共用的 PaymentSheet", "接入 Apple Pay 和 Google Pay", "运行端到端测试"], pending: "等你处理", question: "临时取消时，服务费也要退吗？", later: "稍后", answer: "回答", answered: "已回答", changes: "改动" },
    models: { progress: "年付方案已完成。按比例折算的贷记单：22 个用例已覆盖 14 个。", switchHint: "同一个会话，同一份记忆：下一个引擎从上一个停下的地方接着做。", more: "更多选项", switched: "已切换到 Codex", kept: "记忆和上下文已延续", resume: "从第 15 个用例继续：先处理方案变更后的退款，然后是发票。", memory: "已延续", notes: ["计划和待解决的问题", "本分支改动过的文件", "项目经验与约定"], hint: "每个引擎读取的都是同一个会话和同一份项目记忆。" },
    board: { board: "看板", list: "列表", missions: "任务", dev: "开发者", plain: "通俗说明", cols: ["待办", "进行中", "待评审", "已完成"], tags: ["a11y", "内容"], cards: ["Apple Pay 和 Google Pay", "读屏器检查", "发布文章草稿", "API v2 分页", "年付方案", "PDF 发票"], reviewing: "评审中", approved: "已批准", checking: "检查中", ok: "没问题", merged: "已合并", shipped: "已上线", plainWorking: "改动进行中", plainReady: "改动就绪 · 检查已通过" },
    plans: { overnight: "夜间", all: "全部计划", title: "公开 API v2，从头到尾", running: "运行中", window: "23:00 → 07:00", autonomous: "无需确认直接执行", engines: "Claude 和 Codex", parts: ["游标分页", "限流响应头", "OpenAPI 参考文档", "SDK 示例", "更新日志条目"], status: { done: "已完成", run: "进行中", review: "评审中", todo: "等待中" }, pace: "今晚的时间窗口", paceNote: "5 个部分已完成 3 个", morning: "你的晨间摘要已就绪", morningNote: "4 个部分已完成，1 个待评审" },
    multi: { layout: "布局", addModule: "模块", module: "看板", cardA: "OpenAPI 参考文档", cardB: "限流", cells: [["让支付按钮适配深色模式", "两个平台的原生按钮现在都会跟随系统主题。"], ["起草退款邮件", "草稿已就绪，包含按比例折算的金额和下次扣费日期。"], ["把发布说明改写成一篇文章", ""]] },
    browser: { live: "实时", drives: "智能体操作中", you: "你来操作", mission: "任务", goal: "在手机上检查发布页面，修复出问题的地方。", steps: ["以 390 px 打开发布页面", "点击“开始免费试用”", "发现按钮在首屏之外", "正在把它移到价格表上方"], note: "按钮保持绿色", takeOver: "接管" },
    phone: { notif: "需要你确认：git merge", now: "刚刚", ask: "评审通过后合并一键支付。", review: "Codex 上的评审已通过。合并前我会先问你。", permission: "权限", request: "智能体请求运行：", allow: "允许", deny: "拒绝", allowed: "已允许", merged: "已合并为" },
  },
};
