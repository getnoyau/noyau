// SPDX-License-Identifier: AGPL-3.0-only
// Electron entry of the desktop-hidden measurement: the real desktop app, driven over stdin, with its requests counted.
const readline = require("node:readline");
const { app, BrowserWindow, Notification, session } = require("electron");

app.setPath("userData", process.env.DESKTOP_USER_DATA);
const counts = new Map();
const alerts = [];
// Xvfb has no notification daemon: record what the app shows instead of drawing it.
Notification.isSupported = () => true;
Notification.prototype.show = function show() { alerts.push({ title: this.title, at: Date.now() }); };
// Xvfb has no window manager either, so the window always claims the focus and would swallow its own alerts.
BrowserWindow.prototype.isFocused = function isFocused() { return this.isVisible(); };

const page = () => BrowserWindow.getAllWindows()[0];
const commands = {
  run: (code) => page().webContents.executeJavaScript(code, true),
  load: (url) => page().loadURL(url).then(() => true),
  hide: () => page().hide(),
  show: () => page().show(),
  minimize: () => page().minimize(),
  restore: () => page().restore(),
  navigate: (detail) => page().webContents.send("noyau:navigate", detail),
  stats: () => ({
    requests: Object.fromEntries(counts), alerts,
    processes: app.getAppMetrics().map(({ pid, type }) => ({ pid, type })),
  }),
  quit: () => app.exit(0),
};

app.whenReady().then(() => {
  session.defaultSession.webRequest.onCompleted((details) => {
    const { pathname } = new URL(details.url);
    const name = pathname.replace(/noyau-agent-[\w-]+/g, ":id");
    counts.set(name, (counts.get(name) || 0) + 1);
  });
  readline.createInterface({ input: process.stdin }).on("line", async (line) => {
    const { id, op, value } = JSON.parse(line);
    let reply;
    try { reply = { id, value: await commands[op](value) }; } catch (error) { reply = { id, error: error.message }; }
    process.stdout.write(`@@${JSON.stringify(reply)}\n`);
  });
  process.stdout.write("@@{\"ready\":true}\n");
});
require("../../apps/desktop/app/main.cjs");
