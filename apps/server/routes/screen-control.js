// SPDX-License-Identifier: AGPL-3.0-only
// /api/sessions/:id/screen: an agent on this computer's real screen. Off until the computer owner turns it on for that
// agent; the agent then captures and acts with its own token, the owner watches, takes back, gives back and stops it.
import { unreached } from "../screen-control/unreached.js";
import { createRouter } from "./router.js";
import { validSessionId } from "../tmux.js";
import { maskError, maskForAgent, setCreatesKey } from "../mission-browser/secret-mask.js";
import { NO_PICTURES } from "./mission-browser.js";
import { MODES, needsPlan } from "../screen-control/session.js";
import { pausedMessage, screenOffAgents } from "../screen-control/pause.js";
import { ENDED_UNANSWERED } from "../screen-control/confirm.js";
import { UNATTENDED } from "../screen-control/unattended.js";
import { NEEDS_ENABLE } from "../screen-control/manager.js";
import { httpError } from "../http-error.js";
import { isSignedInPerson } from "../http/signed-in-person.js";

const STREAM_PING_MS = 25_000;
const ASK_ID = /^ask-[a-z0-9]+-[0-9a-f]{6}$/;
const REGION_FIELDS = ["x", "y", "width", "height"];
// The helper words this refusal for an agent ("never answer it"): the person who tapped is told in their own words.
const PERSON_REFUSALS = {
  consent: "macOS is showing its own window here. Noyau cannot click it: answer it on the computer itself.",
  "consent-password": "macOS is asking for a password or Touch ID here. Noyau never clicks these: answer it on the computer itself.",
  "consent-later": "An agent has just used this computer's mouse or keyboard, so your click does not reach this window of macOS. Try again in a moment.",
  "consent-busy": "Another agent has the screen, so your click does not reach this window of macOS. Stop it, then try again.",
};

