// SPDX-License-Identifier: AGPL-3.0-only
// /api/sessions/:id/browser: the mission browser. The agent drives it with its own token; the computer owner watches,
// takes over, annotates and records. Other accounts' agents are refused: the browser runs on this computer's network.
// A Chrome tab the user lent from Noyau for Chrome (lent-tabs.js) takes its place for open, go, read, click, type,
// press, scroll, ask and close; that tab runs in the user's own browser, so the owner rule above does not apply to it.
// The user watches it live and drives it from the pane once the extension streams it (chrome.debugger); the agent
// never gets its frames.
import { unreached } from "../screen-control/unreached.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createRouter } from "./router.js";
import { validSessionId } from "../tmux.js";
import { secretShape } from "../../../packages/shared/access-services.js";
import { ADDRESS_LOST, KEY_AGENT_REPLACES, NO_FIELD, REPLACE_LOCKED, TOTP_REFUSED, isIdentifierName, isPasswordName, isTotpName, siteOfEntry, siteRefusal } from "../mission-browser/fill-site.js";
import { SIGN_IN_WINDOW_MS } from "../google/sign-in-codes.js";
import { DENIED_SITE, deniedSite } from "../screen-control/deny.js";
import { maskError, maskForAgent, plainAddress, rememberCode, setCreatesKey } from "../mission-browser/secret-mask.js";
import { BAD_ENTRY_NAME, credentialEntry, validEntryName } from "../mission-browser/secrets.js";
import { missionBrowserUrl } from "../mission-browser/session.js";
import { httpError } from "../http-error.js";

const STREAM_PING_MS = 25_000;
const ASK_ID = /^ask-[a-z0-9]+-[0-9a-f]{6}$/;
const NO_PROJECT = "This agent is not attached to any project: each project has its own Vault.";
const UPLOADABLE = /\.(png|jpe?g|webp|gif)$/i;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const SECRET_FIELD = /^[A-Za-z][\w.:/-]{0,63}$/;

