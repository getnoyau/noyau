// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { mergeAccountCandidates } from "../comments/account-candidates.js";

const refuse = (message, statusCode = 403) => Object.assign(new Error(message), { statusCode });
const MAX_LOG_PAGE = 100;

const handler = (work) => async (request, response, next) => {
  try {
    const result = await work(request, response);
    if (!response.headersSent) response.set("Cache-Control", "no-store").json(result);
  } catch (error) {
    if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    next(error);
  }
};

const CSV_COLUMNS = ["createdAt", "decidedAt", "network", "status", "detail", "author", "title", "url", "account", "score", "reason", "text", "decidedBy"];
// Strangers' names and titles go into this file: a cell never starts a formula in a spreadsheet.
const csvCell = (value) => `"${String(value ?? "").replace(/^(?=[=+\-@\t\r])/, "'").replaceAll('"', '""')}"`;
const csvRow = (card) => CSV_COLUMNS.map((name) => csvCell(name.endsWith("At") ? (card[name] ? new Date(card[name]).toISOString() : "") : card[name])).join(",");

// An older Social knows neither the step "computer" nor a computer that cannot do it. It gets "check", which opens Noyau's own window:
// that one says what is missing and leads there. A newer one reads the true step in `step`.
const knownStep = (setup) => (setup.code?.startsWith("screen") ? { ...setup, action: "check", step: setup.action } : setup);
const forPlugin = (network) => ({ ...network, setup: { ...knownStep(network.setup), kinds: Object.fromEntries(Object.entries(network.setup.kinds).map(([kind, setup]) => [kind, knownStep(setup)])) } });

// /api/projects/:id/comments… : reading needs project read access; every change is the owner's, from the interface.
export function commentRoutes({ comments, readProject, ownerProject, listAccounts = null }) {
  const router = express.Router();
  const owner = (request) => {
    if (request.apiTokenId || request.agentSessionId) throw refuse("An API or agent token cannot change or send comments.");
    return ownerProject(request);
  };
  const person = (request) => request.profile?.name || "";
  const P = "/projects/:id/comments";

  // canChange: the same right every change below asks for, so a window about this project never opens for someone who cannot use it.
  const canChange = (request) => { try { owner(request); return true; } catch { return false; } };
  router.get(P, handler(async (request) => {
    const projectId = readProject(request);
    await comments.refreshComputer(projectId);
    const view = comments.view(projectId);
    return { ...view, ...(request.pluginApiId ? { networks: view.networks.map(forPlugin) } : {}), canChange: canChange(request) };
  }));
  router.get(`${P}/accounts`, handler(async (request) => {
    const projectId = readProject(request);
    const view = comments.view(projectId);
    if (!listAccounts) return { accounts: mergeAccountCandidates({ senders: view.senders }).accounts, socialView: null };
    return listAccounts(projectId, request, view.senders);
  }));
  router.get(`${P}/log`, handler((request) => comments.log(readProject(request), {
    offset: Math.max(0, Math.trunc(Number(request.query.offset)) || 0),
    limit: Math.min(MAX_LOG_PAGE, Math.max(1, Math.trunc(Number(request.query.limit)) || 30)),
  })));
  router.get(`${P}/log.csv`, handler((request, response) => {
    const { items } = comments.log(readProject(request), { limit: Infinity });
    response.set({ "Cache-Control": "no-store", "Content-Disposition": "attachment; filename=\"comments.csv\"" }).type("text/csv").send([CSV_COLUMNS.join(","), ...items.map(csvRow)].join("\r\n"));
  }));
  router.put(`${P}/networks/:network`, handler((request) => {
    const fromPlugin = Boolean(request.pluginApiId);
    const body = request.body || {};
    const safeBody = fromPlugin ? { ...body, confirmRisk: false, confirmConsent: false, confirmOwnConsent: false, confirmSwitch: false } : body;
    return comments.setNetwork(owner(request), request.params.network, safeBody, person(request), { fromPlugin });
  }));
  router.post(`${P}/networks/:network/resume`, handler((request) => comments.resumeNetwork(owner(request), request.params.network)));
  // It opens a page in the person's Chrome: asked from Noyau's own window only.
  router.post(`${P}/networks/:network/check`, handler((request, response) => {
    const projectId = owner(request);
    if (request.pluginApiId) throw refuse("An account is checked in Noyau's own window.");
    // Closing the window stops the check.
    const left = new AbortController();
    response.on("close", () => { if (!response.writableFinished) left.abort(); });
    return comments.checkNetwork(projectId, request.params.network, { through: request.body?.through === "api" ? "api" : "browser", signal: left.signal });
  }));
  // Only from Noyau's own window, which says what will leave: a plugin asks for that window.
  router.post(`${P}/round`, handler((request) => {
    const projectId = owner(request);
    if (request.pluginApiId) throw refuse("A round is started in Noyau's own window.");
    return comments.startRoundNow(projectId);
  }));
  router.post(`${P}/pause`, handler((request) => comments.setPaused(owner(request), request.body?.paused === true)));
  router.put(`${P}/senders/:network`, handler((request) => comments.connectSender(owner(request), request.params.network, request.body || {})));
  router.delete(`${P}/senders/:network`, handler((request) => comments.disconnectSender(owner(request), request.params.network)));
  router.put(`${P}/topics`, handler((request) => comments.setTopics(owner(request), request.body?.topics, { byPerson: true })));
  router.post(`${P}/communities`, handler(async (request) => { const projectId = owner(request); await comments.askCommunity(projectId, request.body?.name); return comments.view(projectId); }));
  router.put(`${P}/communities/:name`, handler((request) => comments.setCommunityRules(owner(request), request.params.name, request.body?.rules)));
  router.delete(`${P}/communities/:name`, handler((request) => comments.removeCommunity(owner(request), request.params.name)));
  router.patch(`${P}/cards/:card`, handler((request) => comments.editCard(owner(request), request.params.card, request.body?.text)));
  router.post(`${P}/cards/:card/open`, handler((request) => comments.openCard(owner(request), request.params.card, { anyway: request.body?.anyway === true })));
  router.post(`${P}/cards/:card/send`, handler((request) => comments.sendCard(owner(request), request.params.card, person(request))));
  router.post(`${P}/cards/:card/outcome`, handler((request) => comments.settleCard(owner(request), request.params.card, String(request.body?.outcome || ""), person(request))));
  router.post(`${P}/cards/:card/tab-closed`, handler((request) => comments.confirmTabClosed(owner(request), request.params.card, person(request))));
  router.post(`${P}/cards/:card/skip`, handler((request) => comments.skipCard(owner(request), request.params.card, person(request))));
  return router;
}

