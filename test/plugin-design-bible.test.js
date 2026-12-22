// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import sharp from "sharp";
import { testPlugin } from "../packages/plugin-sdk/index.js";
import { runNoyauCall } from "../apps/server/plugins/capabilities.js";
import { readDesignBible, readDesignBibleImage } from "../apps/server/projects/design-bible.js";
import { citedImages, imageType } from "../apps/server/projects/design-bible-text.js";
import { createImageProcess } from "../apps/server/projects/image-process.js";
import { ProjectImages } from "../apps/server/projects/project-images.js";
import { projectMediaRoutes } from "../apps/server/routes/project-media.js";

const temps = [];
const tempDir = async () => { const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-bible-"))); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const picture = (format, width = 40, height = 20) => sharp({ create: { width, height, channels: 3, background: "#7c3aed" } })[format]().toBuffer();
const svg = (inside = "") => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="60" height="30"><rect width="60" height="30" fill="#ff0000"/>${inside}</svg>`;
async function project(files, cited = []) {
  const root = await tempDir();
  for (const [name, content] of Object.entries({ "docs/design-bible.md": `# Atlas\n\n${cited.map((source) => `![Image](${source})`).join("\n")}\n`, ...files })) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), content);
  }
  return root;
}
const problems = async (root) => Object.fromEntries((await readDesignBible([root])).images.map(({ source, type, problem }) => [source, problem || type]));
const refused = (root, source) => assert.rejects(readDesignBibleImage([root], { source }), (error) => [404, 413, 422].includes(error.statusCode), source);

test("design bible: the document with the size of each image it cites, and an image drawn as WebP", async () => {
  const png = await picture("png", 1200, 600);
  const root = await project({ "design/a b.png": png, "docs/design-bible/logo.svg": svg() }, ["../design/a%20b.png", "design-bible/logo.svg"]);
  const bible = await readDesignBible([await tempDir(), root]);
  assert.deepEqual([bible.file, bible.text.startsWith("# Atlas"), bible.truncated], ["docs/design-bible.md", true, false]);
  assert.deepEqual(bible.images, [{ source: "../design/a%20b.png", type: "png", width: 1200, height: 600 }, { source: "design-bible/logo.svg", type: "svg", width: 60, height: 30 }]);
  const small = await readDesignBibleImage([root], { source: "../design/a%20b.png", width: 300 });
  assert.deepEqual([small.width, small.height, small.data.startsWith("data:image/webp;base64,")], [300, 150, true]);
  assert.equal((await readDesignBibleImage([root], { source: "design-bible/logo.svg", width: 600 })).width, 600, "a vector is drawn at the size asked for");
  assert.deepEqual(await readDesignBible([await tempDir()]), { file: "docs/design-bible.md", text: null, truncated: false, updatedAt: null, images: [] });
});

test("design bible: no path leaves the project, by dots, an absolute path or an address", async () => {
  const outside = await tempDir();
  await fs.writeFile(path.join(outside, "secret.png"), await picture("png"));
  const up = `../../${path.basename(outside)}/secret.png`;
  const sources = [up, up.replaceAll("..", "%2e%2e"), path.join(outside, "secret.png"), `file://${outside}/secret.png`, "https://example.com/a.png", "data:image/png;base64,AAAA"];
  const root = await project({}, sources);
  assert.deepEqual(await problems(root), Object.fromEntries(sources.map((source) => [source, "refused"])));
  for (const source of sources) await refused(root, source);
});

test("design bible: a link never leads out of the project, for an image, a folder or the document", async () => {
  const outside = await tempDir();
  await fs.writeFile(path.join(outside, "secret.png"), await picture("png"));
  await fs.writeFile(path.join(outside, "design-bible.md"), "# Someone else");
  const root = await project({}, ["link.png", "folder/secret.png"]);
  await fs.symlink(path.join(outside, "secret.png"), path.join(root, "docs/link.png"));
  await fs.symlink(outside, path.join(root, "docs/folder"));
  assert.deepEqual(await problems(root), { "link.png": "refused", "folder/secret.png": "refused" });
  await refused(root, "link.png");
  await refused(root, "folder/secret.png");
  const [byFile, byFolder] = [await tempDir(), await tempDir()];
  await fs.mkdir(path.join(byFile, "docs"));
  await fs.symlink(path.join(outside, "design-bible.md"), path.join(byFile, "docs/design-bible.md"));
  await fs.symlink(outside, path.join(byFolder, "docs"));
  assert.equal((await readDesignBible([byFile, byFolder])).text, null);
});

