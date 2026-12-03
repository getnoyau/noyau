// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CorruptJsonError, jsonWriteStats, readJsonFile, writeJsonAtomic } from "./json-file.js";

async function withDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-json-file-"));
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test("writeJsonAtomic writes through a temp file and leaves none behind", () => withDir(async (dir) => {
  const file = path.join(dir, "nested", "value.json");
  await writeJsonAtomic(file, { a: 1 });
  assert.equal(await fs.readFile(file, "utf8"), '{\n  "a": 1\n}\n');
  assert.equal(((await fs.stat(file)).mode & 0o777), 0o600);
  await writeJsonAtomic(file, [1], { space: 0, newline: false });
  assert.equal(await fs.readFile(file, "utf8"), "[1]");
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["value.json"]);
  assert.equal(jsonWriteStats().inFlight, 0);
}));

test("readJsonFile returns the fallback only for a missing file", () => withDir(async (dir) => {
  assert.deepEqual(await readJsonFile(path.join(dir, "missing.json"), { empty: true }), { empty: true });
  assert.deepEqual(await readJsonFile(path.join(dir, "missing.json"), () => []), []);
}));

test("a damaged file is moved aside, never overwritten by the default", () => withDir(async (dir) => {
  const file = path.join(dir, "pins.json");
  await fs.writeFile(file, '{"half":');
  const warnings = [];
  assert.deepEqual(await readJsonFile(file, {}, { log: { warn: (line) => warnings.push(line) } }), {});
  const names = await fs.readdir(dir);
  assert.equal(names.length, 1);
  assert.match(names[0], /^pins\.json\.corrupt-\d+$/);
  assert.equal(await fs.readFile(path.join(dir, names[0]), "utf8"), '{"half":');
  assert.equal(warnings.length, 1);
}));

test("onCorrupt: throw leaves the damaged file in place", () => withDir(async (dir) => {
  const file = path.join(dir, "settings.json");
  await fs.writeFile(file, "");
  await assert.rejects(readJsonFile(file, {}, { onCorrupt: "throw" }), CorruptJsonError);
  assert.equal(await fs.readFile(file, "utf8"), "");
}));