// /api/agent/comments… : an agent runs its project's rounds, proposes, and sends only on networks the owner set to browserAuto.
export function agentCommentRoutes({ comments, callerProject }) {
  const router = express.Router();
  const run = (work) => handler((request) => { const caller = callerProject(request); return work(caller.projectId, request.body || {}, caller); });
  router.get("/", run((projectId) => comments.brief(projectId)));
  router.get("/incoming", handler((request) => { const caller = callerProject(request); return comments.listIncoming(caller.projectId, { network: String(request.query.network || "") }); }));
  router.post("/rounds", run((projectId, _body, by) => comments.startRound(projectId, by)));
  router.post("/rounds/end", run((projectId, body, by) => comments.endRound(projectId, body, by)));
  router.post("/cards", run((projectId, body, by) => comments.propose(projectId, body, by)));
  router.post("/own-answers", run((projectId, body, by) => comments.proposeOwnAnswer(projectId, body, by)));
  router.post("/cards/:card/claim", handler((request) => { const caller = callerProject(request); return comments.claimCard(caller.projectId, request.params.card, caller); }));
  router.post("/cards/:card/account", handler((request) => { const caller = callerProject(request); return comments.checkClaim(caller.projectId, request.params.card, caller); }));
  router.post("/cards/:card/result", handler((request) => { const caller = callerProject(request); return comments.reportSend(caller.projectId, request.params.card, request.body || {}, caller); }));
  router.post("/cards/:card/prepare", handler((request) => { const caller = callerProject(request); return comments.prepareCard(caller.projectId, request.params.card, caller); }));
  router.post("/cards/:card/prepared", handler((request) => { const caller = callerProject(request); return comments.finishPrepare(caller.projectId, request.params.card, request.body || {}, caller); }));
  router.post("/topics", run((projectId, body) => comments.setTopics(projectId, body.topics, { byPerson: false })));
  router.post("/communities", run((projectId, body) => comments.askCommunity(projectId, body.name)));
  router.post("/communities/:name/verdict", handler((request) => comments.judgeCommunity(callerProject(request).projectId, request.params.name, request.body || {})));
  return router;
}
