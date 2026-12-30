// SPDX-License-Identifier: AGPL-3.0-only
// `noyau config set` and the service file somebody has added settings to. Temporary files and fake commands only: every function
// that would reach launchctl or systemctl is replaced here, so that no test can touch the service of the computer it runs on.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runConfig } from "./cli-config.js";
import { readServerConfig, writeServerConfig } from "./server-config.js";
import { replaceFile } from "./platform/service-file.js";
import * as launchd from "./platform/service-launchd.js";
import * as systemd from "./platform/service-systemd.js";

const OWN = { HOST: "0.0.0.0", PORT: "4242", NOYAU_TLS_CERT_FILE: "/Users/alex/certs/my cert.pem", NOYAU_TLS_KEY_FILE: "/Users/alex/certs/key.pem", NOYAU_APNS_KEY_ID: "ABC&123", NOYAU_TODO_FILE: "/Users/alex/todo.md" };

const MAC = {
  module: launchd,
  file: launchd.render({ nodePath: "/opt/homebrew/bin/node", appDir: "/Users/alex/noyau", dataDir: "/Users/alex/data", home: "/Users/alex" })
    .replace("  </dict>\n  <key>RunAtLoad", `${Object.entries(OWN).map(([key, value]) => `    <key>${key}</key><string>${value.replace("&", "&amp;")}</string>\n`).join("")}    <!-- <key>PORT</key><string>1</string> kept as a note -->\n  </dict>\n  <key>RunAtLoad`)
    .replace("/Users/alex/Library/Logs/noyau.log", "/Volumes/logs/noyau.log")
    .replace("</dict>\n</plist>", "  <key>SoftResourceLimits</key><dict><key>NumberOfFiles</key><integer>8192</integer></dict>\n</dict>\n</plist>"),
  without: (text, name) => text.replace(new RegExp(`    <key>${name}</key><string>[^<]*</string>\n`), ""),
};
const LINUX = {
  module: systemd,
  file: systemd.render({ nodePath: "/usr/bin/node", appDir: "/srv/noyau", dataDir: "/srv/data", home: "/home/alex" })
    .replace("Restart=on-failure", `${Object.entries(OWN).map(([key, value]) => `Environment="${key}=${value}"`).join("\n")}\n# Environment=PORT=1\nMemoryMax=8G\nRestart=on-failure`),
  without: (text, name) => text.replace(new RegExp(`Environment="${name}=[^"]*"\n`), ""),
};

