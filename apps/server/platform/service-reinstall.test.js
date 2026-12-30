// SPDX-License-Identifier: AGPL-3.0-only
// `noyau service install` over a file somebody has added settings to: temporary folders and fake commands only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mergePlist } from "./launchd-merge.js";
import * as launchd from "./service-launchd.js";
import * as systemd from "./service-systemd.js";

const ADDED = { HOST: "0.0.0.0", PORT: "4343", NOYAU_TLS_CERT_FILE: "/Users/alex/certs/my cert.pem", NOYAU_APNS_KEY_ID: "ABC&123", NOYAU_TODO_FILE: "/Users/alex/todo.md" };
const OLD = { nodePath: "/old/bin/node", appDir: "/old/app", dataDir: "/Users/alex/data", home: "/Users/alex" };
const NEW = { nodePath: "/new/bin/node", appDir: "/new/app" };

const MAC = {
  module: launchd,
  file: launchd.render(OLD)
    .replace("  </dict>\n  <key>RunAtLoad", `${Object.entries(ADDED).map(([key, value]) => `    <key>${key}</key><string>${value.replace("&", "&amp;")}</string>\n`).join("")}  </dict>\n  <key>RunAtLoad`)
    .replace(/<key>PATH<\/key><string>/, "<key>PATH</key><string>/Users/alex/tools:")
    .replace(/<string>server\/index\.js/, "<string>--max-old-space-size=4096</string><string>server/index.js")
    .replaceAll("/Users/alex/Library/Logs/noyau.log", "/Volumes/logs/noyau.log")
    .replace("  <key>AbandonProcessGroup</key><true/>\n", "")
    .replace("</dict>\n</plist>", "  <!-- more open files -->\n  <key>SoftResourceLimits</key><dict><key>NumberOfFiles</key><integer>8192</integer><key>PORT</key><integer>1</integer></dict>\n</dict>\n</plist>"),
  options: ["SoftResourceLimits", "StandardOutPath", "StandardErrorPath"],
  stays: ["<!-- more open files -->", "<integer>8192</integer>", "/Volumes/logs/noyau.log", "ABC&amp;123", "<string>--max-old-space-size=4096</string><string>server/index.js</string>"],
  isNew: ["<string>/new/bin/node</string>", "<key>WorkingDirectory</key><string>/new/app</string>", "<key>AbandonProcessGroup</key><true/>"],
};
const LINUX = {
  module: systemd,
  file: systemd.render(OLD)
    .replace("Restart=on-failure\n", `${Object.entries(ADDED).map(([key, value]) => `Environment="${key}=${value}"`).join("\n")}\n# more memory\nMemoryMax=8G\nRestart=always\nStandardOutput=append:/var/log/noyau.log\n`)
    .replace("Environment=PATH=", "Environment=PATH=/Users/alex/tools:")
    .replace("node apps/server/index.js", "node --max-old-space-size=4096 apps/server/index.js")
    .replace("OOMPolicy=continue\n", ""),
  options: ["MemoryMax", "Restart", "StandardOutput"],
  stays: ["# more memory\nMemoryMax=8G\nRestart=always\n", "ABC&123", "--max-old-space-size=4096 apps/server/index.js"],
  isNew: ["ExecStart=/new/bin/node ", "WorkingDirectory=/new/app\n", "OOMPolicy=continue\n"],
};

async function setup(t, { module, file: content }) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-reinstall-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const file = module.unitPath({ home });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  const calls = [];
  const dataDir = path.join(home, "data");
  const failing = { times: 0 };
  const run = async (command, args) => {
    calls.push([command, ...args].join(" "));
    if (/bootstrap|user restart/.test(calls.at(-1)) && failing.times > 0) { failing.times -= 1; throw new Error("Input/output error"); }
    return { stdout: "" };
  };
  const install = (options = {}) => module.install({ ...NEW, dataDir, ...options }, { run, home, wait: async () => {} });
  const copies = async () => Promise.all((await fs.readdir(path.join(dataDir, "backups", "service")).catch(() => [])).map((name) => fs.readFile(path.join(dataDir, "backups", "service", name), "utf8")));
  return { home, file, dataDir, calls, failing, install, copies, read: () => fs.readFile(file, "utf8") };
}

