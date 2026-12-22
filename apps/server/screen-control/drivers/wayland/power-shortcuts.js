// SPDX-License-Identifier: AGPL-3.0-only
// GNOME's own shortcuts to shut down, restart or log out, as the person set them: they act before anything is on the screen.
import { keysymOfName, parseCombo } from "../../keys.js";

export const SHORTCUTS_SCHEMA = "org.gnome.settings-daemon.plugins.media-keys";
const LISTED_KEY = /^\S+ (?:logout|shutdown|reboot|power)(?:-static)? (.*)$/gm;
const MODIFIERS = { control: "Control", ctrl: "Control", ctl: "Control", primary: "Control", alt: "Alt", mod1: "Alt", super: "Meta", meta: "Meta", mod4: "Meta", shift: "Shift" };
// GTK's key names that differ from ours by more than case and underscores.
const KEYS = { return: "enter", left: "arrowleft", right: "arrowright", up: "arrowup", down: "arrowdown", print: "printscreen", prior: "pageup", next: "pagedown" };
const OWN_NAMES = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "Space", "Insert", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Menu", "PrintScreen"].map((name) => name.toLowerCase()));

const chordId = (modifiers) => [...new Set(modifiers)].sort().join("+");

function parseAccelerator(text) {
  const modifiers = [...text.matchAll(/<([^>]+)>/g)].map(([, name]) => MODIFIERS[name.toLowerCase()] ?? name);
  const name = text.replace(/<[^>]+>/g, "").replaceAll("_", "").toLowerCase();
  const key = KEYS[name] ?? name;
  return { modifiers, key, isKnown: [...key].length === 1 || OWN_NAMES.has(key) || Boolean(keysymOfName(key.toUpperCase())) };
}

/** `press`: a chord as the agent wrote it; `listed`: what `gsettings list-recursively SHORTCUTS_SCHEMA` says. */
export function isPowerShortcut(press, listed) {
  const { modifiers, key } = parseCombo(press);
  const accelerators = [...listed.matchAll(LISTED_KEY)].flatMap(([, value]) => [...value.matchAll(/'([^']+)'/g)].map(([, text]) => text));
  // No agent can press the keys of a media keyboard.
  return accelerators.filter((text) => !/XF86/i.test(text)).map(parseAccelerator)
    .some((own) => chordId(own.modifiers) === chordId(modifiers) && (!own.isKnown || own.key === key.toLowerCase()));
}
