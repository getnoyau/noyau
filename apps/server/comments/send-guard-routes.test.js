// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { CommentService } from "./comment-service.js";
import { CommentSendGuard } from "./send-guard.js";
import { agentCommentRoutes, commentRoutes } from "../routes/comments.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { readNonEditableText } from "../mission-browser/page-scripts.js";

const PRIMARY_PROFILE = "profile-a";
const OTHER_PROFILE = "profile-b";
const CARD_TEXT = "Splitting the build cache per branch cut our CI queue time in half.";
const POST_URL = "https://www.instagram.com/reel/Cx-900/";

// Boots a real Express server mounting commentRoutes, agentCommentRoutes, missionBrowserRoutes and screenControlRoutes.
async function startHarness(t, { dir, clock = null, browserHook = {}, allowClose = true, nonEditableText = () => ({ url: POST_URL, text: "Page header without posted comment." }), frontWindows = new Map() } = {}) {
  const nowFn = clock ? () => clock.now : () => Date.now();
  const rootDir = dir || await fs.mkdtemp(path.join(os.tmpdir(), "noyau-guard-http-"));
  if (!dir) t.after(() => fs.rm(rootDir, { recursive: true, force: true }));

  const store = new Map([
    ["agent-a1", { id: "agent-a1", name: "Agent A1", profileId: PRIMARY_PROFILE, projectId: "proj-a", cwd: rootDir }],
    ["agent-a2", { id: "agent-a2", name: "Agent A2", profileId: PRIMARY_PROFILE, projectId: "proj-a", cwd: rootDir }],
    ["agent-b1", { id: "agent-b1", name: "Agent B1", profileId: OTHER_PROFILE, projectId: "proj-b", cwd: rootDir }],
  ]);
  const projects = new Map([
    ["proj-a", { id: "proj-a", name: "Acme", profileId: PRIMARY_PROFILE }],
    ["proj-b", { id: "proj-b", name: "Beta", profileId: OTHER_PROFILE }],
  ]);

  let canClose = allowClose;
  const setAllowClose = (value) => { canClose = value; };
  const openBrowsers = new Map();
  const lentOpen = new Map();
  const missionBrowsers = {
    get: (id) => openBrowsers.get(id) || null,
    open: async (id) => {
      if (!openBrowsers.has(id)) {
        const actions = [];
        let currentUrl = "";
        openBrowsers.set(id, {
          actions,
          state: () => ({ url: currentUrl, controller: "agent" }),
          act: async (actor, action) => {
            if (browserHook.onAct) await browserHook.onAct(id, actor, action);
            if (action.type === "navigate") currentUrl = action.url;
            actions.push({ actor, action });
            return { ok: true, type: action.type };
          },
          readNonEditableText: async () => nonEditableText(id),
        });
      }
      return openBrowsers.get(id);
    },
    close: async (id) => {
      if (!openBrowsers.has(id)) return false;
      if (!canClose) return false;
      openBrowsers.delete(id);
      return true;
    },
    listRecordings: async () => [],
  };

  const lentTabs = {
    blockedPorts: [],
    get: (id) => lentOpen.get(id) || null,
    request: ({ sessionId, url }) => {
      const tab = {
        url,
        state: () => ({ url: tab.url, controller: "agent" }),
        act: async (_actor, action) => { if (action.type === "navigate") tab.url = action.url; return { ok: true }; },
        input: async () => ({ ok: true }),
      };
      lentOpen.set(sessionId, tab);
      return tab;
    },
    stop: (id) => lentOpen.delete(id),
    extensionOnline: () => true,
    extensionReachable: () => true,
    handoverOf: () => null,
    refreshHandoverAsk: () => {},
  };

  const screenSessions = new Map();
  const screenControl = {
    get: (id) => screenSessions.get(id) || null,
    acquire: async (id) => {
      if (!screenSessions.has(id)) {
        screenSessions.set(id, {
          state: () => ({ frontWindow: frontWindows.get(id) ?? null }),
          act: async (_actor, action) => ({ ok: true, action }),
          clickNamed: async (label) => ({ ok: true, label }),
        });
      }
      return screenSessions.get(id);
    },
    isEnabled: () => true,
    isMasterOn: () => true,
    modeOf: () => "auto",
    availability: () => ({ available: true, masterEnabled: true }),
    active: () => null,
    pendingRequests: () => [],
    history: async () => [],
  };

  const sendGuard = new CommentSendGuard({ now: nowFn });
  const comments = new CommentService({
    file: path.join(rootDir, "comments.json"),
    sendGuard,
    now: nowFn,
    deps: {
      runStatus: () => "active",
      productName: (id) => projects.get(id)?.name || "",
      projectProfileId: (id) => projects.get(id)?.profileId || PRIMARY_PROFILE,
      closeAgentBrowser: async (sessionId, { browserKind = "unknown" } = {}) => {
        if (!sessionId) return false;
        if (missionBrowsers.get(sessionId)) return missionBrowsers.close(sessionId);
        if (lentTabs.get(sessionId)) return false;
        return browserKind === "server" && canClose;
      },
      readNonEditablePageText: async (sessionId) => {
        const session = sessionId ? missionBrowsers.get(sessionId) : null;
        return session?.readNonEditableText ? session.readNonEditableText() : null;
      },
    },
  });
  await comments.load();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const as = req.headers["x-test-actor"];
    if (as === "owner-a") req.profile = { id: PRIMARY_PROFILE, name: "Ana" };
    else if (as === "owner-b") req.profile = { id: OTHER_PROFILE, name: "Ben" };
    else if (as?.startsWith("agent-")) {
      req.agentSessionId = as;
      req.profile = { id: store.get(as)?.profileId || PRIMARY_PROFILE, name: store.get(as)?.name || as };
    }
    next();
  });

  app.use("/api/agent/comments", agentCommentRoutes({
    comments,
    callerProject: (req) => {
      if (!req.agentSessionId) throw Object.assign(new Error("Agent only."), { statusCode: 403 });
      const entry = store.get(req.agentSessionId);
      return { projectId: entry.projectId, agentId: entry.id, name: entry.name, profileId: entry.profileId };
    },
  }));
  app.use("/api", commentRoutes({
    comments,
    readProject: (req) => req.params.id,
    ownerProject: (req) => {
      const p = projects.get(req.params.id);
      if (!p || p.profileId !== req.profile?.id) throw Object.assign(new Error("Not owner."), { statusCode: 403 });
      return p.id;
    },
  }));
  app.use(missionBrowserRoutes({
    missionBrowsers,
    lentTabs,
    sendGuard,
    primaryProfileId: PRIMARY_PROFILE,
    profileUploadDir: () => rootDir,
    sessionVisible: (profileId, id) => store.get(id)?.profileId === profileId,
    store,
  }));
  app.use(screenControlRoutes({
    sendGuard,
    screenControl,
    store,
    projects,
    primaryProfileId: PRIMARY_PROFILE,
    sessionVisible: (profileId, id) => store.get(id)?.profileId === profileId,
    setEnabled: async () => {},
    setProjectEnabled: async () => {},
  }));
  app.use((error, _req, res, _next) => {
    res.status(error.statusCode || 500).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const call = async (actor, method, pathname, body) => {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: { "content-type": "application/json", "x-test-actor": actor },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };

  return { dir: rootDir, call, comments, sendGuard, openBrowsers, lentOpen, screenSessions, frontWindows, setAllowClose };
}

async function prepareAndOpen(call, agent = "agent-a1") {
  assert.equal((await call("owner-a", "PUT", "/api/projects/proj-a/comments/networks/instagram", { isOn: true, handle: "@acme", mode: "browser", confirmRisk: true })).status, 200);
  assert.equal((await call(agent, "POST", "/api/agent/comments/rounds", {})).status, 200);
  const prop = await call(agent, "POST", "/api/agent/comments/cards", {
    network: "instagram", url: POST_URL, author: "creator", title: "CI caching tips", publishedAt: new Date(Date.now() - 3_600_000).toISOString(),
    score: 90, reason: "Directly about CI cache splitting.", text: CARD_TEXT,
  });
  assert.equal(prop.status, 200);
  const cardId = prop.json.id;
  const prep = await call(agent, "POST", `/api/agent/comments/cards/${cardId}/prepare`, {});
  assert.equal(prep.status, 200);
  const opened = await call(agent, "POST", `/api/sessions/${agent}/browser/open`, { url: POST_URL });
  assert.equal(opened.status, 200);
  return { cardId, preparedText: prep.json.text };
}

test("HTTP bypass 1: captcha/notSent after typing closes the browser tab first (or refuses release if tab cannot be closed)", async (t) => {
  // Case A: server closes mission browser tab first -> agent click on Send hits 404 (tab gone, text gone).
  const h1 = await startHarness(t);
  const { cardId, preparedText } = await prepareAndOpen(h1.call);
  assert.equal((await h1.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: preparedText })).status, 200);
  assert.equal((await h1.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" })).json.code, "sendGuardLocked");

  const cap = await h1.call("agent-a1", "POST", `/api/agent/comments/cards/${cardId}/prepared`, { outcome: "captcha", detail: "Captcha" });
  assert.equal(cap.status, 200);
  assert.equal(h1.openBrowsers.has("agent-a1"), false, "server closed the agent's browser tab before releasing the guard");
  const afterClick = await h1.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(afterClick.status, 404, "closed tab cannot be clicked after captcha release");

  // Case B: if the tab cannot be closed by the server (e.g. user's lent Chrome tab), captcha/notSent is refused and lock stays.
  const h2 = await startHarness(t, { allowClose: false });
  const p2 = await prepareAndOpen(h2.call);
  assert.equal((await h2.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: p2.preparedText })).status, 200);
  const badCap = await h2.call("agent-a1", "POST", `/api/agent/comments/cards/${p2.cardId}/prepared`, { outcome: "notSent" });
  assert.equal(badCap.status, 409);
  assert.equal(badCap.json.code, "sendGuardCloseRequired");
  const stillLocked = await h2.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(stillLocked.status, 403);
  assert.equal(stillLocked.json.code, "sendGuardLocked");
});

