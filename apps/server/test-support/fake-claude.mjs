#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// A Claude terminal for tests: draws its input, keeps the conversation in the transcript Noyau reads, and misbehaves as asked.
// A file "<transcript>.offer": it starts on the plugin offer. "<transcript>.drop": the next message is lost after Enter.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const session = process.argv[process.argv.indexOf("--resume") + 1];
const file = path.join(os.homedir(), ".claude", "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"), `${session}.jsonl`);
const RULE = "─".repeat(60);
const OFFER = [RULE, "  LSP plugin recommendation", "", "  Plugin: swift-lsp", "  Triggered by: .swift files", "", "  Install this LSP plugin?", "", "  ❯ 1. Not now", "    2. Yes, install", "    3. Never for this plugin", "    4. Disable all LSP recommendations", "", "  enter to confirm · esc to cancel"];
let isOffer = fs.existsSync(`${file}.offer`);
let input = "";
const draw = () => {
  const lines = isOffer ? OFFER : ["● Ready.", RULE, `❯ ${input.replaceAll("\n", "\r\n  ")}`, RULE, "  ⏵⏵ bypass permissions on (shift+tab to cycle) · ? for shortcuts"];
  // Drawn over the last frame, like the real one: a cleared screen would go to the terminal's history.
  process.stdout.write(`\x1b[H${lines.join("\x1b[K\r\n")}\x1b[K\x1b[J`);
};
process.stdin.setRawMode(true);
process.stdin.on("data", (data) => {
  for (const key of data.toString("utf8")) {
    if (isOffer) { if (key === "\r") isOffer = false; continue; }
    if (key !== "\r") { input += key; continue; }
    if (!input.trim()) continue;
    if (fs.existsSync(`${file}.drop`)) fs.rmSync(`${file}.drop`);
    else fs.appendFileSync(file, `${JSON.stringify({ type: "user", uuid: `u${Date.now()}`, sessionId: session, timestamp: new Date().toISOString(), message: { role: "user", content: input } })}\n`);
    input = "";
  }
  draw();
});
draw();
