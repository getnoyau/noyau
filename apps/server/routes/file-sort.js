// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { createRouter } from "./router.js";
import { EXPIRE_DAYS, PROTECTED_HOURS, TRASH_DAYS } from "../file-sort-service.js";
import { swallow } from "../observability.js";

const FILE_SORT_AGENT_NAME = "Shared files cleanup";
// Leaves the agent's finish command time to print its answer before the agent is stopped.
const FINISH_STOP_DELAY_MS = 3000;

// /api/projects/:id/files/sort: an agent sorts the project's shared files and trashes the useless ones.
export function fileSortRoutes({ agentArchiveService, agentCommunication, fileSortService, projectFilesService, projects, requireProject, root, store, tmux }) {
  const router = createRouter();
  function fileSortProject(request) {
    return projects.get(requireProject(request, request.method === "GET" ? "read" : "write"));
  }

  router.get("/api/projects/:id/files/sort", async (request, response, next) => {
    try {
      fileSortProject(request);
      // Rules shown in the Files window: trash, and automatic cleanup of old agent files.
      const retention = { trashDays: TRASH_DAYS, expireDays: process.env.NOYAU_FILES_AUTO_EXPIRE !== "0" ? EXPIRE_DAYS : null };
      response.json({ ...(await fileSortService.status(request.params.id)), retention });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/files/sort", async (request, response, next) => {
    try {
      const project = fileSortProject(request);
      const dir = await projectFilesService.ensureProjectDir(request.params.id);
      await fileSortService.start(request.params.id);
      try {
        const result = await agentCommunication.create({
          name: FILE_SORT_AGENT_NAME,
          assistant: "claude",
          projectId: request.params.id,
          cwd: dir,
          prompt: fileSortPrompt(root, { ...project, id: request.params.id }, dir),
          description: `Sorts the project's shared files and moves the useless ones to the trash (${TRASH_DAYS} d).`,
          callerName: "Shared files",
          profileId: request.profile.id,
        });
        await fileSortService.setAgent(request.params.id, result.agent.id);
        response.status(201).json({ agentId: result.agent.id });
      } catch (error) {
        await fileSortService.finish(request.params.id, { summary: `Launch failed: ${error.message}` }).catch(swallow("fileSort.finish"));
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/projects/:id/files/sort/scan", async (request, response, next) => {
    try {
      fileSortProject(request);
      response.json({ files: await fileSortService.scan(request.params.id) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/files/sort/trash", async (request, response, next) => {
    try {
      fileSortProject(request);
      response.json(await fileSortService.trash(request.params.id, request.body?.name, { reason: request.body?.reason, duplicateOf: request.body?.duplicateOf || null }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/files/sort/keep", async (request, response, next) => {
    try {
      fileSortProject(request);
      await fileSortService.keep(request.params.id, request.body?.name, { reason: request.body?.reason });
      response.json({ kept: request.body?.name });
    } catch (error) {
      next(error);
    }
  });

  // The agent calls finish from its own terminal: answer first, then stop it.
  router.post("/api/projects/:id/files/sort/finish", async (request, response, next) => {
    try {
      fileSortProject(request);
      const { agentId, deleted } = await fileSortService.finish(request.params.id, { summary: request.body?.summary });
      response.json({ finished: true, deleted });
      const session = agentId ? store.get(agentId) : null;
      if (session && !session.core && (session.name === FILE_SORT_AGENT_NAME || session.name === "Tri fichiers partagés")) {
        setTimeout(async () => {
          try {
            await agentArchiveService.archive(agentId, store.get(agentId) || session, { reason: "closed" });
          } catch (error) {
            swallow("fileSort.archive")(error);
            return;
          }
          await tmux.kill(agentId).catch(swallow("fileSort.kill"));
        }, FINISH_STOP_DELAY_MS);
      }
    } catch (error) {
      next(error);
    }
  });
  return router;
}

function fileSortPrompt(root, project, dir) {
  const cli = `node ${path.join(root, "scripts/noyau-file-sort.mjs")} --project ${project.id}`;
  return [
    `Mission: sort the shared files of project "${project.name}" (folder ${dir}) and move the useless ones to the trash.`,
    "",
    "Tool (the only allowed way to delete; never rm/mv):",
    `- ${cli} scan: lists name, size, age, sha256, exact duplicates, founder (uploaded by the founder), protected (< ${PROTECTED_HOURS} h)`,
    `- ${cli} trash <name> --reason "short reason" [--duplicate-of <kept name>]`,
    `- ${cli} keep <name> --reason "doubt: …"  (files kept when in doubt, shown in the report)`,
    `- ${cli} finish --summary "one-sentence summary"  (ends the cleanup; you will be stopped automatically)`,
    "",
    "Delete: exact duplicates (same sha256: keep the most recent or best named, pass --duplicate-of), superseded intermediate versions (v1/v2/draft/test/old when a final version exists), failed attempts and renders, debug screenshots, empty or corrupt files, temporary exports.",
    `Keep: final deliverables, the latest version of each series, founder files (unless exact duplicates), protected files (< ${PROTECTED_HOURS} h).`,
    "Ouvre les images/PDF si besoin pour juger (Read). En cas de doute : keep avec la raison, ne supprime pas.",
    `Everything goes through the trash (restorable for ${TRASH_DAYS} days). Do not create, rename or modify any file. Always end with finish, even if nothing was deleted.`,
  ].join("\n");
}