// notifyAsk(sessionId, ask): pushes "Your turn on the screen"; tellAgent(sessionId): the user gave the screen back.
// setEnabled(sessionId, isEnabled): keeps the setting on the agent; setProjectEnabled(projectId, isEnabled): on the project.
export function screenControlRoutes({ isCreatingKey = () => false, sendGuard = null, screenControl, store, projects, primaryProfileId, sessionVisible, setEnabled, setProjectEnabled, setMaster = async () => {}, permissionOf = () => null, isAllAgents = () => false, setAllAgents = async () => {}, getDefaultMode = () => "supervised", setDefaultMode = async () => {}, notifyEnable = async () => {}, notifySetup = async () => {}, onDeclined = () => {}, notifyConfirm = async () => {}, notifyAsk = async () => {}, onResult = () => {}, tellAgent = () => {}, tellResumed = () => {}, audit = () => {}, helperApp = null, alerts = null }) {
  const router = createRouter();
  const isOwner = (request) => !request.agentSessionId && !request.apiTokenId && request.profile?.id === primaryProfileId;

  function actorOf(request) {
    const id = request.params.id;
    const entry = validSessionId(id) ? store.get(id) : null;
    if (!entry) throw httpError("Agent not found.", 404);
    if ((entry.profileId || primaryProfileId) !== primaryProfileId) throw httpError("Screen control is reserved for the computer owner's agents.", 403);
    if (request.agentSessionId) {
      if (request.agentSessionId !== id) throw httpError("An agent can only use the screen for itself.", 403);
      return "agent";
    }
    if (!isOwner(request) || !sessionVisible(request.profile.id, id)) throw httpError("Screen control is reserved for the computer owner.", 403);
    return "user";
  }

  const handle = (only, work) => async (request, response, next) => {
    let actor = null;
    try {
      actor = actorOf(request);
      if (actor === "agent") setCreatesKey(request.params.id, isCreatingKey(request.params.id));
      if (only && actor !== only) throw httpError(only === "user" ? "Only the user does this." : "Only the agent does this.", 403);
      let result = await work({ request, response, actor, sessionId: request.params.id });
      // A question or a card cut by the Stop says why.
      if (actor === "agent" && screenControl.isPaused?.(request.params.id) && result?.status && !["enabled", "pending"].includes(result.status)) result = { ...result, message: pausedMessage(request.params.id) };
      if (result !== undefined && !response.headersSent) response.set("Cache-Control", "no-store").json(actor === "agent" ? maskForAgent(request.params.id, result) : result);
    } catch (error) {
      // Stopped while this ran: whatever failed, the agent is told it was stopped.
      const told = actor === "agent" && error.message !== NEEDS_ENABLE && screenControl.isPaused?.(request.params.id) ? httpError(pausedMessage(request.params.id), 403) : error;
      next(actor === "agent" ? maskError(request.params.id, told) : told);
    }
  };

  function openSession(sessionId) {
    const session = screenControl.get(sessionId);
    if (!session) throw httpError("The screen is not open: this agent is not controlling it.", 404);
    return session;
  }

  // A plan waits for its answer without a screen.
  function cardsOf(sessionId) {
    const session = screenControl.cardsOf(sessionId);
    if (!session) throw httpError("No such confirmation is waiting.", 404);
    return session;
  }

  const askId = (request) => {
    const id = String(request.params.askId || "");
    if (!ASK_ID.test(id)) throw httpError("No such question is waiting.", 404);
    return id;
  };

  const unattendedOf = (sessionId) => {
    const grant = screenControl.grantOf(sessionId);
    return grant && { untilMs: grant.untilMs, pays: grant.pays };
  };
  // Closed summaries of what was done without asking: the conversation shows them.
  const unaskedAgents = () => Object.entries(store.all?.() || {})
    .filter(([id, entry]) => (entry.profileId || primaryProfileId) === primaryProfileId && !entry.archived && screenControl.unaskedOf(id))
    .map(([sessionId]) => ({ sessionId, ...screenControl.unaskedOf(sessionId) }));

  // Which agents the default "Full autonomy" reaches, and those a mode of their own keeps out of it.
  const reachable = () => Object.entries(store.all?.() || {}).filter(([id, entry]) => (entry.profileId || primaryProfileId) === primaryProfileId && !entry.archived && screenControl.isEnabled(id) && screenControl.isCovered(id)).map(([id]) => id);
  const defaultReach = () => {
    const agents = reachable();
    const ownMode = agents.filter((id) => screenControl.getMode(id)).length;
    return { agents: agents.length - ownMode, ownMode, canJoin: agents.filter((id) => screenControl.canJoinDefault(id)).length };
  };
  const defaultView = () => {
    const grant = screenControl.defaultGrant();
    return { defaultMode: grant ? UNATTENDED : getDefaultMode(), defaultReach: defaultReach(), ...(grant ? { defaultUnattended: { untilMs: grant.untilMs, pays: grant.pays } } : {}) };
  };

  const overview = async (sessionId) => {
    const session = screenControl.get(sessionId);
    return { enabled: screenControl.isEnabled(sessionId), paused: screenControl.isPaused(sessionId), source: permissionOf(sessionId), mode: screenControl.modeOf(sessionId), unattended: unattendedOf(sessionId), ...screenControl.availability(), open: Boolean(session), state: session?.state() || null, planApproved: screenControl.cardsOf(sessionId)?.planApproved === true };
  };

  // What the red markers say: the missing thing, only to someone who turned computer control on, installed the helper or
  // has an agent asking. Never waits for the helper.
  function missingSetup({ available, reason, masterEnabled, hasRequest }) {
    const need = helperApp?.seen?.() || (!available && reason !== "macos-helper" ? "unavailable" : available ? null : "helper");
    const isWanted = masterEnabled || hasRequest || Boolean(helperApp?.isInstalled?.());
    return need && isWanted ? { need } : {};
  }

  // The banner of every Noyau window: which agent is on the screen now.
  const named = (items) => items.map((item) => ({ ...item, name: store.get(item.sessionId)?.name || "" }));
  const namedLeft = (left) => ({ ...left, stuck: named(left.stuck), kept: named(left.kept) });
  router.get("/api/screen-control", async (request, response) => {
    const left = isOwner(request) ? await Promise.resolve(screenControl.leftTabs?.()).catch(() => null) : null;
    const active = isOwner(request) ? screenControl.active() : null;
    const requests = isOwner(request) ? screenControl.pendingRequests().map(({ id, sessionId, need, paused }) => ({ id, sessionId, name: store.get(sessionId)?.name || "", ...(need ? { need } : {}), ...(paused ? { paused } : {}) })) : [];
    const { available, reason, message, masterEnabled } = screenControl.availability();
    response.set("Cache-Control", "no-store").json({ active: active && { ...active, name: store.get(active.sessionId)?.name || "" }, plans: isOwner(request) ? screenControl.waitingPlans().map((plan) => ({ ...plan, name: store.get(plan.sessionId)?.name || "" })) : [], ...(isOwner(request) ? { computer: { available, reason, message, enabled: masterEnabled, allAgents: isAllAgents(), ...defaultView(), requests, unasked: unaskedAgents(), ...(left?.count || left?.kept.length ? { leftTabs: namedLeft(left) } : {}), off: screenOffAgents(store.all?.() || {}, primaryProfileId).map((agent) => (screenControl.unsaved.has(agent.sessionId) ? { ...agent, unsaved: true } : agent)), ...missingSetup({ available, reason, masterEnabled, hasRequest: requests.length > 0 }), ...(helperApp ? { hasHelperApp: true } : {}), ...(alerts?.failure() ? { alertsBroken: true } : {}) } } : {}) });
  });

  // "N tabs could not be closed": the person asks for another try, now.
  router.post("/api/screen-control/left-tabs/close", async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      const left = await screenControl.closeLeftTabs();
      audit("screen-control.close-left-tabs", { profileId: request.profile.id });
      const { result, ...leftTabs } = left;
      response.set("Cache-Control", "no-store").json({ leftTabs: namedLeft(leftTabs), result: { ...result, left: named(result.left) } });
    } catch (error) {
      next(error);
    }
  });

  // One of them: brought to the front, or no longer told about.
  const leftTab = (what, act) => router.post(`/api/screen-control/left-tabs/:id/${what}`, async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      await act(request.params.id);
      audit(`screen-control.${what}-left-tab`, { profileId: request.profile.id });
      response.set("Cache-Control", "no-store").json({ leftTabs: namedLeft(await screenControl.leftTabs()) });
    } catch (error) {
      next(error);
    }
  });
  leftTab("show", (id) => screenControl.showLeftTab(id));
  leftTab("mute", (id) => screenControl.muteLeftTab(id));

  // The owner tries this computer's notification, from Settings.
  router.post("/api/screen-control/alerts/test", async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      const result = await alerts?.test();
      response.set("Cache-Control", "no-store").json({ ok: result?.ok === true });
    } catch (error) {
      next(error);
    }
  });

  // macOS: the helper application that holds the permissions. The owner only, never an agent or an API key.
  const handleHelper = (work) => async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      if (!helperApp) throw httpError("This computer has no screen helper application.", 404);
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) {
      next(error);
    }
  };
  router.get("/api/screen-control/helper", handleHelper(() => helperApp.status()));
  router.post("/api/screen-control/helper", handleHelper(async (request) => {
    await screenControl.closeAll();
    const result = await helperApp.install({ toSigned: request.body?.signed === true });
    audit("screen-control.helper-install", { profileId: request.profile.id });
    return result;
  }));
  router.delete("/api/screen-control/helper", handleHelper(async (request) => {
    await screenControl.closeAll();
    const result = await helperApp.remove();
    audit("screen-control.helper-remove", { profileId: request.profile.id });
    return result;
  }));
  router.post("/api/screen-control/helper/permissions", handleHelper(async (request) => {
    const opened = await helperApp.openPane(String(request.body?.grant || ""));
    audit("screen-control.helper-permissions", { profileId: request.profile.id });
    return { ok: true, granted: opened?.granted === true };
  }));
  router.post("/api/screen-control/helper/check", handleHelper(() => helperApp.check()));
  // A service made before the helper gets the option the helper asks for: the server restarts, so this answers first.
  router.post("/api/screen-control/helper/service", handleHelper(async (request) => {
    await screenControl.closeAll();
    await helperApp.repairService();
    audit("screen-control.service-update", { profileId: request.profile.id });
    return { ok: true };
  }));
  router.post("/api/screen-control/helper/reveal", handleHelper(async () => {
    await helperApp.reveal();
    return { ok: true };
  }));

  // The owner's global option. Turning it on from an agent's request also allows that agent.
  router.put("/api/screen-control/enabled", async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      const isEnabled = request.body?.enabled === true;
      if (isEnabled && !screenControl.availability().available) throw httpError(screenControl.availability().message, 409);
      await setMaster(isEnabled);
      if (isEnabled) {
        const need = await screenControl.need();
        for (const item of screenControl.pendingRequests()) {
          // A paused agent goes on only from its own "Let it continue".
          if (screenControl.isPaused(item.sessionId)) continue;
          await setEnabled(item.sessionId, true);
          // Still missing something: the agent goes on waiting, and resumes once it is given.
          if (need) item.need = need;
          else screenControl.settleRequest(item.sessionId, "enabled");
        }
      } else {
        await screenControl.endUnattendedEverywhere();
        await screenControl.closeAll();
      }
      audit(isEnabled ? "screen-control.master-enable" : "screen-control.master-disable", { profileId: request.profile.id });
      response.set("Cache-Control", "no-store").json({ enabled: isEnabled, ...screenControl.availability() });
    } catch (error) {
      next(error);
    }
  });

  // "All my agents": every agent of the owner that nobody outside can write to, without allowing them one by one.
  router.put("/api/screen-control/all-agents", async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      const isEnabled = request.body?.enabled === true;
      if (isEnabled && !screenControl.availability().available) throw httpError(screenControl.availability().message, 409);
      await setAllAgents(isEnabled);
      if (isEnabled && screenControl.isMasterOn() && !(await screenControl.need())) {
        for (const { sessionId } of screenControl.pendingRequests()) if (screenControl.isEnabled(sessionId) && !screenControl.isPaused(sessionId)) screenControl.settleRequest(sessionId, "enabled");
      }
      if (!isEnabled) await screenControl.closeDisabled();
      audit(isEnabled ? "screen-control.all-agents-enable" : "screen-control.all-agents-disable", { profileId: request.profile.id });
      response.set("Cache-Control", "no-store").json({ allAgents: isEnabled });
    } catch (error) {
      next(error);
    }
  });

  // The mode of an agent that has no choice of its own. It only removes the plan and the Stop countdown: cards stay.
  router.put("/api/screen-control/default-mode", async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      const mode = String(request.body?.mode || "");
      if (!MODES.includes(mode)) throw httpError(`Mode is one of: ${MODES.join(", ")}.`, 400);
      await setDefaultMode(mode);
      await screenControl.endDefaultUnattended();
      screenControl.followDefaultMode();
      audit("screen-control.default-mode", { profileId: request.profile.id, mode });
      response.set("Cache-Control", "no-store").json(defaultView());
    } catch (error) {
      next(error);
    }
  });

  // "Full autonomy (unsafe)" as the default mode: given like the one of a single agent, below, and a payment always asks.
  router.put("/api/screen-control/unattended", async (request, response, next) => {
    try {
      if (!isOwner(request) || !isSignedInPerson(request)) throw httpError("Only the computer owner, signed in to Noyau, turns on full autonomy.", 403);
      const { duration, confirmed: isConfirmed } = request.body || {};
      if (isConfirmed !== true) throw httpError("Confirm what will no longer be asked.", 400);
      await screenControl.allowDefaultUnattended({ duration });
      audit("screen-control.unattended-default", { profileId: request.profile.id, duration: duration || "1h", ...defaultReach() });
      response.set("Cache-Control", "no-store").json(defaultView());
    } catch (error) {
      next(error);
    }
  });
  // "Apply to them too": the agents a mode of their own keeps out of it. One the owner stopped stays stopped, with its mode.
  router.post("/api/screen-control/unattended/join", async (request, response, next) => {
    try {
      if (!isOwner(request) || !isSignedInPerson(request)) throw httpError("Only the computer owner, signed in to Noyau, turns on full autonomy.", 403);
      if (request.body?.confirmed !== true) throw httpError("Confirm what will no longer be asked.", 400);
      const joined = await screenControl.joinDefault(reachable());
      audit("screen-control.unattended-join", { profileId: request.profile.id, agents: joined.length });
      response.set("Cache-Control", "no-store").json(defaultView());
    } catch (error) {
      next(error);
    }
  });
  router.delete("/api/screen-control/unattended", async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      await screenControl.endUnattendedEverywhere();
      audit("screen-control.unattended-end-all", { profileId: request.profile.id });
      response.set("Cache-Control", "no-store").json(defaultView());
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/screen-control/requests/:sessionId/deny", (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      screenControl.settleRequest(request.params.sessionId, "denied");
      onDeclined(request.params.sessionId);
      response.set("Cache-Control", "no-store").json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // The agent found screen control off: asks the owner (a card in Noyau) and waits for the answer.
  router.post("/api/sessions/:id/screen/enable-request", handle("agent", async ({ sessionId }) => {
    const need = await screenControl.need();
    const alreadyAllowed = screenControl.isMasterOn() && screenControl.isEnabled(sessionId) && !screenControl.isPaused(sessionId);
    if (alreadyAllowed && !need) return { id: "", status: "enabled" };
    const wasPending = screenControl.pendingRequests().some((item) => item.sessionId === sessionId);
    const asked = screenControl.requestEnable(sessionId);
    asked.need = need;
    const sent = need ? (screenControl.isNewNeed(need) ? notifySetup(sessionId, need) : null) : (wasPending ? null : notifyEnable(sessionId));
    return { ...asked, ...await unreached(sent) };
  }));
  router.get("/api/sessions/:id/screen/enable-request/:requestId", handle("agent", ({ request, sessionId }) => screenControl.waitForRequest(sessionId, String(request.params.requestId), Number(request.query.waitMs) || undefined)));
  router.delete("/api/sessions/:id/screen/enable-request/:requestId", handle("agent", ({ request, sessionId }) => { screenControl.withdrawRequest(sessionId, String(request.params.requestId)); return { ok: true }; }));

  router.get("/api/sessions/:id/screen", handle(null, async ({ actor, sessionId }) => ({
    ...(await overview(sessionId)),
    ...(actor === "user" ? { history: await screenControl.history(sessionId) } : {}),
  })));

  router.put("/api/sessions/:id/screen/enabled", handle("user", async ({ request, sessionId }) => {
    const isEnabled = request.body?.enabled === true;
    if (isEnabled && !screenControl.availability().available) throw httpError(screenControl.availability().message, 409);
    await setEnabled(sessionId, isEnabled);
    // The person's own switch: on lifts a pause, off wins over it (no card for it any more).
    if (isEnabled) await screenControl.resume(sessionId);
    else {
      await screenControl.pause(sessionId, null);
      screenControl.settleRequest(sessionId, "denied");
      await screenControl.endUnattended(sessionId);
      await screenControl.close(sessionId);
    }
    audit(isEnabled ? "screen-control.enable" : "screen-control.disable", { profileId: request.profile.id, sessionId });
    return overview(sessionId);
  }));

  // Stop: unlike taking the screen back, the agent is paused until the person lets it go on. The setting stays.
  router.post("/api/sessions/:id/screen/stop", handle("user", async ({ request, sessionId }) => {
    await screenControl.stop(sessionId);
    audit("screen-control.stop", { profileId: request.profile.id, sessionId });
    return overview(sessionId);
  }));

  // Closes the Stop's card in the conversation, on every device; the agent stays paused.
  router.post("/api/sessions/:id/screen/hide-notice", handle("user", async ({ sessionId }) => {
    await screenControl.hideNotice(sessionId);
    return overview(sessionId);
  }));

  // "Let it continue": the person's only, never an agent's. An agent an older Stop turned off is turned on by this tap.
  router.post("/api/sessions/:id/screen/resume", handle("user", async ({ request, sessionId }) => {
    if (screenControl.isPaused(sessionId)) {
      if (!screenControl.isEnabled(sessionId)) await setEnabled(sessionId, true);
      const { wasAsking } = await screenControl.resume(sessionId);
      // An agent waiting on its card goes on by itself; one that gave up is told.
      if (!wasAsking) Promise.resolve(tellResumed(sessionId)).catch(() => {});
      audit("screen-control.resume", { profileId: request.profile.id, sessionId });
    }
    return overview(sessionId);
  }));

  // The same switch for every agent of one of the owner's projects; an agent's own setting wins.
  const handleProject = (work) => async (request, response, next) => {
    try {
      if (!isOwner(request)) throw httpError("Screen control is reserved for the computer owner.", 403);
      const project = projects.get(request.params.id);
      if (!project || (project.profileId || primaryProfileId) !== primaryProfileId) throw httpError("Project not found.", 404);
      await work(request, request.params.id);
      response.set("Cache-Control", "no-store").json({ enabled: projects.get(request.params.id)?.screenControl === true, ...screenControl.availability() });
    } catch (error) {
      next(error);
    }
  };
  router.get("/api/projects/:id/screen", handleProject(async () => {}));
  router.put("/api/projects/:id/screen/enabled", handleProject(async (request, projectId) => {
    const isEnabled = request.body?.enabled === true;
    if (isEnabled && !screenControl.availability().available) throw httpError(screenControl.availability().message, 409);
    await setProjectEnabled(projectId, isEnabled);
    if (!isEnabled) await screenControl.closeDisabled();
    audit(isEnabled ? "screen-control.enable" : "screen-control.disable", { profileId: request.profile.id, projectId });
  }));

  // The agent is done with the screen.
  router.delete("/api/sessions/:id/screen", handle("agent", ({ request, sessionId }) => screenControl.release(sessionId, { isKeeping: request.query.keep === "1", why: String(request.query.why || "").trim().slice(0, 200) })));

  router.post("/api/sessions/:id/screen/action", handle(null, async ({ request, actor, sessionId }) => {
    const profileId = store.get(sessionId)?.profileId || primaryProfileId;
    const asked = { sessionId, profileId, actor, action: request.body || {} };
    if (actor === "agent") sendGuard?.assertScreenAction({ ...asked, frontWindow: screenControl.get(sessionId)?.state()?.frontWindow || null });
    const session = actor === "agent" ? await screenControl.acquire(sessionId, { isActing: needsPlan(String(request.body?.type || "")) }) : openSession(sessionId);
    const recheck = actor === "agent" && sendGuard ? async () => {
      const windows = sendGuard.needsWindows(asked) ? await session.shownBrowsers() : undefined;
      sendGuard.assertScreenAction({ ...asked, frontWindow: session.state()?.frontWindow || null, windows });
    } : null;
    await recheck?.();
    const { type, label, ...options } = request.body || {};
    let isByPerson = actor === "user" && isSignedInPerson(request);
    let withheld = null;
    if (isByPerson) {
      // A check that fails refuses.
      try { withheld = screenControl.personClickRefusal(sessionId); } catch { withheld = "later"; }
      isByPerson = !withheld;
    }
    const tellPerson = (error) => {
      const code = error.code === "consent" && withheld ? `consent-${withheld}` : error.code;
      throw actor === "user" && PERSON_REFUSALS[code] ? Object.assign(new Error(PERSON_REFUSALS[code]), { statusCode: 409, publicCode: code }) : error;
    };
    const step = actor === "agent" && type === "click" && label !== undefined ? await session.clickNamed(label, { ...options, recheck }) : await session.act(actor, actor === "agent" ? { ...(request.body || {}), fromShot: true } : request.body || {}, { recheck, isByPerson }).catch(tellPerson);
    return { step, state: session.state() };
  }));

  router.get("/api/sessions/:id/screen/screenshot", handle("agent", async ({ request, response, sessionId }) => {
    if (isCreatingKey(sessionId)) throw httpError(NO_PICTURES, 409);
    const session = await screenControl.acquire(sessionId);
    const region = request.query.width === undefined ? null : Object.fromEntries(REGION_FIELDS.map((name) => [name, Number(request.query[name])]));
    const image = await session.screenshot({ region });
    response.set({ "Content-Type": "image/png", "Cache-Control": "no-store", "X-Image-Width": String(image.widthPx), "X-Image-Height": String(image.heightPx), ...(session.handBack ? { "X-Hand-Back": "1" } : {}) }).send(image.data);
  }));
  // What the person left, which a screenshot only announces: their note can be longer than a header may be. The agent takes it
  // once it has read it, so an answer lost on the way is told again at the next look.
  router.get("/api/sessions/:id/screen/hand-back", handle("agent", ({ sessionId }) => ({ handBack: openSession(sessionId).handBackView(), atMs: openSession(sessionId).handBack?.atMs ?? null })));
  router.delete("/api/sessions/:id/screen/hand-back", handle("agent", ({ request, sessionId }) => {
    const session = openSession(sessionId);
    const isSame = session.handBack?.atMs === Number(request.query.atMs);
    if (isSame) session.takeHandBack();
    return { taken: isSame };
  }));

  router.post("/api/sessions/:id/screen/ask", handle("agent", async ({ request, sessionId }) => {
    const session = await screenControl.acquire(sessionId);
    await session.assertAskable(request.body?.reason);
    const ask = session.requestUser(request.body?.reason);
    return { ...ask, ...await unreached(notifyAsk(sessionId, ask)) };
  }));

  router.get("/api/sessions/:id/screen/ask/:askId", handle("agent", ({ request, sessionId }) => (screenControl.cardsOf(sessionId) || openSession(sessionId)).waitForAsk(askId(request), Number(request.query.waitMs) || undefined)));

  router.delete("/api/sessions/:id/screen/ask/:askId", handle("agent", ({ request, sessionId }) => openSession(sessionId).cancelAsk(askId(request))));

  // One-tap confirmation of an irreversible action (pay, delete, publish, sign-in): the agent asks and waits, the owner answers.
  router.post("/api/sessions/:id/screen/confirm", handle("agent", async ({ request, sessionId }) => {
    const { kind, summary, short, steps } = request.body || {};
    const isPlan = kind === "plan" && steps === undefined;
    const session = isPlan ? null : await screenControl.acquire(sessionId);
    const confirmation = isPlan ? await screenControl.requestPlan(sessionId, summary, short) : steps === undefined ? session.requestConfirm(String(kind || ""), summary, short) : await session.requestTask(String(kind || ""), summary, steps);
    return { ...confirmation, ...(confirmation.isWaived ? {} : await unreached(notifyConfirm(sessionId, confirmation))) };
  }));
  router.get("/api/sessions/:id/screen/confirm/:confirmId", handle("agent", ({ request, sessionId }) => cardsOf(sessionId).confirmations.wait(String(request.params.confirmId), Number(request.query.waitMs) || undefined)));
  router.delete("/api/sessions/:id/screen/confirm/:confirmId", handle("agent", ({ request, sessionId }) => { cardsOf(sessionId).confirmations.cancel(String(request.params.confirmId)); return { ok: true }; }));
  // What the agent did and saw, for the task that asked for it (voice); the screen is released with `done`.
  router.post("/api/sessions/:id/screen/result", handle("agent", ({ request, sessionId }) => ({ recorded: Boolean(onResult(sessionId, String(request.body?.summary || ""), { failed: request.body?.failed === true })) })));
  // The conversation's mode, and the Stop of the action about to run (Supervised).
  router.put("/api/sessions/:id/screen/mode", handle("user", ({ request, sessionId }) => {
    const mode = screenControl.setMode(sessionId, String(request.body?.mode || ""));
    audit("screen-control.mode", { profileId: request.profile.id, sessionId, mode });
    return { mode };
  }));
  // "Full autonomy (unsafe)". The machine key passes for the owner elsewhere, and every script on this computer can read it: here
  // the request has to come from a person signed in to the app, who confirmed what will no longer be asked.
  router.put("/api/sessions/:id/screen/unattended", handle("user", async ({ request, sessionId }) => {
    if (!isSignedInPerson(request)) throw httpError("Only a person signed in to Noyau turns on full autonomy.", 403);
    const { duration, pays, confirmed: isConfirmed } = request.body || {};
    if (isConfirmed !== true) throw httpError("Confirm what will no longer be asked.", 400);
    const grant = await screenControl.allowUnattended(sessionId, { duration, pays });
    audit("screen-control.unattended", { profileId: request.profile.id, sessionId, duration: duration || "1h", pays: grant.pays });
    return overview(sessionId);
  }));
  router.delete("/api/sessions/:id/screen/unattended", handle("user", async ({ request, sessionId }) => {
    screenControl.leaveDefault([sessionId]);
    await screenControl.endUnattended(sessionId);
    audit("screen-control.unattended-end", { profileId: request.profile.id, sessionId });
    return overview(sessionId);
  }));
  // Closes the summary of what was done without asking, on every device.
  router.post("/api/sessions/:id/screen/hide-unasked", handle("user", async ({ sessionId }) => {
    await screenControl.grants.clearDone(sessionId);
    return overview(sessionId);
  }));
  router.get("/api/sessions/:id/screen/mode", handle("user", ({ sessionId }) => ({ mode: screenControl.modeOf(sessionId) })));
  router.post("/api/sessions/:id/screen/stop-action", handle("user", ({ sessionId }) => openSession(sessionId).stopPending()));
  router.post("/api/sessions/:id/screen/confirm/:confirmId/answer", handle("user", ({ request, sessionId }) => {
    const confirmation = cardsOf(sessionId).answerConfirm(String(request.params.confirmId), request.body?.approved === true);
    audit(confirmation.status === "approved" ? "screen-control.approve" : "screen-control.decline", { profileId: request.profile.id, sessionId, kind: confirmation.kind });
    return { status: confirmation.status };
  }));

  router.post("/api/sessions/:id/screen/control", handle("user", ({ request, sessionId }) => {
    if (!screenControl.get(sessionId) && screenControl.cardsOf(sessionId)?.hasLostScreen) throw httpError(ENDED_UNANSWERED, 409);
    const session = openSession(sessionId);
    const isGivenBack = request.body?.controller === "agent" && session.controller === "user" && !session.ask;
    const state = session.setController(request.body?.controller, { note: request.body?.note });
    if (isGivenBack) Promise.resolve(tellAgent(sessionId)).catch(() => {});
    return state;
  }));

  router.get("/api/sessions/:id/screen/frame", handle("user", ({ request, sessionId }) => openSession(sessionId).frame(Number(request.query.maxWidth))));

  router.get("/api/sessions/:id/screen/stream", handle("user", ({ request, response, sessionId }) => {
    const session = openSession(sessionId);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const send = (event, payload) => response.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    const unsubscribe = session.subscribe(send, { maxWidthPx: Number(request.query.maxWidth) || null, hasFrames: request.query.frames !== "0" });
    const beat = setInterval(() => response.write(": ping\n\n"), STREAM_PING_MS);
    request.on("close", () => {
      clearInterval(beat);
      unsubscribe();
    });
  }));

  return router;
}