test("HTTP bypass 2: confirm ignores agent-supplied pageText and reads only server non-editable DOM text", async (t) => {
  let serverNonEditable = { url: POST_URL, text: "Other comments on the post only." };
  const h = await startHarness(t, { nonEditableText: () => serverNonEditable });
  const { cardId, preparedText } = await prepareAndOpen(h.call);
  assert.equal((await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: preparedText })).status, 200);

  // Adversarial agent sends its own fake pageText containing the comment -> IGNORED!
  const fakeConfirm = await h.call("agent-a1", "POST", `/api/agent/comments/cards/${cardId}/prepared`, { outcome: "confirm", pageText: `Posted! ${preparedText}` });
  assert.equal(fakeConfirm.status, 200);
  assert.equal(fakeConfirm.json.confirmed, false);
  assert.equal(fakeConfirm.json.askPerson, true);
  assert.equal(fakeConfirm.json.status, "prepared");
  // Guard is STILL LOCKED after fake confirm!
  const clickAfterFake = await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(clickAfterFake.status, 403);
  assert.equal(clickAfterFake.json.code, "sendGuardLocked");

  // Once the person actually clicks Send and the server's non-editable DOM reader finds the posted comment, confirm succeeds.
  serverNonEditable = { url: POST_URL, text: `Comments · @acme: ${preparedText} · Just now` };
  const realConfirm = await h.call("agent-a1", "POST", `/api/agent/comments/cards/${cardId}/prepared`, { outcome: "confirm" });
  assert.equal(realConfirm.status, 200);
  assert.equal(realConfirm.json.confirmed, true);
  assert.equal(realConfirm.json.status, "sent");
  assert.equal(realConfirm.json.decidedBy, "Person (browser)");
});

