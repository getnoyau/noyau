// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { PluginService } from "../apps/server/plugins/service.js";
import { ProjectFilesService } from "../apps/server/project-files-service.js";
import { ProjectFileAccess } from "../apps/server/projects/project-file-access.js";
import { createProjectMediaFiles } from "../apps/server/projects/project-media-files.js";
import { projectMediaRoutes } from "../apps/server/routes/project-media.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const ATLAS = "project-abc-0a1b2c";
const ORBIT = "project-def-3d4e5f";
const PNG = await sharp({ create: { width: 1200, height: 600, channels: 3, background: "#7c3aed" } }).png().toBuffer();
const MP4 = Buffer.concat([Buffer.from("\x00\x00\x00\x18ftypisom", "latin1"), Buffer.alloc(80)]);

// Atlas belongs to Sam, who shared its folder "Posts" with Lea. Orbit belongs to Max.
async function setup(t, files = {}, folders = {}) {
  const dataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-project-media-")));
  onTeardown(t, () => removeTempDir(dataDir));
  const projectFilesService = new ProjectFilesService({ dataDir });
  const dir = await projectFilesService.ensureProjectDir(ATLAS);
  for (const [name, bytes] of Object.entries(files)) await fs.writeFile(path.join(dir, name), bytes);
  for (const [name, folder] of Object.entries(folders)) { await projectFilesService.createFolder(ATLAS, folder); await projectFilesService.moveFile(ATLAS, name, folder); }
  const owners = { [ATLAS]: "sam", [ORBIT]: "max" };
  const fileAccess = new ProjectFileAccess({
    projects: new Map(Object.entries(owners).map(([id, profileId]) => [id, { name: id, profileId }])), primaryProfileId: "sam", projectFilesService,
    profileService: { isActive: (id) => ["sam", "lea", "max"].includes(id) }, projectAccessLevel: (viewer, id) => (owners[id] === viewer ? "owner" : null),
    folderSharing: new Map([[`files:${ATLAS}/Posts`, { mode: "users", users: [{ id: "lea", access: "read" }] }]]),
  });
  return { dataDir, dir, projectFilesService, media: createProjectMediaFiles({ fileAccess, projectFilesService, dataDir }) };
}
const names = async (media, viewer, page) => (await media.list(ATLAS, viewer, page)).files.map(({ name }) => name).sort();
const everyWay = async (media, project, viewer, name, statusCode = 404) => {
  await assert.rejects(media.thumbnail(project, viewer, name), { statusCode }, `thumbnail ${name}`);
  await assert.rejects(media.open(project, viewer, name), { statusCode }, `open ${name}`);
};

test("project files: only what the account may read, and only of the project asked for", async (t) => {
  const { media } = await setup(t, { "cat.png": PNG, "clip.mp4": MP4 }, { "clip.mp4": "Posts" });
  assert.deepEqual(await names(media, "sam"), ["cat.png", "clip.mp4"]);
  assert.deepEqual(await names(media, "lea"), ["clip.mp4"], "a shared folder, nothing else of the project");
  await everyWay(media, ATLAS, "lea", "cat.png");
  await assert.rejects(media.list(ATLAS, "max"), { statusCode: 404 });
  await assert.rejects(media.list(ATLAS, undefined), { statusCode: 404 });
  for (const [project, viewer] of [[ATLAS, "max"], [ORBIT, "max"], ["../project-files", "sam"], ["project-zzz-000000", "sam"]]) await everyWay(media, project, viewer, "clip.mp4");
});

test("project files: no name leads out of the folder, by dots, a path or a link", async (t) => {
  const { media, dir, dataDir } = await setup(t, { "cat.png": PNG });
  await fs.writeFile(path.join(dataDir, "secret.png"), PNG);
  await fs.mkdir(path.join(dir, "inner"));
  await fs.writeFile(path.join(dir, "inner", "deep.png"), PNG);
  await fs.symlink(path.join(dataDir, "secret.png"), path.join(dir, "link.png"));
  assert.deepEqual(await names(media, "sam"), ["cat.png"]);
  // "x/cat.png" too: a name is the one listed, not one that becomes it once cleaned.
  for (const name of ["../../secret.png", "..%2f..%2fsecret.png", path.join(dataDir, "secret.png"), "link.png", "inner/deep.png", "deep.png", "x/cat.png", "", ".", "cat.png\0"]) await everyWay(media, ATLAS, "sam", name);
});

