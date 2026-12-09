// SPDX-License-Identifier: AGPL-3.0-only
import { NoyauClient } from "./api.js";
import { capturePage } from "./capture.js";
import { HANDOVER_KEY, Handover } from "./handover.js";
import { lendIndicator } from "./lend.js";
import { Vault } from "./vault.js";

const MENU_ID = "noyau-attach-page";

const LISTEN_ALARM = "noyau-listen";
const INBOX_RETRY_MS = 5000;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  void listen();
  chrome.contextMenus.create({ id: MENU_ID, title: "Attach this page to Noyau", contexts: ["page", "selection"] }, () => void chrome.runtime.lastError);
});

// The right-click is the user's request: it grants access to this one tab, the page is read and handed to the panel.
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  capturePage(chrome, tab.id)
    .then((page) => chrome.storage.session.set({ pendingPage: page, pendingError: null }))
    .catch((error) => chrome.storage.session.set({ pendingPage: null, pendingError: error.message || "This page cannot be read." }));
});

// The panel runs a lending and holds this port open. If the panel goes away without stopping (closed, crashed),
// the tab loses its indicator and badge here and the server is told the lending is over.
chrome.runtime.onConnect.addListener((port) => {
  const match = /^lend:(\d+):(.+)$/.exec(port.name);
  if (!match) return;
  const tabId = Number(match[1]);
  const sessionId = match[2];
  let stopped = false;
  port.onMessage.addListener((message) => { if (message?.stopped) stopped = true; });
  port.onDisconnect.addListener(async () => {
    if (stopped) return;
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    chrome.action.setTitle({ tabId, title: "Open Noyau" }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId }, func: lendIndicator, args: [false] }).catch(() => {});
    const connection = await new Vault().load().catch(() => null);
    if (connection) await new NoyauClient({ origin: connection.origin, token: connection.token }).lendStop(sessionId).catch(() => {});
  });
});

// ---------- hand-over: pages Noyau opens here for the user to drive from their phone ----------

const handovers = new Map();
// A loop not heard from for this long is stuck (a call that never settled): the next wake-up starts a new one.
const LISTEN_STALL_MS = 90_000;
let listener = null;

async function connectedClient() {
  const connection = await new Vault().load().catch(() => null);
  return connection ? new NoyauClient({ origin: connection.origin, token: connection.token }) : null;
}

function track(handover) {
  handovers.set(handover.sessionId, handover);
}

const forgetHandover = (handover) => { if (handovers.get(handover.sessionId) === handover) handovers.delete(handover.sessionId); };

// A service worker restarted mid hand-over: the tab is still there, pick it back up.
async function resumeHandovers(client) {
  const saved = (await chrome.storage.session.get(HANDOVER_KEY).catch(() => ({})))?.[HANDOVER_KEY] || {};
  for (const [sessionId, { tabId, agentName }] of Object.entries(saved)) {
    if (handovers.has(sessionId)) continue;
    const exists = await chrome.tabs.get(tabId).then(() => true, () => false);
    if (!exists) continue;
    const handover = new Handover({ client, sessionId, agentName, tabId, onEnd: forgetHandover });
    track(handover);
    await handover.run();
    // The old worker's screencast died with it: the server asks for a new one if the phone still watches.
    await client.handoverRemote(sessionId, "off").catch(() => {});
  }
}

// Long-polls the inbox while this browser is connected; an extension call after each poll keeps the worker alive.
async function listen() {
  if (listener && Date.now() - listener.beatAtMs < LISTEN_STALL_MS) return;
  const self = { beatAtMs: Date.now() };
  listener = self;
  const beat = () => { self.beatAtMs = Date.now(); return listener === self; };
  try {
    let client = await connectedClient();
    if (client && beat()) await resumeHandovers(client).catch(() => {});
    while (client && beat()) {
      let next = null;
      try {
        next = await client.handoverInbox();
      } catch (error) {
        if (error.code === "revoked") break;
        await new Promise((resolve) => setTimeout(resolve, INBOX_RETRY_MS));
      }
      await chrome.runtime.getPlatformInfo().catch(() => {});
      if (!beat()) break;
      // Offered again until this browser drives it: the tab this worker (or the one before it) opened is kept.
      if (next?.sessionId && next.url && !handovers.has(next.sessionId)) {
        const handover = new Handover({ client, sessionId: next.sessionId, agentName: next.agentName, onEnd: forgetHandover });
        track(handover);
        handover.open(next.url).catch(() => handover.end("failed"));
      }
      client = await connectedClient();
    }
  } finally {
    if (listener === self) listener = null;
  }
}

// Chrome stops an idle worker whatever it does; this alarm (Chrome's shortest period) starts it again to listen.
chrome.alarms?.create(LISTEN_ALARM, { periodInMinutes: 0.5 });
chrome.alarms?.onAlarm.addListener((alarm) => { if (alarm.name === LISTEN_ALARM) void listen(); });
chrome.runtime.onStartup.addListener(() => { void listen(); });
// The panel says so right after pairing.
chrome.runtime.onMessage.addListener((message) => { if (message?.noyauListen) void listen(); });
void listen();