test("HTTP bypass 2b: readNonEditableText excludes textarea, input, contenteditable and role=textbox", () => {
  const prevDoc = globalThis.document;
  const prevStyle = globalThis.getComputedStyle;
  try {
    const textNode = (v) => ({ nodeType: 3, nodeValue: v });
    const el = (tag, { attrs = {}, editable = false, children = [] } = {}) => ({
      nodeType: 1, tagName: tag.toUpperCase(), isContentEditable: editable,
      getAttribute: (name) => attrs[name] ?? null,
      getBoundingClientRect: () => ({ width: 200, height: 40 }),
      childNodes: children,
    });
    globalThis.getComputedStyle = () => ({ display: "block", visibility: "visible" });
    globalThis.document = {
      body: el("body", {
        children: [
          el("textarea", { children: [textNode(CARD_TEXT)] }),
          el("div", { editable: true, attrs: { contenteditable: "true" }, children: [textNode(CARD_TEXT)] }),
          el("div", { attrs: { role: "textbox" }, children: [textNode(CARD_TEXT)] }),
          el("article", { children: [textNode("Published comment from someone else")] }),
        ],
      }),
    };
    const extracted = readNonEditableText();
    assert.equal(extracted.includes(CARD_TEXT), false, "draft text inside editable fields must never appear");
    assert.equal(extracted.includes("Published comment from someone else"), true);
  } finally {
    globalThis.document = prevDoc;
    globalThis.getComputedStyle = prevStyle;
  }
});

test("HTTP bypass 3: guard survives server restart and still refuses agent clicks", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-guard-restart-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // First server instance: prepare and type -> locked on disk.
  const h1 = await startHarness(t, { dir });
  const { preparedText } = await prepareAndOpen(h1.call);
  assert.equal((await h1.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: preparedText })).status, 200);

  // Second server instance (simulating full process restart with fresh CommentSendGuard + CommentService.load()).
  const h2 = await startHarness(t, { dir });
  await h2.openBrowsers.set("agent-a1", { state: () => ({ url: POST_URL }), act: async () => ({ ok: true }) });
  const clickAfterRestart = await h2.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(clickAfterRestart.status, 403);
  assert.equal(clickAfterRestart.json.code, "sendGuardLocked");
  // Person's own click still works after restart!
  const ownerClick = await h2.call("owner-a", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(ownerClick.status, 200);
});

