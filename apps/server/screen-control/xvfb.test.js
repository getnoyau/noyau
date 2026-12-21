// SPDX-License-Identifier: AGPL-3.0-only
// The real driver on a private virtual display: never the screen of whoever runs the tests. Skipped without Xvfb.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { linuxX11Driver } from "./drivers/linux-x11.js";
import { ScreenSession } from "./session.js";

const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const isMissing = process.platform !== "linux" || !["Xvfb", "zenity", "dbus-run-session"].every(has);
const READY_TIMEOUT_MS = 10_000;

async function until(check, what) {
  for (const deadline = Date.now() + READY_TIMEOUT_MS; Date.now() < deadline;) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  throw new Error(`Timed out: ${what}`);
}

test("on a virtual screen, the agent finds a native dialog, types in it and confirms it", { skip: isMissing && "needs Xvfb and zenity", timeout: 90_000 }, async (t) => {
  const server = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1024x768x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  const [line] = await once(server.stdio[3], "data");
  const env = { ...process.env, DISPLAY: `:${String(line).trim()}`, XAUTHORITY: "/dev/null", GDK_BACKEND: "x11" };
  delete env.WAYLAND_DISPLAY;
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver: linuxX11Driver({ env }), mode: "autonomous" }).start();
  let dialog = null;
  t.after(async () => {
    await session.close();
    dialog?.kill();
    server.kill();
    await once(server, "exit");
  });
  dialog = spawn("dbus-run-session", ["--", "zenity", "--entry", "--title=Your name"], { env, stdio: ["ignore", "pipe", "ignore"] });
  // Listening from the start: the dialog can close while the typing call is still returning.
  const closed = once(dialog, "close");
  let answer = "";
  dialog.stdout.on("data", (chunk) => { answer += chunk; });
  const window = await until(async () => (await session.act("agent", { type: "windows" })).windows.find((item) => item.title === "Your name"), "dialog");
  await session.act("agent", { type: "focus", id: window.id });
  assert.ok((await session.screenshot()).data.length > 1000);
  await session.act("agent", { type: "wait", ms: 500 });
  await session.act("agent", { type: "type", text: "Zoé 2026\n" });
  await closed;
  // The accessibility daemon started on the same bus may print a line of its own first.
  assert.equal(answer.trim().split("\n").at(-1), "Zoé 2026");
  assert.ok(session.steps.find((step) => step.action === "type").shot);
});
