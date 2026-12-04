// SPDX-License-Identifier: AGPL-3.0-only
// Declarative UI block builders for plugin views and widgets (sanitized and rendered natively by Noyau).
export const heading = (text, level = 2) => ({ type: "heading", text, level });
export const text = (value, tone = "default") => ({ type: "text", text: value, tone });
export const notice = (value, tone = "default") => ({ type: "notice", text: value, tone });
export const stat = (label, value, hint = "") => ({ type: "stat", label, value, hint });
export const list = (items) => ({ type: "list", items });
export const button = (label, action, payload = null, style = "ghost") => ({ type: "button", label, action, payload, style });
export const link = (label, href) => ({ type: "link", label, href });
export const divider = () => ({ type: "divider" });
export const row = (...children) => ({ type: "row", children });
export const form = (action, fields, submit = "Envoyer") => ({ type: "form", action, fields, submit });
export const view = (title, ...blocks) => ({ title, blocks: blocks.flat() });