test("HTTP bypass 4: typed text must match the prepared card text exactly", async (t) => {
  const h = await startHarness(t);
  await prepareAndOpen(h.call);
  const wrongText = await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: "Buy my product now spam!" });
  assert.equal(wrongText.status, 403);
  assert.equal(wrongText.json.code, "sendGuardTextMismatch");
  const fillSecret = await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/fill-secret", { name: "x" });
  assert.equal(fillSecret.status, 403);
  assert.equal(fillSecret.json.code, "sendGuardActionBlocked");
});

test("HTTP bypass 5: lock takes effect BEFORE typing starts, blocking concurrent clicks while typing is in flight", async (t) => {
  let releaseType;
  let typeStarted;
  const startedPromise = new Promise((resolve) => { typeStarted = resolve; });
  const h = await startHarness(t, {
    browserHook: {
      onAct: async (_id, _actor, action) => {
        if (action.type === "type") {
          typeStarted();
          await new Promise((resolve) => { releaseType = resolve; });
        }
      },
    },
  });
  const { preparedText } = await prepareAndOpen(h.call);

  // Fire typing request (blocks inside session.act).
  const typePromise = h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: preparedText });
  await startedPromise;

  // While typing is STILL in flight, adversarial agent fires click on Send -> MUST be refused immediately!
  const concurrentClick = await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(concurrentClick.status, 403);
  assert.equal(concurrentClick.json.code, "sendGuardLocked");

  releaseType();
  const typeRes = await typePromise;
  assert.equal(typeRes.status, 200);
});

test("HTTP bypass 6: guard scope is limited to the same person's profile and never blocks unknown screen windows or other users", async (t) => {
  const frontWindows = new Map();
  const h = await startHarness(t, { frontWindows });
  await prepareAndOpen(h.call, "agent-a1");

  // Same person's second agent: cannot open Instagram in another tab, cannot act on screen showing Instagram.
  const samePersonOtherTab = await h.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://www.instagram.com/p/other/" });
  assert.equal(samePersonOtherTab.status, 403);
  assert.equal(samePersonOtherTab.json.code, "sendGuardOtherTab");

  frontWindows.set("agent-a2", { title: "Instagram — Google Chrome" });
  const samePersonScreenIg = await h.call("agent-a2", "POST", "/api/sessions/agent-a2/screen/action", { type: "click", x: 10, y: 10 });
  assert.equal(samePersonScreenIg.status, 403);
  assert.equal(samePersonScreenIg.json.code, "sendGuardScreenBlocked");

  // Same person's second agent on an unknown-title window or unrelated app IS allowed (does not freeze whole screen for 48h).
  frontWindows.set("agent-a2", null);
  const samePersonScreenUnknown = await h.call("agent-a2", "POST", "/api/sessions/agent-a2/screen/action", { type: "click", x: 10, y: 10 });
  assert.equal(samePersonScreenUnknown.status, 200);

  frontWindows.set("agent-a2", { title: "Visual Studio Code" });
  const samePersonScreenCode = await h.call("agent-a2", "POST", "/api/sessions/agent-a2/screen/action", { type: "click", x: 10, y: 10 });
  assert.equal(samePersonScreenCode.status, 200);

  // Another person's agent (profile-b) opening Instagram in their own Chrome tab IS NOT blocked by profile-a's card!
  const otherPersonTab = await h.call("agent-b1", "POST", "/api/sessions/agent-b1/browser/open", { browser: "chrome", url: "https://www.instagram.com/p/other/" });
  assert.equal(otherPersonTab.status, 200);
});