test("design bible: hidden files and folders stay hidden, also behind a link of the project", async () => {
  const png = await picture("png");
  const sources = ["../.git/a.png", "../.data/a.png", "../.env", "../design/.private/a.png", "inside.png"];
  const root = await project({ ".git/a.png": png, ".data/a.png": png, ".env": png, "design/.private/a.png": png }, sources);
  await fs.symlink(path.join(root, ".data/a.png"), path.join(root, "docs/inside.png"));
  assert.deepEqual(await problems(root), Object.fromEntries(sources.map((source) => [source, "refused"])));
  for (const source of sources) await refused(root, source);
});

test("design bible: only an image the document cites, exactly as it cites it", async () => {
  const png = await picture("png");
  const root = await project({ "design/shown.png": png, "design/other.png": png, "docs/design-bible.md": "![Shown](../design/shown.png)\n\n```\n![In code](../design/other.png)\n```\n`![Also](../design/other.png)` [a link](../design/other.png)" });
  assert.deepEqual(await problems(root), { "../design/shown.png": "png" });
  for (const source of ["../design/other.png", "design/shown.png", "", "../docs/design-bible.md"]) await refused(root, source);
  assert.deepEqual(citedImages("![a](<x y.png>) ![b](b.png \"Title\") ![](c.png) ![a](b.png)"), ["x y.png", "b.png", "c.png"]);
});

test("design bible: an image is told by its content, never by its name", async () => {
  const files = { "docs/key.png": "PRIVATE KEY", "docs/page.svg": "<html><svg></svg></html>", "docs/report.png": "%PDF-1.7", "docs/scan.png": await picture("tiff"), "docs/real.txt": await picture("png"), "docs/a.webp": await picture("webp"), "docs/a.gif": await picture("gif"), "docs/a.jpg": await picture("jpeg"), "docs/a.avif": await picture("avif") };
  const root = await project(files, Object.keys(files).map((name) => name.slice(5)));
  assert.deepEqual(await problems(root), { "key.png": "not-an-image", "page.svg": "not-an-image", "report.png": "not-an-image", "scan.png": "not-an-image", "real.txt": "png", "a.webp": "webp", "a.gif": "gif", "a.jpg": "jpeg", "a.avif": "avif" });
  await refused(root, "key.png");
  await refused(root, "scan.png");
  assert.equal(imageType(Buffer.from(`\uFEFF<?xml version="1.0"?>\n<!-- made by hand -->\n${svg()}`)), "svg");
});

// A few ms here; wide for the slow, shared machines of the public CI, and still under what a search that starts over takes.
const MAIN_THREAD_MS = 500;
// The best of three: a pause of the machine is not the time a reading takes.
function quick(name, read, expected) {
  let best = Infinity;
  for (let turn = 0; turn < 3 && best >= MAIN_THREAD_MS; turn += 1) {
    const from = performance.now();
    const found = read();
    best = Math.min(best, performance.now() - from);
    if (expected !== undefined) assert.deepEqual(found, expected, name);
  }
  assert.ok(best < MAIN_THREAD_MS, `${name}: ${Math.round(best)} ms`);
}

test("design bible: hostile text never holds the server", () => {
  // 24 and 26 comments: 168 and 182 characters.
  for (const count of [22, 24, 26, 585]) quick(`${count} comments`, () => imageType(Buffer.from("<!---->".repeat(count))), null);
  quick("comments, then a drawing", () => imageType(Buffer.from(`<?xml version="1.0"?>${"<!-- a -->\n".repeat(150)}<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd">\n${"<!---->".repeat(150)}${svg()}`)), "svg");
  for (const pattern of ["![", "![](<", "![](< ", "![](", "![](a", "![](a \"", "![a](b \"c\" ", "[", "`", "\n```", "\n"]) quick(pattern, () => citedImages(pattern.repeat(60_000 / pattern.length)), []);
  for (const [start, pattern] of [["![", " "], ["![](", " "], ["![](a ", " "], ["![](a ", "\" "], ["![](a", "\n"], ["```", "\n "]]) quick(`${start} then ${pattern}`, () => citedImages(start + pattern.repeat(59_000 / pattern.length)), []);
  for (const pattern of ["![](<> \"", "![](<> \"\" "]) quick(`${pattern}, closed at the end`, () => citedImages(`${pattern.repeat(59_990 / pattern.length)}")`), []);
});

