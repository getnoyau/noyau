// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { testPlugin } from "../packages/plugin-sdk/index.js";
import { validateManifest } from "../packages/shared/plugin-manifest.js";
import { runNoyauCall } from "../apps/server/plugins/capabilities.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { ProjectImages } from "../apps/server/projects/project-images.js";
import { findProjectLinks, linkHosts, linksInText, withProvenProfiles } from "../apps/server/projects/project-links.js";
import { projectMediaRoutes } from "../apps/server/routes/project-media.js";

const temps = [];
const tempDir = async (prefix) => { const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix))); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const write = async (root, files) => {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
};

test("project links: finds the asked hosts, ignores vendor, build, hidden, generated files and links out", async () => {
  const root = await tempDir("noyau-links-");
  const outside = await tempDir("noyau-links-out-");
  await write(outside, { "secret.md": "https://x.com/outside", "deep/more.md": "https://x.com/outside2" });
  await write(root, {
    "README.md": "[us](https://x.com/atlas?token=abc#top) and https://www.instagram.com/atlas.app/",
    "src/footer.jsx": `<a href="https://x.com/atlas">X</a> <a href="https://example.org/no">no</a>`,
    "src/data.json": String.raw`{"tg":"https:\/\/t.me\/atlas_news"}`,
    "node_modules/pkg/README.md": "https://x.com/vendor1",
    "vendor/lib/a.php": "https://x.com/vendor2",
    "dist/index.html": "https://x.com/built",
    "app.min.js": "https://x.com/minified",
    "package-lock.json": "https://x.com/locked",
    ".env": "https://x.com/hidden",
    ".git/config.txt": "https://x.com/git",
    "photo.png": "https://x.com/binary",
    "src/footer.test.jsx": "https://x.com/acme",
    "e2e/post.spec.mjs": "https://x.com/brand",
    "test/sample.md": "https://x.com/sample",
    "examples/post.md": "https://x.com/example",
    "app/links.js": "https://t.me/atlas_help",
    "docs/guide/contact.md": "https://t.me/atlas_help",
  });
  await fs.symlink(path.join(outside, "secret.md"), path.join(root, "link.md"));
  await fs.symlink(path.join(outside, "deep"), path.join(root, "linked"));
  const { links, truncated } = await findProjectLinks([root, root, path.join(root, "gone")], ["x.com", "instagram.com", "t.me"]);
  assert.equal(truncated, false);
  assert.deepEqual(links, [
    { url: "https://t.me/atlas_help", count: 2, file: path.join("docs", "guide", "contact.md") },
    { url: "https://x.com/atlas", count: 2, file: "README.md" },
    { url: "https://t.me/atlas_news", count: 1, file: "src/data.json" },
    { url: "https://www.instagram.com/atlas.app", count: 1, file: "README.md" },
  ]);
});

test("project folders: an agent that works in Noyau's own program does not make it a folder of the project", () => {
  const app = path.resolve("/srv/noyau-app");
  const session = (cwd) => ({ projectId: "p", cwd });
  const store = { all: () => ({ a: session(app), b: session(path.join(app, "apps")), c: session("/srv/atlas") }) };
  const images = (rootPath) => new ProjectImages({ projects: { get: () => ({ id: "p", rootPath }) }, store, dataDir: "/srv/data", workspaceRoot: "/srv/work", appRoot: app });
  assert.deepEqual(images(null).roots("p"), [path.resolve("/srv/atlas")]);
  assert.deepEqual(images(app).roots("p"), [app, path.resolve("/srv/atlas")], "the project whose folder it is keeps it");
});

test("project links: look-alike hosts are refused, time budget reports a partial result", async () => {
  assert.deepEqual(linksInText("https://notx.com/a https://x.com.evil.org/b me@example.com/c https://x.company/d x.com/e", ["x.com", "example.com"]), ["https://x.com/e"]);
  assert.deepEqual(linkHosts("X.com, t.me,x.com"), ["x.com", "t.me"]);
  for (const hosts of ["", "a b", "x.com/.*", ".*", "localhost", Array(21).fill(0).map((_, i) => `h${i}.com`).join(",")]) assert.throws(() => linkHosts(hosts), { statusCode: 400 }, hosts);
  const root = await tempDir("noyau-links-slow-");
  await write(root, { "a.md": "https://x.com/a" });
  let now = 0;
  assert.equal((await findProjectLinks([root], ["x.com"], { clock: () => (now += 10), budgetMs: 5 })).truncated, true);
});

