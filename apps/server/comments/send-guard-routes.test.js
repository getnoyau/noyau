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
