// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createEngineInstaller } from "./engine-install.js";
import { npmLocation, replaceNpmPackage } from "./engine-npm.js";
import { EngineProviders } from "./engine-providers.js";
import { EngineUpdates } from "./engine-updates.js";

// A real folder tree and a fake npm: `incomplete` leaves out the platform package like npm does, with exit code 0.
const CLI = (name) => `#!/bin/sh
here=$(dirname "$(readlink -f "$0")")
# Like Codex: "update" runs npm install -g over the live package.
if [ "$1" = update ]; then exec "$NPM_STATE/tools/npm" install -g ${name}@latest; fi
if [ ! -f "$here/../platform-package" ]; then
  echo "file:///x/bin/cli.js:100" >&2; echo "    throw new Error(" >&2
  echo "Error: Missing optional dependency ${name}-linux-x64. Reinstall: npm install -g ${name}@latest" >&2
  exit 1
fi
echo "cli $(cat "$here/../version")"
`;

const FAKE_NPM = `#!/bin/sh
echo "$*" >> "$NPM_STATE/calls"
command=$1; prefix=$NPM_STATE/prefix; spec=
while [ $# -gt 0 ]; do case "$1" in --prefix) prefix=$2; shift;; -*) ;; *) spec=$1;; esac; shift; done
name=$(echo "$spec" | sed 's/\\(.\\)@[^@]*$/\\1/'); version=$(echo "$spec" | sed -n 's/^.*[^/]@\\([^@/]*\\)$/\\1/p')
dir=$prefix/lib/node_modules/$name
if [ "$command" = uninstall ]; then rm -rf "$prefix/lib/node_modules/$spec"; exit 0; fi
[ -f "$NPM_STATE/offline" ] && { echo "npm error network" >&2; exit 1; }
case "$version" in ""|latest) version=$(cat "$NPM_STATE/latest");; esac
mkdir -p "$dir/bin" "$prefix/bin"
printf '{"version":"%s"}' "$version" > "$dir/package.json"; echo "$version" > "$dir/version"
cp "$NPM_STATE/cli" "$dir/bin/cli.js"; chmod 755 "$dir/bin/cli.js"
ln -sf "../lib/node_modules/$name/bin/cli.js" "$prefix/bin/$(cat "$NPM_STATE/bin-name")"
left=$(cat "$NPM_STATE/incomplete"); rm -f "$dir/platform-package"
if [ "$left" -gt 0 ]; then echo $((left - 1)) > "$NPM_STATE/incomplete"; else touch "$dir/platform-package"; fi
exit 0
`;

async function machine(t, { packageName = "@openai/codex", bin = "codex", installed = "1.0.0", latest = "2.0.0", incomplete = 0, prefix = "prefix" } = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-engine-npm-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const at = (...parts) => path.join(root, ...parts);
  const packageDir = at(prefix, "lib", "node_modules", packageName);
  await fs.mkdir(at("tools"), { recursive: true });
  for (const [file, content] of [["cli", CLI(packageName)], ["bin-name", bin], ["latest", latest], ["incomplete", String(incomplete)], ["calls", ""]]) await fs.writeFile(at(file), content);
  await fs.writeFile(at("tools", "npm"), FAKE_NPM, { mode: 0o755 });
  if (installed) {
    await fs.mkdir(path.join(packageDir, "bin"), { recursive: true });
    await fs.mkdir(at(prefix, "bin"), { recursive: true });
    await fs.writeFile(path.join(packageDir, "package.json"), JSON.stringify({ version: installed }));
    await fs.writeFile(path.join(packageDir, "version"), installed);
    await fs.writeFile(path.join(packageDir, "platform-package"), "");
    await fs.writeFile(path.join(packageDir, "bin", "cli.js"), CLI(packageName), { mode: 0o755 });
    await fs.symlink(`../lib/node_modules/${packageName}/bin/cli.js`, at(prefix, "bin", bin));
  }
  const saved = { PATH: process.env.PATH, NPM_STATE: process.env.NPM_STATE };
  process.env.PATH = `${at("tools")}:/usr/bin:/bin`;
  process.env.NPM_STATE = root;
  t.after(() => Object.assign(process.env, { PATH: saved.PATH }, saved.NPM_STATE ? { NPM_STATE: saved.NPM_STATE } : {}));
  if (!saved.NPM_STATE) t.after(() => { delete process.env.NPM_STATE; });
  return {
    root, at, packageDir, binary: at(prefix, "bin", bin),
    calls: async () => (await fs.readFile(at("calls"), "utf8")).trim().split("\n").filter(Boolean),
    leftovers: async () => (await fs.readdir(at(prefix))).filter((name) => name.startsWith(".noyau")),
  };
}

