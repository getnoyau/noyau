// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
