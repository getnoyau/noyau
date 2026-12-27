// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import express from "express";
import sharp from "sharp";
import { validSessionId } from "../tmux.js";

// /api/uploads : files and pictures attached to a message, kept in the agent owner's upload folder.
export function uploadRoutes({ uploadNames = null, fileUpload, store, tmux, primaryProfileId, profileUploadDir, sessionVisible, sessionWritable, sendStoredFile }) {
  const router = express.Router();
  const sessionOwnerProfile = (id) => store.get(id)?.profileId || primaryProfileId;
  async function saveUpload(request, response, next) {
    try {
      if (!request.file) throw new Error("File missing.");
      if (!validSessionId(request.body?.sessionId) || !sessionWritable(request.profile.id, request.body.sessionId) || !(await tmux.exists(request.body.sessionId))) throw new Error("Invalid session.");
      const base = `${request.body.sessionId}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
      const originalExtension = path.extname(request.file.originalname).toLowerCase();
      // SVG = vector code: rasterizing it to PNG would make it pass for a screenshot ([Image #1] in the CLI).
      const image = /^image\//.test(request.file.mimetype) && request.file.mimetype !== "image/svg+xml" && originalExtension !== ".svg";
      const extension = image ? ".png" : (/^\.[a-z0-9]{1,10}$/.test(originalExtension) ? originalExtension : ".bin");
      const filename = `${base}${extension}`;
      // The agent's owner folder: a sandboxed agent only sees its owner's uploads, not those of a co-editor who sends the file.
      const dir = profileUploadDir(sessionOwnerProfile(request.body.sessionId));
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const target = path.join(dir, filename);
      if (image) {
        try {
          await sharp(request.file.buffer, { limitInputPixels: 40_000_000 })
            .rotate()
            .resize({ width: 4096, height: 4096, fit: "inside", withoutEnlargement: true })
            .png({ compressionLevel: 8 })
            .toFile(target);
        } catch {
          throw new Error("Invalid image or unsupported format.");
        }
      } else {
        await fs.writeFile(target, request.file.buffer, { mode: 0o600 });
      }
      await uploadNames?.set(filename, request.file.originalname.slice(0, 200)).catch(() => {});
      response.status(201).json({ path: target, name: request.file.originalname.slice(0, 120), image });
    } catch (error) {
      next(error);
    }
  }

  router.post("/api/uploads/file", fileUpload.single("file"), saveUpload);
  router.post("/api/uploads/image", fileUpload.single("image"), saveUpload);
  // Preview of a file the signed-in profile attached to a message (own uploads only).
  router.get("/api/uploads/files/:filename", async (request, response, next) => {
    try {
      const { filename } = request.params;
      if (!/^\w[\w.-]{0,200}$/.test(filename) || filename.includes("..")) return response.status(404).end();
      let filePath = path.join(profileUploadDir(request.profile.id), filename);
      if (!(await fs.stat(filePath).catch(() => null))?.isFile()) {
        // A file sent to someone else's agent lives in that owner's folder: readable by whoever can see the agent.
        const parts = filename.split("-");
        const sessionId = parts.map((_, index) => parts.slice(0, parts.length - 1 - index).join("-")).find((candidate) => validSessionId(candidate) && store.get(candidate));
        if (!sessionId || !sessionVisible(request.profile.id, sessionId)) return response.status(404).end();
        filePath = path.join(profileUploadDir(sessionOwnerProfile(sessionId)), filename);
        if (!(await fs.stat(filePath).catch(() => null))?.isFile()) return response.status(404).end();
      }
      await sendStoredFile(request, response, filePath, filename);
    } catch (error) { next(error); }
  });

  router.post("/api/uploads/raw-files", async (request, response, next) => {
    try {
      const { sessionId, files } = request.body || {};
      if (!validSessionId(sessionId) || !sessionWritable(request.profile.id, sessionId) || !(await tmux.exists(sessionId))) {
        throw new Error("Invalid session.");
      }
      if (!Array.isArray(files) || !files.length) {
        throw new Error("No file provided.");
      }
      const created = [];
      for (let i = 0; i < files.length; i++) {
        const item = files[i];
        const rawName = String(item.name || "").trim();
        const content = String(item.content ?? "");
        const safeName = rawName.replace(/[/\\?%*:|"<>]/g, "_") || `fichier-${i + 1}.txt`;
        const originalExtension = path.extname(safeName).toLowerCase();
        const extension = /^\.[a-z0-9_-]{1,15}$/.test(originalExtension) ? originalExtension : ".txt";
        const stem = (path.basename(safeName, originalExtension) || `document-${i + 1}`).slice(0, 80);
        const filename = `${sessionId}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}-${stem}${extension}`;
        const dir = profileUploadDir(sessionOwnerProfile(sessionId));
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const target = path.join(dir, filename);
        await fs.writeFile(target, content, { encoding: "utf-8", mode: 0o600 });
        created.push({ path: target, name: safeName, size: Buffer.byteLength(content, "utf-8") });
      }
      response.status(201).json({ files: created });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
