// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import { openConfined, safeContentType, sandboxedPolicy, sendConfined, writeConfined, writeRaceHooks } from "./safe-file.js";
import { closeServer, onTeardown, removeTempDir } from "./test-support/teardown.js";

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

test("writeConfined: a parent replaced by another folder of the root is refused and the created file removed", async (t) => {
  const { inside } = await setup(t);
  const parent = path.join(inside, "box");
  await fs.mkdir(parent);
  onTeardown(t, () => { writeRaceHooks.afterParentCheck = null; });
  writeRaceHooks.afterParentCheck = async () => { await fs.rename(parent, path.join(inside, "old")); await fs.mkdir(parent); };
  assert.equal(await writeConfined(path.join(parent, "new.txt"), [inside], Buffer.from("x")), false);
  assert.deepEqual(await fs.readdir(parent), []);
  assert.deepEqual(await fs.readdir(path.join(inside, "old")), []);
});

test("writeConfined: a parent moved outside the root after the check keeps no file", async (t) => {
  const { inside, outside } = await setup(t);
  const parent = path.join(inside, "box");
  await fs.mkdir(parent);
  onTeardown(t, () => { writeRaceHooks.afterParentCheck = null; });
  writeRaceHooks.afterParentCheck = async () => { await fs.rename(parent, path.join(outside, "box")); };
  assert.equal(await writeConfined(path.join(parent, "new.txt"), [inside], Buffer.from("x")), false);
  assert.deepEqual(await fs.readdir(path.join(outside, "box")).catch(() => []), []);
});

// Relies on /proc/self/fd to pin the parent; elsewhere a double swap can still leave an empty file.
test("writeConfined: concurrent swaps of the parent never write or leave a file outside", { skip: process.platform !== "linux" }, async (t) => {
  const { inside, outside } = await setup(t);
  const parent = path.join(inside, "box"), real = path.join(inside, "box-real");
  await fs.mkdir(real);
  await fs.symlink(real, parent);
  let running = true;
  // Flips the parent between a folder of the root and a link to the outside while writes go on.
  const swapper = (async () => {
    for (let flip = 0; running; flip++) {
      const tmp = path.join(inside, `swap-${flip}`);
      await fs.symlink(flip % 2 ? real : outside, tmp);
      await fs.rename(tmp, parent);
      await new Promise((resolve) => setImmediate(resolve));
    }
  })();
  try {
    for (let index = 0; index < 300; index++) await writeConfined(path.join(parent, `f${index}`), [inside], Buffer.from("payload"));
  } finally { running = false; await swapper; }
  assert.deepEqual(await fs.readdir(outside), ["secret"]);
  assert.equal(await fs.readFile(path.join(outside, "secret"), "utf8"), "SECRET");
});

test("writeConfined: a name planted after the parent check is checked like an existing file", async (t) => {
  const { inside, outside } = await setup(t);
  onTeardown(t, () => { writeRaceHooks.afterParentCheck = null; });
  writeRaceHooks.afterParentCheck = (file) => fs.symlink(path.join(outside, "secret"), file);
  assert.equal(await writeConfined(path.join(inside, "link"), [inside], Buffer.from("x")), false, "symlink");
  writeRaceHooks.afterParentCheck = (file) => fs.link(path.join(outside, "secret"), file);
  assert.equal(await writeConfined(path.join(inside, "hard"), [inside], Buffer.from("x")), false, "hard link");
  assert.equal(await fs.readFile(path.join(outside, "secret"), "utf8"), "SECRET");
  writeRaceHooks.afterParentCheck = (file) => fs.writeFile(file, "other writer");
  assert.equal(await writeConfined(path.join(inside, "race"), [inside], Buffer.from("mine")), true, "a concurrent regular file is overwritten after its check");
  assert.equal(await fs.readFile(path.join(inside, "race"), "utf8"), "mine");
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

test("only an allowlist of types is served as is", () => {
  assert.equal(safeContentType("a.png", "image/png"), "image/png");
  assert.equal(safeContentType("a.svg", "image/svg+xml"), "image/svg+xml");
  assert.equal(safeContentType("a.mp4", "video/mp4"), "video/mp4");
  assert.equal(safeContentType("a.pdf", "application/pdf"), "application/pdf");
  assert.equal(safeContentType("a.md", "text/markdown; charset=utf-8"), "text/markdown; charset=utf-8");
  assert.equal(safeContentType("a.html", "text/html"), "text/html; charset=utf-8");
  assert.equal(safeContentType("a.xml", "text/xml"), "text/plain; charset=utf-8");
  for (const type of ["application/wasm", "application/xhtml+xml", "application/xml", "application/x-shockwave-flash", "", null]) {
    assert.equal(safeContentType("a.bin", type), "application/octet-stream", String(type));
  }
});

test("every non-PDF response is sandboxed", () => {
  assert.equal(sandboxedPolicy("image/svg+xml", undefined), "sandbox");
  assert.equal(sandboxedPolicy("text/html; charset=utf-8", "script-src 'none'"), "script-src 'none'; sandbox");
  assert.equal(sandboxedPolicy("text/html", "sandbox; default-src 'none'"), "sandbox; default-src 'none'");
  assert.equal(sandboxedPolicy("application/pdf", undefined), null);
});

test("a file response whose client left before the stream starts still closes its descriptor", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-safe-file-"));
  onTeardown(t, () => removeTempDir(root));
  const file = path.join(root, "photo.png");
  await fs.writeFile(file, Buffer.alloc(256 * 1024, 1));
  const open = fs.open;
  let closed;
  const handleClosed = new Promise((resolve) => { closed = resolve; });
  fs.open = async (...args) => { const handle = await open(...args); handle.once("close", closed); return handle; };
  onTeardown(t, () => { fs.open = open; });
  let entered;
  const handlerStarted = new Promise((resolve) => { entered = resolve; });
  const app = express();
  app.get("/", async (request, response) => {
    const closed = new Promise((resolve) => response.once("close", resolve));
    entered();
    await closed;
    await sendConfined(request, response, file, [root]);
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  const client = http.get({ host: "127.0.0.1", port: server.address().port, path: "/" });
  client.on("error", () => {});
  await handlerStarted;
  client.destroy();
  const outcome = await Promise.race([handleClosed.then(() => "closed"), new Promise((resolve) => setTimeout(() => resolve("leaked"), 1500))]);
  assert.equal(outcome, "closed");
});
