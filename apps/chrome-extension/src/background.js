// SPDX-License-Identifier: AGPL-3.0-only
import { UPDATE_CHECK_MS, reloadIfOutdated } from "./update.js";
import { NoyauClient } from "./api.js";
import { capturePage } from "./capture.js";
import { HANDOVER_KEY, Handover } from "./handover.js";
import { AGENT_TABS_KEY, Lending, lendIndicator, siteOf } from "./lend.js";
import { syncRememberedSites } from "./sites.js";
import { Vault, applyPreset } from "./vault.js";

const MENU_ID = "noyau-attach-page";

const LISTEN_ALARM = "noyau-listen";
const INBOX_RETRY_MS = 5000;
// How often the sites allowed for every agent are read again from Noyau (a Remove in Settings).
const SITES_SYNC_MS = 60_000;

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

let presetChecked = false;

async function connectedClient() {
  if (!presetChecked) { presetChecked = true; await applyPreset().catch(() => false); }
  const connection = await new Vault().load().catch(() => null);
  return connection ? Object.assign(new NoyauClient({ origin: connection.origin, token: connection.token }), { serverOrigin: connection.origin }) : null;
}

// ---------- tabs an agent asked for: opened here and driven by the agent, like a lent tab, without the panel ----------

const agentTabs = new Map();

function agentLending(client, { sessionId, agentName, tabId = null }) {
  const lending = new Lending({ client, sessionId, agentName: agentName || "An agent", tabId, serverOrigin: client.serverOrigin, requested: true });
  lending.onChange = () => {
    if (!lending.stopped) { void lending.remember(true); return; }
    if (agentTabs.get(sessionId) === lending) agentTabs.delete(sessionId);
  };
  agentTabs.set(sessionId, lending);
  return lending;
}

// A restarted worker, or the extension reloaded by an update: the same tab, as it is, is driven again.
async function resumeAgentTabs(client) {
  const saved = (await chrome.storage.local.get(AGENT_TABS_KEY).catch(() => ({})))?.[AGENT_TABS_KEY] || {};
  let pruned = false;
  for (const [sessionId, { tabId, agentName, site, controller, approval }] of Object.entries(saved)) {
    if (agentTabs.has(sessionId)) continue;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    // Gone, or another tab with that id after Chrome restarted: not the agent's.
    if (!tab || (site && tab.url && siteOf(tab.url) !== site)) { delete saved[sessionId]; pruned = true; continue; }
    const lending = agentLending(client, { sessionId, agentName, tabId });
    if (controller === "user") lending.controller = "user";
    if (approval) lending.approval = { site: approval };
    await lending.start({ url: tab.url || "", title: tab.title || "" });
    await client.lendRemote(sessionId, "off").catch(() => {});
  }
  if (pruned) {
    const current = (await chrome.storage.local.get(AGENT_TABS_KEY).catch(() => ({})))?.[AGENT_TABS_KEY] || {};
    for (const sessionId of Object.keys(current)) if (!saved[sessionId] && !agentTabs.has(sessionId)) delete current[sessionId];
    await chrome.storage.local.set({ [AGENT_TABS_KEY]: current }).catch(() => {});
  }
}

function sitesInUse() {
  return new Set([...agentTabs.values()].flatMap((lending) => [...lending.sites]));
}

// The page bar's Stop, or the user clicking in the page: the same as in a lending from the panel.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.noyauAllow && !sender.tab) void agentTabs.get(message.noyauAllow.sessionId)?.allowSite(message.noyauAllow.site);
  if (!message?.noyauLend) return;
  const lending = [...agentTabs.values()].find((entry) => entry.tabId === sender.tab?.id && !entry.stopped);
  if (message.noyauLend === "stop") void lending?.end("stopped");
  if (message.noyauLend === "user-active") void lending?.setController("user");
});

function track(handover) {
  handovers.set(handover.sessionId, handover);
}

const forgetHandover = (handover) => { if (handovers.get(handover.sessionId) === handover) handovers.delete(handover.sessionId); };

// A service worker restarted mid hand-over: the tab is still there, pick it back up.
async function resumeHandovers(client) {
  const saved = (await chrome.storage.local.get(HANDOVER_KEY).catch(() => ({})))?.[HANDOVER_KEY] || {};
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
    if (client && beat()) await resumeAgentTabs(client).catch(() => {});
    let checkedAtMs = 0;
    let syncedAtMs = 0;
    while (client && beat()) {
      if (Date.now() - syncedAtMs > SITES_SYNC_MS) {
        syncedAtMs = Date.now();
        await syncRememberedSites({ chromeApi: chrome, client, inUse: sitesInUse() }).catch(() => null);
      }
      if (Date.now() - checkedAtMs > UPDATE_CHECK_MS) {
        checkedAtMs = Date.now();
        await reloadIfOutdated({ client, busy: agentTabs.size > 0 || handovers.size > 0 }).catch(() => {});
      }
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
      if (next?.drive === "agent" && next.sessionId && next.url && !agentTabs.has(next.sessionId)) {
        const lending = agentLending(client, next);
        lending.open(next.url).catch(() => lending.end("failed"));
      } else if (next?.sessionId && next.url && next.drive !== "agent" && !handovers.has(next.sessionId)) {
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
// Chrome restarted: its tabs have new ids, so no saved agent tab or hand-over is the same tab any more.
chrome.runtime.onStartup.addListener(() => {
  void chrome.storage.local.remove([AGENT_TABS_KEY, HANDOVER_KEY]).catch(() => {}).then(() => listen());
});
// The panel says so right after pairing.
chrome.runtime.onMessage.addListener((message) => { if (message?.noyauListen) void listen(); });
void listen();
