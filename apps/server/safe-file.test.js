// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openConfined, safeContentType, writeConfined, writeRaceHooks } from "./safe-file.js";
import { onTeardown, removeTempDir } from "./test-support/teardown.js";

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-safe-file-"));
  onTeardown(t, () => removeTempDir(root));
  const inside = path.join(root, "inside");
  const outside = path.join(root, "outside");
  await fs.mkdir(inside);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "secret"), "SECRET");
  return { root, inside, outside };
}

test("writeConfined creates, overwrites, and refuses links, folders swapped for links, hard links and FIFOs", async (t) => {
  const { inside, outside } = await setup(t);
  assert.equal(await writeConfined(path.join(inside, "a.txt"), [inside], Buffer.from("long content")), true);
  assert.equal(await writeConfined(path.join(inside, "a.txt"), [inside], Buffer.from("short")), true);
  assert.equal(await fs.readFile(path.join(inside, "a.txt"), "utf8"), "short");
  await fs.symlink(path.join(outside, "secret"), path.join(inside, "link"));
  assert.equal(await writeConfined(path.join(inside, "link"), [inside], Buffer.from("x")), false);
  await fs.symlink(outside, path.join(inside, "dir"));
  assert.equal(await writeConfined(path.join(inside, "dir", "secret"), [inside], Buffer.from("x")), false);
  assert.equal(await writeConfined(path.join(inside, "dir", "new"), [inside], Buffer.from("x")), false);
  await assert.rejects(fs.access(path.join(outside, "new")));
  await fs.link(path.join(outside, "secret"), path.join(inside, "hard"));
  assert.equal(await writeConfined(path.join(inside, "hard"), [inside], Buffer.from("x")), false);
  execFileSync("mkfifo", [path.join(inside, "fifo")]);
  assert.equal(await writeConfined(path.join(inside, "fifo"), [inside], Buffer.from("x")), false);
  assert.equal(await fs.readFile(path.join(outside, "secret"), "utf8"), "SECRET");
});

test("writeConfined: a parent swapped for a link after the check leaves no file outside", async (t) => {
  const { inside, outside } = await setup(t);
  const parent = path.join(inside, "box");
  await fs.mkdir(parent);
  onTeardown(t, () => { writeRaceHooks.afterParentCheck = null; });
  writeRaceHooks.afterParentCheck = async () => { await fs.rename(parent, path.join(inside, "box-moved")); await fs.symlink(outside, parent); };
  assert.equal(await writeConfined(path.join(parent, "planted"), [inside], Buffer.from("x")), false);
  assert.deepEqual(await fs.readdir(outside), ["secret"]);
  assert.deepEqual(await fs.readdir(path.join(inside, "box-moved")), []);
});

test("openConfined refuses a FIFO without hanging and a file reached through a linked folder", async (t) => {
  const { inside, outside } = await setup(t);
  execFileSync("mkfifo", [path.join(inside, "fifo")]);
  assert.equal(await openConfined(path.join(inside, "fifo"), [inside]), null);
  await fs.symlink(outside, path.join(inside, "dir"));
  assert.equal(await openConfined(path.join(inside, "dir", "secret"), [inside]), null);
  await fs.writeFile(path.join(inside, "ok"), "fine");
  const opened = await openConfined(path.join(inside, "ok"), [inside]);
  assert.equal((await opened.handle.readFile()).toString(), "fine");
  await opened.handle.close();
});

test("user content never goes out with a JavaScript type", () => {
  for (const [file, type] of [
    ["x.ecma", "application/ecmascript"], ["x.es", "application/ecmascript"], ["x.js", "text/javascript"], ["x.mjs", "application/javascript"],
    ["x.bin", "application/x-javascript"], ["x.jsx", "text/jsx"], ["x.mts", "video/mp2t"], ["x.ts", "video/mp2t"], ["x.bin", "text/ecmascript; charset=utf-8"],
  ]) {
    const served = safeContentType(file, type);
    assert.ok(!/script|ecma|jsx/i.test(served), `${file} ${type} → ${served}`);
  }
  assert.equal(safeContentType("x.ecma", "application/ecmascript"), "text/plain; charset=utf-8");
  assert.equal(safeContentType("x.ts", "video/mp2t"), "text/plain; charset=utf-8");
});
