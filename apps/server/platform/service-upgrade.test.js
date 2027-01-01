// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FLAG, upgradeService } from "./service-upgrade.js";

// A service made before the option, then edited by its owner: no marker, their own PATH, port and data.
// A strict umask, as on a hardened Mac: the upgraded file must keep its rights all the same.
process.umask(0o077);

const OLD = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>dev.noyau.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>server/index.js</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/Users/me/tools:/usr/bin</string><key>PORT</key><string>4343</string><key>NOYAU_DATA_DIR</key><string>/Users/me/data &amp; more</string></dict>
</dict></plist>
`;

const folder = async (t, content = OLD) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-service-upgrade-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "dev.noyau.server.plist");
  await fs.writeFile(file, content);
  await fs.chmod(file, 0o644);
  return { dir, file, dataDir: path.join(dir, "data") };
};

// A fake launchd: the job has a new pid after each bootstrap, and answers when its file is one `answers` accepts.
const launchd = (file, answers = () => true) => {
  const calls = [];
  let pid = 100;
  let isUp = true;
  let loaded = null;
  return {
    calls,
    run: async (command, args) => {
      calls.push(args[0]);
      if (args[0] === "print") return { stdout: `\tstate = running\n\tpid = ${pid}\n` };
      if (args[0] === "bootstrap") { pid += 1; loaded = await fs.readFile(file, "utf8"); isUp = answers(loaded); }
      return { stdout: "" };
    },
    probe: async () => { if (!isUp) throw new Error("refused"); },
    loaded: () => loaded,
  };
};

test("a server that does not answer afterwards gets its old file back", async (t) => {
  const { file, dataDir } = await folder(t);
  const system = launchd(file, (content) => !content.includes(FLAG));
  assert.equal(await upgradeService({ dataDir, file, version: "1.0.0", probe: system.probe, run: system.run, wait: async () => {}, tries: 4 }), "restored");
  assert.equal(await fs.readFile(file, "utf8"), OLD);
  assert.equal(system.loaded(), OLD);
});
