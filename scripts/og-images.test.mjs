// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ogAssets, ogJob, renderOgImages } from "./og-images.mjs";

const REPO = path.resolve(import.meta.dirname, "..");
const PAGE = { slug: "home-en", lang: "en", eyebrow: "Home", title: "One place", description: "For your agents", shot: "shot.webp", engines: true };
const DAY_MS = 24 * 3_600_000;

function site(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "og-images-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, content) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), content); };
  for (const name of ["inter-latin", "inter-latin-ext", "jetbrains-mono-latin"]) write(`apps/web/public/fonts/${name}-wght-normal.woff2`, name);
  write("media/shot.webp", "shot");
  const cacheDir = path.join(root, "cache");
  const sources = () => ogAssets({ root, mediaDir: path.join(root, "media") });
  const drawn = [];
  const launch = async () => ({ newPage: async () => ({ setContent: async (html) => { drawn.push(html); }, evaluate: async () => {}, screenshot: async () => Buffer.from(`png ${drawn.length}`) }), close: async () => {} });
  const render = async (job, over = {}) => {
    const before = drawn.length;
    const images = await renderOgImages([job], { assets: sources(), cacheDir, fallback: Buffer.from("generic"), launch, ...over });
    return { count: drawn.length - before, image: String(images.get(job.url)) };
  };
  return { write, cacheDir, sources, render, job: (over = {}) => ogJob({ ...PAGE, ...over }, sources()) };
}

/** The module and what it imports, copied with one file changed: what a commit that edits it would run. */
async function changedModule(t, file, from, to) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "og-changed-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ["scripts/og-images.mjs", "apps/site/constants.mjs", "packages/shared/engine-brands.js"]) {
    const source = fs.readFileSync(path.join(REPO, name), "utf8");
    if (name === file) assert.ok(source.includes(from), `${file} still holds ${from}`);
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), name === file ? source.replace(from, to) : source);
  }
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
  return import(pathToFileURL(path.join(root, "scripts/og-images.mjs")).href);
}

test("an unchanged page is drawn once, then taken from the cache", async (t) => {
  const { job, render } = site(t);
  assert.deepEqual(await render(job()), { count: 1, image: "png 1" });
  assert.deepEqual(await render(job()), { count: 0, image: "png 1" });
});

test("a changed text, picture or font is drawn again under another address", async (t) => {
  const { job, render, write } = site(t);
  const seen = new Set([job().url]);
  await render(job());
  const isDrawnAgain = async (page, what) => {
    assert.ok(!seen.has(page.url), `${what}: new address`);
    seen.add(page.url);
    assert.equal((await render(page)).count, 1, what);
  };
  await isDrawnAgain(job({ title: "Another place" }), "title");
  await isDrawnAgain(job({ eyebrow: "Start" }), "eyebrow");
  await isDrawnAgain(job({ engines: false }), "description shown");
  write("media/shot.webp", "new shot");
  await isDrawnAgain(job(), "picture");
  write("apps/web/public/fonts/inter-latin-wght-normal.woff2", "new font");
  await isDrawnAgain(job(), "font");
});

test("a changed template, page script or logo is drawn again, with nothing to bump by hand", async (t) => {
  const { job, render, sources } = site(t);
  await render(job());
  for (const [file, from, to] of [
    ["scripts/og-images.mjs", "background:#070908;color:#f3f6f4", "background:#070908;color:#ffffff"],
    ["scripts/og-images.mjs", ".bottom) + 30", ".bottom) + 40"],
    ["packages/shared/engine-brands.js", "<svg", "<svg data-new"],
  ]) {
    const changed = (await changedModule(t, file, from, to)).ogJob(PAGE, sources());
    assert.notEqual(changed.url, job().url, `${file}: ${to}`);
    assert.equal((await render(changed)).count, 1, `${file}: ${to}`);
  }
});

test("a build that dies while drawing leaves no image to trust, and the generic one is never cached", async (t) => {
  const { job, render, cacheDir } = site(t);
  const rename = t.mock.method(fs, "renameSync", () => { throw new Error("killed"); });
  assert.equal((await render(job())).image, "generic");
  assert.deepEqual(fs.readdirSync(cacheDir).filter((name) => name.endsWith(".png")), []);
  rename.mock.restore();
  assert.equal((await render(job())).count, 1);
  const none = async () => { throw new Error("no Chromium"); };
  assert.equal((await render(job({ title: "Other" }), { launch: none })).image, "generic");
  assert.equal((await render(job({ title: "Other" }))).count, 1);
});

test("images unused for a week are deleted, those a build still uses stay", async (t) => {
  const { job, render, cacheDir } = site(t);
  const start = Date.now();
  await render(job());
  await render(job({ title: "Old page" }));
  assert.equal(fs.readdirSync(cacheDir).length, 2);
  assert.equal((await render(job(), { now: start + 6 * DAY_MS })).count, 0);
  assert.equal((await render(job(), { now: start + 8 * DAY_MS })).count, 0);
  assert.equal(fs.readdirSync(cacheDir).length, 1);
  assert.equal((await render(job())).count, 0);
});