export const NO_PICTURES = "Pictures of the page are off for an agent that creates a key: use read, and ask the founder for what it does not show.";
// fillRefusal(sessionId, { entry, secret, url }): why the agent of a key may not type that vault value on this page, or null. Any
// other agent is held to the address of the entry (mission-browser/fill-site.js).
// isCreatingKey(sessionId): this agent was started by "Create it for me" (access-setup.js), whether it is done or not.
// vault and vaultProject are optional: without them "Save to vault" answers 503.
// askForAddress({ profileId, projectId }, { id, service }): asks the owner once for the address a vault entry lacks; true when asked.
// signInCodes.find(): the code a site e-mailed (google/sign-in-codes.js); isUnattended(sessionId): "Full autonomy" is on for it.
// notifyAsk(sessionId, ask) pushes "Your turn in the browser" to the owner's devices.
// prefersExtension(sessionId, url): this page is read line by line, which only Noyau for Chrome does, even when computer control is on.
// claimPress: what the agent of an answer under our own post may click, type and press (comments/claim-press.js).
// tellAgent(sessionId, url): the user handed the mission browser back after taking it over without an ask.
export function missionBrowserRoutes({ missionBrowsers, lentTabs = null, computerBrowser = null, sendGuard = null, prefersExtension = () => false, claimPress = { act: (_sessionId, action, perform) => perform(action) }, primaryProfileId, profileUploadDir, sessionVisible, store, vault = null, vaultProject = () => null, isCreatingKey = () => false, fillRefusal = () => null, askForAddress = async () => false, signInCodes = null, isUnattended = () => false, notifyAsk = async () => {}, notifyConfirm = async () => {}, tellAgent = () => {} }) {
  const router = createRouter();
  // The computer tab (the founder's Chrome through the screen) answers like a lent tab: one set of routes for both.
  const lentOf = (sessionId) => computerBrowser?.get(sessionId) || lentTabs?.get(sessionId) || null;
  const browserKindOf = (sessionId) => (computerBrowser?.get(sessionId) ? "computer" : lentTabs?.get(sessionId) ? "lent" : missionBrowsers.get(sessionId) ? "server" : "unknown");
  // Tabs opened through the extension while the agent's own way is the screen: for that work and its pages, nothing wider.
  const workTabs = new WeakSet();
  // When an agent last had a login typed, by agent and entry: the code of a sign-in comes after it.
  const signIns = new Map();
  const signInKey = (sessionId, entryId) => `${sessionId}\n${entryId}`;
  const workTabOf = (sessionId) => { const tab = lentTabs?.get(sessionId); return tab && workTabs.has(tab) ? tab : null; };
  const WORK_TAB_ONLY = "This tab only serves the answers under our own posts. For another page, use: noyau-browser open <url>";
  const assertNotWorkTab = (actor, sessionId) => { if (actor === "agent" && workTabOf(sessionId)) throw httpError(WORK_TAB_ONLY, 409); };
  const assertWorkPlace = (sessionId, url) => { if (!prefersExtension(sessionId, url)) throw httpError(WORK_TAB_ONLY, 409); };
  const profileOf = (sessionId) => store.get(sessionId)?.profileId || primaryProfileId;
  // Read in the page itself: an address remembered from the last step says nothing of a link followed since.
  const addressOf = async (sessionId) => {
    const page = lentOf(sessionId) || missionBrowsers.get(sessionId);
    try { return page?.addressNow ? await page.addressNow() : ""; } catch (error) { if (error.code === "no-address") return ""; throw error; }
  };
  const assertAction = async ({ sessionId, actor, action, browserKind }) => {
    const who = { sessionId, profileId: profileOf(sessionId), actor };
    const pageUrl = sendGuard?.needsAddress?.(who) ? await addressOf(sessionId) : "";
    return sendGuard?.assertBrowserAction({ ...who, action, browserKind, pageUrl });
  };
  const notInLentTab = (sessionId) => {
    if (lentOf(sessionId)) throw httpError("Not available in a tab lent from Chrome: use read, click, type, press and scroll.", 409);
  };

  function actorOf(request) {
    const id = request.params.id;
    const entry = validSessionId(id) ? store.get(id) : null;
    if (!entry) throw httpError("Agent not found.", 404);
    // A tab in the user's own Chrome (lent, or asked for now): the computer-owner rule below is for the server's Chromium.
    const asksForChrome = request.method === "POST" && request.path.endsWith("/browser/open") && request.body?.browser === "chrome";
    if (lentOf(id) || asksForChrome) {
      if (request.agentSessionId) {
        if (request.agentSessionId !== id) throw httpError("An agent can only drive its own browser.", 403);
        return "agent";
      }
      if (request.apiTokenId || !sessionVisible(request.profile?.id, id)) throw httpError("Agent not found.", 404);
      return "user";
    }
    if ((entry.profileId || primaryProfileId) !== primaryProfileId) throw httpError("The mission browser is reserved for the computer owner's agents.", 403);
    if (request.agentSessionId) {
      if (request.agentSessionId !== id) throw httpError("An agent can only drive its own browser.", 403);
      return "agent";
    }
    if (request.apiTokenId || request.profile?.id !== primaryProfileId || !sessionVisible(request.profile.id, id)) throw httpError("The mission browser is reserved for the computer owner.", 403);
    return "user";
  }

  function openSession(request) {
    const session = missionBrowsers.get(request.params.id);
    if (!session) throw httpError("The mission browser is not open.", 404);
    return session;
  }

  const handle = (work) => async (request, response, next) => {
    let actor = null;
    try {
      actor = actorOf(request);
      if (actor === "agent") setCreatesKey(request.params.id, isCreatingKey(request.params.id));
      const result = await work({ request, response, actor, sessionId: request.params.id });
      if (result !== undefined && !response.headersSent) response.set("Cache-Control", "no-store").json(actor === "agent" ? maskForAgent(request.params.id, result) : result);
    } catch (error) {
      next(actor === "agent" ? maskError(request.params.id, error) : error);
    }
  };

  async function saveAnnotationImage(sessionId, buffer) {
    const dir = profileUploadDir(store.get(sessionId)?.profileId || primaryProfileId);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const filename = `${sessionId}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}.png`;
    const target = path.join(dir, filename);
    await fs.writeFile(target, buffer, { mode: 0o600 });
    return target;
  }

  // Whether the user can continue in their own Chrome (a paired extension listens), and a hand-over under way.
  // online: listening now; paired: a hand-over can be sent (a sleeping worker picks it up within a minute).
  const chromeOf = (request, sessionId) => ({ online: Boolean(lentTabs?.extensionOnline(request.profile?.id)), paired: Boolean(lentTabs?.extensionReachable(request.profile?.id)), handover: Boolean(lentTabs?.handoverOf(sessionId)) });

  router.get("/api/sessions/:id/browser", handle(async ({ request, sessionId }) => {
    const lent = lentOf(sessionId);
    if (lent) return { open: true, lent: true, state: lent.state(), recordings: [] };
    const session = missionBrowsers.get(sessionId);
    return { open: Boolean(session), state: session?.state() || null, recordings: await missionBrowsers.listRecordings(sessionId), chrome: chromeOf(request, sessionId) };
  }));

  // ---------- hand-over: the page opened in the user's own Chrome, watched and driven from here by the user only ----------

  const handoverHandle = (work) => async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!lentTabs || !validSessionId(id) || !store.get(id)) throw httpError("Agent not found.", 404);
      if (request.agentSessionId || request.apiTokenId) throw httpError("Only the user drives their own Chrome.", 403);
      if (!sessionVisible(request.profile?.id, id)) throw httpError("Agent not found.", 404);
      const result = await work({ request, response, sessionId: id, tab: lentTabs.handoverOf(id) });
      if (result !== undefined && !response.headersSent) response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      next(error);
    }
  };
  const openHandover = (tab) => {
    if (!tab) throw httpError("The page is not open in your Chrome.", 404);
    return tab;
  };

  // The ask the agent is waiting on, answered once the user is done in their Chrome.
  function settleFromChrome(sessionId, note) {
    const session = missionBrowsers.get(sessionId);
    if (!session?.ask) return null;
    const outcome = session.settleAsk("done", { note: String(note || "").trim().slice(0, 2000), inUserChrome: true });
    session.setController("agent");
    return outcome;
  }

  router.post("/api/sessions/:id/browser/handover", handoverHandle(({ request, sessionId }) => {
    const session = missionBrowsers.get(sessionId);
    const url = request.body?.url || session?.page?.url() || lentOf(sessionId)?.url || "";
    const target = missionBrowserUrl(url, lentTabs.blockedPorts);
    if (!target) throw httpError("Only http(s) addresses are allowed, and never Noyau itself.", 400);
    const tab = lentTabs.handover({ sessionId, profileId: request.profile.id, url: target.toString(), agentName: store.get(sessionId)?.name || "", ask: session?.ask || lentOf(sessionId)?.ask || null, askOf: session?.ask ? () => missionBrowsers.get(sessionId)?.ask || null : null });
    return { open: true, state: tab.state() };
  }));

  router.get("/api/sessions/:id/browser/handover", handoverHandle(({ tab }) => ({ open: Boolean(tab), state: tab?.state() || null, recordings: [] })));

  router.get("/api/sessions/:id/browser/handover/frame", handoverHandle(({ tab }) => {
    const frame = openHandover(tab).lastFrame;
    if (!frame) throw httpError("The page has no image yet.", 404);
    return frame;
  }));

  router.post("/api/sessions/:id/browser/handover/action", handoverHandle(async ({ request, tab }) => {
    const open = openHandover(tab);
    const step = await open.input(request.body || {});
    return { step, state: open.state() };
  }));

  // Handing back ends the hand-over (the tab stays in the user's Chrome) and answers the agent's ask.
  router.post("/api/sessions/:id/browser/handover/control", handoverHandle(({ request, sessionId, tab }) => {
    const open = openHandover(tab);
    if (request.body?.controller !== "agent") return open.state();
    lentTabs.endHandover(sessionId, "done");
    settleFromChrome(sessionId, request.body?.note);
    return { ...open.state(), ended: true };
  }));

  router.post("/api/sessions/:id/browser/handover/focus", handoverHandle(({ tab }) => {
    openHandover(tab).signal({ type: "focus" });
    return { focused: true };
  }));

  router.delete("/api/sessions/:id/browser/handover", handoverHandle(({ sessionId }) => ({ closed: lentTabs.endHandover(sessionId, "user") })));

  router.get("/api/sessions/:id/browser/handover/stream", handoverHandle(({ request, response, tab }) => {
    const open = openHandover(tab);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const send = (event, payload) => response.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    const unsubscribe = open.subscribe(send, { maxWidthPx: Number(request.query.maxWidth) || null });
    const beat = setInterval(() => response.write(": ping\n\n"), STREAM_PING_MS);
    request.on("close", () => {
      clearInterval(beat);
      unsubscribe();
    });
  }));

  router.post("/api/sessions/:id/browser/open", handle(async ({ request, actor, sessionId }) => {
    sendGuard?.assertBrowserOpen({ sessionId, profileId: profileOf(sessionId), actor, url: request.body?.url });
    // The one routing point: the founder's Chrome through computer control when it is on, else the paths below.
    const isWork = actor === "agent" && request.body?.browser !== "isolated" && Boolean(computerBrowser?.usable?.(sessionId)) && prefersExtension(sessionId, request.body?.url);
    if (isWork) computerBrowser.stop(sessionId);
    else if (actor === "agent" && workTabOf(sessionId)) lentTabs.stop(sessionId, "agent");
    const routed = actor === "agent" && !isWork ? await computerBrowser?.route({ sessionId, profileId: store.get(sessionId)?.profileId || primaryProfileId, body: request.body }) : null;
    if (routed) {
      await missionBrowsers.close(sessionId);
      if (lentTabs?.get(sessionId)) lentTabs.stop(sessionId, "agent");
      return routed;
    }
    const lent = lentOf(sessionId);
    if (lent) {
      if (isWork) workTabs.add(lent);
      if (request.body?.url) await lent.act(actor, { type: "navigate", url: request.body.url }, { blockedPorts: lentTabs.blockedPorts });
      return lent.state();
    }
    // browser "chrome": the user's own Chrome through Noyau for Chrome; refused (409) when none is paired, never Chromium instead.
    if (isWork || request.body?.browser === "chrome") {
      if (!lentTabs) throw httpError("Chrome is not available on this server.", 409);
      const target = missionBrowserUrl(request.body?.url || "https://www.google.com/", lentTabs.blockedPorts);
      if (!target) throw httpError("Only http(s) addresses are allowed, and never Noyau itself.", 400);
      await missionBrowsers.close(sessionId);
      const entry = store.get(sessionId);
      const tab = lentTabs.request({ sessionId, profileId: entry?.profileId || primaryProfileId, url: target.toString(), agentName: entry?.name || "" });
      if (isWork) workTabs.add(tab);
      return { ...tab.state(), chrome: true };
    }
    const session = await missionBrowsers.open(sessionId, { viewport: request.body?.viewport });
    if (request.body?.url) await session.act(actor, { type: "navigate", url: request.body.url });
    return session.state();
  }));

  // "Show in Chrome": the extension brings the lent tab to the front of the user's Chrome.
  router.post("/api/sessions/:id/browser/focus", handle(({ actor, sessionId }) => {
    userOnly(actor, "Only the user brings the tab to the front.");
    const lent = lentOf(sessionId);
    if (!lent) throw httpError("This agent's browser is not in your Chrome.", 409);
    lent.signal({ type: "focus" });
    return { focused: true };
  }));

  // The founder allows the site the agent waits for in their Chrome, from Noyau: they may be far from that Chrome.
  router.post("/api/sessions/:id/browser/allow", handle(({ request, actor, sessionId }) => {
    userOnly(actor, "Only the user allows a site.");
    const lent = lentOf(sessionId);
    if (!lent) throw httpError("This agent's browser is not in your Chrome.", 409);
    return lent.allowSite(request.body?.site);
  }));

  router.delete("/api/sessions/:id/browser", handle(async ({ sessionId }) => {
    // Closing hands a lent tab back to the user; the tab itself stays open in their browser.
    if (computerBrowser?.get(sessionId)) return { closed: computerBrowser.stop(sessionId), lent: true };
    if (lentOf(sessionId)) return { closed: lentTabs.stop(sessionId, "agent"), lent: true };
    const closed = await missionBrowsers.close(sessionId);
    if (closed) await sendGuard?.releaseUnclosedForSession?.(sessionId);
    lentTabs?.refreshHandoverAsk(sessionId);
    return { closed };
  }));

  router.post("/api/sessions/:id/browser/action", handle((context) => {
    const { request, actor, sessionId } = context;
    const asked = request.body || {};
    return actor === "agent" ? claimPress.act(sessionId, asked, (action, checks) => perform(context, action, checks)) : perform(context, asked);
  }));

  // recheck(): the last look before the press that publishes an answer; says: that step in words, for the person who may stop it.
  async function perform({ request, actor, sessionId }, action, { recheck = null, says = "" } = {}) {
    const workTab = actor === "agent" ? workTabOf(sessionId) : null;
    if (workTab) assertWorkPlace(sessionId, action.type === "navigate" ? action.url : await workTab.addressNow());
    const browserKind = browserKindOf(sessionId);
    const lockedGuard = await assertAction({ sessionId, actor, action, browserKind });
    if (lockedGuard) await sendGuard.persistLock(lockedGuard);
    const lent = lentOf(sessionId);
    if (recheck && browserKind !== "computer") await recheck();
    if (lent) {
      const step = actor === "agent" ? await lent.act(actor, action, { blockedPorts: lentTabs.blockedPorts, recheck, says }) : await lent.input(action);
      return { step, state: lent.state() };
    }
    const session = openSession(request);
    const step = await session.act(actor, action);
    return { step, state: session.state() };
  }

  // Only an image inside the agent's own working folder: the page never receives other files of this computer.
  router.post("/api/sessions/:id/browser/upload", handle(async ({ request, actor, sessionId }) => {
    assertNotWorkTab(actor, sessionId);
    await assertAction({ sessionId, actor, action: { type: "upload" }, browserKind: browserKindOf(sessionId) });
    agentOnly(actor, "Pick the file in the page yourself.");
    const root = store.get(sessionId)?.cwd;
    const file = String(request.body?.file || "");
    if (!root || !file) throw httpError("Give an image file in the agent's working folder.", 400);
    const target = await fs.realpath(path.resolve(root, file)).catch(() => null);
    const base = await fs.realpath(root).catch(() => path.resolve(root));
    if (!target || (target !== base && !target.startsWith(base + path.sep))) throw httpError("Only files inside the agent's working folder can be uploaded.", 400);
    if (!UPLOADABLE.test(target)) throw httpError("Only PNG, JPG, WebP or GIF images can be uploaded.", 400);
    const stat = await fs.stat(target);
    if (!stat.isFile() || stat.size > MAX_UPLOAD_BYTES) throw httpError("The image must be a file under 15 MB.", 400);
    const lent = lentOf(sessionId);
    if (lent) {
      const step = await lent.upload(actor, { selector: request.body?.selector, name: path.basename(target), bytes: await fs.readFile(target) });
      return { step, state: lent.state() };
    }
    const session = openSession(request);
    const step = await session.upload(actor, { selector: request.body?.selector, file: target });
    return { step, state: session.state() };
  }));

  router.get("/api/sessions/:id/browser/read", handle(async ({ request, actor, sessionId }) => {
    const page = await (lentOf(sessionId) || openSession(request)).read();
    if (actor === "agent" && workTabOf(sessionId)) assertWorkPlace(sessionId, page.url);
    return page;
  }));

  // A picture could show the key this agent is creating: read masks keys, an image cannot.
  const noPictures = (sessionId) => { if (isCreatingKey(sessionId)) throw httpError(NO_PICTURES, 409); };

  router.get("/api/sessions/:id/browser/screenshot", handle(async ({ request, response, actor, sessionId }) => {
    if (actor === "agent") noPictures(sessionId);
    const computer = computerBrowser?.get(sessionId);
    if (computer) {
      agentOnly(actor, "Watch the screen from its own panel.");
      return response.set({ "Content-Type": "image/png", "Cache-Control": "no-store" }).send(await computer.screenshotPng());
    }
    notInLentTab(sessionId);
    const image = await openSession(request).screenshot();
    response.set({ "Content-Type": "image/png", "Cache-Control": "no-store" }).send(image);
  }));

  // The page as it is now, for a viewer whose live stream has not delivered a frame (still page, slow relay).
  router.get("/api/sessions/:id/browser/frame", handle(async ({ request, actor, sessionId }) => {
    if (actor === "agent") noPictures(sessionId);
    const lent = lentOf(sessionId);
    if (lent) {
      userOnly(actor, "Only the user watches a tab lent from Chrome.");
      if (!lent.lastFrame) throw httpError("The page has no image yet.", 404);
      return lent.lastFrame;
    }
    const frame = await openSession(request).snapshot({ maxWidthPx: Number(request.query.maxWidth) || null });
    if (!frame) throw httpError("The page has no image yet.", 404);
    return frame;
  }));

  router.post("/api/sessions/:id/browser/control", handle(({ request, actor, sessionId }) => {
    if (actor !== "user") throw httpError("Only the user can take over or hand back the browser.", 403);
    const lent = lentOf(sessionId);
    if (lent) {
      // The Chrome extension tells its own agent; nobody else tells the one on the computer's screen.
      const isGivenBack = lent.computer && request.body?.controller === "agent" && lent.controller === "user" && !lent.ask;
      const state = lent.setController(request.body?.controller, { note: request.body?.note, notify: true });
      if (isGivenBack) Promise.resolve(tellAgent(sessionId)).catch(() => {});
      return state;
    }
    const session = openSession(request);
    const handedBack = request.body?.controller === "agent" && session.controller === "user" && !session.ask;
    const state = session.setController(request.body?.controller, { note: request.body?.note });
    if (handedBack) Promise.resolve(tellAgent(sessionId, state.url)).catch(() => {});
    return state;
  }));

  // The vault of the agent's project, when the computer owner owns that project.
  function vaultScopeOf(request, sessionId) {
    const projectId = store.get(sessionId)?.projectId;
    const scope = projectId ? vaultProject(projectId, primaryProfileId) : null;
    if (!scope) throw httpError(NO_PROJECT, 400);
    return scope;
  }

  const agentOnly = (actor, message) => { if (actor !== "agent") throw httpError(message, 403); };
  const userOnly = (actor, message) => { if (actor !== "user") throw httpError(message, 403); };
  const askId = (request) => {
    const id = String(request.params.askId || "");
    if (!ASK_ID.test(id)) throw httpError("No such question is waiting.", 404);
    return id;
  };

  // The browser the agent works in: its lent Chrome tab, else its mission browser.
  const browserOf = (request) => lentOf(request.params.id) || openSession(request);

  router.post("/api/sessions/:id/browser/ask", handle(async ({ request, actor, sessionId }) => {
    agentOnly(actor, "Only the agent asks the user to act.");
    const session = browserOf(request);
    await session.refreshBotCheck?.();
    await session.assertAskable?.(request.body?.reason);
    const ask = session.requestUser(request.body?.reason);
    lentTabs?.refreshHandoverAsk(sessionId);
    Promise.resolve(notifyAsk(sessionId, ask)).catch(() => {});
    return ask;
  }));

  // Approval cards exist on the real screen only (sign-in, payment, deletion, public post).
  const computerOf = (sessionId) => {
    const tab = computerBrowser?.get(sessionId);
    if (!tab) throw httpError("Approval cards need Computer control, which is not driving this browser: use ask to let the founder do it.", 409);
    return tab;
  };
  router.post("/api/sessions/:id/browser/confirm", handle(async ({ request, actor, sessionId }) => {
    agentOnly(actor, "Only the agent asks for an approval.");
    const confirmation = await computerOf(sessionId).requestConfirm(String(request.body?.kind || ""), request.body?.summary, request.body?.short);
    return { ...confirmation, ...(confirmation.isWaived ? {} : await unreached(notifyConfirm(sessionId, confirmation))) };
  }));
  router.get("/api/sessions/:id/browser/confirm/:confirmId", handle(({ request, actor, sessionId }) => { agentOnly(actor, "Only the agent waits for an approval."); return computerOf(sessionId).waitForConfirm(String(request.params.confirmId), Number(request.query.waitMs) || undefined); }));
  router.delete("/api/sessions/:id/browser/confirm/:confirmId", handle(({ request, actor, sessionId }) => { agentOnly(actor, "Only the agent withdraws an approval."); return computerOf(sessionId).cancelConfirm(String(request.params.confirmId)); }));

  router.get("/api/sessions/:id/browser/ask/:askId", handle(({ request }) => browserOf(request).waitForAsk(askId(request), Number(request.query.waitMs) || undefined)));

  router.delete("/api/sessions/:id/browser/ask/:askId", handle(({ request, actor, sessionId }) => {
    agentOnly(actor, "The user answers by handing the browser back.");
    const outcome = browserOf(request).cancelAsk(askId(request));
    lentTabs?.refreshHandoverAsk(sessionId);
    return outcome;
  }));

  // generate: a new password, saved to the vault then typed; otherwise the vault value is typed.
  router.post("/api/sessions/:id/browser/fill-secret", handle(async ({ request, actor, sessionId }) => {
    assertNotWorkTab(actor, sessionId);
    await assertAction({ sessionId, actor, action: { type: "fill-secret" }, browserKind: browserKindOf(sessionId) });
    const body = request.body || {};
    const session = browserOf(request);
    if (body.generate === false) {
      if (!vault) throw httpError("The vault is not available on this server.", 503);
      const scope = vaultScopeOf(request, sessionId);
      const secret = body.secret || "password";
      const agent = store.get(sessionId)?.name || sessionId;
      if (actor !== "agent") return session.fillFromVault(actor, { entry: body.name, secret, selector: body.selector }, (ref, consume) => vault.useValue(scope, { ...ref, agent, purpose: "browser-fill" }, consume));
      if (isTotpName(secret)) throw httpError(TOTP_REFUSED, 403);
      // The agent picks the field: its password never goes in a text box, where the page could show or publish it.
      const isPasswordOnly = !isIdentifierName(secret);
      const isForKey = isCreatingKey(sessionId);
      // On the real screen the focus is seen, and a password goes in a password field only; elsewhere the field is named.
      const selector = String(body.selector || "").trim() || (isPasswordName(secret) && !isForKey && browserKindOf(sessionId) !== "computer" ? "input[type='password']" : "");
      if (!selector && (isForKey || !isPasswordName(secret))) throw httpError(NO_FIELD, 400);
      let used = null;
      let isAsked = false;
      const refusalOn = (url) => (isForKey ? (deniedSite(url) ? DENIED_SITE : fillRefusal(sessionId, { entry: body.name, secret, url })) : siteRefusal(used, url, { isAsked }));
      const assertPlace = (url) => {
        if (!url) throw httpError(ADDRESS_LOST, 409);
        const refusal = refusalOn(url);
        if (!refusal) return new URL(url).hostname;
        throw httpError(refusal, 403);
      };
      // The logins of a key's agent are known by name: refused before the vault is opened.
      let host = isForKey ? assertPlace(await session.addressNow()) : "";
      const assertUsable = async (entry) => {
        used = entry;
        const url = await session.addressNow();
        if (!isForKey && !siteOfEntry(entry.url) && !deniedSite(url)) isAsked = await Promise.resolve(askForAddress(store.get(sessionId) || {}, entry)).catch(() => false);
        host = assertPlace(url);
        return host;
      };
      const site = { assertPlace, note: () => `${used?.service || body.name} · ${host}` };
      const startedAtMs = Date.now();
      const filled = await session.fillFromVault(actor, { entry: body.name, secret, selector: selector || undefined, isPasswordOnly, site }, (ref, consume) => vault.useValue(scope, { ...ref, agent, purpose: "browser-fill", assertUsable }, consume));
      if (used) signIns.set(signInKey(sessionId, used.id), startedAtMs);
      return filled;
    }
    // Saved to the project vault before it is typed (sealed until the next unlock when locked); the draft is only a fallback.
    const scope = vault && store.get(sessionId)?.projectId ? vaultScopeOf(request, sessionId) : null;
    const agent = store.get(sessionId)?.name || sessionId;
    // A new password for an account that exists is typed on its own site only, like the one it replaces.
    let replaced = null;
    const assertPlace = (url) => {
      const refusal = url ? siteRefusal(replaced, url) : ADDRESS_LOST;
      if (refusal) throw httpError(refusal, url ? 403 : 409);
      return new URL(url).hostname;
    };
    const assertUsable = async (entry) => {
      if (isCreatingKey(sessionId)) throw httpError(KEY_AGENT_REPLACES, 403);
      replaced = entry;
      assertPlace(await session.addressNow());
    };
    const isReplacing = actor === "agent" && scope && await vault.assertReplaceable(scope, { service: body.name, name: "password" }, { assertUsable, lockedMessage: REPLACE_LOCKED });
    const save = scope ? (credential) => vault.deposit(scope, credentialEntry(credential), { agent, via: "browser-generated" }) : null;
    return session.fillSecret(actor, { name: body.name, username: body.username, email: body.email, url: body.url, notes: body.notes, generate: true, selector: body.selector, length: body.length, ...(isReplacing ? { assertPlace } : {}) }, save);
  }));

  // The code a site has just e-mailed for a sign-in this agent started: typed by the server, never shown to the agent.
  router.post("/api/sessions/:id/browser/fill-code", handle(async ({ request, actor, sessionId }) => {
    agentOnly(actor, "Only an agent has a code typed for it.");
    assertNotWorkTab(actor, sessionId);
    await assertAction({ sessionId, actor, action: { type: "fill-secret" }, browserKind: browserKindOf(sessionId) });
    if (isCreatingKey(sessionId) || !isUnattended(sessionId)) throw httpError("A code is typed for an agent under Full autonomy only: hand over with ask.", 403);
    const body = request.body || {};
    const selector = String(body.selector || "").trim();
    if (!selector) throw httpError(NO_FIELD, 400);
    if (!vault || !signInCodes) throw httpError("The vault is not available on this server.", 503);
    const session = browserOf(request);
    const scope = vaultScopeOf(request, sessionId);
    const { name, profileId, projectId } = store.get(sessionId) || {};
    let login = null;
    const assertPlace = (url) => {
      const refusal = url ? siteRefusal(login, url) : ADDRESS_LOST;
      if (refusal) throw httpError(refusal, url ? 403 : 409);
      return new URL(url).hostname;
    };
    let host = "";
    const useCode = async (ref, consume) => ({ ...await vault.useLogin(scope, { entry: ref.entry, agent: name || sessionId, purpose: "browser-code" }, async (entry) => {
      login = entry;
      host = assertPlace(await session.addressNow());
      const key = signInKey(sessionId, entry.id);
      const sinceMs = signIns.get(key);
      if (!sinceMs || Date.now() - sinceMs > SIGN_IN_WINDOW_MS) throw httpError("Start the sign-in first: have the login of this entry typed with fill-secret, then ask the site for its code.", 409);
      // Taken before the search, so that two requests at once type one code; given back when nothing was typed.
      signIns.delete(key);
      try {
        const code = await signInCodes.find({ profileId: profileId || primaryProfileId, projectId, entry, sinceMs });
        rememberCode(sessionId, code);
        await consume(code);
      } catch (error) {
        if (!signIns.has(key)) signIns.set(key, sinceMs);
        throw error;
      }
      return host;
    }), secret: "e-mail code" });
    return session.fillFromVault(actor, { entry: body.name, secret: "e-mail code", selector, isCode: true, site: { assertPlace, note: () => `${login?.service || body.name} · ${host}` } }, useCode);
  }));

  // secret: the name the value takes in the entry (YOUTUBE_CLIENT_SECRET); the value goes from the page to the vault only.
  router.post("/api/sessions/:id/browser/save-secret", handle(({ request, actor, sessionId }) => {
    agentOnly(actor, "Only an agent saves a value from the page; you can add it in the vault yourself.");
    assertNotWorkTab(actor, sessionId);
    const body = request.body || {};
    if (!validEntryName(body.name)) throw httpError(BAD_ENTRY_NAME, 400);
    if (!SECRET_FIELD.test(String(body.secret || ""))) throw httpError("Give the secret's name: --secret YOUTUBE_CLIENT_SECRET (letters, digits, _ . - : /).", 400);
    if (!vault) throw httpError("The vault is not available on this server.", 503);
    const session = browserOf(request);
    const scope = vaultScopeOf(request, sessionId);
    const agent = store.get(sessionId)?.name || sessionId;
    return session.captureSecret(actor, { name: body.name, secret: body.secret, selector: String(body.selector || "").trim() || null, shape: secretShape(body.secret) }, (value) => vault.deposit(scope, { service: body.name, url: plainAddress(lentOf(sessionId)?.url || session.page?.url?.()), values: { [body.secret]: value } }, { agent, via: "browser-captured" }));
  }));

  router.get("/api/sessions/:id/browser/vault-draft/password", handle(({ request, actor }) => {
    userOnly(actor, "Only the user sees a generated password.");
    return browserOf(request).draftPassword();
  }));

  router.delete("/api/sessions/:id/browser/vault-draft", handle(({ request, actor }) => {
    userOnly(actor, "Only the user discards a vault entry.");
    return browserOf(request).discardDraft();
  }));

  // The value is the generated one kept by the session unless the user typed another; it goes straight to the vault.
  router.post("/api/sessions/:id/browser/vault", handle(async ({ request, actor, sessionId }) => {
    userOnly(actor, "Only the user saves to the vault.");
    if (request.apiTokenId) throw httpError("The vault is not reachable with an API token.", 403);
    if (!vault) throw httpError("The vault is not available on this server.", 503);
    const session = browserOf(request);
    const scope = vaultScopeOf(request, sessionId);
    const body = request.body || {};
    const password = body.password || (body.useGenerated !== false ? session.draftValue : null);
    const input = credentialEntry({ ...body, password });
    if (!input.service) throw httpError("Give the vault entry a name.");
    if (!Object.keys(input.values).length) throw httpError("Nothing to save: type or generate a password, or add a code.");
    const token = request.headers["x-noyau-vault"];
    const existing = (await vault.entries(scope, token)).find((entry) => entry.service.toLowerCase() === input.service.toLowerCase());
    await vault.save(scope, token, { ...input, id: existing?.id });
    return session.noteVaultSave({ entry: input.service, secrets: Object.keys(input.values) });
  }));

  router.post("/api/sessions/:id/browser/viewport", handle(({ request, sessionId }) => { notInLentTab(sessionId); return openSession(request).setViewport(request.body?.viewport); }));

  router.post("/api/sessions/:id/browser/annotations", handle(async ({ request, actor, sessionId }) => {
    notInLentTab(sessionId);
    if (actor !== "user") throw httpError("Annotations come from the user.", 403);
    // Its picture is a file the agent opens.
    noPictures(sessionId);
    const annotation = await openSession(request).annotate({ ...request.body, saveImage: (buffer) => saveAnnotationImage(sessionId, buffer) });
    return { ...annotation, imageUrl: annotation.imagePath ? `/api/uploads/files/${encodeURIComponent(path.basename(annotation.imagePath))}` : null };
  }));

  router.get("/api/sessions/:id/browser/annotations", handle(({ sessionId }) => ({ annotations: missionBrowsers.get(sessionId)?.annotations || [] })));

  router.post("/api/sessions/:id/browser/recordings", handle(({ request, sessionId }) => { noPictures(sessionId); notInLentTab(sessionId); return openSession(request).startRecording({ title: request.body?.title }); }));

  router.post("/api/sessions/:id/browser/recordings/stop", handle(({ sessionId }) => missionBrowsers.stopRecording(sessionId)));

  router.get("/api/sessions/:id/browser/recordings", handle(async ({ sessionId }) => ({ recordings: await missionBrowsers.listRecordings(sessionId) })));

  router.get("/api/sessions/:id/browser/recordings/:recordingId", handle(async ({ request, sessionId }) => {
    const recording = await missionBrowsers.readRecording(sessionId, request.params.recordingId);
    if (!recording) throw httpError("Recording not found.", 404);
    return recording;
  }));

  router.get("/api/sessions/:id/browser/recordings/:recordingId/video", handle(async ({ request, response, sessionId }) => {
    const filePath = await missionBrowsers.recordingFile(sessionId, request.params.recordingId, "video");
    if (!filePath) throw httpError("Video not found.", 404);
    response.set({ "Content-Type": "video/webm", "Cache-Control": "private, max-age=3600" }).sendFile(filePath);
  }));

  router.get("/api/sessions/:id/browser/recordings/:recordingId/frames/:index", handle(async ({ request, response, sessionId }) => {
    const filePath = await missionBrowsers.recordingFile(sessionId, request.params.recordingId, "frame", Number(request.params.index));
    if (!filePath) throw httpError("Frame not found.", 404);
    response.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" }).sendFile(filePath);
  }));

  // Live view: frames and state as server-sent events, so a phone watches without a WebSocket.
  // maxWidth: the widest frame the watching screen can use (physical pixels).
  router.get("/api/sessions/:id/browser/stream", handle(({ request, response, actor, sessionId }) => {
    if (actor === "agent") noPictures(sessionId);
    if (lentOf(sessionId)) userOnly(actor, "Only the user watches a tab lent from Chrome.");
    const session = browserOf(request);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const send = (event, payload) => response.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    const unsubscribe = session.subscribe(send, { maxWidthPx: Number(request.query.maxWidth) || null });
    const beat = setInterval(() => response.write(": ping\n\n"), STREAM_PING_MS);
    request.on("close", () => {
      clearInterval(beat);
      unsubscribe();
    });
  }));

  return router;
}
