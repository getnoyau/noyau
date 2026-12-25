// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// Every instruction that makes an agent drive a browser goes through `noyau-browser`, which the server routes (the
// founder's Chrome through computer control when it is on, else today's path). A step, a rule or a signup that names
// another way to drive a browser would bypass that one routing point.
const BYPASS = /noyau-screen|noyau-desktop|claude[ -]in[ -]chrome|chrome mcp|mcp__|puppeteer|playwright|selenium|chromedriver|remote-debugging|xdotool/i;
const BROWSER = /browser|chrome|chromium|sign[- ]?up|sign in|log ?in|console\.|developer app|api key/i;
// The one place that names the screen on purpose: the native dialog a page cannot show.
const ALLOWED_FILES = new Set(["apps/server/playbooks.js"]);

async function strings(value, found = []) {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) for (const item of value) await strings(item, found);
  else if (value && typeof value === "object") for (const item of Object.values(value)) await strings(item, found);
  return found;
}

test("no playbook step that touches a browser names another way to drive it", async () => {
  const files = (await fs.readdir("playbooks")).filter((name) => name.endsWith(".json"));
  assert.ok(files.length >= 10);
  let browserSteps = 0;
  const bypasses = [];
  for (const file of files) {
    const book = JSON.parse(await fs.readFile(path.join("playbooks", file), "utf8"));
    for (const text of await strings(book)) {
      if (BROWSER.test(text)) browserSteps += 1;
      if (BYPASS.test(text)) bypasses.push(`${file}: ${text.slice(0, 120)}`);
    }
  }
  assert.ok(browserSteps > 100, "the scan really reads the playbooks' steps");
  assert.deepEqual(bypasses, []);
});

test("the agent-facing browser rules name noyau-browser only, outside the one native-dialog fallback", async () => {
  for (const file of ["apps/server/social-signup.js", "scripts/noyau-social.mjs", "scripts/noyau-playbook.mjs"]) {
    const source = await fs.readFile(file, "utf8").catch(() => "");
    const lines = source.split("\n").filter((line) => BYPASS.test(line) && !/^\s*(\/\/|\*)/.test(line));
    assert.deepEqual(lines, [], file);
  }
  const memory = await fs.readFile("apps/server/agent-memory.js", "utf8");
  const claudeInChrome = memory.split("\n").filter((line) => /Claude in Chrome, one agent at a time/.test(line));
  assert.equal(claudeInChrome.length, 1);
  assert.match(claudeInChrome[0], /!this\.replacesChrome\(sessionId, metadata\)/, "Claude in Chrome is offered only to agents that do not drive Chrome through the screen");
  const playbooks = await fs.readFile("apps/server/playbooks.js", "utf8");
  const lines = playbooks.split("\n").filter((line) => BYPASS.test(line) && !/^\s*\/\//.test(line));
  assert.ok(lines.length > 0 && ALLOWED_FILES.has("apps/server/playbooks.js"));
  for (const line of lines) assert.match(line, /^(export )?const (CHROME_RULES|SCREEN_FALLBACK) = /, `unexpected bypass: ${line.slice(0, 100)}`);
});
