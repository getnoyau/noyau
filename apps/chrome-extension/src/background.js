// SPDX-License-Identifier: AGPL-3.0-only
import { capturePage } from "./capture.js";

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
