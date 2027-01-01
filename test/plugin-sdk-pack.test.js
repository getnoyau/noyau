// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { packPluginSdk } from "../scripts/pack-plugin-sdk.mjs";

const root = path.resolve(import.meta.dirname, "..");

test("plugin SDK package: self-contained, MIT, published from the public repository under @getnoyau", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sdk-pack-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const out = path.join(dir, "package");
  const pkg = await packPluginSdk(out);
  assert.equal(pkg.name, "@getnoyau/plugin-sdk");
  assert.equal(pkg.license, "MIT");
  assert.match(await fs.readFile(path.join(out, "LICENSE"), "utf8"), /^MIT License/);
  assert.equal(pkg.repository.url, "git+https://github.com/getnoyau/noyau.git", "npm provenance needs the repository the workflow runs in");
  assert.equal(pkg.repository.directory, "packages/plugin-sdk");
  assert.doesNotMatch(await fs.readFile(path.join(out, "manifest.js"), "utf8"), /\.\.\/shared/);
  const sources = (await fs.readdir(out, { recursive: true })).filter((name) => name.endsWith(".js"));
  for (const name of sources) assert.doesNotMatch(await fs.readFile(path.join(out, name), "utf8"), /SPDX-License-Identifier: AGPL/, name);
  const sdk = await import(pathToFileURL(path.join(out, "index.js")));
  const { validateManifest } = await import(pathToFileURL(path.join(out, "manifest.js")));
  assert.equal(typeof sdk.definePlugin, "function");
  assert.equal(validateManifest(JSON.parse(await fs.readFile(path.join(root, "examples/plugins/hello/noyau-plugin.json"), "utf8"))).ok, true);
  const validate = spawnSync(process.execPath, [path.join(out, "bin", "noyau-plugin.js"), "validate", path.join(root, "examples/plugins/hello")], { encoding: "utf8" });
  assert.equal(validate.status, 0, validate.stderr);
});
