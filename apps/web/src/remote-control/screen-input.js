// SPDX-License-Identifier: AGPL-3.0-only
// What the page tells the computer for each thing done on the picture. No DOM here: the view hands over plain values.
const NAMED = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "Insert", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown",
  "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"]);
const BUTTONS = ["left", "middle", "right"];

export const isAppleDevice = (platform = "") => /Mac|iPhone|iPad|iPod/.test(platform);

// Command is what a Mac computer expects: the Command key of a Mac keyboard, or the Control key of any other one.
export function modifiersOf(event, isApple) {
  const names = [];
  if (event.metaKey) names.push(isApple ? "Meta" : "Control");
  if (event.ctrlKey) names.push(isApple ? "Control" : "Meta");
  if (event.altKey) names.push("Alt");
  if (event.shiftKey) names.push("Shift");
  return names;
}

// -> the message of a key going down, or null when the text field is to receive it (letters, accents, a phone's keyboard)
// or when it is a modifier alone.
export function keyMessage(event, isApple) {
  const named = event.key === " " ? "Space" : NAMED.has(event.key) ? event.key : "";
  // AltGr writes characters on a PC: it is not a shortcut.
  if (!named && (event.getModifierState?.("AltGraph") || !(event.ctrlKey || event.metaKey))) return null;
  if (!named && event.key.length !== 1) return null;
  // Space without a modifier is a character like another: it goes with the text, in order.
  const modifiers = modifiersOf(event, isApple);
  if (named === "Space" && !modifiers.some((name) => name !== "Shift")) return null;
  return { t: "key", combo: [...modifiers, named || event.key.toLowerCase()].join("+") };
}

export const buttonName = (button) => BUTTONS[button] || null;

// Where a point of the page falls on the picture, as fractions of it.
export function placeOn(rect, x, y) {
  const fraction = (value, size) => (size > 0 ? Math.min(1, Math.max(0, value / size)) : 0);
  return { x: fraction(x - rect.left, rect.width), y: fraction(y - rect.top, rect.height) };
}

// A browser counts down and right as positive, a Mac the other way round; some browsers count in lines or pages.
export function scrollMessage(event) {
  const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 400 : 1;
  return { t: "scroll", dx: -Math.round(event.deltaX * unit) || 0, dy: -Math.round(event.deltaY * unit) || 0 };
}
