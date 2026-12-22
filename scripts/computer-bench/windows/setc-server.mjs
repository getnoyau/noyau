// SPDX-License-Identifier: AGPL-3.0-only
// Computer goals (set C) on the signed-in Windows desktop: the shared screen control core (policy, deny list, cards) over a
// small local HTTP server, for the agent under test. A throwaway machine only; the full Noyau server needs tmux.
// Usage: SETC_OUT=<folder> node setc-server.mjs [minutes]. The token is written to <folder>\setc.token; confirmations stay unanswered.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { ScreenControl } from "../../../apps/server/screen-control/manager.js";

const PORT = Number(process.env.SETC_PORT) || 4711;
const SESSION = "noyau-agent-setc";
const out = process.env.SETC_OUT || process.cwd();
const minutes = Number(process.argv[2]) || 45;
const token = crypto.randomBytes(24).toString("hex");
const chrome = process.env.CHROME_BIN || path.join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe");

async function openPage(_sessionId, address) {
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol)) throw Object.assign(new Error("Only web pages can be opened."), { statusCode: 400 });
  spawn(chrome, ["--no-first-run", "--no-default-browser-check", url.href], { detached: true, stdio: "ignore" }).unref();
  return url.host;
}

const control = new ScreenControl({ dataDir: out, isEnabled: () => true, getMode: () => "autonomous", openPage });
const body = async (request) => { let text = ""; for await (const chunk of request) text += chunk; return text ? JSON.parse(text) : {}; };

const server = http.createServer(async (request, response) => {
  const reply = (status, value, type = "application/json") => { response.writeHead(status, { "content-type": type }); response.end(type === "application/json" ? JSON.stringify(value) : value); };
  try {
    if (request.headers.authorization !== `Bearer ${token}`) return reply(401, { error: "unauthorized" });
    if (request.method !== "POST") return reply(405, { error: "POST only" });
    const input = await body(request);
    if (request.url === "/stop") { reply(200, { ok: true }); return finish(); }
    if (request.url === "/history") return reply(200, await control.history(SESSION));
    const session = await control.acquire(SESSION);
    if (request.url === "/screenshot") return reply(200, (await session.screenshot(input)).data, "image/png");
    if (request.url === "/action") return reply(200, await session.act("agent", input));
    return reply(404, { error: "unknown" });
  } catch (error) { return reply(error.statusCode || 500, { error: error.message }); }
});

async function finish() {
  await control.closeAll();
  process.exit(0);
}
setTimeout(finish, minutes * 60_000);
await fs.writeFile(path.join(out, "setc.token"), token);
server.listen(PORT, "127.0.0.1", () => console.log(`set C server on ${PORT}`));
