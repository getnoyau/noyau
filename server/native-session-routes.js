// SPDX-License-Identifier: AGPL-3.0-only
// Routes « Conversations existantes » : relevé des conversations Claude Code, Codex et Pi ouvertes hors de Noyau, et reprise.
import fs from "node:fs/promises";
import { NATIVE_SOURCES, importLaunch, usedSessionKeys } from "./native-sessions.js";
import { gunzipFile } from "./storage-maintenance.js";

export function registerNativeSessionRoutes(app, { nativeSessions, store, tmux, isPrimary, engineInstalled, projectVisible }) {
  const scan = async () => {
    const rows = await nativeSessions.list({ used: usedSessionKeys(store.all()) });
    const installed = Object.fromEntries(Object.keys(NATIVE_SOURCES).map((source) => [source, engineInstalled(NATIVE_SOURCES[source].assistant) !== false]));
    return { rows, installed };
  };

  app.get("/api/native-sessions", async (request, response, next) => {
    try {
      // Conversations du compte système du serveur : réservées au profil principal.
      if (!isPrimary(request)) return response.status(403).json({ error: "Réservé au profil principal." });
      const { rows, installed } = await scan();
      response.set("Cache-Control", "no-store").json({
        sources: Object.entries(NATIVE_SOURCES).map(([id, source]) => ({ id, label: source.label, installed: installed[id] })),
        sessions: rows.map(({ file, ...row }) => row),
      });
    } catch (error) { next(error); }
  });

  app.post("/api/native-sessions/import", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Réservé au profil principal." });
      const { source, id, projectId = null } = request.body || {};
      if (projectId && !projectVisible(request.profile.id, projectId)) throw new Error("Projet introuvable.");
      const { rows, installed } = await scan();
      const row = rows.find((item) => item.source === source && item.id === id);
      if (!row) return response.status(404).json({ error: "Conversation introuvable ou déjà reprise dans Noyau." });
      if (!installed[source]) throw new Error(`${NATIVE_SOURCES[source].label} n'est pas installé sur ce PC.`);
      if (!(await fs.stat(row.cwd).then((stat) => stat.isDirectory(), () => false))) throw new Error(`Dossier de la conversation introuvable : ${row.cwd}`);
      // A transcript compressed by storage maintenance goes back to plain JSONL so the engine can resume it.
      if (row.file.endsWith(".gz")) await gunzipFile(row.file);
      const session = await tmux.create({ ...importLaunch(row), projectId, projectLogo: Boolean(projectId), profileId: request.profile.id, shared: false });
      response.status(201).json({ session });
    } catch (error) { next(error); }
  });
}
