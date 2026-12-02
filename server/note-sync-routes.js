// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import multer from "multer";
import { MAX_IMPORT_FILES } from "./note-formats.js";
import { FORMATS, exportZip, importItems, itemsFromFiles } from "./note-import.js";
import { CALLBACK_PATH } from "./onenote.js";
import { MAX_NOTE_FILE_BYTES, fileMarkdown, fileName, fileUrl, isImage, typeOf } from "./note-files.js";
import { localDay } from "../shared/local-day.js";

const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

// /api/notes-sync : import, export et OneNote. Réservé à l'interface (jamais avec un jeton d'API).
export function noteSyncRoutes({ notes, onenote, obsidian = null, files = null }) {
  const router = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), preservePath: true, defParamCharset: "utf8", limits: { fileSize: MAX_IMPORT_BYTES, files: MAX_IMPORT_FILES, fields: 10 } });
  const handle = (work) => async (request, response, next) => {
    try {
      if (request.apiTokenId || request.agentSessionId) throw Object.assign(new Error("Réservé à l'interface de Noyau."), { statusCode: 403 });
      const value = await work(request, response);
      if (!response.headersSent) response.set("Cache-Control", "no-store").json(value);
    } catch (error) {
      if (error.code === "LIMIT_FILE_SIZE" || error.code === "LIMIT_FILE_COUNT") return response.status(413).json({ error: "Import trop volumineux." });
      if (!error.statusCode) return next(error);
      response.status(error.statusCode).json({ error: error.message });
    }
  };
  const uploads = (request, response, next) => {
    if (request.apiTokenId || request.agentSessionId) return response.status(403).json({ error: "Réservé à l'interface de Noyau." });
    upload.array("files", MAX_IMPORT_FILES)(request, response, (error) => (error ? response.status(error.code?.startsWith("LIMIT_") ? 413 : 400).json({ error: "Import trop volumineux ou illisible." }) : next()));
  };
  const redirectUri = (request) => `${request.secure ? "https" : "http"}://${request.headers.host}${CALLBACK_PATH}`;

  router.post("/import", uploads, handle(async (request) => {
    const format = String(request.body?.format || "");
    if (!FORMATS.includes(format)) throw Object.assign(new Error("Format d'import inconnu."), { statusCode: 400 });
    const files = (request.files || []).map((file) => ({ path: file.originalname, data: file.buffer }));
    if (!files.length) throw Object.assign(new Error("Aucun fichier reçu."), { statusCode: 400 });
    const items = itemsFromFiles(format, files);
    if (!items.length) throw Object.assign(new Error(format === "enex" ? "Aucune note trouvée dans ce fichier .enex." : "Aucun fichier Markdown (.md) trouvé."), { statusCode: 400 });
    const result = await importItems(notes, request.profile.id, items, { notebookId: request.body?.notebookId || null, kind: format, dryRun: request.body?.dryRun === "1", files });
    return { ...result, total: items.length, attachments: new Set(items.flatMap((item) => (item.files || []).map((file) => file.id))).size };
  }));

  router.get("/export", handle(async (request, response) => {
    const notebookId = typeof request.query.notebook === "string" && request.query.notebook ? request.query.notebook : null;
    const { count, zip } = await exportZip(notes, request.profile.id, notebookId, files);
    const day = localDay();
    response.set({ "Cache-Control": "no-store", "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="noyau-notes-${day}.zip"`, "X-Noyau-Notes": String(count) }).send(zip);
  }));

  router.get("/onenote", handle((request) => ({ ...onenote.status(request.profile.id), redirectUri: redirectUri(request) })));
  router.put("/onenote/config", handle(async (request) => ({ ...(await onenote.configure(request.profile.id, request.body || {})), redirectUri: redirectUri(request) })));
  router.post("/onenote/connect", handle((request) => ({ url: onenote.authorizeUrl(request.profile.id, redirectUri(request)) })));
  router.delete("/onenote", handle((request) => onenote.disconnect(request.profile.id)));
  router.get("/onenote/notebooks", handle(async (request) => ({ notebooks: await onenote.tree(request.profile.id) })));
  router.post("/onenote/links", handle(async (request, response) => { response.status(201); return { link: await onenote.addLink(request.profile.id, request.body || {}) }; }));
  router.patch("/onenote/links/:id", handle((request) => onenote.updateLink(request.profile.id, request.params.id, request.body || {})));
  router.delete("/onenote/links/:id", handle((request) => onenote.removeLink(request.profile.id, request.params.id)));
  router.post("/onenote/links/:id/sync", handle(async (request) => {
    const result = await onenote.sync(request.profile.id, request.params.id);
    return { created: result.created, updated: result.updated, unchanged: result.unchanged, pushed: result.pushed, conflicts: result.conflicts, errors: result.errors };
  }));

  // Obsidian : coffre sur le serveur (administrateur) ou sur l'ordinateur (File System Access API).
  // Le navigateur envoie un manifeste et les contenus demandés en multipart (champ « manifest » en JSON).
  const vaultUpload = multer({ storage: multer.memoryStorage(), preservePath: true, defParamCharset: "utf8", limits: { fileSize: MAX_NOTE_FILE_BYTES, files: 200, fields: 4, fieldSize: 8 * 1024 * 1024 } });
  const vaultParts = (request, response, next) => {
    if (request.apiTokenId || request.agentSessionId) return response.status(403).json({ error: "Réservé à l'interface de Noyau." });
    vaultUpload.array("files", 200)(request, response, (error) => (error ? response.status(error.code?.startsWith("LIMIT_") ? 413 : 400).json({ error: "Envoi du coffre trop volumineux ou illisible." }) : next()));
  };
  const manifest = (request) => {
    try { const value = JSON.parse(String(request.body?.manifest || "{}")); return value && typeof value === "object" ? value : {}; }
    catch { throw Object.assign(new Error("Manifeste du coffre illisible."), { statusCode: 400 }); }
  };
  const needObsidian = () => { if (!obsidian) throw Object.assign(new Error("Synchro Obsidian indisponible."), { statusCode: 503 }); return obsidian; };
  router.get("/obsidian", handle((request) => needObsidian().status(request.profile.id)));
  router.put("/obsidian/roots", handle((request) => needObsidian().setRoots(request.profile.id, request.body?.roots)));
  router.post("/obsidian/links", handle(async (request, response) => { response.status(201); return { link: await needObsidian().addLink(request.profile.id, request.body || {}) }; }));
  router.patch("/obsidian/links/:id", handle((request) => needObsidian().updateLink(request.profile.id, request.params.id, request.body || {})));
  router.delete("/obsidian/links/:id", handle((request) => needObsidian().removeLink(request.profile.id, request.params.id)));
  router.post("/obsidian/links/:id/sync", handle((request) => needObsidian().sync(request.profile.id, request.params.id)));
  router.post("/obsidian/links/:id/plan", vaultParts, handle((request) => {
    const value = manifest(request);
    const entries = Array.isArray(value.entries) ? value.entries.map((entry) => ({ path: String(entry?.path || ""), mtime: Number(entry?.mtime) || 0, size: Number(entry?.size) || 0 })) : [];
    const uploads = (request.files || []).map((file) => ({ path: file.originalname, data: file.buffer }));
    return needObsidian().plan(request.profile.id, request.params.id, { entries, uploads, attachmentFolder: typeof value.attachmentFolder === "string" ? value.attachmentFolder.slice(0, 200) : "/" });
  }));
  router.post("/obsidian/links/:id/commit", vaultParts, handle((request) => needObsidian().commit(request.profile.id, request.params.id, manifest(request))));
  return router;
}

// /api/notes/files/:id/:nom : image ou pièce jointe d'une note lisible. Servie sous bac à sable (un SVG
// ouvert directement ne peut rien exécuter), en ligne pour les images et PDF, en téléchargement sinon.
export function noteFileRoutes({ files, notes = null }) {
  const router = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), defParamCharset: "utf8", limits: { fileSize: MAX_NOTE_FILE_BYTES, files: 1, fields: 4 } });

  // Envoi depuis l'éditeur (collage, glisser-déposer, trombone) : il faut pouvoir écrire dans la note.
  router.post("/", (request, response) => {
    if (request.apiTokenId || request.agentSessionId) return response.status(403).json({ error: "Réservé à l'interface de Noyau." });
    upload.single("file")(request, response, async (error) => {
      if (error) return response.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "Fichier trop lourd (20 Mo au plus)." : "Envoi illisible." });
      try {
        if (!notes) throw Object.assign(new Error("Envoi indisponible."), { statusCode: 503 });
        notes.requireNote(request.body?.noteId, request.profile.id, "write");
        if (!request.file?.buffer?.length) throw Object.assign(new Error("Fichier vide."), { statusCode: 400 });
        const name = fileName(request.file.originalname, request.file.mimetype);
        const id = await files.put(request.file.buffer);
        files.grant(request.profile.id, id);
        response.status(201).set("Cache-Control", "no-store").json({ id, name, url: fileUrl(id, name), markdown: fileMarkdown(id, name, name.replace(/\.[a-z0-9]{1,5}$/i, "")), image: isImage(name), size: request.file.size });
      } catch (failure) {
        response.status(failure.statusCode || 500).json({ error: failure.statusCode ? failure.message : "Envoi impossible." });
      }
    });
  });

  router.get(["/:id", "/:id/:name"], async (request, response, next) => {
    try {
      const data = await files.read(request.profile.id, request.params.id);
      if (!data) return response.status(404).json({ error: "Fichier introuvable." });
      const name = fileName(request.params.name || "fichier");
      const inline = isImage(name) || typeOf(name) === "application/pdf";
      response.set({
        "Content-Type": typeOf(name),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=86400",
      }).send(data);
    } catch (error) { next(error); }
  });
  return router;
}

// Retour OAuth, monté avant le contrôle de session : le cookie SameSite=Strict n'accompagne pas une
// redirection venue de Microsoft. La page renvoie vers Noyau par une navigation interne, qui le porte.
export function oneNoteCallback({ onenote }) {
  const page = (target) => `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${target}"><title>Noyau</title></head><body style="font-family:system-ui;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><p><a style="color:#b8f36b" href="${target}">Retour à Noyau</a></p></body></html>`;
  return async (request, response) => {
    let target = "/?view=notes&onenote=connected";
    try { await onenote.callback(request.query || {}); }
    catch (error) { target = `/?view=notes&onenote=error&message=${encodeURIComponent(String(error.message || "Connexion impossible.").slice(0, 200))}`; }
    response.set({ "Cache-Control": "no-store", "Content-Type": "text/html; charset=utf-8" }).send(page(target.replace(/&/g, "&amp;")));
  };
}
