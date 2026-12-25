// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { packPluginSdk, SDK_TAG_PREFIX } from "../scripts/pack-plugin-sdk.mjs";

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

test("plugin SDK release: the tag must name the package version", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sdk-pack-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { version } = JSON.parse(await fs.readFile(path.join(root, "packages/plugin-sdk/package.json"), "utf8"));
  await assert.rejects(packPluginSdk(path.join(dir, "a"), { tag: `${SDK_TAG_PREFIX}0.0.1` }), /does not match/);
  await assert.rejects(packPluginSdk(path.join(dir, "b"), { tag: `v${version}` }), /does not match/);
  assert.equal((await packPluginSdk(path.join(dir, "c"), { tag: `${SDK_TAG_PREFIX}${version}` })).version, version);
  const workflow = await fs.readFile(path.join(root, ".github/workflows/plugin-sdk.yml"), "utf8");
  assert.match(workflow, /tags: \["plugin-sdk-v\*"\]/);
  assert.match(workflow, /npm publish --access public --provenance/);
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /npm install -g npm@11/);
});
