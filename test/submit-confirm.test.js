// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { TERMINAL_WRITE_TYPES, confirmSubmitted, inputRegion, stillInInput } from "../apps/server/submit-confirm.js";
import { TmuxController } from "../apps/server/tmux.js";

const run = promisify(execFile);

const claudeTyped = "● Réponse précédente\n\n> ancien message\n\n────────────────\n❯ corrige le bouton\n  de la page\n────────────────\n  ⏵⏵ bypass permissions on\n";
const claudeEmpty = "● Réponse\n\n> corrige le bouton de la page\n\n✻ Working… (3s · esc to interrupt)\n────────────────\n❯ \n────────────────\n  ⏵⏵ bypass permissions on\n";
const codexTyped = "• Ran tests\n\n› fais la revue\n\n  ? for shortcuts            98% context left\n";
const codexEmpty = "› fais la revue\n\n• Working (2s • esc to interrupt)\n\n› Ask Codex to do anything\n\n  ? for shortcuts\n";

test("\"Send now\" (force-submit) goes through the websocket queue instead of being ignored", async () => {
  assert.ok(TERMINAL_WRITE_TYPES.includes("force-submit"));
  const source = await fs.readFile(new URL("../apps/server/ws/realtime-sockets.js", import.meta.url), "utf8");
  assert.match(source, /if \(TERMINAL_WRITE_TYPES\.includes\(message\.type\)\) \{\n\s*pendingTyping\.push\(message\)/);
});

test("zone de saisie : Claude, Codex, collage long, menu", () => {
  assert.equal(inputRegion(claudeTyped).replace(/\s+/g, " ").trim(), "corrige le bouton de la page");
  assert.equal(stillInInput(claudeTyped, "corrige le bouton de la page"), true);
  // Sent: it only appears above the frame, the input is empty.
  assert.equal(stillInInput(claudeEmpty, "corrige le bouton de la page"), false);
  assert.equal(stillInInput(codexTyped, "fais la revue"), true);
  assert.equal(stillInInput(codexEmpty, "fais la revue"), false);
  assert.equal(stillInInput("────\n❯ [Pasted text #1 +42 lines]\n────\n", "x".repeat(3000)), true);
  assert.equal(stillInInput("Do you want to proceed?\n❯ 1. Yes\n  2. No\n", "corrige le bouton"), false);
  assert.equal(stillInInput("", "abc"), false);
});

test("confirmSubmitted resends Enter while the text stays in the input, never otherwise", async () => {
  const screens = [claudeTyped, claudeTyped, claudeEmpty];
  let presses = 0;
  const result = await confirmSubmitted({ capture: async () => screens.shift(), pressEnter: async () => { presses += 1; }, text: "corrige le bouton de la page", wait: async () => {} });
  assert.deepEqual(result, { confirmed: true, retries: 2 });
  assert.equal(presses, 2);
  presses = 0;
  assert.deepEqual(await confirmSubmitted({ capture: async () => claudeEmpty, pressEnter: async () => { presses += 1; }, text: "corrige le bouton de la page", wait: async () => {} }), { confirmed: true, retries: 0 });
  assert.equal(presses, 0);
  assert.deepEqual(await confirmSubmitted({ capture: async () => claudeTyped, pressEnter: async () => { presses += 1; }, text: "corrige le bouton de la page", wait: async () => {} }), { confirmed: false, retries: 2 });
  assert.equal(presses, 2);
});

// Reproduction: a CLI that swallows an Enter arriving less than a second after the text (paste still being absorbed).
test("real tmux: a swallowed Enter is resent and the message goes out", async (t) => {
  try { await run("tmux", ["-V"]); } catch { t.skip("tmux indisponible"); return; }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-submit-test-"));
  const socket = path.join(directory, "tmux.sock");
  t.after(async () => { await run("tmux", ["-S", socket, "kill-server"]).catch(() => {}); await fs.rm(directory, { recursive: true, force: true }); });
  const cli = path.join(directory, "slow-cli.mjs");
  await fs.writeFile(cli, `let buffer = "", last = 0;
process.stdin.setRawMode(true); process.stdin.setEncoding("utf8");
const draw = () => process.stdout.write("\\r\\x1b[K❯ " + buffer);
draw();
process.stdin.on("data", (chunk) => {
  for (const character of chunk) {
    if (character === "\\r") {
      if (Date.now() - last < 1000) continue;
      process.stdout.write("\\r\\x1b[KSENT:" + buffer + "\\n\\n"); buffer = ""; draw(); continue;
    }
    buffer += character; last = Date.now();
  }
  draw();
});
`);
  const id = "noyau-submit-test";
  await run("tmux", ["-S", socket, "new-session", "-d", "-s", id, "-x", "120", "-y", "20", process.execPath, cli]);
  const controller = new TmuxController({ workspaceRoot: directory });
  controller.run = (args) => run("tmux", ["-S", socket, ...args]);
  await new Promise((resolve) => setTimeout(resolve, 400));
  const result = await controller.submit(id, "corrige le bouton de la page", { force: true });
  assert.equal(result.confirmed, true);
  assert.ok(result.retries >= 1);
  const screen = (await run("tmux", ["-S", socket, "capture-pane", "-p", "-t", id])).stdout;
  assert.match(screen, /SENT:corrige le bouton de la page/);
});