const FAST_MS = 20;
const NOISE_MS = 3;
const GROWTH_MAX = 3;
// The best of four, or of fewer when they are long enough to be sure.
function best(read) {
  let [least, spent] = [Infinity, 0];
  for (let turn = 0; turn < 4 && spent < 200; turn += 1) {
    const from = performance.now();
    read();
    const took = performance.now() - from;
    [least, spent] = [Math.min(least, took), spent + took];
  }
  return least;
}
// Twice the text takes about twice the time. A text read in no time passes: the growth of such times is noise. One over the limit is measured again.
function linear(name, scan, text) {
  const longest = text(80_000);
  const from = performance.now();
  scan(longest);
  if (performance.now() - from < FAST_MS) return;
  const grown = () => {
    const times = [10_000, 20_000, 40_000, 80_000].map((size) => { const whole = text(size); return best(() => scan(whole)); });
    return times.some((time, index) => index > 0 && times[index - 1] >= NOISE_MS && time >= times[index - 1] * GROWTH_MAX) ? times.map((time) => time.toFixed(1)).join(", ") : "";
  };
  const times = grown() && grown();
  assert.equal(times, "", `${name}: ${times} ms for 10k, 20k, 40k and 80k characters`);
}
function everyMix(name, scan, { tokens, starts, middles, ends }) {
  const mixes = [...tokens, ...tokens.flatMap((one) => tokens.map((two) => one + two)), ...starts.flatMap((start) => middles.flatMap((one) => tokens.map((two) => start + one + two)))];
  for (const mix of new Set(mixes)) for (const end of ends) {
    linear(`${name} ${JSON.stringify(mix)} then ${JSON.stringify(end)}`, scan, (size) => mix.repeat(Math.floor((size - end.length) / mix.length)) + end);
  }
}

test("design bible: the time to find the cited images grows with the text, whatever its marks", () => {
  everyMix("cited", citedImages, {
    tokens: ["![", "![a]", "![](", "![](<>", "![](<a>", "![](a", "[", "]", "(", ")", "<", ">", "<>", "\"", "'", " \"", " '", "\"b\"", "'b'", "`", "```", "~~~", " ", "\n", "a"],
    starts: ["![](<>", "![](<a>", "![](a"],
    middles: [" ", " \"", " '", "\"b\"", "`"],
    ends: ["", "\")", "')", ")", ">)", "](a)", "`", "\n```"],
  });
});

test("design bible: the time to recognise an SVG grows with what comes before it", () => {
  // imageType reads the first 4096 bytes only, which would hide any growth: these bytes answer with the whole text.
  const uncut = (text) => imageType(Object.assign(Buffer.from(text), { toString: (encoding, from, to) => (encoding === "utf8" ? text : text.slice(from, to)) }));
  assert.equal(uncut(`${"<!-- a -->".repeat(8000)}<svg>`), "svg", "read past the cut");
  everyMix("svg", uncut, {
    tokens: ["<!--", "-->", "<!---->", "<!-- a -->", "<?xml", "?>", "<?xml?>", "<!DOCTYPE svg", "<!DOCTYPE svg>", "[", ">", "<svg", " ", "\n", "-", "a"],
    starts: ["<!---->", "<!--", "<?xml"],
    middles: ["-->", "?>", "<!DOCTYPE svg", " "],
    ends: ["", "-->", "?>", ">", "<svg>"],
  });
  for (const [start, mix] of [["<?xml?>", "<!---->"], ["<?xml", " "], ["<?xml?><!DOCTYPE svg>", "<!---->"], ["<!DOCTYPE svg", " "], ["<!--", "-"]]) for (const end of ["", "-->", "?>", ">", "<svg>"]) linear(`svg ${start}, ${mix} then ${end}`, uncut, (size) => start + mix.repeat(Math.floor(size / mix.length)) + end);
});

