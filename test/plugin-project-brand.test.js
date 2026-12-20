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
import { brandColors, brandFonts, brandNotes, cssColor, readStyles, readUses } from "../apps/server/projects/brand-parse.js";
import { logoScore, readBrandFile, readProjectBrand } from "../apps/server/projects/project-brand.js";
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

test("CSS colours: every usual notation, opaque ones only", () => {
  for (const [text, value] of [["#FC0", "#ffcc00"], ["#D1B461", "#d1b461"], ["#d1b461ff", "#d1b461"], ["rgb(209 180 97)", "#d1b461"], ["rgba(209,180,97,1)", "#d1b461"], ["hsl(0, 100%, 50%)", "#ff0000"], ["120 100% 25%", "#008000"], ["oklch(1 0 0)", "#ffffff"], ["#fff !important", "#ffffff"]]) assert.equal(cssColor(text), value, text);
  for (const text of ["rgba(0,0,0,.5)", "#ffffff80", "var(--x)", "linear-gradient(#fff,#000)", "12px 4% 3%x", "red"]) assert.equal(cssColor(text), null, text);
});

test("look-alike shades count once, a colour named after its role comes first", () => {
  const notes = brandNotes();
  readStyles(notes, ":root { --line: #aa3300; --line-2: #ab3402; --accent: #7c3aed; }", "a.css");
  readUses(notes, "var(--line) var(--line) var(--line-2) var(--accent)", "a.css");
  assert.deepEqual(brandColors(notes, 5).map(({ value }) => value), ["#7c3aed", "#aa3300"]);
  readStyles(notes, `@font-face { font-family: "Unused"; src: url(u.woff2) }`, "a.css");
  assert.deepEqual(brandFonts(notes, 5), []);
});

test("a project's brand: its own colours, fonts, logos and documents, nothing else", async () => {
  const root = await tempDir();
  await write(root, project);
  await write(root, { ".noyau/social/x/x-avatar.png": await sharp({ create: { width: 400, height: 400, channels: 3, background: "#123456" } }).png().toBuffer() });
  const outside = await tempDir();
  await write(outside, { "atlas-logo.svg": svg("#00ff00"), "brand.md": "# Outside" });
  await fs.symlink(path.join(outside, "atlas-logo.svg"), path.join(root, "src/images/logo.svg"));
  await fs.symlink(path.join(outside, "brand.md"), path.join(root, "brand.md"));
  const brand = await readProjectBrand([root], { name: "Atlas" });
  assert.deepEqual(brand.colors.map(({ value, name, neutral }) => [value, name, neutral]).sort(), [["#7c3aed", "primary", false], ["#d1b461", "atlas-gold", false], ["#f5f3ee", "atlas-ink", true]]);
  assert.deepEqual(brand.fonts.map(({ family, weights, source }) => [family, weights, source]), [["Space Grotesk", [400, 700], "file"], ["Plus Jakarta Sans", [500, 800], "web"]]);
  assert.deepEqual(brand.logos.map(({ file, width, height }) => [file, width, height]), [["src/images/atlas-logo.svg", 64, 32], [".noyau/social/x/x-avatar.png", 400, 400]]);
  assert.match(brand.logos[0].data, /^data:image\/webp;base64,/);
  assert.deepEqual(brand.documents, [{ file: "docs/brand/style-guide.md", title: "Atlas style guide", text: "# Atlas style guide\n\nShort sentences." }]);
  assert.equal(brand.truncated, false);
  let now = 0;
  assert.equal((await readProjectBrand([root], { clock: () => (now += 10), budgetMs: 5 })).truncated, true);
});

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

test("logo names: partners, sized copies and other pictures are left out", () => {
  for (const file of ["src/payments/visa-logo.svg", "public/apple-touch-icon-57x57.png", "res/mipmap/ic_logo.png", "img/hero.png", "img/user-avatar.png"]) assert.equal(logoScore(file, "Atlas"), 0, file);
  assert.ok(logoScore("docs/brand/atlas-logo.svg", "Atlas") > logoScore("public/favicon.svg", "Atlas"));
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

test("ctx.noyau.projects.brand: needs its permission and a real project id", async () => {
  const asked = [];
  const base = { pluginId: "p", pluginName: "P", profileId: "sam", notify: async () => {}, noyauApi: () => async (...args) => { asked.push(args); return { colors: [] }; } };
  const args = { projectId: "project-abc-0a1b2c" };
  await assert.rejects(runNoyauCall({ ...base, granted: ["projects:read", "projects:links"] }, { name: "projects.brand", args }), { statusCode: 403 });
  const granted = ["projects:brand"];
  await assert.rejects(runNoyauCall({ ...base, granted }, { name: "projects.brand", args: { projectId: "../admin" } }), { statusCode: 404 });
  await runNoyauCall({ ...base, granted }, { name: "projects.brand", args });
  assert.deepEqual(asked, [["GET", "/api/projects/project-abc-0a1b2c/brand", undefined]]);
  await assert.rejects(runNoyauCall({ ...base, granted: ["projects:read"] }, { name: "projects.brandFile", args: { ...args, file: "logo.png" } }), { statusCode: 403 });
  await assert.rejects(runNoyauCall({ ...base, granted }, { name: "projects.brandFile", args }), { statusCode: 400 });
  await runNoyauCall({ ...base, granted }, { name: "projects.brandFile", args: { ...args, file: "docs/logo a&b.png" } });
  assert.deepEqual(asked.at(-1), ["GET", "/api/projects/project-abc-0a1b2c/brand-file?file=docs%2Flogo+a%26b.png", undefined]);
  const bench = testPlugin({ actions: { go: (_payload, ctx) => ctx.noyau.projects.brand(args) } }, { permissions: granted, noyau: { projects: { brand: ({ projectId }) => ({ colors: [projectId] }) } } });
  assert.deepEqual((await bench.action("go")).colors, ["project-abc-0a1b2c"]);
});