test("project links: the profiles proved by the playbooks come first, once, for the asked hosts only", () => {
  const links = [{ url: "https://x.com/atlas", count: 2, file: "README.md" }, { url: "https://www.youtube.com/@Atlas.tv", count: 1, file: "docs/a.md" }];
  const merged = withProvenProfiles({ links, truncated: false }, ["https://www.youtube.com/@atlas.tv/?si=abc#top", "https://www.tiktok.com/@atlas", "https://notyoutube.com/@evil"], ["x.com", "youtube.com"]);
  assert.deepEqual(merged, { links: [{ url: "https://www.youtube.com/@atlas.tv", count: 1, file: "docs/a.md", source: "playbook" }, links[0]], truncated: false });
  assert.deepEqual(withProvenProfiles({ links: [], truncated: false }, ["https://www.tiktok.com/@atlas"], ["tiktok.com"]).links, [{ url: "https://www.tiktok.com/@atlas", count: 0, file: null, source: "playbook" }]);
  const many = Array.from({ length: 200 }, (_, index) => ({ url: `https://x.com/a${index}`, count: 1, file: "a.md" }));
  const full = withProvenProfiles({ links: many, truncated: false }, ["https://x.com/atlas"], ["x.com"]);
  assert.deepEqual([full.links.length, full.links[0].source, full.truncated], [200, "playbook", true], "never pushed out by the folder");
});

test("the route gives the proved profiles of the asked project, to the accounts that see it", async () => {
  const [mine, other] = ["project-abc-0a1b2c", "project-def-0a1b2c"];
  const asked = [];
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; next(); });
  app.use(projectMediaRoutes({ projectImages: { roots: () => [] }, projectLogos: {}, projectVisible: (profile, id) => profile === "sam" && id === mine, projects: new Map([[mine, {}], [other, {}]]), provenProfiles: (id) => { asked.push(id); return ["https://www.youtube.com/@atlas.tv"]; } }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const ask = (profile, id, hosts = "youtube.com") => fetch(`http://127.0.0.1:${server.address().port}/api/projects/${id}/links?hosts=${hosts}`, { headers: { "x-profile": profile } });
    assert.deepEqual([(await ask("lea", mine)).status, (await ask("sam", other)).status, (await ask("sam", mine, "")).status, asked], [404, 404, 400, []]);
    assert.deepEqual((await (await ask("sam", mine)).json()).links.map(({ url, source }) => [url, source]), [["https://www.youtube.com/@atlas.tv", "playbook"]]);
    assert.deepEqual((await (await ask("sam", mine, "x.com")).json()).links, []);
    assert.deepEqual(asked, [mine, mine]);
  } finally { server.close(); }
});

test("ctx.noyau.projects.links: needs its permission and a real project id", async () => {
  const asked = [];
  const base = { pluginId: "p", pluginName: "P", profileId: "sam", notify: async () => {}, noyauApi: () => async (...args) => { asked.push(args); return { links: [], truncated: false }; } };
  const args = { projectId: "project-abc-0a1b2c", hosts: ["x.com", "t.me"] };
  await assert.rejects(runNoyauCall({ ...base, granted: ["projects:read"] }, { name: "projects.links", args }), { statusCode: 403 });
  const granted = ["projects:links"];
  await assert.rejects(runNoyauCall({ ...base, granted }, { name: "projects.links", args: { ...args, projectId: "../admin" } }), { statusCode: 404 });
  await runNoyauCall({ ...base, granted }, { name: "projects.links", args });
  assert.deepEqual(asked, [["GET", "/api/projects/project-abc-0a1b2c/links?hosts=x.com%2Ct.me", undefined]]);
  const bench = testPlugin({ actions: { go: (_payload, ctx) => ctx.noyau.projects.links(args) } }, { permissions: granted, noyau: { projects: { links: ({ projectId }) => ({ links: [{ url: projectId }] }) } } });
  assert.equal((await bench.action("go")).links[0].url, "project-abc-0a1b2c");
});

const manifest = { manifestVersion: 1, id: "daily", name: "Daily", version: "1.0.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", server: "server.js", permissions: ["schedules", "secrets:account"], contributes: { schedules: [{ id: "snap", every: "6h", scope: "account" }] } };

