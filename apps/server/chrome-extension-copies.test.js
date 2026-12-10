// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { syncExtensionCopies, syncExtensionCopy } from "./chrome-extension-copies.js";

async function tree(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-copies-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, "source");
  await fs.mkdir(path.join(source, "src"), { recursive: true });
  await fs.mkdir(path.join(source, "test"), { recursive: true });
  await fs.writeFile(path.join(source, "manifest.json"), JSON.stringify({ name: "Noyau for Chrome", version: "0.3.1" }));
  await fs.writeFile(path.join(source, "src", "background.js"), "// new");
  await fs.writeFile(path.join(source, "test", "x.test.mjs"), "// not shipped");
  return { dir, source };
}

test("extension copies: brought up to date at start, never another folder, never rolled back", async (t) => {
  const { dir, source } = await tree(t);
  const legacy = path.join(dir, "legacy");
  await fs.mkdir(path.join(legacy, "src"), { recursive: true });
  await fs.writeFile(path.join(legacy, "manifest.json"), JSON.stringify({ name: "Noyau for Chrome", version: "0.1.0" }));
  await fs.writeFile(path.join(legacy, "src", "old.js"), "// gone");
  const root = path.join(dir, "copies");
  const other = path.join(root, "other");
  await fs.mkdir(other, { recursive: true });
  await fs.writeFile(path.join(other, "manifest.json"), JSON.stringify({ name: "Something else", version: "9.0.0" }));

  const results = await syncExtensionCopies({ source, root, legacy });
  assert.deepEqual(results.map((result) => [path.basename(result.dir), result.changed, result.skipped]), [["legacy", true, false], ["other", false, true]]);
  assert.equal(JSON.parse(await fs.readFile(path.join(legacy, "manifest.json"), "utf8")).version, "0.3.1");
  assert.equal(await fs.readFile(path.join(legacy, "src", "background.js"), "utf8"), "// new");
  await assert.rejects(fs.stat(path.join(legacy, "src", "old.js")));
  await assert.rejects(fs.stat(path.join(legacy, "test")));
  assert.equal(JSON.parse(await fs.readFile(path.join(other, "manifest.json"), "utf8")).name, "Something else");
  assert.equal((await syncExtensionCopy(legacy, { source })).changed, false, "nothing to write twice");

  await fs.writeFile(path.join(legacy, "manifest.json"), JSON.stringify({ name: "Noyau for Chrome", version: "0.4.0" }));
  assert.equal((await syncExtensionCopy(legacy, { source })).skipped, true);
  assert.equal((await syncExtensionCopy(path.join(dir, "missing"), { source })).skipped, true, "created only when asked");
});
