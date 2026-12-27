// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { accountSettingsArgs, lacksQuotaReport } from "./claude-agent-settings.js";

test("an agent started before the status line reports no quota; its next launch does", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-quota-settings-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const runtimeFile = path.join(dir, "agent.account-runtime.json");
  // Never started on a named account: nothing is known, nothing is said.
  assert.equal(await lacksQuotaReport(runtimeFile), false);
  await fs.writeFile(runtimeFile, JSON.stringify({ hooks: {} }));
  assert.equal(await lacksQuotaReport(runtimeFile), true);
  await accountSettingsArgs({ file: path.join(dir, "agent.json"), runtimeFile, dirMode: 0o700, fileMode: 0o600 });
  const written = JSON.parse(await fs.readFile(runtimeFile, "utf8"));
  assert.equal(await lacksQuotaReport(runtimeFile), !String(written.statusLine.command).includes("claude-statusline"));
  await fs.writeFile(runtimeFile, JSON.stringify({ statusLine: { command: "/bin/bash /opt/noyau/claude-statusline.sh" } }));
  assert.equal(await lacksQuotaReport(runtimeFile), false);
});
