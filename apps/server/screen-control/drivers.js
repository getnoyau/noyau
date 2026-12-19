// SPDX-License-Identifier: AGPL-3.0-only
// Picks the screen driver of this computer. A driver gives: open(onPhysicalInput), size(), isLocked(), capture(region),
// pointer(), move(point), button(name, isDown), wheel(direction), press(combo), type(text, beforeEach), releaseAll(), close(),
// windows(), focusWindow(id), isPasswordFocused().
// onPhysicalInput("key" | "button" | "motion") reports the real mouse and keyboard, never the driver's own input;
// onPhysicalInput("stop") is the stop shortcut (Ctrl+Alt+Escape).
import fs from "node:fs";
import { hasX11Display, linuxX11Driver } from "./linux-x11.js";
import { displayNumber } from "./x11-client.js";

// X11 needs its socket on this computer: a headless server or a container has none.
const socketExists = (env) => fs.existsSync(`/tmp/.X11-unix/X${displayNumber(env.DISPLAY || ":0")}`);

// -> { driver } or { reason }: "wayland", "macos", "windows", "no-display", "unsupported".
export function pickDriver({ platform = process.platform, env = process.env, hasSocket = socketExists } = {}) {
  if (platform === "darwin") return { driver: null, reason: "macos" };
  if (platform === "win32") return { driver: null, reason: "windows" };
  if (platform !== "linux") return { driver: null, reason: "unsupported" };
  // Under Wayland an X11 socket also exists (Xwayland), but it neither shows nor controls the real screen.
  if (env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY) return { driver: null, reason: "wayland" };
  if (!hasX11Display(env) || !hasSocket(env)) return { driver: null, reason: "no-display" };
  return { driver: linuxX11Driver({ env }), reason: null };
}

export const UNAVAILABLE = {
  wayland: "Screen control is not available yet under Wayland: sign in to an X11 session (\"Ubuntu on Xorg\").",
  macos: "Screen control is not available yet on macOS.",
  windows: "Screen control is not available yet on Windows.",
  "no-display": "This computer has no screen session Noyau can control.",
  unsupported: "Screen control is not available yet on this system.",
};
