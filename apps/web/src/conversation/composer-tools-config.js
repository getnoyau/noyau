// SPDX-License-Identifier: AGPL-3.0-only
import { trKey } from "../i18n.js";
export const CHIP_ICONS = { quote: "chat", agent: "robot", todo: "task", skill: "code", file: "file", model: "memory", pr: "swap" };
export const MENTION_GROUPS = { agent: trKey("common.agents"), file: trKey("common.files"), model: trKey("api.models") };
export const COMPOSER_TOOLS_KEY = "noyau:composer-tools-v2";
export const COMPOSER_ORDER_KEY = "noyau:composer-tools-order-v1";

export const COMPOSER_TOOLS_META = [
  ["dictate", trKey("api.microphone")],
  ["attach", trKey("api.attachment")],
  ["engine", trKey("plans.model")],
  ["permissions", trKey("permission.permissions")],
  ["task", trKey("common.task")],
  ["note", trKey("conversation.attachedText")],
  ["mention", trKey("conversation.mention")],
  ["pr", "PR"],
  ["stash", trKey("prompt.stash")],
  ["markdown", "Markdown"],
  ["later", trKey("common.later")],
  ["plan", trKey("common.planFirst")],
  ["delegate", trKey("common.newAgent")],
];

export const COMPOSER_TOOL_LABELS = Object.fromEntries(COMPOSER_TOOLS_META);
export const DEFAULT_COMPOSER_ORDER = COMPOSER_TOOLS_META.map(([key]) => key);
export const DEFAULT_COMPOSER_TOOLS = {
  dictate: true,
  attach: true,
  engine: true,
  permissions: true,
  task: false,
  note: false,
  mention: false,
  pr: false,
  stash: false,
  markdown: false,
  later: false,
  plan: false,
  delegate: false,
};

export function readComposerTools() {
  try {
    const saved = JSON.parse(localStorage.getItem(COMPOSER_TOOLS_KEY) || "null");
    return saved && typeof saved === "object" ? { ...DEFAULT_COMPOSER_TOOLS, ...saved } : { ...DEFAULT_COMPOSER_TOOLS };
  } catch {
    return { ...DEFAULT_COMPOSER_TOOLS };
  }
}

export function readComposerOrder() {
  try {
    const saved = JSON.parse(localStorage.getItem(COMPOSER_ORDER_KEY) || "null");
    if (!Array.isArray(saved)) return [...DEFAULT_COMPOSER_ORDER];
    const valid = saved.filter((key) => key in COMPOSER_TOOL_LABELS);
    const missing = DEFAULT_COMPOSER_ORDER.filter((key) => !valid.includes(key));
    return [...valid, ...missing];
  } catch {
    return [...DEFAULT_COMPOSER_ORDER];
  }
}
