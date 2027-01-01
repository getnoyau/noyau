// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import sharp from "sharp";
import { readDesignBible, readDesignBibleImage } from "../apps/server/projects/design-bible.js";
import { citedImages, imageType } from "../apps/server/projects/design-bible-text.js";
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
