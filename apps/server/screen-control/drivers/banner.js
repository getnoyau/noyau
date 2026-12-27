// SPDX-License-Identifier: AGPL-3.0-only
// The banner on the computer's own screen under X11 (banner.py); under GNOME Wayland the shell extension draws it.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HELPER = fileURLToPath(new URL("./banner.py", import.meta.url));

// show({ name }) puts the banner up or changes it; show(null) takes it down. A banner that cannot open (no GTK) must never stop the agent: Noyau's own banner and the stop shortcut stay. pid(): the helper's process, or 0.
export function createBanner({ env, launch = spawn }) {
  let helper = null;
  const show = (info) => {
    if (!info) {
      helper?.stdin.end();
      helper = null;
      return;
    }
    if (!env.DISPLAY) return;
    if (!helper) {
      // GTK must not look for an accessibility bridge: the banner is no part of what the agent reads.
      const next = launch("python3", ["-I", HELPER], { env: { ...env, GDK_BACKEND: "x11", NO_AT_BRIDGE: "1", GTK_USE_PORTAL: "0" }, stdio: ["pipe", "ignore", "ignore"] });
      const forget = () => { if (helper === next) helper = null; };
      next.on("error", forget);
      next.on("exit", forget);
      next.stdin.on("error", () => {});
      helper = next;
    }
    helper.stdin.write(`${JSON.stringify({ name: info.name || "" })}\n`);
  };
  return Object.assign(show, { pid: () => helper?.pid || 0 });
}
