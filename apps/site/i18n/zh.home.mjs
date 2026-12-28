// SPDX-License-Identifier: AGPL-3.0-only
// Chinese copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "你的 AI 智能体专属的自托管工作区。", accent: "自托管工作区", lead: "Claude Code、Codex 等 25+ 种引擎，运行在你自己的机器上。" },
    demo: "试用演示",
    platforms: { web: "手机网页应用" },
    points: { engines: "用你的订阅，任选引擎。", review: "由另一个模型检查成果。", browser: "会上网办事的智能体。" },
    trust: ["开源", "自托管", "零遥测"],
    now: {
      computer: {
        title: "你的智能体像你一样使用电脑。",
        points: [
          "任何应用，任何系统设置。",
          "监督运行：由你批准计划。或者完全自主。",
          "一碰鼠标，屏幕又归你。",
          "人机验证和登录会交给你，手机上也行。"
        ],
        note: "默认关闭。支持 Linux 和 macOS；Windows 标准安装暂不支持。",
        cta: "电脑操控"
      },
      voice: {
        title: "和 Noyau 说话。",
        text: "它会打开页面、用你的数据作答，其余的建议交给智能体。"
      },
      playbooks: {
        title: "会自我检查的工作。",
        text: "Playbook 会验证每一步，崩溃后自动续跑。任务目标不会停滞。"
      },
      plugins: {
        title: "插件，比如 Social。",
        text: "账号、发布日历、审计和趋势，尽在一个插件里。"
      },
      soon: "视频即将上线"
    },
  },
  scenes: {
    label: "Noyau 分幕演示", play: "播放", pause: "暂停", seek: "场景位置", speed: "两倍速",
    tabs: { merge: "一个屏幕", tasks: "任务", flows: "工作流", away: "夜间", quota: "额度", handoff: "交接", notes: "笔记", plugins: "插件", team: "团队", phone: "手机" },
    caps: {
      merge: "所有智能体，一个屏幕。",
      tasks: "你的工单，由智能体完成。",
      flows: "定好目标，步骤自动跟上。",
      away: "你离开时，它们继续工作。",
      quota: "额度用完？换下一个账户。",
      handoff: "智能体之间相互交接。",
      notes: "Obsidian 笔记，双向同步。",
      plugins: "只添加你需要的。",
      team: "整个团队，一个 Noyau。",
      phone: "用手机就行。",
    },
    says: {
      merge: ["五个打开的终端。", "Noyau 把它们*合而为一*。", "全部在*一个屏幕*上。"],
      tasks: ["写下任务。", "让它*动起来*。", "分支、PR 和测试*都在卡片上*。", "另一个模型*发现错误*。"],
      flows: ["选择*一个目标*。", "应用到*你的项目*。", "步骤*依次进行*。", "*最终决定*由你来做。"],
      away: ["描述*工作内容*。", "Noyau *负责分配*。", "*夜里*继续推进。", "早上就有*报告*。"],
      quota: ["额度*用完*？", "换到*下一个账户*。", "记忆*不会丢*。", "额度*实时可见*。"],
      handoff: ["组建*一个团队*。", "智能体*互相发消息*。", "*每条消息*你都能看到。"],
      notes: ["在 *Obsidian* 里写。", "笔记出现*在 Noyau*。", "连接*你的仓库*，一次就好。", "*双向*同步。"],
      plugins: ["还需要*更多*？", "添加*一个插件*。", "*立即*生效。"],
      team: ["有人*注册*。", "选择*权限*。", "批准。", "整个团队，*一个 Noyau*。"],
      phone: ["智能体*在等你回复*。", "*点一下*就行。", "工作*继续*。", "电脑上*同步更新*。"],
    },
  },
};
