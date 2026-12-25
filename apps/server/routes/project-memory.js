// SPDX-License-Identifier: AGPL-3.0-only
// What a person reads and changes in Noyau: the facts of a project, the proposals drawn from its old notes, the exact text an agent
// receives, and what an engine switch carried. Agents have their own routes (agent-memory.js).
import { publicError } from "../http-error.js";
import { isSignedInPerson } from "../http/signed-in-person.js";
import { readHandover } from "../memory/handover-store.js";
import { createRouter } from "./router.js";

const ARCHIVE_SHOWN = 100;
const PROJECT = "/api/projects/:project/memory";
const MOMENTS = ["launch", "refresh", "handover"];
const tokensOf = (text) => Math.ceil(text.length / 4);

export function projectMemoryRoutes({ facts, proposals, memory, previewHandover, projectVisible, projectWritable, sessionVisible, store }) {
  const router = createRouter();
  const route = (work) => async (request, response, next) => {
    try {
      if (!isSignedInPerson(request)) throw publicError("person-only", "Only a person signed in to Noyau can do this.", 403);
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) { next(error); }
  };
  const projectOf = (request, { isWrite = false } = {}) => {
    const { project } = request.params;
    if (!projectVisible(request.profile.id, project)) throw publicError("project-not-found", "Project not found.", 404);
    if (isWrite && !projectWritable(request.profile.id, project)) throw publicError("memory-project-refused", "This project is not open to you for this action.", 403);
    return project;
  };
  const sessionOf = (request) => {
    const { session } = request.params;
    const metadata = store.get(session);
    if (!metadata || !sessionVisible(request.profile.id, session)) throw publicError("session-not-found", "Agent not found.", 404);
    return { session, metadata };
  };
  const person = (request) => ({ profileId: request.profile.id, name: request.profile.name || null, isPerson: true });

  router.get(PROJECT, route(async (request) => {
    const project = projectOf(request);
    const canEdit = projectWritable(request.profile.id, project);
    const [active, archived, pending] = await Promise.all([facts.list(project, request.profile.id), facts.archived(project, request.profile.id), canEdit ? proposals.pending(project, request.profile.id) : []]);
    return { canEdit, facts: active, archived: archived.slice(-ARCHIVE_SHOWN).reverse(), proposals: pending };
  }));
  router.post(`${PROJECT}/facts`, route(async (request) => facts.set(projectOf(request, { isWrite: true }), request.body || {}, person(request))));
  router.post(`${PROJECT}/facts/:id/confirm`, route(async (request) => facts.confirm(projectOf(request, { isWrite: true }), request.params.id, person(request))));
  router.post(`${PROJECT}/facts/:id/archive`, route(async (request) => facts.archive(projectOf(request, { isWrite: true }), request.params.id, person(request))));
  router.post(`${PROJECT}/facts/:id/edit`, route(async (request) => facts.edit(projectOf(request, { isWrite: true }), request.params.id, request.body || {}, person(request))));
  router.post(`${PROJECT}/facts/:id/restore`, route(async (request) => facts.restore(projectOf(request, { isWrite: true }), request.params.id, request.body?.replaces, person(request))));
  router.post(`${PROJECT}/facts/:id/pin`, route(async (request) => facts.pin(projectOf(request, { isWrite: true }), request.params.id, request.body?.isPinned === true, person(request))));
  router.post(`${PROJECT}/proposals/:id`, route(async (request) => {
    const { isAccepted, key, kind, text, replaces } = request.body || {};
    return proposals.decide(projectOf(request, { isWrite: true }), request.params.id, isAccepted === true, person(request), { key, kind, text, replaces });
  }));

  router.get("/api/sessions/:session/memory-preview", route(async (request) => {
    const { session, metadata } = sessionOf(request);
    const moment = String(request.query.moment || "launch");
    if (!MOMENTS.includes(moment)) throw publicError("memory-moment-invalid", "Unknown moment.");
    const parts = [];
    const onPart = (title, text) => parts.push({ title, text, tokens: tokensOf(text) });
    const text = moment === "handover" ? await previewHandover(session, metadata, onPart) : await memory.preview(session, metadata, { moment, reader: request.profile.id, onPart });
    // The text around the sections (introduction, commands, list of what was left out) counts too.
    const listed = parts.reduce((sum, part) => sum + part.text.length, 0);
    return { moment, text: text || "", tokens: tokensOf(text || ""), parts, aroundTokens: tokensOf(" ".repeat(Math.max(0, (text || "").length - listed))) };
  }));

  router.get("/api/sessions/:session/handovers/:packet", route(async (request) => {
    const { session, metadata } = sessionOf(request);
    const packet = /^[a-f0-9]{6}$/.test(request.params.packet) ? await readHandover(memory.location(session, metadata).directory, request.params.packet) : null;
    if (!packet) throw publicError("memory-handover-gone", "This handover is no longer kept: Noyau keeps the last five.", 404);
    const included = new Set(packet.included);
    return { id: packet.id, at: packet.at, prompt: packet.prompt || "", tokens: tokensOf(packet.prompt || ""), omitted: packet.messages.filter((message) => !included.has(message.n)).map(({ n, direction, kind, from, at, text }) => ({ n, direction, kind, from, at, text })) };
  }));
  return router;
}
