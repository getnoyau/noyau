// SPDX-License-Identifier: AGPL-3.0-only
// Chinese copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "你的 AI 智能体专属的自托管工作区。", accent: "自托管工作区", lead: "Claude Code、Codex 等 25+ 种引擎，运行在你自己的机器上。" },
    demo: "试用演示",
    platforms: { web: "手机网页应用" },
    points: { engines: "用你的订阅，任选引擎。", review: "由另一个模型检查成果。", browser: "会上网办事的智能体。" },
    trust: ["开源", "自托管", "零遥测"],
  },
  scenes: {
    label: "Noyau 分幕演示", play: "播放", pause: "暂停",
    caps: {
      merge: "所有智能体，一个屏幕。",
      away: "你离开时，它们继续工作。",
      quota: "额度用完？换下一个账户。",
      handoff: "智能体之间相互交接。",
      phone: "用手机就行。",
    },
    mergeLead: "每个智能体的引擎、额度和等待事项，集中在一处。在电脑前或手机上都能回复。",
    states: { working: "工作中", waiting: "等你处理", done: "完成" },
    chat: { ask: "给结账页加上 Apple Pay。", did: "完成，48 项测试通过。", ship: "发布吧。", shipped: "拉取请求已创建，CI 通过。" },
    plan: ["导出发票", "编写测试", "审查代码", "创建拉取请求"],
    quota: { before: "14 项测试通过，继续。", note: "个人账户额度用完，已切换到团队账户。", after: "同一对话，同一记忆，继续工作。", accounts: ["个人", "团队"] },
    handoff: { ask: "文档页面已上线，能测试一下吗？", reply: "两个示例都能运行。" },
    phone: { ask: "运行支付测试吗？", allow: "允许", deny: "拒绝", reply: "正在运行。" },
  },
};