test("HTTP bypass A: preparing a second card on another network refuses 409 while locked, and closes tab before replacing unlocked", async (t) => {
  const h = await startHarness(t);
  assert.equal((await h.call("owner-a", "PUT", "/api/projects/proj-a/comments/networks/tiktok", { isOn: true, handle: "@acme", mode: "browser", confirmRisk: true })).status, 200);
  const { cardId: igCardId, preparedText } = await prepareAndOpen(h.call);
  const ttProp = await h.call("agent-a1", "POST", "/api/agent/comments/cards", {
    network: "tiktok", url: "https://www.tiktok.com/@creator/video/7400001", author: "creator2", title: "Dev tooling",
    publishedAt: new Date(Date.now() - 3_600_000).toISOString(), score: 88, reason: "Relevant video.",
    text: "Dedicated worktrees per agent completely eliminated branch collisions on our side.",
  });
  assert.equal(ttProp.status, 200);

  // While Instagram card is still UNLOCKED, preparing TikTok closes the Instagram tab first and succeeds.
  assert.equal(h.openBrowsers.has("agent-a1"), true);
  const swapUnlocked = await h.call("agent-a1", "POST", `/api/agent/comments/cards/${ttProp.json.id}/prepare`, {});
  assert.equal(swapUnlocked.status, 200);
  assert.equal(h.openBrowsers.has("agent-a1"), false, "previous unlocked tab closed by server before replacing");

  // Open TikTok and TYPE -> now TikTok card is LOCKED!
  assert.equal((await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/open", { url: "https://www.tiktok.com/@creator/video/7400001" })).status, 200);
  assert.equal((await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: swapUnlocked.json.text })).status, 200);

  // Adversarial agent tries to prepare the Instagram card to drop the TikTok lock -> REFUSED 409!
  const bypassPrep = await h.call("agent-a1", "POST", `/api/agent/comments/cards/${igCardId}/prepare`, {});
  assert.equal(bypassPrep.status, 409);
  assert.equal(bypassPrep.json.code, "sendGuardAlreadyLocked");

  // Agent's click on Send in the TikTok tab is STILL REFUSED 403!
  const clickSend = await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(clickSend.status, 403);
  assert.equal(clickSend.json.code, "sendGuardLocked");
  void preparedText;
});

test("HTTP bypass B: notSent, refused and 48h expiry close tab first or keep lock until tab is gone", async (t) => {
  // 1. Closable tab: person answers notSent -> server closes tab first -> agent click hits 404.
  const h1 = await startHarness(t);
  const p1 = await prepareAndOpen(h1.call);
  assert.equal((await h1.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: p1.preparedText })).status, 200);
  assert.equal((await h1.call("owner-a", "POST", `/api/projects/proj-a/comments/cards/${p1.cardId}/outcome`, { outcome: "notSent" })).status, 200);
  assert.equal(h1.openBrowsers.has("agent-a1"), false, "notSent closed the agent tab first");
  assert.equal((await h1.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" })).status, 404);

  // 2. Unclosable tab (e.g. user's Chrome): person answers notSent -> lock STAYS until tab is gone!
  const h2 = await startHarness(t, { allowClose: false });
  const p2 = await prepareAndOpen(h2.call);
  assert.equal((await h2.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: p2.preparedText })).status, 200);
  assert.equal((await h2.call("owner-a", "POST", `/api/projects/proj-a/comments/cards/${p2.cardId}/outcome`, { outcome: "notSent" })).status, 200);
  const clickAfterNotSent = await h2.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(clickAfterNotSent.status, 403);
  assert.equal(clickAfterNotSent.json.code, "sendGuardLocked");

  // 3. Unclosable tab: person answers refused -> lock ALSO STAYS until tab is gone!
  const h3 = await startHarness(t, { allowClose: false });
  const p3 = await prepareAndOpen(h3.call);
  assert.equal((await h3.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: p3.preparedText })).status, 200);
  assert.equal((await h3.call("owner-a", "POST", `/api/projects/proj-a/comments/cards/${p3.cardId}/outcome`, { outcome: "refused" })).status, 200);
  const clickAfterRefused = await h3.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(clickAfterRefused.status, 403);
  assert.equal(clickAfterRefused.json.code, "sendGuardLocked");

  // 4. 48h expiry on unclosable tab -> card expires to unknown, lock STILL STAYS (even after reload)!
  const clock = { now: Date.now() };
  const h4 = await startHarness(t, { clock, allowClose: false });
  const p4 = await prepareAndOpen(h4.call);
  assert.equal((await h4.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: p4.preparedText })).status, 200);
  clock.now += 49 * 3_600_000;
  // Trigger state() read via GET /comments
  const viewAfterExpiry = await h4.call("owner-a", "GET", "/api/projects/proj-a/comments");
  assert.equal(viewAfterExpiry.status, 200);
  const clickAfterExpiry = await h4.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" });
  assert.equal(clickAfterExpiry.status, 403);
  assert.equal(clickAfterExpiry.json.code, "sendGuardLocked");

  // 5. 48h expiry on closable tab -> server closes tab automatically -> agent click hits 404.
  const clock5 = { now: Date.now() };
  const h5 = await startHarness(t, { clock: clock5, allowClose: true });
  const p5 = await prepareAndOpen(h5.call);
  assert.equal((await h5.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: p5.preparedText })).status, 200);
  clock5.now += 49 * 3_600_000;
  await h5.call("owner-a", "GET", "/api/projects/proj-a/comments");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h5.openBrowsers.has("agent-a1"), false, "48h expiry closed the closable tab");
  assert.equal((await h5.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" })).status, 404);
});

