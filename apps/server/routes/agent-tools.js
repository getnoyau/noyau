// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { createRouter } from "./router.js";
import { permissionModeOf } from "../../../packages/shared/permission-modes.js";
import { assertDesignAllowed } from "../agent-restrictions.js";
import { CHROME_UNSUPPORTED, SCREEN_FIRST } from "../chrome-advice.js";
import { bridgeSockets } from "../chrome-profiles.js";
import { isSignedInPerson } from "../http/signed-in-person.js";
import { publicError } from "../http-error.js";
import { logEvent } from "../observability.js";
import platform from "../platform/index.js";
import { realInside } from "../real-path.js";
import { registerSubagentPromoteRoutes } from "../subagent-promote.js";
import { validSessionId } from "../tmux.js";

// Lets the reply reach the agent before its session is relaunched with --chrome.
const CHROME_RESTART_DELAY_MS = 1500;

export function agentToolRoutes({ agentCommunication, chromeLock, chromeProfiles, claudeAccounts, claudeDesignTool, ensureChromeForAccount, primaryProfileId, profileService, projectWritable, relaunchAgent, relaunchBlocker, replacesChrome = () => false, lacksChrome = async () => false, root, sessionOwned, sessionVisible, sessionWritable, store, subagentReader, teamBudget, tmux, usage, workspaceRoot }) {
  const router = createRouter();
  router.post("/api/agent-tools/claude-design", async (request, response, next) => {
    try {
      const callerSessionId = request.body?.callerSessionId ? String(request.body.callerSessionId) : null;
      if (callerSessionId && (!validSessionId(callerSessionId) || !sessionOwned(request.profile.id, callerSessionId))) {
        throw new Error("Calling agent not found.");
      }
      // Claude Design spends the Claude quota: the same restrictions as the other paths apply.
      if (callerSessionId) assertDesignAllowed(store.get(callerSessionId)?.restrictions);
      // It runs claude with every permission, outside bwrap: never for a sandboxed account, nor without full access.
      if (!profileService.can(request.profile.id, "fullAccess") || tmux.sandbox?.applies(request.profile.id)) throw Object.assign(new Error("Claude Design requires full access outside the sandbox."), { statusCode: 403 });
      if (request.agentSessionId && callerSessionId !== request.agentSessionId) throw Object.assign(new Error("An agent can only call Claude Design on its own behalf."), { statusCode: 403 });
      if (!callerSessionId && request.profile.id !== primaryProfileId) throw Object.assign(new Error("A calling agent is required."), { statusCode: 403 });
      // Only a sub-folder of the caller's own folder: the body may not point it at another account's project.
      const base = callerSessionId ? store.get(callerSessionId)?.cwd || null : workspaceRoot;
      const requested = request.body?.cwd ? path.resolve(String(request.body.cwd)) : null;
      if (requested && (!base || !realInside(requested, base))) throw Object.assign(new Error("Dossier hors de celui de l'agent appelant."), { statusCode: 403 });
      const fullAccess = profileService.can(request.profile.id, "fullAccess") && !tmux.sandbox?.applies(request.profile.id);
      response.json(await claudeDesignTool.run({ callerSessionId, cwd: requested, prompt: request.body?.prompt, fullAccess, allowedRoot: callerSessionId || requested ? base : null }));
    } catch (error) {
      next(error);
    }
  });

  // Claude agents' tool: opens their account's Chrome profile and checks the session runs with --chrome.
  router.post("/api/agent-tools/chrome", async (request, response, next) => {
    try {
      const caller = String(request.body?.callerSessionId || "");
      if (!validSessionId(caller) || !sessionOwned(request.profile.id, caller)) throw new Error("Unknown calling agent. Run the command from a Noyau agent.");
      const session = store.get(caller);
      if (session?.assistant !== "claude") throw new Error("Claude in Chrome concerne seulement les agents Claude.");
      const action = String(request.body?.action || "acquire");
      if (action === "release") {
        const { released } = chromeLock.release(caller);
        return response.json({ ok: true, released, next: [released ? "Chrome rendu : l'agent suivant de la file peut l'utiliser." : "Tu ne tenais pas Chrome."] });
      }
      if (action === "status") return response.json({ ok: true, ...chromeLock.status(caller) });
      if (replacesChrome(caller)) return response.json({ ok: false, isReplaced: true, next: [SCREEN_FIRST] });
      // Answered before the queue: waiting for a turn would end on tools this agent never gets.
      if (await lacksChrome(session.claudeAccountId || null)) return response.json({ ok: false, isUnsupported: true, next: [CHROME_UNSUPPORTED] });
      const lease = await chromeLock.acquire(caller);
      if (!lease.granted) {
        const holder = chromeLock.status(caller).holder;
        return response.json({ ok: false, waiting: true, position: lease.position, holder: holder ? (store.get(holder)?.name || holder) : null, reason: lease.reason, next: [`ATTENDS, position ${lease.position} : ${lease.reason}`, "N'utilise aucun outil Chrome. Relance la commande avec --wait pour attendre ton tour."] });
      }
      const socketsBefore = await bridgeSockets();
      const result = await ensureChromeForAccount(session.claudeAccountId || null, { force: true, reconnect: true });
      const panePid = Number((await tmux.run(["display-message", "-p", "-t", caller, "#{pane_pid}"]).catch(() => ({ stdout: "" }))).stdout.trim());
      let chromeFlag = null;
      if (panePid) {
        chromeFlag = false;
        for (const pid of await usage.processTree(panePid).catch(() => [])) {
          const args = await platform.processArgs(pid).catch(() => []);
          if (args.some((arg) => /(^|\/)claude$/.test(arg)) && args.includes("--chrome")) { chromeFlag = true; break; }
        }
      }
      const restart = request.body?.restart === true && chromeFlag === false;
      if (restart) setTimeout(() => relaunchAgent(caller).catch((error) => logEvent("warn", "chrome_agent_restart_failed", { sessionId: caller, message: error.message })), CHROME_RESTART_DELAY_MS);
      const profile = result.profile ? `${result.profile.name} (${result.profile.directory})` : null;
      // Answer only once the extension is connected: the agent has no manual step left to ask for.
      const link = result.ok && chromeFlag !== false ? await chromeProfiles.waitConnected(result.email, { before: socketsBefore }) : null;
      const steps = !result.ok ? [result.reason, result.email ? `Open Chrome with a profile signed in as ${result.email}, then run the command again.` : null]
        : chromeFlag === false ? [restart ? "This session started without --chrome. It will restart with --chrome in 2 seconds and resume the conversation." : "This session started without --chrome. Run the command again with --restart."]
        : link?.connected ? [`Chrome is reserved for you. It releases automatically after 20 minutes without another call to this command. Profile ${profile} is open and the Claude extension is connected. Use the Chrome tools directly.`, "If list_connected_browsers still returns nothing, retry after 10 seconds while claude.ai connects. Do not ask the founder to act until 1 minute has passed.", "When finished, close your tabs with tabs_close_mcp and release Chrome with --release."]
        : [`Profile ${profile} is open, but the Claude extension did not connect after ${Math.round((link?.waitedMs || 0) / 1000)} seconds.`, `The extension may not be signed in to claude.ai as ${result.email}. Ask the founder to sign in; never enter a password.`, "If you stop trying, release Chrome with --release."];
      response.json({ ok: Boolean(result.ok && chromeFlag !== false && link?.connected), connected: Boolean(link?.connected), account: result.email || null, profile, chromeFlag, restarting: restart, next: steps.filter(Boolean) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/agent-tools/agents", async (request, response, next) => {
    try {
      const agents = await agentCommunication.list({ profileId: request.profile.id, callerSessionId: request.agentSessionId || null });
      response.json({ agents });
    } catch (error) {
      next(error);
    }
  });

  // A name becomes one exact agent here, for every route below, with the caller's project (?project= names another one).
  // An ID needs no lookup: the service resolves it, and never as a name.
  router.param("target", async (request, _response, next, target) => {
    try {
      const isMessage = request.method === "POST" && request.path.endsWith("/send");
      if (!/^noyau-/i.test(target)) request.params.target = (await agentCommunication[isMessage ? "resolveForMessage" : "resolve"](target, { profileId: request.profile.id, callerSessionId: agentToolCaller(request), project: request.query.project ? String(request.query.project) : null })).sessionId;
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/agent-tools/agents/:target/context", async (request, response, next) => {
    try {
      const data = await agentCommunication.context(request.params.target, { profileId: request.profile.id });
      response.json(data);
    } catch (error) {
      next(error);
    }
  });

  // The calling agent signs messages and lends its project: an agent token speaks for itself, a person names one of their own agents.
  function agentToolCaller(request) {
    // An agent token always speaks for its own agent: leaving callerSessionId out must not shed that agent's mode or restrictions.
    const id = request.body?.callerSessionId ? String(request.body.callerSessionId) : request.agentSessionId || null;
    const refused = () => Object.assign(new Error("Unknown calling agent. Run the command from a Noyau agent."), { statusCode: 403 });
    if (id && request.agentSessionId && id !== request.agentSessionId) throw refused();
    if (id && (!validSessionId(id) || !sessionOwned(request.profile.id, id))) throw refused();
    return id;
  }

  // The calling agent's own inbox, and no other: what it takes here it then says it has read.
  router.post("/api/agent-tools/inbox", async (request, response, next) => {
    try {
      const id = agentToolCaller(request);
      if (!id) return response.status(403).json({ error: "Only an agent reads its inbox. Run the command from a Noyau agent." });
      const isHook = request.body?.by === "hook";
      const maxChars = Number(request.body?.maxChars) > 0 ? Number(request.body.maxChars) : undefined;
      response.set("Cache-Control", "no-store").json(await agentCommunication.inbox.take(id, { by: isHook ? "hook" : "inbox", maxChars }));
    } catch (error) {
      next(error);
    }
  });
  router.post("/api/agent-tools/inbox/ack", (request, response, next) => {
    try {
      const id = agentToolCaller(request);
      if (!id) return response.status(403).json({ error: "Only an agent reads its inbox." });
      agentCommunication.inbox.read(id, Array.isArray(request.body?.ids) ? request.body.ids.map(String) : []);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agent-tools/agents/:target/send", async (request, response, next) => {
    try {
      const callerSessionId = agentToolCaller(request);
      const callerName = request.body?.callerName ? String(request.body.callerName) : null;
      const result = await agentCommunication.send(request.params.target, {
        message: request.body?.message,
        callerSessionId,
        callerName,
        profileId: request.profile.id,
      });
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  // « Basculer en agent Noyau » : a Claude subagent becomes an agent of its own (human route, agent tokens are refused).
  registerSubagentPromoteRoutes(router, { store, subagentReader, agentCommunication, sessionVisible, sessionWritable, sessionOwned, projectWritable, permissionModeOf, claudeConfigForAccount: (id) => claudeAccounts.configFor(id) });

  // noyau-agent.mjs models: the real model ids per engine, so agents never invent one for create, engine or model.
  router.get("/api/agent-tools/models", async (request, response, next) => {
    try {
      const wanted = request.query.engine ? [String(request.query.engine)] : ["claude", "codex", "antigravity"];
      const engines = await Promise.all(wanted.map(async (engine) => {
        const { models = [], defaults = {} } = await agentCommunication.modelCatalog?.(engine).catch(() => ({})) || {};
        return { engine, default: defaults.label || null, models: models.map((model) => ({ id: model.id, label: model.label, efforts: model.efforts, ...(model.composed ? { effortInId: true } : {}) })) };
      }));
      response.json({ engines });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agent-tools/agents/create", async (request, response, next) => {
    try {
      const callerSessionId = agentToolCaller(request);
      const callerName = request.body?.callerName ? String(request.body.callerName) : null;
      const result = await agentCommunication.create({
        name: request.body?.name,
        assistant: request.body?.assistant,
        model: request.body?.model,
        projectId: request.body?.projectId,
        projectName: request.body?.projectName,
        cwd: request.body?.cwd,
        prompt: request.body?.prompt,
        yolo: request.body?.yolo,
        permissionMode: request.body?.permissionMode,
        description: request.body?.description,
        fork: request.body?.fork ? String(request.body.fork) : null,
        // Absent: the project's setting decides (noyau.json defaultWorktree).
        worktree: typeof request.body?.worktree === "boolean" ? request.body.worktree : null,
        repositories: Array.isArray(request.body?.repositories) ? request.body.repositories.map(String).slice(0, 128) : null,
        planFirst: request.body?.planFirst === true,
        engineStrict: request.body?.engineStrict === true,
        pickByQuota: true,
        callerSessionId,
        callerName,
        profileId: request.profile.id,
      });
      response.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agent-tools/team", async (request, response, next) => {
    try {
      const body = request.body || {};
      const result = await agentCommunication.createTeam({
        topic: body.topic,
        members: body.members,
        assistant: body.assistant || null,
        model: body.model || null,
        projectId: body.projectId || body.projectName || null,
        cwd: body.cwd || null,
        worktree: typeof body.worktree === "boolean" ? body.worktree : null,
        planFirst: body.planFirst === true,
        engineStrict: body.engineStrict === true,
        pickByQuota: true,
        callerSessionId: agentToolCaller(request),
        callerName: body.callerName ? String(body.callerName) : null,
        reportCommand: `node ${JSON.stringify(path.join(root, "scripts", "noyau-agent.mjs"))}`,
        capPercent: body.capPercent ?? null,
        profileId: request.profile.id,
      });
      response.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/teams", (request, response) => {
    response.json({ teams: teamBudget.list({ profileId: request.profile.id, projectId: request.query.projectId ? String(request.query.projectId) : null }) });
  });
  router.patch("/api/teams/:id", async (request, response, next) => {
    try {
      const team = await teamBudget.update(request.params.id, { capPercent: request.body?.capPercent, state: request.body?.state }, request.profile.id);
      response.json({ team });
    } catch (error) {
      if (error.status) return response.status(error.status).json({ error: error.message });
      next(error);
    }
  });

  router.post("/api/agent-tools/agents/:target/assign-project", async (request, response, next) => {
    try {
      const projectTarget = request.body?.project || request.body?.projectId || request.body?.projectName;
      const result = await agentCommunication.assignProject(request.params.target, projectTarget, { profileId: request.profile.id });
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agent-tools/agents/:target/stop", async (request, response, next) => {
    try {
      const result = await agentCommunication.stop(request.params.target, { profileId: request.profile.id, callerSessionId: request.agentSessionId || null });
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agent-tools/agents/:target/restart", async (request, response, next) => {
    try {
      response.json(await agentCommunication.restart(request.params.target, { profileId: request.profile.id, callerSessionId: request.agentSessionId || null, relaunch: relaunchAgent, blocker: relaunchBlocker }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agent-tools/agents/:target/aliases", async (request, response, next) => {
    try {
      response.json(await agentCommunication.addAlias(request.params.target, request.body?.alias, { profileId: request.profile.id }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agent-tools/agents/:target/name", async (request, response, next) => {
    try {
      response.json(await agentCommunication.rename(request.params.target, request.body?.name, { profileId: request.profile.id }));
    } catch (error) {
      next(error);
    }
  });

  function memoryDeclaredAuthor(request) {
    const caller = request.get("x-noyau-caller");
    return caller && validSessionId(caller) && sessionOwned(request.profile.id, caller) ? (store.get(caller)?.name || null) : null;
  }

  router.get("/api/agent-tools/agents/:target/memory/notes", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await agentCommunication.memoryNotes(request.params.target, { profileId: request.profile.id })); }
    catch (error) { next(error); }
  });

  router.post("/api/agent-tools/agents/:target/memory/notes/:note", async (request, response, next) => {
    try { response.json(await agentCommunication.mutateMemoryNote(request.params.target, request.params.note, { ...(request.body || {}), author: memoryDeclaredAuthor(request), isPerson: isSignedInPerson(request) }, { profileId: request.profile.id })); }
    catch (error) { next(error); }
  });

  // "Tidy up" in the memory window: what it would archive, then the same list back to archive it or undo it.
  router.get("/api/agent-tools/agents/:target/memory/tidy", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await agentCommunication.tidyMemory(request.params.target, null, { profileId: request.profile.id })); }
    catch (error) { next(error); }
  });

  router.post("/api/agent-tools/agents/:target/memory/tidy", async (request, response, next) => {
    try {
      if (!isSignedInPerson(request)) throw publicError("person-only", "Only a person signed in to Noyau can do this.", 403);
      const { ids, revision, isUndo } = request.body || {};
      response.json(await agentCommunication.tidyMemory(request.params.target, { ids, revision, isUndo: isUndo === true }, { profileId: request.profile.id }));
    } catch (error) { next(error); }
  });

  router.get("/api/agent-tools/agents/:target/memory/history", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await agentCommunication.memoryHistory(request.params.target, { profileId: request.profile.id })); }
    catch (error) { next(error); }
  });

  router.get("/api/agent-tools/agents/:target/memory/history/:version", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await agentCommunication.memoryVersion(request.params.target, request.params.version, { profileId: request.profile.id })); }
    catch (error) { next(error); }
  });

  router.delete("/api/agent-tools/agents/:target/memory/history/:version", async (request, response, next) => {
    try { response.json(await agentCommunication.deleteMemoryVersion(request.params.target, request.params.version, { profileId: request.profile.id })); }
    catch (error) { next(error); }
  });

  router.post("/api/agent-tools/agents/:target/memory/history/:version/restore", async (request, response, next) => {
    try { response.json(await agentCommunication.restoreMemory(request.params.target, request.params.version, { profileId: request.profile.id, revision: request.body?.revision, isPerson: isSignedInPerson(request) })); }
    catch (error) { next(error); }
  });

  router.post("/api/agent-tools/agents/:target/memory/compact", async (request, response, next) => {
    try { response.json(await agentCommunication.compactMemory(request.params.target, { profileId: request.profile.id })); }
    catch (error) { next(error); }
  });

  router.get("/api/agent-tools/agents/:target/memory/usage", async (request, response, next) => {
    try {
      response.json(await agentCommunication.memoryUsage(request.params.target, { profileId: request.profile.id }));
    } catch (error) { next(error); }
  });

  router.get("/api/agent-tools/agents/:target/memory", async (request, response, next) => {
    try {
      response.json(await agentCommunication.readMemory(request.params.target, { profileId: request.profile.id, view: request.query.view }));
    } catch (error) { next(error); }
  });

  router.put("/api/agent-tools/agents/:target/memory", async (request, response, next) => {
    try {
      response.json(await agentCommunication.writeMemory(request.params.target, { ...(request.body || {}), author: memoryDeclaredAuthor(request), isPerson: isSignedInPerson(request) }, { profileId: request.profile.id }));
    } catch (error) { next(error); }
  });



  return router;
}
