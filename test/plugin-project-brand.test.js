// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import sharp from "sharp";
import { readBrandFile } from "../apps/server/projects/project-brand.js";
import { ProjectImages } from "../apps/server/projects/project-images.js";
import { projectMediaRoutes } from "../apps/server/routes/project-media.js";

const temps = [];
const tempDir = async () => { const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-brand-"))); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const write = async (root, files) => {
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), content);
  }
};
const svg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="${color}"/></svg>`;

const project = {
  "src/theme.css": `:root { --atlas-gold: #d1b461; --atlas-ink: #f5f3ee; --atlas-soft: rgba(209,180,97,.2); --bs-blue: #0d6efd; --display: "Space Grotesk", sans-serif; }
    @font-face { font-family: "Space Grotesk"; src: url(a.woff2); font-weight: 400 700; }
    @font-face { font-family: "FontAwesome"; src: url(b.woff2); }
    a { color: var(--atlas-gold); } b { color: var(--atlas-gold); font-family: var(--display); } p { color: var(--atlas-ink); font-family: Arial; }`,
  "src/page.html": `<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;800&amp;display=swap" rel="stylesheet">`,
  "lib/theme.ts": `export const theme = { primary: "#7C3AED", radius: 24 };`,
  "src/images/atlas-logo.svg": svg("#d1b461"),
  "src/images/copy/atlas-logo.svg": svg("#d1b461"),
  "src/partners/visa-logo.svg": svg("#1a1f71"),
  "docs/brand/style-guide.md": "# Atlas style guide\n\nShort sentences.",
  "docs/incident.md": "# Private incident",
  ".env": "BRAND=#123456",
  "node_modules/kit/kit.css": ":root { --kit-pink: #ff00aa; }",
  "tests/fake.css": ":root { --fake-red: #ff0000; }",
};

test("brand file: the original of a listed image only, never another file of the folder", async () => {
  const root = await tempDir();
  await write(root, project);
  const avatar = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#123456" } }).png().toBuffer();
  await write(root, { ".noyau/social/x/x-avatar.png": avatar, "src/images/notes.png": avatar });
  const outside = await tempDir();
  await write(outside, { "atlas-logo.svg": svg("#00ff00") });
  await fs.symlink(path.join(outside, "atlas-logo.svg"), path.join(root, "src/images/logo.svg"));
  const original = await readBrandFile([root], { name: "Atlas", file: ".noyau/social/x/x-avatar.png" });
  assert.deepEqual([original.name, original.type, original.size], ["x-avatar.png", "image/png", avatar.length]);
  assert.equal(original.data, `data:image/png;base64,${avatar.toString("base64")}`);
  assert.equal((await readBrandFile([root], { name: "Atlas", file: "src/images/atlas-logo.svg" })).data, `data:image/svg+xml;base64,${Buffer.from(svg("#d1b461")).toString("base64")}`);
  for (const file of ["src/images/notes.png", "src/images/logo.svg", "docs/brand/style-guide.md", "../outside/atlas-logo.svg", ""]) assert.equal(await readBrandFile([root], { name: "Atlas", file }), null, file);
});

test("brand route: only for an account that sees the project, and a member's logo never leaves the project", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  await write(root, project);
  await write(outside, { "mine.svg": svg("#00ff00") });
  const projects = new Map([["project-abc-0a1b2c", { name: "Atlas", rootPath: root, profileId: "sam", logoPath: path.join(outside, "mine.svg") }]]);
  let admin = false;
  const projectImages = new ProjectImages({ projects, store: { all: () => ({}) }, profileService: { isAdmin: () => admin }, projectLogos: {}, dataDir: outside, workspaceRoot: outside });
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; next(); });
  app.use(projectMediaRoutes({ projectImages, projectLogos: {}, projectVisible: (profile) => profile === "sam", projects }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => { server.once("listening", resolve); });
  try {
    const ask = (profile) => fetch(`http://127.0.0.1:${server.address().port}/api/projects/project-abc-0a1b2c/brand`, { headers: { "x-profile": profile } });
    assert.equal((await ask("lea")).status, 404);
    assert.deepEqual((await (await ask("sam")).json()).logos.map(({ file }) => file), ["src/images/atlas-logo.svg"]);
    admin = true;
    assert.deepEqual((await (await ask("sam")).json()).logos.map(({ file }) => file), ["mine.svg", "src/images/atlas-logo.svg"]);
    assert.ok(!JSON.stringify(await (await ask("sam")).json()).includes(outside), "where a file is stays on the server");
    const original = (profile, file) => fetch(`http://127.0.0.1:${server.address().port}/api/projects/project-abc-0a1b2c/brand-file?${new URLSearchParams({ file })}`, { headers: { "x-profile": profile } });
    assert.equal((await (await original("sam", "mine.svg")).json()).data, `data:image/svg+xml;base64,${Buffer.from(svg("#00ff00")).toString("base64")}`);
    assert.deepEqual([(await original("lea", "mine.svg")).status, (await original("sam", "brand.md")).status], [404, 404]);
  } finally { server.close(); }
});
