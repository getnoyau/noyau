// SPDX-License-Identifier: AGPL-3.0-only
// Shutting down, restarting or logging out ends the work of everyone on this computer: it needs the founder's one tap wherever
// it is chosen. The system's own surfaces are read by the driver (powerChoice); some desktops ask in an ordinary window instead.
import { parseCombo } from "./keys.js";

// The only windows of a desktop's session manager are its "log out?" dialogs.
const SESSION_MANAGERS = /^(?:(?:xfce4|mate|cinnamon|gnome|lxqt)-session|lxsession|lxqt-leave|ksmserver)(?:$|-)/i;

// Added to the refusal while such a choice is open.
export const CANCEL_POWER = " If you did not mean to shut down, restart or log out, press Escape now, which needs no confirmation: such a dialog can confirm by itself after a minute.";

// Added when the window in front is off limits: Escape would reach that window, not the dialog.
export const focusToCancel = (window) => ` A dialog that shuts down, restarts or logs out is open too, and can confirm by itself after a minute. If you did not mean it, run focus ${window.id}, then press Escape: neither needs a confirmation.`;

export const isPowerDialog = (window) => [window?.app, window?.appId].some((name) => SESSION_MANAGERS.test(String(name || "")));

function chordOf(action) {
  try { return action?.type === "press" ? parseCombo(action.key) : null; } catch { return null; }
}

// Escape stays free: it closes these choices, and some confirm by themselves when their countdown ends.
export function isCancel(action) {
  const chord = chordOf(action);
  return chord?.key === "Escape" && !chord.modifiers.length;
}

// On Linux desktops these log out, or end the session at once: no choice is on the screen before them.
export function isPowerChord(action) {
  const chord = chordOf(action);
  return Boolean(chord) && ["Delete", "Backspace"].includes(chord.key) && ["Control", "Alt"].every((name) => chord.modifiers.includes(name));
}
