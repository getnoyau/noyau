#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Codex 0.180 with turns: it takes a message, works, queues what comes meanwhile, and records its conversation like the real one.
// Escape cuts the turn and sends the queue at once. FAKE_CODEX_LOG receives "taken", "cut" and "answered" with the message.
import fs from "node:fs";
import path from "node:path";

if (process.argv.includes("--version")) { console.log("codex-cli 0.180.0"); process.exit(0); }
const log = (line) => fs.appendFileSync(path.join(process.env.HOME, "fake-codex.log"), `${line}\n`);
const id = `01a2acd9-6590-7e72-9aaa-${String(process.pid).padStart(12, "0")}`;
const folder = path.join(process.env.CODEX_HOME || path.join(process.env.HOME, ".codex"), "sessions", "2027", "01", "01");
fs.mkdirSync(folder, { recursive: true });
const rollout = fs.openSync(path.join(folder, `rollout-2027-01-01T12-00-00-${id}.jsonl`), "a");
const record = (type, payload) => fs.writeSync(rollout, `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`);
const say = (role, text) => record("response_item", { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] });
record("session_meta", { id, cwd: process.cwd(), source: "cli", thread_source: "user" });

const lines = [">_ OpenAI Codex (v0.180.0)", ""];
let input = "", turn = null, queue = [], isPasting = false;
function draw() {
  const waiting = queue.length ? ["", "• Messages to be submitted after next tool call (press esc to interrupt and send immediately)", ...queue.map((text) => `  ↳ ${text}`)] : [];
  process.stdout.write(`\x1b[2J\x1b[H${[...lines.slice(-14), ...(turn ? ["", "• Working (1s • esc to interrupt)"] : []), ...waiting, "", `› ${input || "Ask Codex to do anything"}`, "", "  gpt-6.1 medium · ~/project"].join("\r\n")}`);
}
function take(text) {
  log(`taken ${text}`);
  say("user", text);
  lines.push(`› ${text}`, "");
  turn = { text, timer: setTimeout(() => { log(`answered ${text}`); say("assistant", "Done."); lines.push("• Done.", "", "  Worked for 4s", ""); turn = null; if (queue.length) take(queue.splice(0).join("\n")); draw(); }, text.includes("long") ? 60_000 : 4_000) };
}
function cut() {
  clearTimeout(turn.timer);
  log(`cut ${turn.text}`);
  lines.push("■ Conversation interrupted - use /feedback if something went wrong", "");
  turn = null;
  if (queue.length) take(queue.splice(0).join("\n"));
}
process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdout.write("\x1b[?2004h");
process.stdin.on("data", (chunk) => {
  // eslint-disable-next-line no-control-regex -- pastes and arrow keys, then single characters
  for (const key of chunk.match(/\x1b\[200~|\x1b\[201~|\x1b\[[A-D]|[\s\S]/gu) || []) {
    if (key === "\x1b[200~" || key === "\x1b[201~") isPasting = key === "\x1b[200~";
    else if (key === "\r" && !isPasting) { const text = input.trim(); input = ""; if (text) { if (turn) queue.push(text); else take(text); } }
    else if (key === "\x1b") { if (turn) cut(); }
    else if (key === "\x7f") input = input.slice(0, -1);
    else if (key >= " ") input += key;
  }
  draw();
});
draw();
