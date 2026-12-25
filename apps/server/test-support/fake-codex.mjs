#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Codex 0.180 as Noyau sees it: draws the screens recorded in test/fixtures/tui/codex-menus and answers keys the same way.
// FAKE_CODEX_LOG receives one "<screen> <key>" line per key, and "sent <message>" when the composer submits.
import fs from "node:fs";

const screens = new URL("../../../test/fixtures/tui/codex-menus/", import.meta.url);
const recorded = (name) => fs.readFileSync(new URL(`${name}.txt`, screens), "utf8").replace(/\n+$/, "");
const log = (line) => fs.appendFileSync(process.env.FAKE_CODEX_LOG, `${line}\n`);
const PLACEHOLDER = "Ask Codex to do anything";

const stack = (process.env.FAKE_CODEX_SCREENS || "composer").split(",");
let draft = "";
let search = "";

const top = () => stack.at(-1);
function draw() {
  let screen = recorded(top() === "resume" && search ? "resume-search" : top());
  if (top() === "composer" && draft) screen = screen.replace(PLACEHOLDER, draft);
  process.stdout.write(`\x1b[2J\x1b[H${screen.replaceAll("\n", "\r\n")}`);
}

const KEYS = {
  composer(key) {
    if (key === "\x1b[D") { if (!draft) stack.push("command-center"); }
    else if (key === "\r") { log(`sent ${draft}`); draft = ""; }
    else if (key === "\x7f") draft = draft.slice(0, -1);
    else if (!key.startsWith("\x1b")) draft += key;
  },
  "command-center"(key) {
    if (key === "\x1b") stack.pop();
    if (key === "o") stack.push("resume");
    if (key === "n") stack.splice(0, stack.length, "composer");
  },
  "command-center-empty"(key) { if (key === "n") stack.splice(0, stack.length, "composer"); },
  resume(key) {
    if (key === "\x1b" && search) search = "";
    else if (key === "\x1b") stack.pop();
    else if (key.length === 1 && key >= " ") search += key;
  },
  working(key) { if (key === "\x1b") stack.pop(); },
  transcript(key) { if (key === "\x14") stack.pop(); },
  approval(key) { if (key === "\x1b") stack.pop(); },
  trust() {},
};

process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  // eslint-disable-next-line no-control-regex -- arrow keys, then single characters
  for (const key of chunk.match(/\x1b\[[A-D]|[\s\S]/gu) || []) {
    log(`${top()} ${JSON.stringify(key)}`);
    KEYS[top()](key);
  }
  draw();
});
draw();