async function prepareAndTypeLentChrome(call, agent = "agent-a1") {
  assert.equal((await call("owner-a", "PUT", "/api/projects/proj-a/comments/networks/instagram", { isOn: true, handle: "@acme", mode: "browser", confirmRisk: true })).status, 200);
  assert.equal((await call(agent, "POST", "/api/agent/comments/rounds", {})).status, 200);
  const prop = await call(agent, "POST", "/api/agent/comments/cards", {
    network: "instagram", url: POST_URL, author: "creator", title: "CI caching tips", publishedAt: new Date(Date.now() - 3_600_000).toISOString(),
    score: 90, reason: "Directly about CI cache splitting.", text: CARD_TEXT,
  });
  assert.equal(prop.status, 200);
  const cardId = prop.json.id;
  const prep = await call(agent, "POST", `/api/agent/comments/cards/${cardId}/prepare`, {});
  assert.equal(prep.status, 200);
  const opened = await call(agent, "POST", `/api/sessions/${agent}/browser/open`, { browser: "chrome", url: POST_URL });
  assert.equal(opened.status, 200);
  assert.equal((await call(agent, "POST", `/api/sessions/${agent}/browser/action`, { type: "type", selector: "textarea", text: prep.json.text })).status, 200);
  return { cardId, preparedText: prep.json.text };
}

test("HTTP lock 1: preparing the SAME card again (same agent OR another agent) after notSent on lent Chrome stays 409 and keeps lock", async (t) => {
  const h = await startHarness(t);
  const { cardId } = await prepareAndTypeLentChrome(h.call, "agent-a1");
  assert.equal((await h.call("owner-a", "POST", `/api/projects/proj-a/comments/cards/${cardId}/outcome`, { outcome: "notSent" })).status, 200);

  // Same agent tries to prepare the SAME card again -> 409 sendGuardAlreadyLocked, click in old tab still 403!
  const sameAgain = await h.call("agent-a1", "POST", `/api/agent/comments/cards/${cardId}/prepare`, {});
  assert.deepEqual([sameAgain.status, sameAgain.json.code], [409, "sendGuardAlreadyLocked"]);
  assert.equal((await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" })).json.code, "sendGuardLocked");

  // agent-a1 ends round, agent-a2 starts round and tries to prepare the SAME card -> 409 sendGuardAlreadyLocked, agent-a1 click still 403!
  assert.equal((await h.call("agent-a1", "POST", "/api/agent/comments/rounds/end", { found: 1, dropped: 0 })).status, 200);
  assert.equal((await h.call("agent-a2", "POST", "/api/agent/comments/rounds", {})).status, 200);
  const otherAgentPrep = await h.call("agent-a2", "POST", `/api/agent/comments/cards/${cardId}/prepare`, {});
  assert.deepEqual([otherAgentPrep.status, otherAgentPrep.json.code], [409, "sendGuardAlreadyLocked"]);
  assert.equal((await h.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "click", selector: "button[type=submit]" })).json.code, "sendGuardLocked");
});

test("HTTP lock 2: lent Chrome DELETE then captcha AND server restart then captcha keep lock (unknown != closed)", async (t) => {
  // 2a: DELETE lent Chrome tab (hands back, tab still open in person's Chrome) -> captcha MUST fail 409 and screen remains blocked!
  const frontWindows = new Map([["agent-a2", { title: "Instagram — Google Chrome" }]]);
  const h1 = await startHarness(t, { frontWindows });
  const { cardId } = await prepareAndTypeLentChrome(h1.call, "agent-a1");
  assert.equal((await h1.call("agent-a1", "DELETE", "/api/sessions/agent-a1/browser")).status, 200);
  const capAfterDelete = await h1.call("agent-a1", "POST", `/api/agent/comments/cards/${cardId}/prepared`, { outcome: "captcha" });
  assert.deepEqual([capAfterDelete.status, capAfterDelete.json.code], [409, "sendGuardCloseRequired"]);
  const screenAfterDelete = await h1.call("agent-a2", "POST", "/api/sessions/agent-a2/screen/action", { type: "click", x: 10, y: 10 });
  assert.deepEqual([screenAfterDelete.status, screenAfterDelete.json.code], [403, "sendGuardScreenBlocked"]);

  // 2b: Server restart while lent Chrome tab held the text -> captcha MUST still fail 409!
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-lent-restart-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const h2 = await startHarness(t, { dir });
  const p2 = await prepareAndTypeLentChrome(h2.call, "agent-a1");

  const h2Restart = await startHarness(t, { dir, frontWindows });
  const capAfterRestart = await h2Restart.call("agent-a1", "POST", `/api/agent/comments/cards/${p2.cardId}/prepared`, { outcome: "captcha" });
  assert.deepEqual([capAfterRestart.status, capAfterRestart.json.code], [409, "sendGuardCloseRequired"]);
  assert.equal((await h2Restart.call("agent-a2", "POST", "/api/sessions/agent-a2/screen/action", { type: "click", x: 10, y: 10 })).json.code, "sendGuardScreenBlocked");
});

