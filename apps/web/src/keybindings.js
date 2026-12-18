// SPDX-License-Identifier: AGPL-3.0-only
// Customizable keybindings.json store and matcher (T3 Code keybindings.md).
import { tr } from "./i18n.js";

const KEY = "noyau:keybindings";
const EVENT = "noyau:keybindings";

export const DEFAULT_KEYBINDINGS = Object.freeze({
  "palette.open": "mod+k",
  "usage.open": "mod+shift+u",
  "composer.sendAndNext": "mod+alt+enter",
  "thread.next": "mod+]",
  "thread.previous": "mod+[",
  "thread.new": "mod+alt+n",
  "agent.next": "alt+shift+arrowright",
  "agent.previous": "alt+shift+arrowleft",
});

export function readKeybindings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...DEFAULT_KEYBINDINGS };
    const clean = { ...DEFAULT_KEYBINDINGS };
    for (const [k, v] of Object.entries(parsed)) {
      if (k in DEFAULT_KEYBINDINGS && typeof v === "string" && v.trim()) clean[k] = v.trim().toLowerCase();
    }
    return clean;
  } catch {
    return { ...DEFAULT_KEYBINDINGS };
  }
}

export function saveKeybindingsJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(tr("settings.keybindingsJsonMustJsonObject"));
  const next = { ...DEFAULT_KEYBINDINGS };
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === "string" && v.trim()) next[k] = v.trim().toLowerCase();
  }
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
  return next;
}

export function resetKeybindings() {
  try { localStorage.removeItem(KEY); } catch {}
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
  return { ...DEFAULT_KEYBINDINGS };
}

export function matchesKeybinding(event, actionId, bindings = readKeybindings()) {
  const combo = String(bindings[actionId] || DEFAULT_KEYBINDINGS[actionId] || "").toLowerCase();
  if (!combo) return false;
  const parts = combo.split("+").map((p) => p.trim()).filter(Boolean);
  const key = parts.pop();
  const needMod = parts.includes("mod");
  const needCtrl = parts.includes("ctrl");
  const needMeta = parts.includes("meta") || parts.includes("cmd");
  const needShift = parts.includes("shift");
  const needAlt = parts.includes("alt");
  const hasMod = Boolean(event.metaKey || event.ctrlKey);
  if (needMod !== hasMod && !needCtrl && !needMeta) return false;
  if (needCtrl && !event.ctrlKey) return false;
  if (needMeta && !event.metaKey) return false;
  if (needShift !== Boolean(event.shiftKey)) return false;
  if (needAlt !== Boolean(event.altKey)) return false;
  return String(event.key || "").toLowerCase() === key;
}