test("design bible: a thousand random hostile files are read within their time", () => {
  let seed = 20261222;
  const random = (below) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * below); };
  const pieces = ["![", "[", "]", "](", "(", ")", "<", ">", "<>", "\"", "'", " ", "\t", "\n", "`", "```", "~~~", "<!--", "-->", "<!---->", "<?xml", "?>", "<!DOCTYPE svg", "<svg", "#", "|", "\\", "a", "é", "\0", "\uFEFF", "../"];
  const from = performance.now();
  for (let index = 0; index < 1000; index += 1) {
    const few = Array.from({ length: 1 + random(5) }, () => pieces[random(pieces.length)]);
    const size = index % 2 ? 60_000 : 6000;
    let text = "";
    // Half repeat one short pattern, half mix a few: the two ways a search is made to start over.
    if (index % 4 < 2) text = few.join("").repeat(size);
    else while (text.length < size) text += few[random(few.length)];
    text = text.slice(0, size);
    quick(`cited, file ${index}: ${JSON.stringify(few)}`, () => citedImages(text));
    quick(`type, file ${index}: ${JSON.stringify(few)}`, () => imageType(Buffer.from(text.slice(0, 8000))));
  }
  const took = performance.now() - from;
  assert.ok(took < 20_000, `${Math.round(took)} ms in all`);
});

test("design bible: an image that takes too long or too much memory ends its own process, not Noyau's", async () => {
  const noise = Array.from({ length: 60 }, (_, index) => `<filter id="f${index}" x="0" y="0" width="1" height="1"><feTurbulence baseFrequency="0.${index + 1}" numOctaves="10"/><feGaussianBlur stdDeviation="40"/></filter><rect width="2000" height="2000" filter="url(#f${index})"/>`).join("");
  const slow = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="2000">${noise}</svg>`);
  const options = { side: 2000, vector: true, maxBytes: 1_400_000 };
  let last = performance.now();
  let longest = 0;
  const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
  try {
    for (const [limit, images] of [["time", createImageProcess({ processes: 1, drawMs: 700 })], ["memory", createImageProcess({ processes: 1, drawMs: 60_000, memoryMb: 100 })]]) {
      const from = performance.now();
      const refusedOne = assert.rejects(images.draw(slow, options), { code: "image-limit" }, limit);
      // It waits for the same place, then gets a new process.
      const after = images.size(await picture("png")).catch((error) => error);
      await refusedOne;
      assert.ok(performance.now() - from < 10_000, limit);
      if (limit === "time") assert.deepEqual(await after, { width: 40, height: 20 });
      await after;
    }
  } finally { clearInterval(beat); }
  assert.ok(longest < 1000, `the server waited ${Math.round(longest)} ms`);
});

test("design bible: an image that comes as an idle process is stopped gets a new one", async () => {
  const idleMs = 20;
  const images = createImageProcess({ processes: 1, idleMs });
  const png = await picture("png");
  for (let turn = 0; turn < 5; turn += 1) {
    assert.deepEqual(await images.size(png), { width: 40, height: 20 });
    // Set just after the idle timer and for as long: it fires right behind it, before the process has ended.
    await new Promise((resolve) => { setTimeout(resolve, idleMs); });
  }
});

test("design bible: an SVG leaves as pixels, without its script nor any file it points to", async () => {
  const root = await project({ "docs/blue.png": await sharp({ create: { width: 60, height: 30, channels: 3, background: "#0000ff" } }).png().toBuffer() }, ["evil.svg"]);
  const link = `file://${root}/docs/blue.png`;
  await fs.writeFile(path.join(root, "docs/evil.svg"), svg(`<script>alert(1)</script><image width="60" height="30" href="${link}" xlink:href="${link}"/>`));
  const { data } = await readDesignBibleImage([root], { source: "evil.svg", width: 64 });
  const bytes = Buffer.from(data.split(",")[1], "base64");
  assert.equal(imageType(bytes), "webp");
  assert.ok(!bytes.includes("script"));
  const [red, , blue] = await sharp(bytes).raw().toBuffer();
  assert.ok(red > 200 && blue < 60, "the other file was not drawn");
});

