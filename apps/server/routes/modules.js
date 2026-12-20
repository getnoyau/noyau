// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { createBuildGrant } from "../build-grant.js";
import { IMAGE_MAX as TRACKER_IMAGE_MAX, VIDEO_MAX as TRACKER_VIDEO_MAX } from "../module-tracker.js";
import { sendConfined } from "../safe-file.js";
import { createRouter } from "./router.js";

const BUILD_GRANT_TTL_MS = 10 * 60_000;
const TRACKER_IMAGE_CACHE = "private, max-age=300";

export function moduleRoutes({ assertModuleWritable, buildGrantSecret, httpsOrigin, knowledgeService, listModules, moduleKnowledgePayload, moduleOwned, moduleService, moduleTrackers, moduleWritable, writableProjects }) {
  const router = createRouter();
  router.get("/api/modules", async (request, response, next) => {
    try {
      response.json(await listModules(request.profile.id));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/modules/:id/install", async (request, response, next) => {
    try {
      const module = await moduleService.install(request.params.id, writableProjects(request.profile.id));
      response.status(201).json({ module: moduleKnowledgePayload(await moduleService.payload(module)) });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/modules/:id/environment", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      response.json({ module: moduleKnowledgePayload(await moduleService.setEnvironment(request.params.id, request.body?.environment ?? null)) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/modules/:id", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      await moduleService.remove(request.params.id);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });


  router.get("/api/modules/:id/chat", async (request, response, next) => {
    try {
      if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
      response.json(await moduleService.chatDay(request.params.id, request.query.day));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/modules/:id/toggle", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      response.json({ module: await moduleService.setEnabled(request.params.id, request.body?.enabled === true) });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/modules/:id/schedules/:scheduleId", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      response.json({ module: await moduleService.setSchedule(request.params.id, request.params.scheduleId, request.body?.time) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/modules/:id/actions/:actionId", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      const options = { input: request.body?.input, resume: request.body?.resume === true };
      response.status(202).json({ run: await moduleService.runAction(request.params.id, request.params.actionId, options) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/modules/:id/actions/:actionId/stop", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      response.json({ run: await moduleService.stopAction(request.params.id, request.params.actionId) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/modules/:id/builds", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      response.status(202).json({
        run: await moduleService.requestBuild(request.params.id, {
          platform: request.body?.platform || "android",
          force: request.body?.force === true,
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/modules/:id/builds/refresh", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      response.json(await moduleService.refreshBuilds(request.params.id));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/modules/:id/builds/:buildId/access", async (request, response, next) => {
    try {
      if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
      const artifact = await moduleService.buildFile(request.params.id, request.params.buildId);
      const module = moduleService.get(request.params.id);
      if (artifact.platform === "ios" && !module.deviceBuild?.ios) throw new Error("iOS OTA installation not configured.");
      const origin = httpsOrigin(request);
      const expiresAt = Date.now() + BUILD_GRANT_TTL_MS;
      const grant = createBuildGrant(buildGrantSecret, {
        moduleId: request.params.id,
        buildId: artifact.id,
        profileId: request.profile.id,
        expiresAt,
      });
      const downloadUrl = `${origin}/install/build/${encodeURIComponent(grant)}/${encodeURIComponent(artifact.name)}`;
      const manifestUrl = `${origin}/install/build/${encodeURIComponent(grant)}/manifest.plist`;
      response.json({
        downloadUrl,
        installUrl: artifact.platform === "ios" ? `itms-services://?action=download-manifest&url=${encodeURIComponent(manifestUrl)}` : null,
        expiresAt: new Date(expiresAt).toISOString(),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/modules/:id/builds/:buildId", async (request, response, next) => {
    try {
      if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
      const artifact = await moduleService.buildFile(request.params.id, request.params.buildId);
      response.download(artifact.file, artifact.name, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });

  function trackerModule(request, { write = true } = {}) {
    if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
    if (write && !moduleWritable(request.profile.id, request.params.id)) throw Object.assign(new Error("Read-only access."), { statusCode: 403 });
    const module = moduleService.get(request.params.id);
    if (!module?.tracker) throw new Error("This module has no tracker.");
    return module;
  }
  router.get("/api/modules/:id/tracker", async (request, response, next) => {
    try { const module = trackerModule(request, { write: false }); response.set("Cache-Control", "no-store").json({ tracker: module.tracker, items: await moduleTrackers.list(module.id), tags: await moduleTrackers.tags(module.id) }); }
    catch (error) { next(error); }
  });
  router.post("/api/modules/:id/tracker/items", async (request, response, next) => {
    try { const module = trackerModule(request); response.json({ item: await moduleTrackers.create(module.id, module.tracker, request.body) }); }
    catch (error) { next(error); }
  });
  router.patch("/api/modules/:id/tracker/items/:item", async (request, response, next) => {
    try { const module = trackerModule(request); response.json({ item: await moduleTrackers.edit(module.id, module.tracker, request.params.item, request.body) }); }
    catch (error) { next(error); }
  });
  router.put("/api/modules/:id/tracker/order", async (request, response, next) => {
    try { const module = trackerModule(request); response.json({ ordered: await moduleTrackers.reorder(module.id, request.body?.ids) }); }
    catch (error) { next(error); }
  });
  router.put("/api/modules/:id/tracker/tags/:field", async (request, response, next) => {
    try { const module = trackerModule(request); response.json({ tags: await moduleTrackers.setTags(module.id, module.tracker, request.params.field, request.body?.tags) }); }
    catch (error) { next(error); }
  });
  router.get("/api/modules/:id/tracker/items/:item/image/:field", async (request, response, next) => {
    try {
      const module = trackerModule(request, { write: false });
      const image = await moduleTrackers.image(module, request.params.item, request.params.field);
      response.set("Cache-Control", TRACKER_IMAGE_CACHE);
      await sendConfined(request, response, image.file, [image.root], { type: image.type });
    } catch (error) { next(error); }
  });
  const trackerImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: TRACKER_IMAGE_MAX, files: 1 } });
  router.post("/api/modules/:id/tracker/items/:item/image/:field", trackerImageUpload.single("image"), async (request, response, next) => {
    try {
      const module = trackerModule(request);
      if (!request.file?.buffer) throw new Error("No image received.");
      response.json({ item: await moduleTrackers.saveImage(module.id, module.tracker, request.params.item, request.params.field, request.file.buffer) });
    } catch (error) { next(error); }
  });
  router.get("/api/modules/:id/tracker/items/:item/video/:field", async (request, response, next) => {
    try {
      const module = trackerModule(request, { write: false });
      const video = await moduleTrackers.video(module, request.params.item, request.params.field);
      response.set("Cache-Control", "private, max-age=60");
      await sendConfined(request, response, video.file, [video.root], { type: video.type });
    } catch (error) { next(error); }
  });
  // Uploads stream to disk (up to 1 GB): never held in memory.
  const trackerVideoUpload = multer({
    storage: multer.diskStorage({
      destination: (request, file, done) => {
        const dir = moduleTrackers.videosDir(request.params.id);
        fs.mkdir(dir, { recursive: true }).then(() => done(null, dir), done);
      },
      filename: (request, file, done) => done(null, `.incoming-${crypto.randomUUID()}`),
    }),
    limits: { fileSize: TRACKER_VIDEO_MAX, files: 1 },
  });
  router.post("/api/modules/:id/tracker/items/:item/video/:field", (request, response, next) => {
    try { trackerModule(request); } catch (error) { return next(error); }
    trackerVideoUpload.single("video")(request, response, async (failure) => {
      try {
        if (failure?.code === "LIMIT_FILE_SIZE") throw Object.assign(new Error("Video too large (1 GB maximum)."), { statusCode: 413 });
        if (failure) throw failure;
        if (!request.file?.path) throw new Error("No video received.");
        const module = trackerModule(request);
        response.json({ item: await moduleTrackers.saveVideo(module.id, module.tracker, request.params.item, request.params.field, request.file.path) });
      } catch (error) { if (request.file?.path) await fs.rm(request.file.path, { force: true }); next(error); }
    });
  });
  // Agents: create or update by stable key; fields edited by hand are kept, items deleted by hand are not brought back.
  router.put("/api/modules/:id/tracker/items/by-key/:key", async (request, response, next) => {
    try { const module = trackerModule(request); response.json(await moduleTrackers.upsert(module.id, module.tracker, request.params.key, request.body || {})); }
    catch (error) { next(error); }
  });
  router.post("/api/modules/:id/tracker/items/by-key/:key/video/:field", (request, response, next) => {
    try { trackerModule(request); } catch (error) { return next(error); }
    trackerVideoUpload.single("video")(request, response, async (failure) => {
      try {
        if (failure) throw failure.code === "LIMIT_FILE_SIZE" ? Object.assign(new Error("Video too large (1 GB maximum)."), { statusCode: 413 }) : failure;
        if (!request.file?.path) throw new Error("No video received.");
        const module = trackerModule(request);
        const found = (await moduleTrackers.list(module.id)).find((entry) => entry.key === request.params.key);
        if (!found) throw Object.assign(new Error("Item not found."), { statusCode: 404 });
        response.json({ item: await moduleTrackers.saveVideo(module.id, module.tracker, found.id, request.params.field, request.file.path, "agent") });
      } catch (error) { if (request.file?.path) await fs.rm(request.file.path, { force: true }); next(error); }
    });
  });
  router.delete("/api/modules/:id/tracker/items/:item", async (request, response, next) => {
    try { const module = trackerModule(request); response.json(await moduleTrackers.remove(module.id, request.params.item)); }
    catch (error) { next(error); }
  });

  router.get("/api/modules/:id/board/media/:name", async (request, response, next) => {
    try {
      if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
      const media = await moduleService.boardMedia(request.params.id, request.params.name);
      response.set("Cache-Control", "private, max-age=60");
      await sendConfined(request, response, media.file, [path.dirname(media.file)], { type: media.type });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/modules/:id/knowledge", async (request, response, next) => {
    try {
      if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
      response.json(await knowledgeService.list(moduleService.get(request.params.id), { folderId: request.query.folderId, query: request.query.q }));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/modules/:id/knowledge/content", async (request, response, next) => {
    try {
      if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
      response.json(await knowledgeService.content(moduleService.get(request.params.id), { itemId: request.query.itemId, kind: request.query.kind }));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/modules/:id/knowledge/search", async (request, response, next) => {
    try {
      if (!moduleOwned(request.profile.id, request.params.id)) throw Object.assign(new Error("Module not found."), { statusCode: 404 });
      response.json({ items: await knowledgeService.search(moduleService.get(request.params.id), String(request.query.q || "")) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/modules/:id/knowledge/pages", async (request, response, next) => {
    try {
      // Lists every page the owner's Notion integration reaches: part of configuring, not of reading.
      assertModuleWritable(request.profile.id, request.params.id);
      const module = moduleService.get(request.params.id);
      if (module.knowledge?.provider !== "notion") throw new Error("Configuration unavailable.");
      response.json({ pages: await knowledgeService.availablePages(module.id) });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/modules/:id/knowledge/config", async (request, response, next) => {
    try {
      assertModuleWritable(request.profile.id, request.params.id);
      const module = moduleService.get(request.params.id);
      if (module.knowledge?.provider !== "notion") throw new Error("Configuration unavailable.");
      response.json({ status: await knowledgeService.configureNotion(module.id, { token: request.body?.token, rootPageId: request.body?.rootPageId, pageUrl: request.body?.pageUrl }) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