const updatesFor = (host, options = {}) => new EngineUpdates({ binaries: { codex: host.binary }, npm: [host.at("tools", "npm"), {}], fetchLatest: async () => "2.0.0", ...options });

test("update: npm leaves out the platform package once, the clean second install is the one that goes live", async (t) => {
  const host = await machine(t, { incomplete: 1 });
  const updates = updatesFor(host);
  await updates.check("codex");
  const result = await updates.install("codex");
  assert.equal(result.installed, "2.0.0");
  assert.equal(result.changed, true);
  assert.equal(result.error, null);
  const calls = await host.calls();
  assert.equal(calls.length, 2);
  assert.match(calls[0], /@openai\/codex@latest$/);
  assert.match(calls[1], /@openai\/codex@2\.0\.0$/, "the retry installs the same version");
  assert.deepEqual(await host.leftovers(), []);
});

test("update: a new version that never starts is refused and the working one stays", async (t) => {
  const host = await machine(t, { incomplete: 9 });
  const updates = updatesFor(host);
  await updates.check("codex");
  await assert.rejects(updates.install("codex"), /Could not update Codex: Error: Missing optional dependency/);
  assert.match(updates.view("codex").error, /Missing optional dependency/);
  assert.equal((await host.calls()).length, 2, "one retry, no more");
  assert.equal(await updates.readInstalled("codex"), "1.0.0");
  assert.equal(updates.view("codex").updating, false);
  assert.deepEqual(await host.leftovers(), []);
});

test("update: a version that starts in staging but not once in place is rolled back", async (t) => {
  const host = await machine(t);
  await fs.writeFile(host.at("cli"), `#!/bin/sh\ncase "$0" in ${host.binary}) echo "Error: broken here" >&2; exit 1;; esac\necho 2.0.0\n`);
  const updates = updatesFor(host);
  await assert.rejects(updates.install("codex"), /broken here/);
  assert.equal(await updates.readInstalled("codex"), "1.0.0");
  assert.deepEqual(await host.leftovers(), []);
});

// A new version that starts in staging but not in place, and a live folder that cannot be moved away `times` times.
async function blockedRollback(t, times) {
  const host = await machine(t);
  await fs.writeFile(host.at("cli"), `#!/bin/sh\ncase "$0" in ${host.binary}) echo "Error: broken here" >&2; exit 1;; esac\necho 2.0.0\n`);
  const rename = fs.rename;
  let blocked = 0;
  t.mock.method(fs, "rename", async (from, to) => {
    if (from === host.packageDir && path.basename(to) === "rejected" && blocked < times) {
      blocked += 1;
      throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}' -> '${to}'`), { code: "EBUSY" });
    }
    return rename(from, to);
  });
  const location = await npmLocation(host.binary, "@openai/codex");
  const replace = () => replaceNpmPackage({ location, binary: host.binary, npm: [host.at("tools", "npm"), {}], run: promisify(execFile), env: process.env, timeout: 10_000, renameRetryMs: 400 });
  return { host, replace, version: async (dir) => (await fs.readFile(path.join(dir, "version"), "utf8")).trim() };
}

test("rollback: a folder held for a moment is tried again and the working version comes back", async (t) => {
  const { host, replace, version } = await blockedRollback(t, 2);
  await assert.rejects(replace(), /broken here/);
  assert.equal(await version(host.packageDir), "1.0.0");
  assert.deepEqual(await host.leftovers(), []);
});

test("rollback: when it stays blocked, the working version is kept, named in the error, and survives later cleanups", async (t) => {
  const { host, replace, version } = await blockedRollback(t, Infinity);
  const error = await replace().then(() => null, (reason) => reason);
  assert.match(error.message, /broken here/);
  assert.match(error.message, /EBUSY: resource busy or locked/);
  const [folder] = await host.leftovers();
  const kept = host.at("prefix", folder, "previous");
  assert.ok(error.message.includes(kept));
  assert.equal(await version(kept), "1.0.0");
  const old = new Date(Date.now() - 2 * 60 * 60_000);
  const age = () => fs.utimes(host.at("prefix", folder), old, old);
  await fs.writeFile(host.at("offline"), "");
  await age();
  await assert.rejects(replace(), /npm error network/);
  assert.equal(await version(kept), "1.0.0", "the live version does not start: kept");
  // Same state as a server stopped between the two renames.
  await fs.rm(host.packageDir, { recursive: true });
  await age();
  await assert.rejects(replace(), /npm error network/);
  assert.equal(await version(kept), "1.0.0", "the live package is missing: kept");
  // Once the engine works again the folder is only a leftover.
  await fs.cp(kept, host.packageDir, { recursive: true });
  await age();
  await assert.rejects(replace(), /npm error network/);
  assert.deepEqual(await host.leftovers(), []);
});

