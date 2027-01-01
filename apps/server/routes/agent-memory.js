// SPDX-License-Identifier: AGPL-3.0-only
// Memory beyond an agent's own notes: its work card, the search in what it no longer has in context, and the facts of its project.
// Agents write facts; only a person signed in to Noyau lets them change a constraint or a fact a person chose.
import { publicError } from "../http-error.js";
import { isSignedInPerson } from "../http/signed-in-person.js";
import { logEvent } from "../observability.js";
import { createRouter } from "./router.js";

const BASE = "/api/agent-tools/agents/:target/memory";
const forbidden = (code, message) => publicError(code, message, 403);

export function agentMemoryRoutes({ agentCommunication, facts, memory, notifyRequest = async () => {}, projectVisible, projectWritable, sessionVisible, store, tellAgent = async () => {} }) {
  const router = createRouter();
  const route = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request)); } catch (error) { next(error); }
  };

  // A conversation can be read back here: an agent token reaches its own memory only.
  async function own(request, { isWrite = false } = {}) {
    const agent = await agentCommunication.resolve(request.params.target, { profileId: request.profile.id });
    if (request.agentSessionId && agent.sessionId !== request.agentSessionId) throw forbidden("memory-own-only", "An agent can only use its own memory here.");
    const metadata = store.get(agent.sessionId);
    if (isWrite && metadata?.profileId !== request.profile.id) throw forbidden("memory-not-owner", "Only the agent owner can modify it.");
    return { sessionId: agent.sessionId, agentId: agent.id, metadata };
  }

  async function project(request, { isWrite = false } = {}) {
    const agent = await own(request);
    const projectId = agent.metadata?.projectId || null;
    if (!projectId) throw publicError("memory-project-missing", "This agent has no project: its facts have nowhere to go. Use a note instead.");
    if (!(isWrite ? projectWritable : projectVisible)(request.profile.id, projectId)) throw forbidden("memory-project-refused", "This project is not open to you for this action.");
    return { ...agent, projectId };
  }

  const callerOf = (request, agent) => ({ profileId: request.profile.id, agentId: agent.agentId, sessionId: agent.sessionId, name: agent.metadata?.name || null, isPerson: isSignedInPerson(request) });
  // Such a change waits for a person: tell them, and tell the agent not to count on it.
  const announced = async (result, agent) => {
    if (!result.request) return result;
    await notifyRequest({ ...result.request, agent }).catch((error) => logEvent("warn", "memory_request_notice_failed", { sessionId: agent.sessionId, message: error.message }));
    return { ...result, message: "This fact is a constraint, or a person wrote, chose, confirmed or pinned it: a person must agree in Noyau first. It still applies until then." };
  };

  router.put(`${BASE}/work`, route(async (request) => {
    const agent = await own(request, { isWrite: true });
    const { work } = await memory.setWork(agent.sessionId, request.body, agent.metadata);
    return { work };
  }));
  router.get(`${BASE}/search`, route(async (request) => {
    const agent = await own(request);
    return { results: await memory.search(agent.sessionId, String(request.query.q || ""), agent.metadata, { reader: request.profile.id }) };
  }));
  router.get(`${BASE}/items/:id`, route(async (request) => {
    const agent = await own(request);
    return memory.recall(agent.sessionId, request.params.id, agent.metadata, { from: request.query.from, reader: request.profile.id });
  }));

  router.get(`${BASE}/facts`, route(async (request) => {
    const agent = await project(request);
    return { facts: await facts.list(agent.projectId, request.profile.id) };
  }));
  router.post(`${BASE}/facts`, route(async (request) => {
    const agent = await project(request, { isWrite: true });
    return announced(await facts.set(agent.projectId, request.body || {}, callerOf(request, agent)), agent);
  }));
  router.post(`${BASE}/facts/:id/confirm`, route(async (request) => {
    const agent = await project(request, { isWrite: true });
    return facts.confirm(agent.projectId, request.params.id, callerOf(request, agent), request.body || {});
  }));
  router.post(`${BASE}/facts/:id/archive`, route(async (request) => {
    const agent = await project(request, { isWrite: true });
    return announced(await facts.archive(agent.projectId, request.params.id, callerOf(request, agent)), agent);
  }));

  // The requests shown in the conversation of the agent that made them.
  const personIn = (request, sessionId) => {
    if (!isSignedInPerson(request)) throw forbidden("person-only", "Only a person signed in to Noyau can do this.");
    const projectId = sessionVisible(request.profile.id, sessionId) ? store.get(sessionId)?.projectId : null;
    if (!projectId || !projectWritable(request.profile.id, projectId)) throw publicError("memory-fact-not-found", "Fact not found.", 404);
    return projectId;
  };
  router.get("/api/memory-requests", route(async (request) => {
    const sessionId = String(request.query.session || "");
    if (!isSignedInPerson(request)) throw forbidden("person-only", "Only a person signed in to Noyau can do this.");
    const projectId = store.get(sessionId)?.projectId;
    if (!projectId || !sessionVisible(request.profile.id, sessionId) || !projectWritable(request.profile.id, projectId)) return { requests: [] };
    return { requests: (await facts.requests(projectId, request.profile.id)).filter((item) => item.request.by.sessionId === sessionId) };
  }));
  router.post("/api/memory-requests/:session/:fact", route(async (request) => {
    const sessionId = request.params.session;
    const projectId = personIn(request, sessionId);
    const pending = (await facts.requests(projectId, request.profile.id)).find((item) => item.id === request.params.fact && item.request.by.sessionId === sessionId);
    if (!pending) throw publicError("memory-request-changed", "This request changed or was already answered.", 409);
    const isApproved = request.body?.isApproved === true;
    const result = await facts.decide(projectId, pending.id, isApproved, { profileId: request.profile.id, isPerson: true }, request.body?.at);
    const outcome = isApproved ? (pending.request.action === "archive" ? "is archived" : "was changed as you asked") : "stays as it is: your change was refused";
    await tellAgent(sessionId, `Noyau: the fact ${pending.key} ${outcome}.`).catch((error) => logEvent("warn", "memory_decision_not_told", { sessionId, message: error.message }));
    return { decided: result.decided };
  }));
  return router;
}
