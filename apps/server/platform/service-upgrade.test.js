// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { render, MARKER } from "./service-launchd.js";
import { FLAG, readProgram, serviceState, startUpgrade, upgradeOwnService, upgradeService, upgradeStatus, writeStatus } from "./service-upgrade.js";

// A service made before the option, then edited by its owner: no marker, their own PATH, port and data.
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
const NEW = OLD.replace("<string>/opt/homebrew/bin/node</string>\n", `<string>/opt/homebrew/bin/node</string>\n    <string>${FLAG}</string>\n`);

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

test("the option is added after node, and every other byte of the file stays", () => {
  assert.equal(readProgram(OLD).next, NEW);
  assert.equal(readProgram(NEW).hasFlag, true);
  assert.equal(readProgram(NEW).next, NEW);
  const rendered = render({ nodePath: "/usr/local/bin/node", appDir: "/a", port: 4343, home: "/Users/me" }).replace(`<string>${FLAG}</string>`, "");
  assert.equal(readProgram(rendered).next, rendered.replace("<string>/usr/local/bin/node</string>", `<string>/usr/local/bin/node</string><string>${FLAG}</string>`));
  assert.equal(readProgram(OLD.replace("/opt/homebrew/bin/node", "/bin/sh")), null, "a wrapper is left to its owner");
  assert.equal(readProgram("bplist00"), null);
  assert.equal(readProgram(OLD.replace("<string>server/index.js</string>", `<string>server/index.js</string><string>${FLAG}</string>`)).hasFlag, false, "an argument of the script is not an option of Node");
});

test("a refusal gives its true reason", async (t) => {
  const { file } = await folder(t);
  const asked = { pid: 100, execArgv: [], flags: new Set([FLAG]), file, run: launchd(file).run };
  assert.deepEqual(await serviceState(asked), { reason: "option-missing", why: "", canRepair: true, isOwn: false });
  assert.equal((await serviceState({ ...asked, pid: 5 })).reason, "not-service");
  assert.equal((await serviceState({ ...asked, execArgv: [FLAG] })).reason, "");
  assert.equal((await serviceState({ ...asked, flags: new Set() })).reason, "node-old");
  assert.equal((await serviceState({ ...asked, file: `${file}.none` })).why, "no-file");
  await fs.writeFile(file, "bplist00");
  assert.deepEqual(await serviceState(asked), { reason: "option-missing", why: "unreadable", canRepair: false, isOwn: false });
  await fs.writeFile(file, `${MARKER}\n${OLD}`);
  assert.equal((await serviceState(asked)).isOwn, true);
});

test("the old file is upgraded, keeps its environment and rights, and a copy stays out of LaunchAgents", async (t) => {
  const { file, dataDir } = await folder(t);
  const system = launchd(file);
  assert.equal(await upgradeService({ dataDir, file, version: "1.0.0", probe: system.probe, run: system.run, wait: async () => {} }), "done");
  assert.equal(await fs.readFile(file, "utf8"), NEW);
  assert.equal(system.loaded(), NEW);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o644);
  const [copy] = await fs.readdir(path.join(dataDir, "backups", "service"));
  assert.equal(await fs.readFile(path.join(dataDir, "backups", "service", copy), "utf8"), OLD);
  assert.equal((await upgradeStatus(dataDir)).state, "done");
});

test("a server that does not answer afterwards gets its old file back", async (t) => {
  const { file, dataDir } = await folder(t);
  const system = launchd(file, (content) => !content.includes(FLAG));
  assert.equal(await upgradeService({ dataDir, file, version: "1.0.0", probe: system.probe, run: system.run, wait: async () => {}, tries: 4 }), "restored");
  assert.equal(await fs.readFile(file, "utf8"), OLD);
  assert.equal(system.loaded(), OLD);
});

test("nothing is touched when the server did not answer before", async (t) => {
  const { file, dataDir } = await folder(t);
  const system = launchd(file);
  assert.equal(await upgradeService({ dataDir, file, version: "1.0.0", probe: async () => { throw new Error("no"); }, run: system.run, wait: async () => {} }), "failed");
  assert.equal(await fs.readFile(file, "utf8"), OLD);
  assert.equal(system.calls.includes("bootout"), false);
});

test("a Node that does not know the option is not put in the file", async (t) => {
  const { file, dataDir } = await folder(t);
  let launched = 0;
  await assert.rejects(startUpgrade({ dataDir, file, version: "1.0.0", run: async () => { throw new Error("bad option"); }, launch: async () => { launched += 1; } }), /bad option/);
  assert.equal(launched, 0);
  assert.equal(await upgradeStatus(dataDir), null);
  assert.equal(await startUpgrade({ dataDir, file, version: "1.0.0", run: async () => {}, launch: async () => { launched += 1; } }), true);
  assert.equal(await startUpgrade({ dataDir, file, version: "1.0.0", run: async () => {}, launch: async () => { launched += 1; } }), false, "one at a time");
  assert.equal(launched, 1);
});

test("after an update only a file Noyau wrote changes by itself, once per version", async (t) => {
  const { dataDir } = await folder(t);
  let started = 0;
  const ask = (state, extra = {}) => upgradeOwnService({ dataDir, version: "2.0.0", state: async () => state, start: async () => { started += 1; return true; }, ...extra });
  const own = { reason: "option-missing", canRepair: true, isOwn: true };
  assert.equal(await ask({ ...own, isOwn: false }), false);
  assert.equal(await ask({ ...own, reason: "" }), false);
  assert.equal(await ask(own, { isBusy: async () => true }), false);
  assert.equal(await ask(own), true);
  await writeStatus(dataDir, { state: "restored", version: "2.0.0", at: Date.now() });
  assert.equal(await ask(own), false);
  assert.equal(started, 1);
});