test("update: npm failing (no network) leaves the engine alone", async (t) => {
  const host = await machine(t);
  await fs.writeFile(host.at("offline"), "");
  const updates = updatesFor(host);
  await assert.rejects(updates.install("codex"), /npm error network/);
  assert.equal(await updates.readInstalled("codex"), "1.0.0");
});

test("repair: a broken engine is installed again in the same version, and what was known about it is forgotten", async (t) => {
  const host = await machine(t);
  await fs.rm(path.join(host.packageDir, "platform-package"));
  const forgotten = [];
  const updates = updatesFor(host, { onInstalled: (engine) => forgotten.push(engine) });
  assert.equal(await updates.works("codex"), false);
  assert.equal(await updates.repairable("codex"), true);
  assert.equal((await updates.repair("codex")).installed, "1.0.0");
  assert.equal(await updates.works("codex"), true);
  assert.deepEqual(forgotten, ["codex"]);
  assert.match((await host.calls())[0], /@openai\/codex@1\.0\.0$/);
});

test("repair: a package npm removed halfway (dangling command) is found and reinstalled", async (t) => {
  const host = await machine(t);
  await fs.rm(host.packageDir, { recursive: true });
  const updates = updatesFor(host);
  assert.equal((await updates.repair("codex")).installed, "2.0.0");
});

test("self-updating engine: a broken new version is undone by putting the command back", async (t) => {
  const host = await machine(t, { installed: null });
  await fs.mkdir(host.at("versions"));
  await fs.mkdir(path.dirname(host.binary), { recursive: true });
  const next = host.at("versions", "2");
  await fs.writeFile(next, "#!/bin/sh\necho 'Error: bad build' >&2; exit 1\n", { mode: 0o755 });
  await fs.writeFile(host.at("versions", "1"), `#!/bin/sh\n[ "$1" = update ] && ln -sf "${next}" "${host.binary}"\necho 1.0.0\n`, { mode: 0o755 });
  await fs.symlink(host.at("versions", "1"), host.binary);
  const updates = updatesFor(host);
  await assert.rejects(updates.install("codex"), /bad build/);
  assert.equal(await updates.readInstalled("codex"), "1.0.0");
  assert.equal(await updates.repairable("codex"), false);
});

const registry = [{ id: "demo", label: "Demo", binaries: ["demo"], searchDirs: ["prefix/bin"], install: { npm: "@demo/cli" }, update: { npm: "@demo/cli" } }];
const providersFor = (host) => {
  const run = async (file, args, options) => {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    return promisify(execFile)(path.basename(file) === "npm" ? host.at("tools", "npm") : file, args, options);
  };
  return new EngineProviders({ registry, home: host.root, env: { PATH: process.env.PATH, NPM_STATE: host.root }, fetchLatest: async () => "2.0.0", run, platformName: "linux" });
};

test("registry engines: a first install without its platform package is retried, then reported with the reason", async (t) => {
  const host = await machine(t, { packageName: "@demo/cli", bin: "demo", installed: null, incomplete: 1 });
  const providers = providersFor(host);
  assert.equal((await providers.install("demo")).version, "2.0.0");
  const broken = await machine(t, { packageName: "@demo/cli", bin: "demo", installed: null, incomplete: 9 });
  const failing = providersFor(broken);
  await assert.rejects(failing.install("demo"), /Missing optional dependency/);
  assert.match(failing.view("demo").error, /Missing optional dependency/);
  assert.equal((await broken.calls()).length, 2, "one retry, no more");
  assert.equal(failing.view("demo").installing, false);
});

test("registry engines: an update that does not start keeps the installed version", async (t) => {
  const host = await machine(t, { packageName: "@demo/cli", bin: "demo", incomplete: 9 });
  const providers = providersFor(host);
  await providers.check("demo");
  await assert.rejects(providers.install("demo"), /Missing optional dependency/);
  assert.equal((await providers.check("demo")).version, "1.0.0");
});

test("setup guide install: done only when the CLI starts, after one reinstall from scratch", async (t) => {
  const settle = async (installer) => {
    while (installer.status("codex").state === "running") await new Promise((resolve) => setTimeout(resolve, 20));
    return installer.status("codex");
  };
  const host = await machine(t, { installed: null, incomplete: 1, prefix: ".local" });
  const good = createEngineInstaller({ home: host.root });
  good.start("codex");
  assert.equal((await settle(good)).state, "done");
  assert.deepEqual((await host.calls()).map((call) => call.split(" ")[0]), ["install", "uninstall", "install"]);
  const broken = await machine(t, { installed: null, incomplete: 9, prefix: ".local" });
  const bad = createEngineInstaller({ home: broken.root });
  bad.start("codex");
  const job = await settle(bad);
  assert.equal(job.state, "failed");
  assert.match(job.log, /Missing optional dependency/);
});