test("schedule scope: account is kept, anything else is refused", () => {
  assert.deepEqual(validateManifest(manifest).manifest.contributes.schedules, [{ id: "snap", every: "6h", scope: "account" }]);
  assert.match(validateManifest({ ...manifest, contributes: { schedules: [{ id: "snap", every: "6h", scope: "all" }] } }).errors.join(), /scope must be one of instance, account/);
});

test("an account-scoped task runs once per account with data, isolated, and one failure stops nobody", async () => {
  const src = await tempDir("noyau-daily-src-");
  await write(src, {
    "noyau-plugin.json": JSON.stringify(manifest),
    "server.js": `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({
  actions: {
    start: async (payload, ctx) => { await ctx.storage.set("runs", 0); if (payload.key) await ctx.accountSecrets.set("key", payload.key); },
    runs: async (_payload, ctx) => ({ runs: await ctx.storage.get("runs"), seen: await ctx.storage.get("seen") }),
    now: async (_payload, ctx) => ctx.schedules.run("snap"),
  },
  schedules: { snap: async (ctx) => {
    const key = await ctx.accountSecrets.get("key");
    if (!key) throw new Error("no key for " + ctx.profile.id);
    await ctx.storage.set("seen", [ctx.profile.id, key]);
    await ctx.storage.set("runs", (await ctx.storage.get("runs")) + 1);
  } },
});`,
  });
  let now = Date.now();
  const accounts = [{ id: "alex", admin: true }, { id: "sam", admin: false }, { id: "lea", admin: false }, { id: "new", admin: false }];
  const svc = new PluginService({ pluginsDir: path.join(src, "none"), dataDir: await tempDir("noyau-daily-"), version: "0.229.1", adminIds: () => ["alex"], accounts: () => accounts, clock: () => now });
  await svc.load();
  try {
    const preview = await svc.stage({ kind: "folder", path: src });
    await svc.confirm(preview.token, { accepted: manifest.permissions });
    await svc.update("daily", { enabled: true, availability: "members" });
    const act = async (id, name, payload = {}) => svc.invoke("daily", "action", name, { payload }, { profileId: id, admin: id === "alex" });
    await act("alex", "start");
    await act("sam", "start", { key: "sam-key" });
    await act("lea", "start", { key: "lea-key" });
    await Promise.all(svc.runDueSchedules());
    // Alex has no key: that run fails, is reported, and the two others still get theirs.
    assert.match(svc.scheduleRuns.get("daily/snap").error, /no key for alex/);
    assert.deepEqual(await act("sam", "runs"), { runs: 1, seen: ["sam", "sam-key"] });
    assert.deepEqual(await act("lea", "runs"), { runs: 1, seen: ["lea", "lea-key"] });
    assert.equal(await svc.storageStore.hasData("daily", "new"), false, "an account that never used the plugin is left alone");
    assert.equal(svc.runDueSchedules().length, 0);

    // Asked by one account: only that account runs.
    assert.deepEqual(await act("sam", "now"), { started: true });
    await Promise.all(svc.scheduleRunning.values());
    assert.equal((await act("sam", "runs")).runs, 2);
    assert.equal((await act("lea", "runs")).runs, 1);

    // Closed to members: their tasks stop.
    await svc.update("daily", { availability: "admins" });
    now += 7 * 3_600_000;
    await Promise.all(svc.runDueSchedules());
    await svc.update("daily", { availability: "members" });
    assert.equal((await act("sam", "runs")).runs, 2);
  } finally { svc.stopAll(); }
});

test("Git install: only github.com/getnoyau repositories may use the reserved prefix", async () => {
  const asked = [];
  const stage = async (source, _dir, options) => { asked.push(options.official); throw Object.assign(new Error("stop"), { statusCode: 422 }); };
  const svc = new PluginService({ pluginsDir: "/nonexistent", dataDir: await tempDir("noyau-git-"), version: "0.229.1", registry: { stage } });
  await svc.load();
  const urls = ["https://github.com/getnoyau/noyau-plugin-social.git", "https://github.com/getnoyau.evil/x", "https://github.com/evil/getnoyau", "https://evil.org/https://github.com/getnoyau/x"];
  for (const url of urls) await assert.rejects(svc.stage({ kind: "git", url }), /stop/);
  await assert.rejects(svc.stage({ kind: "folder", path: "/x", url: urls[0] }), /stop/);
  assert.deepEqual(asked, [true, false, false, false, false]);
});
