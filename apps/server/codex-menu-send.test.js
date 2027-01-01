// SPDX-License-Identifier: AGPL-3.0-only
// A message sent while a Codex menu covers the composer, in a real tmux pane running a stand-in that replays recorded screens.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isolateTmux } from "./test-support/isolated-tmux.js";
import { hasTmux } from "./test-support/real-server.js";
import { TmuxController } from "./tmux.js";
import { shortTmpDir } from "./test-support/short-tmp.js";

const FAKE_CODEX = fileURLToPath(new URL("./test-support/fake-codex.mjs", import.meta.url));
const ID = "noyau-agent-menuaaaa-0001";
const MESSAGE = "ok now stop and archive";
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const readLog = async (file) => (await fs.readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean);
async function until(check, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; await sleep(50); }
  throw new Error(`Timed out: ${label}`);
}

async function openPane(t, screens) {
  const directory = await shortTmpDir("noyau-codex-menu-");
  const logFile = path.join(directory, "keys.log");
  const controller = isolateTmux(t, new TmuxController({ store: { get: () => ({ assistant: "codex" }), set: async () => {} }, workspaceRoot: directory }), path.join(directory, "sock"), directory);
  await controller.run(["-f", "/dev/null", "new-session", "-d", "-s", ID, "-x", "110", "-y", "36", "-e", `FAKE_CODEX_LOG=${logFile}`, "-e", `FAKE_CODEX_SCREENS=${screens}`, process.execPath, FAKE_CODEX]);
  await until(async () => (await controller.run(["capture-pane", "-p", "-t", ID])).stdout.trim(), "stand-in drawn");
  return { controller, log: () => readLog(logFile) };
}

for (const screens of ["command-center-empty", "composer,approval", "composer,trust"]) {
  test(`send over ${screens}: the message is refused and no key is pressed`, { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
    const { controller, log } = await openPane(t, screens);
    await assert.rejects(controller.submit(ID, MESSAGE, { force: true }), (error) => error.statusCode === 409 && /Message not sent/.test(error.message));
    assert.deepEqual(await log(), []);
  });
}

test("automatic message over an approval: held, then delivered once the person answered", { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
  const { controller, log } = await openPane(t, "composer,approval");
  const delivery = controller.submit(ID, MESSAGE);
  await sleep(1200);
  assert.deepEqual(await log(), []);
  await controller.run(["send-keys", "-t", ID, "Escape"]);
  await delivery;
  assert.deepEqual((await log()).filter((line) => line.startsWith("sent ")), [`sent ${MESSAGE}`]);
});
