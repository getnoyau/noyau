// SPDX-License-Identifier: AGPL-3.0-only
import { NoyauClient } from "./api.js";
import { capturePage } from "./capture.js";
import { lendIndicator } from "./lend.js";
import { Vault } from "./vault.js";

const MENU_ID = "noyau-attach-page";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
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