test("project files: a file replaced by a link after the listing is not followed", async (t) => {
  const { media, dir, dataDir, projectFilesService } = await setup(t, { "cat.png": PNG });
  await fs.writeFile(path.join(dataDir, "secret.png"), PNG);
  const listed = await projectFilesService.listWithFolders(ATLAS);
  projectFilesService.listWithFolders = async () => listed;
  projectFilesService.getFilePath = async (_project, name) => path.join(dir, name);
  await fs.rm(path.join(dir, "cat.png"));
  await fs.symlink(path.join(dataDir, "secret.png"), path.join(dir, "cat.png"));
  await everyWay(media, ATLAS, "sam", "cat.png");
});

// --- The whole way: a real worker, Noyau's routes, and a remote host ---

const PLUGIN = `export default { routes: {
  "GET /files": async ({ query }, ctx) => ctx.noyau.projects.files({ projectId: query.project }),
  "GET /thumb": async ({ query }, ctx) => ctx.noyau.projects.fileThumbnail({ projectId: query.project, name: query.name }),
  "POST /send": async ({ body }, ctx) => {
    const file = await ctx.files.fromProject({ projectId: body.project, name: body.name });
    const reply = await ctx.fetch("https://cdn.example/put", { file: file.id });
    return { file, status: reply.status, known: await ctx.files.get(file.id), deleted: await ctx.files.delete(file.id) };
  },
} };`;

async function installed(t, permissions) {
  const { dataDir, dir, media } = await setup(t, { "my cat.png": PNG, "clip.mp4": MP4 }, { "clip.mp4": "Posts" });
  const source = path.join(dataDir, "source");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({ manifestVersion: 1, id: "demo", name: "Demo", version: "1.0.0", description: "Uses project files.", author: { name: "Test" }, license: "MIT", noyau: ">=0.1.0", permissions, server: "server.js", contributes: {} }));
  await fs.writeFile(path.join(source, "server.js"), PLUGIN);
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; next(); });
  app.use(projectMediaRoutes({ projectMediaFiles: media, projectImages: {}, projectLogos: {}, projectVisible: () => false, projects: new Map() }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => { server.once("listening", resolve); });
  onTeardown(t, () => closeServer(server));
  const sent = [];
  const service = new PluginService({
    pluginsDir: path.join(dataDir, "none"), dataDir, version: "1.0.0", lookup: async () => [{ address: "93.184.216.34" }],
    openProjectFile: (project, profile, name) => media.open(project, profile, name),
    noyauApi: ({ profileId }) => async (method, url) => {
      const reply = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "x-profile": profileId } });
      const body = await reply.json();
      if (!reply.ok) throw Object.assign(new Error(body.error), { statusCode: reply.status });
      return body;
    },
    pinnedFetch: async (_url, { headers, body }) => { const chunks = []; for await (const chunk of body) chunks.push(chunk); sent.push({ headers, body: Buffer.concat(chunks) }); return new Response("stored"); },
  });
  onTeardown(t, () => service.stopAll());
  await service.load();
  await service.confirm((await service.stage({ kind: "folder", path: source })).token, { accepted: permissions });
  await service.update("demo", { enabled: true, availability: "members" });
  const ask = (as, method, route, { query = {}, body } = {}) => service.invoke("demo", "route", null, { method, path: route, query, body }, { profileId: as, admin: false }).then((reply) => reply.body ?? reply);
  return { ask, sent, dir, uploads: path.join(dataDir, "plugins", "uploads") };
}

test("ctx.files.fromProject and projects.files: nothing without projects:files", async (t) => {
  const { ask, sent } = await installed(t, ["files:device", "network:cdn.example"]);
  await assert.rejects(ask("sam", "GET", "/files", { query: { project: ATLAS } }), /projects:files/);
  await assert.rejects(ask("sam", "POST", "/send", { body: { project: ATLAS, name: "my cat.png" } }), /projects:files permission not granted/);
  assert.equal(sent.length, 0);
});
