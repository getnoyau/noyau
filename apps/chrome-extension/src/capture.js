// SPDX-License-Identifier: AGPL-3.0-only
// "Attach this page": runs only when the user clicks, in the tab they are on, and returns plain text.
export const PAGE_LIMIT = 50 * 1024;

export function cleanUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.username = "";
    url.password = "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

export function capBytes(text, limit = PAGE_LIMIT) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= limit) return { text, truncated: false };
  let end = limit;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return { text: new TextDecoder().decode(bytes.subarray(0, end)), truncated: true };
}

// Injected with chrome.scripting.executeScript: self-contained, no closure over this module.
// Reads text nodes only, so no field value is ever read; form controls, editable areas and hidden parts are skipped.
export function readPageInTab(limit) {
  const SKIP = "script,style,noscript,template,svg,canvas,iframe,object,embed,input,textarea,select,option,button,form [contenteditable],[contenteditable]:not([contenteditable='false']),[aria-hidden='true'],[hidden]";
  const SENSITIVE = "input[type='password'],[autocomplete*='password'],[autocomplete^='cc-'],[autocomplete*=' cc-'],[autocomplete='one-time-code']";
  const squash = (text) => text.replace(/[ \t\f\v ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  const active = document.activeElement;
  const typing = active && (active.matches("input,textarea,select") || active.isContentEditable);
  const selection = window.getSelection();
  let kind = "visible text";
  let text = "";
  if (!typing && selection && !selection.isCollapsed && selection.rangeCount) {
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    // A selection that touches a sensitive field is ignored rather than trimmed.
    if (!container?.closest(SENSITIVE) && !container?.querySelector?.(SENSITIVE)) {
      text = squash(selection.toString());
      kind = "selection";
    }
  }
  if (!text) {
    kind = "visible text";
    const parts = [];
    let size = 0;
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && size <= limit; node = walker.nextNode()) {
      const parent = node.parentElement;
      const value = node.nodeValue.trim();
      if (!value || !parent || parent.closest(SKIP)) continue;
      if (parent.checkVisibility && !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const display = getComputedStyle(parent).display;
      parts.push(display === "inline" ? ` ${value}` : `\n${value}`);
      size += value.length + 1;
    }
    text = squash(parts.join(""));
  }
  return { url: location.href, title: document.title, kind, text };
}

export function pageForAgent(raw) {
  const url = cleanUrl(raw?.url);
  if (!url) return null;
  const { text, truncated } = capBytes(String(raw.text || ""));
  return { url, title: String(raw.title || "").trim().slice(0, 300), kind: raw.kind === "selection" ? "selection" : "visible text", text, truncated, bytes: new TextEncoder().encode(text).length };
}

// The tab the user is looking at; ?tab= lets the end-to-end test point a panel opened as a page at another tab.
export async function targetTab(chromeApi, search = "") {
  const forced = Number(new URLSearchParams(search).get("tab"));
  if (forced) return chromeApi.tabs.get(forced);
  const [tab] = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true });
  return tab || null;
}

export async function capturePage(chromeApi, tabId) {
  const [result] = await chromeApi.scripting.executeScript({ target: { tabId }, func: readPageInTab, args: [PAGE_LIMIT] });
  const page = pageForAgent(result?.result);
  if (!page) throw new Error("This page cannot be attached: only web pages (http or https) can.");
  return page;
}
