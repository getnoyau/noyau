// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { repairSharedHookPaths } from "./claude-agent-settings.js";

test("stale Noyau hook paths in the shared Claude settings point back to the server", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-hook-repair-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const serverDir = path.join(dir, "apps/server");
  await fs.mkdir(serverDir, { recursive: true });
  for (const name of ["notify-hook.js", "todo-track-hook.js", "claude-statusline.js"]) await fs.writeFile(path.join(serverDir, name), "");
  const file = path.join(dir, "settings.json");
  const old = path.join(dir, "server");
  await fs.writeFile(file, JSON.stringify({
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: "command", command: `NODE_NO_WARNINGS=1 /usr/bin/node ${old}/todo-track-hook.js` }] }],
      Stop: [{ hooks: [{ type: "command", command: `/usr/bin/node ${old}/notify-hook.js claude` }, { type: "command", command: "say done" }] }],
    },
    statusLine: { type: "command", command: `/usr/bin/node ${old}/claude-statusline.js` },
    theme: "dark",
  }));
  assert.equal(await repairSharedHookPaths({ file, serverDir }), 3);
  const settings = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(settings.hooks.UserPromptSubmit[0].hooks[0].command, `NODE_NO_WARNINGS=1 /usr/bin/node ${serverDir}/todo-track-hook.js`);
  assert.equal(settings.hooks.Stop[0].hooks[0].command, `/usr/bin/node ${serverDir}/notify-hook.js claude`);
  assert.equal(settings.hooks.Stop[0].hooks[1].command, "say done");
  assert.equal(settings.statusLine.command, `/usr/bin/node ${serverDir}/claude-statusline.js`);
  assert.equal(settings.theme, "dark");
  assert.equal(await repairSharedHookPaths({ file, serverDir }), 0);
});