async function setup(t, { module, file: content }, { config = {}, reload = async () => {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-config-service-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, "data");
  const file = path.join(dir, path.basename(module.unitPath({ home: dir })));
  await fs.mkdir(dataDir);
  await writeServerConfig(dataDir, config);
  await fs.writeFile(file, content);
  // Whatever the umask of the shell.
  await fs.chmod(file, 0o640);
  const said = [];
  const events = [];
  const service = {
    kind: module.kind, isOwn: module.isOwn, variablesIn: module.variablesIn, withoutVariables: module.withoutVariables,
    status: async () => ({ installed: true, file }),
    restartCommand: () => ["fake-restart", []],
    reload: async (at) => { events.push(`reload after: ${said.at(-1)}`); return reload(await fs.readFile(at, "utf8")); },
    // What the command used to do: the template over the file.
    install: async (options) => { events.push("install"); await fs.writeFile(file, module.render({ ...options, home: dir })); },
  };
  const run = (...args) => runConfig({ args, dataDir, appDir: "/srv/noyau", implementation: { service }, env: {}, log: (line) => said.push(line), isFree: async () => true, restart: async () => { events.push(`restart after: ${said.at(-1)}`); } });
  const copies = async () => {
    const folder = path.join(dataDir, "backups", "service");
    const names = await fs.readdir(folder).catch(() => []);
    return Promise.all(names.map(async (name) => ({ name, text: await fs.readFile(path.join(folder, name), "utf8"), mode: (await fs.stat(path.join(folder, name))).mode & 0o777 })));
  };
  return { run, said, events, copies, dataDir, file, read: () => fs.readFile(file, "utf8") };
}

for (const [name, platform] of [["macOS", MAC], ["Linux", LINUX]]) {
  test(`${name}: a setting the service file does not hold leaves it byte for byte, and says before that Noyau restarts`, async (t) => {
    const { run, said, events, copies, dataDir, read } = await setup(t, platform);
    for (const [key, value] of [["test-machine", "lab"], ["public-url", "https://noyau.example.com"], ["agent-memory-limit", "50%"]]) assert.equal(await run("set", key, value), 0);
    assert.equal(await read(), platform.file);
    assert.equal((await readServerConfig(dataDir)).testMachine, "lab");
    assert.equal(events.length, 3);
    for (const event of events) assert.match(event, /^restart after: .*restarts Noyau now/);
    assert.deepEqual(await copies(), []);
    assert.match(said.at(-1), /restarted/);
  });

  test(`${name}: a setting the file holds loses that one variable, everything else stays, and the old file is kept`, async (t) => {
    const { run, said, events, copies, dataDir, file, read } = await setup(t, platform);
    assert.equal(await run("set", "port", "8080"), 0);
    assert.equal(await read(), platform.without(platform.file, "PORT"));
    assert.equal((await fs.stat(file)).mode & 0o777, 0o640);
    assert.equal((await readServerConfig(dataDir)).port, 8080);
    const [copy] = await copies();
    assert.equal(copy.text, platform.file);
    assert.equal(copy.mode, 0o600, "it may hold secrets");
    assert.ok(copy.name.endsWith(path.extname(file)));
    assert.equal(events.length, 1);
    assert.match(events[0], /^reload after: .*restarts Noyau now/);
    assert.ok(said.some((line) => line.includes(copy.name)), "says where the copy is");
    assert.ok(said.some((line) => /PORT/.test(line) && !line.includes("4242")), "names the variable, never a value of the file");

    assert.equal(await run("set", "tls-cert", "/Users/alex/new.pem"), 0);
    assert.equal(await read(), platform.without(platform.without(platform.file, "PORT"), "NOYAU_TLS_CERT_FILE"));
    assert.equal((await copies()).length, 2);
  });

  test(`${name}: a value already in server.json still applies when the file holds another`, async (t) => {
    const { run, events, read } = await setup(t, platform, { config: { host: "127.0.0.1" } });
    assert.equal(await run("set", "host", "127.0.0.1"), 0);
    assert.equal(await read(), platform.without(platform.file, "HOST"));
    assert.equal(events.length, 1);
  });

  test(`${name}: the old file comes back when the service does not start with the new one`, async (t) => {
    const loaded = [];
    const { run, said, read } = await setup(t, platform, { reload: async (text) => { loaded.push(text); if (loaded.length === 1) throw new Error("Input/output error"); } });
    assert.equal(await run("set", "port", "8080"), 1);
    assert.equal(await read(), platform.file);
    assert.equal(loaded[1], platform.file, "and Noyau is started again with it");
    assert.match(said.join("\n"), /Input\/output error/);
  });

  test(`${name}: a file Noyau did not write is never changed, and the variable to remove is named`, async (t) => {
    const foreign = platform.file.replace(platform.module.MARKER, "");
    const { run, said, events, read } = await setup(t, { ...platform, file: foreign });
    assert.equal(await run("set", "port", "8080"), 1);
    assert.equal(await read(), foreign);
    assert.deepEqual(events, []);
    assert.match(said.join("\n"), /PORT/);
  });
}

test("systemd: one variable among several on a line, in any quotes, and over two lines", () => {
  const text = ["[Unit]", "Description=PORT=1", "[Service]", "Environment=A=1 PORT=4242 'B=two words'", "Environment=\"PORT=4243\"", "Environment=NOYAU_PORT=1 \\", "  C=3", "ExecStart=/usr/bin/env PORT=9 node", ""].join("\n");
  assert.deepEqual(systemd.variablesIn(text, ["PORT", "NOYAU_PORT", "HOST"]), ["PORT", "NOYAU_PORT"]);
  assert.equal(systemd.withoutVariables(text, ["PORT"]), text.replace(" PORT=4242", "").replace("Environment=\"PORT=4243\"\n", ""));
  const all = systemd.withoutVariables(text, ["PORT", "NOYAU_PORT"]);
  assert.deepEqual(systemd.variablesIn(all, ["PORT", "NOYAU_PORT"]), []);
  assert.deepEqual(systemd.variablesIn(all, ["A", "B", "C"]), ["A", "B", "C"]);
});

test("launchd: only the environment is looked at, and a file saved in Apple's binary form is not guessed at", () => {
  assert.deepEqual(launchd.variablesIn(MAC.file, ["Label", "NumberOfFiles", "PORT"]), ["PORT"]);
  assert.equal(launchd.variablesIn("bplist00\u0001", ["PORT"]), null);
});

test("nothing is said to restart, and the file is left, with --no-restart or when nothing changes", async (t) => {
  const { run, said, events, read, dataDir, file } = await setup(t, MAC, { config: { testMachine: "lab" } });
  assert.equal(await run("set", "test-machine", "lab"), 0);
  assert.deepEqual(events, []);
  assert.doesNotMatch(said.join("\n"), /restart/i);
  assert.equal(await runConfig({ args: ["set", "port", "8080"], dataDir, implementation: { service: { status: async () => ({ installed: true, file }), install: async () => assert.fail("no service change") } }, env: {}, log: () => {}, isFree: async () => true, restart: async () => assert.fail("no restart"), noRestart: true }), 0);
  assert.equal(await read(), MAC.file);
});

test("the service is told to read its file again, not only to restart", async () => {
  const calls = [];
  const run = async (command, args) => { calls.push([command, ...args].join(" ")); };
  await launchd.reload("/tmp/fake.plist", { run });
  assert.match(calls[0], /^launchctl bootout /);
  assert.match(calls[1], /^launchctl bootstrap .* \/tmp\/fake\.plist$/);
  await systemd.reload("/tmp/fake.service", { run });
  assert.deepEqual(calls.slice(2), ["systemctl --user daemon-reload", "systemctl --user restart noyau.service"]);
});

test("a service file kept elsewhere and linked stays a link", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-config-link-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "real.service"), "old");
  await fs.symlink(path.join(dir, "real.service"), path.join(dir, "noyau.service"));
  await replaceFile(path.join(dir, "noyau.service"), "new");
  assert.equal((await fs.lstat(path.join(dir, "noyau.service"))).isSymbolicLink(), true);
  assert.equal(await fs.readFile(path.join(dir, "real.service"), "utf8"), "new");
});
