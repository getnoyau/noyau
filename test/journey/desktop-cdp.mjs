// SPDX-License-Identifier: AGPL-3.0-only
// Drives the packaged desktop app through its DevTools port (no extra dependency): connect page, "Search" for the local
// Noyau, then the loaded workspace. Screenshots go to argv[2]. Exit 1 when the app never reaches the local server.
//   node desktop-cdp.mjs <out-dir> [port]
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] || ".";
const port = Number(process.argv[3]) || 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function pageTarget() {
  for (let i = 0; i < 60; i += 1) {
    const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
    // about:blank is the window before its first load: attaching then races the navigation.
    const page = list.find((item) => item.type === "page" && item.webSocketDebuggerUrl && item.url !== "about:blank");
    if (page) return page;
    await sleep(1000);
  }
  throw new Error("no page target: the desktop app did not open a window");
}

function session(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) { pending.get(data.id)(data); pending.delete(data.id); }
  };
  const ready = new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const send = async (method, params = {}) => {
    await ready;
    const call = ++id;
    ws.send(JSON.stringify({ id: call, method, params }));
    // A target that navigates away never answers: give up instead of hanging the journey.
    return new Promise((resolve) => { pending.set(call, resolve); setTimeout(() => { if (pending.delete(call)) resolve({}); }, 15000); });
  };
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const shot = async (name) => {
    const { result } = await send("Page.captureScreenshot", { format: "png" });
    if (result?.data) fs.writeFileSync(path.join(out, name), Buffer.from(result.data, "base64"));
  };
  return { send, evaluate, shot, close: () => ws.close() };
}

const target = await pageTarget();
let cdp = session(target.webSocketDebuggerUrl);
await sleep(2500);
console.log("first page:", await cdp.evaluate("location.href"));
console.log("connect page text:", (await cdp.evaluate("document.body.innerText"))?.replace(/\s+/g, " ").slice(0, 300));
await cdp.shot("desktop-01-connect.png");
// With a local Noyau already running, the app skips the connect page and opens it directly.
if (!/^https?:/.test(target.url)) await cdp.evaluate("document.getElementById('discover')?.click(), true");

let href = "";
for (let i = 0; i < 60; i += 1) {
  await sleep(1000);
  // The window navigates to the server: reattach when the target changes.
  const now = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
  const page = now.find((item) => item.type === "page");
  if (page && /^https?:/.test(page.url)) {
    href = page.url;
    if (page.webSocketDebuggerUrl !== target.webSocketDebuggerUrl) { cdp.close(); cdp = session(page.webSocketDebuggerUrl); }
    break;
  }
}
if (!href) {
  console.log("status:", await cdp.evaluate("(document.getElementById('status')?.textContent || '') + ' ' + (document.getElementById('error')?.textContent || '')"));
  await cdp.shot("desktop-02-not-connected.png");
  console.log("DESKTOP_FAIL never reached the local server");
  process.exit(1);
}
await sleep(6000);
console.log("loaded:", href);
console.log("workspace text:", (await cdp.evaluate("document.body.innerText"))?.replace(/\s+/g, " ").slice(0, 300));
await cdp.shot("desktop-02-workspace.png");
console.log("DESKTOP_OK");
process.exit(0);