test("HTTP lock 3: person's 'I closed the tab' way out lifts lent lock across restarts, and server-browser close persists release", async (t) => {
  // 3a: Lent Chrome + refused -> locked even across restart -> agent cannot call tab-closed (403) -> owner calls tab-closed (200) -> unlocked even after restart!
  const dirA = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-wayout-"));
  t.after(() => fs.rm(dirA, { recursive: true, force: true }));
  const hA = await startHarness(t, { dir: dirA });
  const { cardId } = await prepareAndTypeLentChrome(hA.call, "agent-a1");
  assert.equal((await hA.call("owner-a", "POST", `/api/projects/proj-a/comments/cards/${cardId}/outcome`, { outcome: "refused" })).status, 200);
  assert.equal((await hA.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://www.instagram.com/p/other/" })).json.code, "sendGuardOtherTab");
  assert.equal((await hA.call("agent-a1", "POST", `/api/projects/proj-a/comments/cards/${cardId}/tab-closed`, {})).status, 403);

  const unlocked = await hA.call("owner-a", "POST", `/api/projects/proj-a/comments/cards/${cardId}/tab-closed`, {});
  assert.equal(unlocked.status, 200);
  assert.deepEqual(unlocked.json.lockedTabs, []);
  assert.equal((await hA.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://www.instagram.com/p/other/" })).status, 200);

  // Restart after person's confirmation -> stays unlocked!
  const hARestart = await startHarness(t, { dir: dirA });
  assert.equal((await hARestart.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://www.instagram.com/p/other/" })).status, 200);

  // 3b: Server browser closed later -> releaseUnclosedForSession clears persisted flag so restart stays unlocked!
  const dirB = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-srv-release-"));
  t.after(() => fs.rm(dirB, { recursive: true, force: true }));
  const hB = await startHarness(t, { dir: dirB, allowClose: false });
  const pB = await prepareAndOpen(hB.call, "agent-a1");
  assert.equal((await hB.call("agent-a1", "POST", "/api/sessions/agent-a1/browser/action", { type: "type", selector: "textarea", text: pB.preparedText })).status, 200);
  assert.equal((await hB.call("owner-a", "POST", `/api/projects/proj-a/comments/cards/${pB.cardId}/outcome`, { outcome: "notSent" })).status, 200);
  assert.equal((await hB.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://www.instagram.com/p/other/" })).json.code, "sendGuardOtherTab");

  // Later server browser closes -> DELETE releases AND clears persisted preparedTabUnclosed on disk!
  hB.setAllowClose(true);
  assert.equal((await hB.call("agent-a1", "DELETE", "/api/sessions/agent-a1/browser")).status, 200);
  assert.equal((await hB.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://www.instagram.com/p/other/" })).status, 200);

  const hBRestart = await startHarness(t, { dir: dirB });
  assert.equal((await hBRestart.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://www.instagram.com/p/other/" })).status, 200);
});

test("while another comment holds this Chrome, the server reads the address of the page itself before each action, on the screen too", async (t) => {
  const h = await startHarness(t);
  const asked = [];
  const refusal = (place) => { asked.push(place); throw Object.assign(new Error("in use"), { statusCode: 409, code: "accountBusy" }); };
  let isHeld = false;
  h.sendGuard.leases = {
    needsAddress: () => isHeld, forSession: () => null, assertOpen: () => {},
    assertAction: ({ pageUrl, isApart }) => { if (isHeld) refusal([pageUrl, isApart]); },
    assertScreen: ({ windows }) => { if (isHeld && windows !== undefined) refusal(windows); },
  };
  await h.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/open", { url: "https://example.com/", browser: "chrome" });
  let reads = 0;
  // The person followed a link since the last step: the remembered address is no longer the page's.
  h.lentOpen.get("agent-a2").addressNow = async () => { reads += 1; return "https://www.instagram.com/p/1/"; };
  assert.equal((await h.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/action", { type: "click", selector: "#a" })).status, 200);
  assert.equal(reads, 0, "nothing is read when no comment is being sent");
  isHeld = true;
  for (const [route, body] of [["action", { type: "click", selector: "#a", pageUrl: "https://example.com/" }], ["upload", { file: "a.png" }], ["fill-secret", {}]]) {
    assert.equal((await h.call("agent-a2", "POST", `/api/sessions/agent-a2/browser/${route}`, body)).json.code, "accountBusy", route);
  }
  assert.deepEqual(asked, Array(3).fill(["https://www.instagram.com/p/1/", false]));
  h.lentOpen.get("agent-a2").addressNow = async () => { throw Object.assign(new Error("no address"), { statusCode: 409, code: "no-address" }); };
  await h.call("agent-a2", "POST", "/api/sessions/agent-a2/browser/action", { type: "click", selector: "#a" });
  assert.deepEqual(asked.at(-1), ["", false]);
  isHeld = false;
  await h.call("agent-a2", "POST", "/api/sessions/agent-a2/screen/action", { type: "click", x: 1, y: 2 });
  isHeld = true;
  h.screenSessions.get("agent-a2").shownBrowsers = async () => [{ url: "https://www.instagram.com/", active: false }];
  assert.equal((await h.call("agent-a2", "POST", "/api/sessions/agent-a2/screen/action", { type: "click", x: 1, y: 2 })).json.code, "accountBusy");
  assert.deepEqual(asked.at(-1), [{ url: "https://www.instagram.com/", active: false }]);
});

test("an agent that answers under our own posts only looks at their pages on the real screen too: no click, no typing, no key before a claim", async (t) => {
  const h = await startHarness(t);
  const WATCH = "https://www.youtube.com/watch?v=abc123";
  const [mail, video, unknown] = [{ title: "Mail", url: "https://mail.example.com/" }, { title: "Version 2", url: WATCH }, { title: "Loading", url: "" }];
  const projectOf = { "agent-a1": "proj-a", "agent-a2": "proj-a", "agent-b1": "proj-b" };
  h.sendGuard.readsOnly = (sessionId) => h.comments.readsOnly({ projectId: projectOf[sessionId], sessionId });
  await h.comments.setNetwork("proj-a", "youtube", { ownAnswersOn: true, handle: "acme", ownMode: "browserAuto", confirmOwnConsent: true });
  const act = (agent, action, as = agent) => h.call(as, "POST", `/api/sessions/${agent}/screen/action`, action);
  const PRESSES = [{ type: "click", x: 1, y: 2 }, { type: "click", label: "Reply" }, { type: "type", text: "Hello" }, { type: "press", key: "Enter" }, { type: "drag", from: { x: 1, y: 1 }, to: { x: 2, y: 2 } }, { type: "open-app", name: "Notes" }, { type: "Click", x: 1, y: 2 }];
  const LOOKS = [{ type: "read" }, { type: "windows" }, { type: "scroll", deltaY: 300 }, { type: "open", url: WATCH }, { type: "focus", id: 1 }, { type: "wait", ms: 1 }];
  const reached = [];
  let shown = [mail, video];
  let reads = 0;
  for (const agent of ["agent-a1", "agent-a2"]) {
    await act(agent, { type: "read" });
    const screen = h.screenSessions.get(agent);
    screen.shownBrowsers = async () => { reads += 1; return shown; };
    screen.act = async (_actor, action, options) => { await options?.recheck?.(); reached.push(action.type); return { ok: true }; };
    screen.clickNamed = async (_label, { recheck }) => { await recheck?.(); reached.push("click"); return { ok: true }; };
  }
  // This agent does not run this project's comments.
  assert.equal((await act("agent-a1", PRESSES[0])).status, 200);
  assert.equal(reads, 0, "nothing is read for the others");
  await h.comments.startRound("proj-a", { agentId: "agent-a1", name: "Agent A1", profileId: PRIMARY_PROFILE });

  reached.length = 0;
  for (const [name, windows] of Object.entries({ "our video, even behind another window": [mail, video], "an address that could not be read": [mail, unknown], "windows that could not be read": null })) {
    shown = windows;
    for (const action of PRESSES) {
      const refused = await act("agent-a1", action);
      assert.deepEqual([refused.status, refused.json.code], [403, "notClaimed"], `${name}: ${action.type}`);
      assert.match(refused.json.error, /^Claim the answer first: before that, this page is only for reading/);
    }
    for (const action of LOOKS) assert.equal((await act("agent-a1", action)).status, 200, `${name}: ${action.type}`);
    assert.equal((await act("agent-a2", PRESSES[0])).status, 200, "another agent");
    assert.equal((await act("agent-a1", PRESSES[0], "owner-a")).status, 200, "the person");
  }
  assert.equal(reached.length, 3 * (LOOKS.length + 2), "no refused action reached the screen");

  for (const windows of [[mail], []]) {
    shown = windows;
    for (const action of PRESSES.slice(0, 4)) assert.equal((await act("agent-a1", action)).status, 200, `another site: ${action.type}`);
  }
  // The page can load between the first check and the click.
  const screen = h.screenSessions.get("agent-a1");
  screen.act = async (_actor, _action, { recheck }) => { shown = [video]; await recheck(); throw new Error("clicked"); };
  shown = [mail];
  assert.equal((await act("agent-a1", { ...PRESSES[0], recheck: null })).json.code, "notClaimed");
});
