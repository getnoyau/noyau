// SPDX-License-Identifier: AGPL-3.0-only
// Key names (the same as noyau-browser press) and characters, turned into X11 keysyms and keycodes.

const NAMED = {
  Enter: 0xff0d, Tab: 0xff09, Escape: 0xff1b, Backspace: 0xff08, Delete: 0xffff, Space: 0x20, Insert: 0xff63,
  ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54, Home: 0xff50, End: 0xff57, PageUp: 0xff55, PageDown: 0xff56,
  Control: 0xffe3, Shift: 0xffe1, Alt: 0xffe9, Meta: 0xffeb, Menu: 0xff67, PrintScreen: 0xff61,
};
// Other names agents commonly give the same keys.
const ALIASES = { Return: "Enter", Esc: "Escape", Del: "Delete", Print: "PrintScreen", PrtSc: "PrintScreen", Ctrl: "Control", Super: "Meta", Left: "ArrowLeft", Up: "ArrowUp", Right: "ArrowRight", Down: "ArrowDown" };
const MODIFIERS = new Set(["Control", "Shift", "Alt", "Meta"]);
const ALT_GR = 0xfe03;
const FUNCTION_KEY = /^F([1-9]|1[0-2])$/;
const F1 = 0xffbe;
const UNICODE = 0x01000000;
// Characters keyboards still carry under their older keysym.
const LEGACY = { "€": 0x20ac, "œ": 0x13bd, "Œ": 0x13bc, "Ÿ": 0x13be };
const CONTROL_CHARS = { "\n": "Enter", "\t": "Tab" };
const LOCK_MASK = 1 << 1;
const GROUP_SHIFT = 13;

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// "Control+Shift+s" -> { modifiers: ["Control", "Shift"], key: "s" }.
export function parseCombo(combo) {
  const text = String(combo || "").trim();
  const names = text === "+" || text.endsWith("++") ? [...text.slice(0, -1).split("+").filter(Boolean), "+"] : text.split("+");
  const parts = names.map((name) => ALIASES[name] || name);
  const key = parts.pop();
  const isKnown = key && (NAMED[key] || FUNCTION_KEY.test(key) || [...key].length === 1);
  if (!isKnown || parts.some((part) => !MODIFIERS.has(part))) throw httpError("Unknown key. Use Enter, Tab, Escape, ArrowDown, F5, Control+a, Alt+F4...");
  return { modifiers: [...new Set(parts)], key };
}

export function keysymsOf(char) {
  const code = char.codePointAt(0);
  const latin = (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) ? [code] : [];
  return [...latin, ...(LEGACY[char] ? [LEGACY[char]] : []), ...(latin.length ? [] : [UNICODE + code])];
}

export function keysymOfName(key) {
  const functionKey = FUNCTION_KEY.exec(key);
  return functionKey ? F1 + Number(functionKey[1]) - 1 : NAMED[key];
}

// Finds which physical key, with which modifiers, gives a key or character in the layout in use.
export class KeyMap {
  constructor(mapping, stateMask = 0) {
    this.mapping = mapping;
    this.group = (stateMask >> GROUP_SHIFT) & 3;
    this.isCapsLocked = Boolean(stateMask & LOCK_MASK);
  }

  // Columns: group 1 (plain, Shift), group 2 (plain, Shift), then group 1 with AltGr and AltGr+Shift.
  levels() {
    const own = this.group === 1 ? [2, 3] : [0, 1];
    return [[own[0], false, false], [own[1], true, false], ...(this.group === 0 ? [[4, false, true], [5, true, true]] : [])];
  }

  keycodeOf(keysym) {
    return this.mapping.find((entry) => entry.keysyms.includes(keysym))?.keycode || null;
  }

  // null: no key of this layout gives that character.
  strokeOf(char) {
    if (CONTROL_CHARS[char]) return { keycode: this.keycodeOf(NAMED[CONTROL_CHARS[char]]), holds: [] };
    for (const keysym of keysymsOf(char)) {
      for (const [column, shift, altGr] of this.levels()) {
        const entry = this.mapping.find((item) => item.keysyms[column] === keysym);
        if (!entry) continue;
        const isLetter = char.toLowerCase() !== char.toUpperCase();
        const needsShift = this.isCapsLocked && isLetter ? !shift : shift;
        const holds = [needsShift && this.keycodeOf(NAMED.Shift), altGr && this.keycodeOf(ALT_GR)].filter(Boolean);
        if (altGr && !this.keycodeOf(ALT_GR)) continue;
        return { keycode: entry.keycode, holds };
      }
    }
    return null;
  }

  comboOf(combo) {
    const { modifiers, key } = parseCombo(combo);
    const holds = modifiers.map((name) => this.keycodeOf(NAMED[name]));
    const keysym = keysymOfName(key);
    // Control+A means the A key: Shift is only held when asked for.
    const stroke = keysym ? { keycode: this.keycodeOf(keysym), holds: [] } : this.strokeOf(modifiers.length ? key.toLowerCase() : key);
    if (!stroke?.keycode || holds.some((keycode) => !keycode)) throw httpError(`This keyboard has no "${combo}" key.`);
    return { keycode: stroke.keycode, holds: [...new Set([...holds, ...stroke.holds])] };
  }

  spareKeycode() {
    return this.mapping.findLast((entry) => entry.keysyms.every((keysym) => !keysym))?.keycode || null;
  }
}