for (const [name, platform] of [["macOS", MAC], ["Linux", LINUX]]) {
  const { module } = platform;
  test(`${name}: a reinstall keeps every variable and option added, updates its own, keeps a copy and says what stayed`, async (t) => {
    const { install, copies, read, dataDir, calls } = await setup(t, platform);
    const result = await install();
    const text = await read();
    const env = module.environmentOf(text);
    for (const [key, value] of Object.entries(ADDED)) assert.equal(env[key], value, key);
    assert.equal(env.NOYAU_DATA_DIR, dataDir);
    const folders = env.PATH.split(":");
    assert.ok(folders.includes("/Users/alex/tools") && folders.includes("/new/bin"), env.PATH);
    assert.equal(new Set(folders).size, folders.length);
    for (const part of [...platform.stays, ...platform.isNew]) assert.ok(text.includes(part), `${part} in\n${text}`);
    assert.deepEqual(await copies(), [platform.file]);
    for (const kept of [...Object.keys(ADDED), ...platform.options, "--max-old-space-size"]) assert.ok(result.kept.includes(kept), `${kept} in ${result.kept}`);
    assert.ok(!result.kept.some((word) => /NODE_ENV|WorkingDirectory|ExecStart$|ProgramArguments|ABC|cert\.pem/.test(word)), String(result.kept));
    assert.equal(result.oldDataDir, "/Users/alex/data", "the person is told that it moves");
    assert.ok(calls.some((call) => /bootstrap|user restart/.test(call)));

    assert.equal((await install()).copy, null, "nothing to change: no other copy");
    assert.equal(await read(), text);
    assert.equal((await copies()).length, 1);
  });

  test(`${name}: a setting given to the install loses its variable, so that server.json applies`, async (t) => {
    const { install, read } = await setup(t, platform);
    const result = await install({ replaced: ["PORT", "NOYAU_PORT"] });
    const env = module.environmentOf(await read());
    assert.deepEqual([env.PORT, env.HOST], [undefined, "0.0.0.0"]);
    assert.ok(!result.kept.includes("PORT"));
  });

  test(`${name}: --force writes the template again, the copy first`, async (t) => {
    const { install, copies, read, home, dataDir } = await setup(t, platform);
    const result = await install({ force: true });
    assert.equal(await read(), module.render({ ...NEW, dataDir, home }));
    assert.deepEqual(await copies(), [platform.file]);
    assert.deepEqual(result.kept, []);
  });

  test(`${name}: the old file comes back when the new one does not start`, async (t) => {
    const { install, read, failing } = await setup(t, platform);
    failing.times = name === "macOS" ? 20 : 1;
    await assert.rejects(install(), /Input\/output error.*back as it was/s);
    assert.equal(await read(), platform.file);
  });

  test(`${name}: a file of somebody else is still refused, and a first install writes the template without a copy`, async (t) => {
    const foreign = await setup(t, { module, file: platform.file.replace(module.MARKER, "") });
    await assert.rejects(foreign.install(), /--force/);
    assert.equal(await foreign.read(), platform.file.replace(module.MARKER, ""));
    await fs.rm(foreign.file);
    const result = await foreign.install();
    assert.deepEqual([result.copy, result.kept], [null, []]);
    assert.equal(await foreign.read(), module.render({ ...NEW, dataDir: foreign.dataDir, home: foreign.home }));
  });

  test(`${name}: a start command of the person's own, a wrapper for example, is left`, async (t) => {
    const file = platform.file.replace("/old/bin/node", "/Users/alex/start.sh");
    const { install, read } = await setup(t, { module, file });
    const result = await install();
    assert.ok((await read()).includes("/Users/alex/start.sh"));
    assert.ok(result.kept.includes(name === "macOS" ? "ProgramArguments" : "ExecStart"));
  });
}

test("Linux: quotes inside a word, a line that goes on, and the marker of an older version", async (t) => {
  const file = systemd.render(OLD).replace(systemd.MARKER, "# Généré par « noyau service install »")
    .replace("Restart=on-failure\n", "Environment=PORT=\"4343\" NOTE=\"two words\" \\\n  OTHER='it is'\nRestart=on-failure\n");
  const { install, read } = await setup(t, { module: systemd, file });
  await install({ replaced: ["PORT"] });
  const text = await read();
  assert.ok(text.startsWith(systemd.MARKER));
  assert.ok(text.includes("Environment=NOTE=\"two words\" \\\n  OTHER='it is'\n"), text);
  assert.deepEqual([systemd.environmentOf(text).NOTE, systemd.environmentOf(text).OTHER], ["two words", "it is"]);
});

test("macOS: a file without variables gets Noyau's, and one that cannot be read is left alone", async (t) => {
  const bare = launchd.render(OLD).replace(/ {2}<key>EnvironmentVariables[\s\S]*?<\/dict>\n/, "");
  const { install, read, dataDir } = await setup(t, { module: launchd, file: bare });
  await install();
  assert.equal(launchd.environmentOf(await read()).NOYAU_DATA_DIR, dataDir);
  const broken = await setup(t, { module: launchd, file: bare.replace("<key>RunAtLoad</key>", "<key>RunAtLoad") });
  await assert.rejects(broken.install(), /could not be read.*--force/s);
  assert.equal(await broken.read(), bare.replace("<key>RunAtLoad</key>", "<key>RunAtLoad"));
  assert.deepEqual(broken.calls, []);
});

test("macOS: an option of Noyau's that the new Node does not know goes, the person's stay", () => {
  const program = (...options) => ["/old/bin/node", ...options, "server/index.js"].map((item) => `<string>${item}</string>`).join("");
  const plist = (items) => launchd.render(OLD).replace(/<array>.*<\/array>/, `<array>${items}</array>`);
  const { text, kept } = mergePlist(plist(program("--disable-sigusr1", "--max-old-space-size=4096")), plist(program()), [], ["--disable-sigusr1"]);
  assert.ok(text.includes(`<array>${program("--max-old-space-size=4096")}</array>`), text);
  assert.deepEqual(kept.filter((name) => name.startsWith("--")), ["--max-old-space-size"]);
});
