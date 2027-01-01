// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { confirmSubmitted } from "../apps/server/submit-confirm.js";
import { isolateTmux } from "../apps/server/test-support/isolated-tmux.js";
import { TmuxController } from "../apps/server/tmux.js";
import { shortTmpDir } from "../apps/server/test-support/short-tmp.js";

const run = promisify(execFile);

const claudeTyped = "● Réponse précédente\n\n> ancien message\n\n────────────────\n❯ corrige le bouton\n  de la page\n────────────────\n  ⏵⏵ bypass permissions on\n";
const claudeEmpty = "● Réponse\n\n> corrige le bouton de la page\n\n✻ Working… (3s · esc to interrupt)\n────────────────\n❯ \n────────────────\n  ⏵⏵ bypass permissions on\n";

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
  const directory = await shortTmpDir("noyau-submit-test-");
  const socket = path.join(directory, "tmux.sock");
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
  isolateTmux(t, controller, socket, directory);
  await new Promise((resolve) => setTimeout(resolve, 400));
  const result = await controller.submit(id, "corrige le bouton de la page", { force: true });
  assert.equal(result.confirmed, true);
  assert.ok(result.retries >= 1);
  const screen = (await run("tmux", ["-S", socket, "capture-pane", "-p", "-t", id])).stdout;
  assert.match(screen, /SENT:corrige le bouton de la page/);
});