test("design bible: the document, each image, all of them and their number are capped", async () => {
  const heavy = async (root, name, bytes) => { await fs.writeFile(path.join(root, name), await picture("png")); await fs.truncate(path.join(root, name), bytes); };
  const mb = 1024 * 1024;
  const names = Array.from({ length: 14 }, (_, index) => `h${index}.png`);
  const root = await project({}, ["big.png", ...names]);
  await heavy(root, "docs/big.png", 8 * mb + 1);
  for (const name of names) await heavy(root, `docs/${name}`, 8 * mb);
  const found = await problems(root);
  assert.equal(found["big.png"], "too-large");
  assert.deepEqual(names.map((name) => found[name]), names.map((_, index) => (index < 12 ? "png" : "too-large")), "96 MB in all");
  await refused(root, "big.png");

  const many = Array.from({ length: 61 }, (_, index) => `m${index}.png`);
  const png = await picture("png");
  const crowded = await project(Object.fromEntries(many.map((name) => [`docs/${name}`, png])), many);
  assert.deepEqual([(await problems(crowded))["m59.png"], (await problems(crowded))["m60.png"]], ["png", "too-many"]);
  await refused(crowded, "m60.png");

  const long = await readDesignBible([await project({ "docs/design-bible.md": "a".repeat(60_001) })]);
  assert.deepEqual([long.text.length, long.truncated], [60_000, true]);
  await assert.rejects(readDesignBible([await project({ "docs/design-bible.md": "a".repeat(256 * 1024 + 1) })]), { statusCode: 413 });
  const noise = await sharp(Buffer.from(Array.from({ length: 2200 * 2200 * 3 }, (_, index) => (index * 7919 + (index >> 3) * 104729) & 255)), { raw: { width: 2200, height: 2200, channels: 3 } }).jpeg({ quality: 40 }).toBuffer();
  const drawn = await readDesignBibleImage([await project({ "docs/noise.jpg": noise }, ["noise.jpg"])], { source: "noise.jpg", width: 9000 }).catch((error) => error);
  assert.ok(drawn.statusCode === 413 || (drawn.width <= 2000 && drawn.data.length < 2 * mb));
});

test("design bible route: only for an account that sees the project", async () => {
  const root = await project({ "docs/a.png": await picture("png") }, ["a.png"]);
  const projects = new Map([["project-abc-0a1b2c", { name: "Atlas", rootPath: root, profileId: "sam" }]]);
  const projectImages = new ProjectImages({ projects, store: { all: () => ({}) }, profileService: { isAdmin: () => false }, projectLogos: {}, dataDir: "/nowhere", workspaceRoot: "/nowhere" });
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; next(); });
  app.use(projectMediaRoutes({ projectImages, projectLogos: {}, projectVisible: (profile) => profile === "sam", projects }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => { server.once("listening", resolve); });
  try {
    const ask = (profile, route) => fetch(`http://127.0.0.1:${server.address().port}/api/projects/project-abc-0a1b2c/${route}`, { headers: { "x-profile": profile } });
    const reply = await (await ask("sam", "design-bible")).json();
    assert.equal(reply.images[0].width, 40);
    assert.ok(!JSON.stringify(reply).includes(root), "where the project is stays on the server");
    assert.equal((await (await ask("sam", "design-bible-image?source=a.png&width=64")).json()).width, 40);
    assert.deepEqual([(await ask("lea", "design-bible")).status, (await ask("lea", "design-bible-image?source=a.png")).status, (await ask("sam", "design-bible-image?source=b.png")).status], [404, 404, 404]);
  } finally { server.close(); }
});

test("ctx.noyau.projects.designBible: needs projects:brand and a real project id", async () => {
  const asked = [];
  const base = { pluginId: "p", pluginName: "P", profileId: "sam", notify: async () => {}, noyauApi: () => async (...args) => { asked.push(args); return {}; } };
  const args = { projectId: "project-abc-0a1b2c", source: "a b.png", width: 900 };
  for (const name of ["projects.designBible", "projects.designBibleImage"]) {
    await assert.rejects(runNoyauCall({ ...base, granted: ["projects:read"] }, { name, args }), { statusCode: 403 });
    await assert.rejects(runNoyauCall({ ...base, granted: ["projects:brand"] }, { name, args: { ...args, projectId: "../admin" } }), { statusCode: 404 });
    await runNoyauCall({ ...base, granted: ["projects:brand"] }, { name, args });
  }
  assert.deepEqual(asked.map(([method, url]) => `${method} ${url}`), ["GET /api/projects/project-abc-0a1b2c/design-bible", "GET /api/projects/project-abc-0a1b2c/design-bible-image?source=a+b.png&width=900"]);
  const bench = testPlugin({ actions: { go: (_payload, ctx) => ctx.noyau.projects.designBible({ projectId: "p" }) } }, { permissions: ["projects:brand"], noyau: { projects: { designBible: ({ projectId }) => ({ text: projectId }) } } });
  assert.equal((await bench.action("go")).text, "p");
});
