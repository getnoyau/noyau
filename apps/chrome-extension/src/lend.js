// SPDX-License-Identifier: AGPL-3.0-only
// Lending a tab to an agent. The user's click starts it; the panel then pulls the agent's actions from Noyau and runs
// them in that one tab, on any public web site (or, with "ask first", the sites the user allowed), under a visible indicator, until the user, the agent or a closed
// panel stops it. Nothing is read from the tab outside an agent action of a running lending.
import { ApiError } from "./api.js";
import { RemoteDriver, inOrder } from "./remote.js";
import { askingFirst, autoAllowable, rememberSite, rememberedSites } from "./sites.js";

const RETRY_MS = 2000;
const LOAD_TIMEOUT_MS = 30_000;
const SETTLE_MS = 300;
const BADGE_COLOR = "#b8ff5e";

export function siteOf(url) {
  try {
    const parsed = new URL(String(url || ""));
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.origin : "";
  } catch {
    return "";
  }
}

export const sitePattern = (url) => (siteOf(url) ? `${siteOf(url)}/*` : "");

// ---------- injected in the lent tab (chrome.scripting): self-contained, no closure over this module ----------

export function operateInTab(action) {
  const SENSITIVE = "input[type='password'],[autocomplete*='password'],[autocomplete^='cc-'],[autocomplete*=' cc-'],[autocomplete='one-time-code']";
  const SENSITIVE_NAME = /pass(?:word|code|wd)?\b|pwd|card.?(?:number|num|no)|cc-?(?:num|number|csc|cvc|exp)|\bcvc|\bcvv|\bcsc\b|\biban\b|\botp\b|one.?time/i;
  const SKIP_TEXT = "script,style,noscript,template,svg,canvas,iframe,object,embed,input,textarea,select,option,[contenteditable]:not([contenteditable='false']),[aria-hidden='true'],[hidden],[data-noyau-lend]";
  const isSensitive = (node) => Boolean(node?.matches) && (node.matches(SENSITIVE) || (node.matches("input,textarea") && SENSITIVE_NAME.test(`${node.name || ""} ${node.id || ""} ${node.getAttribute("autocomplete") || ""} ${node.getAttribute("aria-label") || ""}`)));
  const visible = (node) => {
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    return node.checkVisibility ? node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : getComputedStyle(node).visibility !== "hidden";
  };
  const selectorOf = (node) => {
    const tag = node.tagName.toLowerCase();
    if (node.id) return `#${CSS.escape(node.id)}`;
    const testId = node.getAttribute("data-testid");
    if (testId) return `[data-testid="${CSS.escape(testId)}"]`;
    const name = node.getAttribute("name");
    if (name && document.querySelectorAll(`${tag}[name="${CSS.escape(name)}"]`).length === 1) return `${tag}[name="${CSS.escape(name)}"]`;
    const label = (node.getAttribute("aria-label") || "").trim();
    if (label && document.querySelectorAll(`${tag}[aria-label="${CSS.escape(label)}"]`).length === 1) return `${tag}[aria-label="${CSS.escape(label)}"]`;
    const parts = [];
    for (let current = node; current && current.nodeType === 1 && current !== document.body && parts.length < 6; current = current.parentElement) {
      if (current.id) { parts.unshift(`#${CSS.escape(current.id)}`); break; }
      const siblings = current.parentElement ? Array.from(current.parentElement.children).filter((sibling) => sibling.tagName === current.tagName) : [];
      parts.unshift(`${current.tagName.toLowerCase()}${siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(current) + 1})` : ""}`);
    }
    return parts.join(" > ");
  };
  // CSS selectors, plus the tag:has-text("…") form agents know from the mission browser.
  const find = (selector) => {
    const text = /^([a-z0-9]*):has-text\("(.+)"\)$/i.exec(String(selector || ""));
    if (text) {
      const wanted = text[2].toLowerCase();
      return Array.from(document.querySelectorAll(text[1] || "a,button,[role=button],[role=link],label,summary"))
        .find((node) => visible(node) && (node.innerText || "").trim().replace(/\s+/g, " ").toLowerCase().includes(wanted)) || null;
    }
    try { return document.querySelector(selector); } catch { return null; }
  };
  const failWith = (code) => ({ ok: false, code });

  if (action.type === "read") {
    const parts = [];
    let size = 0;
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && size <= 40_000; node = walker.nextNode()) {
      const parent = node.parentElement;
      const value = node.nodeValue.trim();
      if (!value || !parent || parent.closest(SKIP_TEXT) || !visible(parent)) continue;
      parts.push(getComputedStyle(parent).display === "inline" ? ` ${value}` : `\n${value}`);
      size += value.length + 1;
    }
    const text = parts.join("").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
    const controls = [];
    for (const node of document.querySelectorAll("a[href], button, input, textarea, select, [role=button], [role=link], [contenteditable=true]")) {
      if (controls.length >= 150) break;
      if (node.closest("[data-noyau-lend]") || !visible(node)) continue;
      const rect = node.getBoundingClientRect();
      // Never a field's value: its label, placeholder or the visible text of a button or link only.
      const label = node.matches("input,textarea,select")
        ? (node.getAttribute("aria-label") || node.labels?.[0]?.innerText || node.getAttribute("placeholder") || node.getAttribute("name") || "")
        : (node.getAttribute("aria-label") || node.innerText || "");
      controls.push({
        tag: node.tagName.toLowerCase(),
        type: isSensitive(node) ? "sensitive" : node.getAttribute("type") || "",
        label: label.trim().replace(/\s+/g, " ").slice(0, 80),
        href: node.tagName === "A" ? node.href : "",
        selector: selectorOf(node),
        center: { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) },
        // Noyau chooses an account only inside the site's own menu, never in the page behind it.
        ...(node.closest("[role=menu],[role=listbox],[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]") ? { inMenu: true } : {}),
      });
    }
    return { ok: true, result: { title: document.title, text: text.slice(0, 20_000), isTruncated: text.length > 20_000, controls } };
  }

  if (action.type === "click") {
    const node = action.selector ? find(action.selector) : document.elementFromPoint(action.x, action.y);
    if (!node || node.closest("[data-noyau-lend]")) return failWith("not-found");
    node.scrollIntoView({ block: "center", inline: "center" });
    node.focus?.({ preventScroll: true });
    node.click();
    return { ok: true };
  }

  if (action.type === "type") {
    const node = action.selector ? find(action.selector) : document.activeElement;
    if (!node || node === document.body) return failWith("not-found");
    if (isSensitive(node)) return failWith("sensitive-field");
    node.focus?.({ preventScroll: true });
    if (node.matches("input,textarea")) {
      const prototype = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(node, action.text);
      node.dispatchEvent(new Event("input", { bubbles: true }));
      node.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true };
    }
    // Dropdowns (birth date, country): pick the option whose value or label matches.
    if (node.matches("select")) {
      const wanted = String(action.text ?? "").trim().toLowerCase();
      const option = [...node.options].find((item) => item.value.toLowerCase() === wanted || item.text.trim().toLowerCase() === wanted);
      if (!option) return failWith("not-found");
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(node, option.value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
      node.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true };
    }
    if (node.isContentEditable) {
      document.execCommand("selectAll", false);
      document.execCommand("insertText", false, action.text);
      return { ok: true };
    }
    return failWith("not-found");
  }

  // Only Noyau sends these (fill-secret, upload): a vault value typed even into a password field, an image for a file field.
  if (action.type === "fill") {
    // The only site this value is for: the page may have changed since Noyau looked.
    if (action.host && (window.top !== window || location.hostname !== action.host)) return failWith("wrong-site");
    const node = action.selector ? find(action.selector) : document.activeElement;
    if (!node || !node.matches?.("input,textarea")) return failWith("not-found");
    node.focus?.({ preventScroll: true });
    const prototype = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(node, action.text);
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }

  // Only Noyau sends this (save-secret): a key the page shows goes to the project vault; the agent never gets it.
  if (action.type === "capture") {
    const node = find(action.selector);
    if (!node || node.closest("[data-noyau-lend]")) return failWith("not-found");
    const value = (node.matches?.("input,textarea") ? node.value : node.textContent || "").trim();
    if (!value) return failWith("not-found");
    return { ok: true, result: { value: value.slice(0, 20_000) } };
  }

  if (action.type === "upload") {
    const picked = find(action.selector);
    // The button that opens the picker: its own file input, else the one in its form or label, else the page's only one.
    const node = picked?.matches?.("input[type=file]") ? picked
      : picked?.querySelector?.("input[type=file]") || picked?.closest?.("form,label")?.querySelector("input[type=file]")
        || (document.querySelectorAll("input[type=file]").length === 1 ? document.querySelector("input[type=file]") : null);
    if (!node) return failWith("no-file-field");
    const bytes = Uint8Array.from(atob(action.data), (char) => char.charCodeAt(0));
    const files = new DataTransfer();
    files.items.add(new File([bytes], action.name, { type: action.mime }));
    node.files = files.files;
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }

  if (action.type === "press") {
    const target = document.activeElement || document.body;
    const key = action.key.split("+").pop();
    const init = { key, bubbles: true, cancelable: true, ctrlKey: /Control\+/.test(action.key), shiftKey: /Shift\+/.test(action.key), altKey: /Alt\+/.test(action.key), metaKey: /Meta\+/.test(action.key) };
    const proceed = target.dispatchEvent(new KeyboardEvent("keydown", init));
    target.dispatchEvent(new KeyboardEvent("keyup", init));
    if (proceed && key === "Enter" && target.form && target.matches("input")) target.form.requestSubmit();
    if (proceed && key === "Tab") {
      const focusable = Array.from(document.querySelectorAll("a[href],button,input,textarea,select,[tabindex]:not([tabindex='-1'])")).filter((node) => !node.disabled && visible(node));
      const next = focusable[(focusable.indexOf(target) + (init.shiftKey ? -1 : 1) + focusable.length) % focusable.length];
      next?.focus();
    }
    return { ok: true };
  }

  if (action.type === "scroll") {
    window.scrollBy(0, action.deltaY);
    return { ok: true };
  }
  return failWith("unknown");
}

// The on-page sign that an agent is using the tab, with its own Stop. A trusted click or key elsewhere on the page
// means the user is acting: the agent is paused until they hand the tab back from the panel.
export function lendIndicator(show) {
  const existing = document.querySelector("[data-noyau-lend]");
  if (!show) { existing?.remove(); window.__noyauLendWatch?.abort(); delete window.__noyauLendWatch; return; }
  if (existing) return;
  const host = document.createElement("div");
  host.setAttribute("data-noyau-lend", "");
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;left:50%;bottom:16px;transform:translateX(-50%);";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = ".bar{display:flex;align-items:center;gap:10px;padding:6px 6px 6px 14px;border-radius:999px;background:#0c0d0c;color:#f2f4ef;font:500 13px/1.2 system-ui,sans-serif;box-shadow:0 0 0 2px #b8ff5e,0 6px 24px rgba(0,0,0,.35)}"
    + ".dot{width:8px;height:8px;border-radius:50%;background:#b8ff5e}"
    + "button{all:unset;cursor:pointer;min-height:32px;padding:0 14px;border-radius:999px;background:#b8ff5e;color:#0c0d0c;font:600 13px/32px system-ui,sans-serif}"
    + "button:focus-visible{outline:2px solid #f2f4ef;outline-offset:2px}";
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.setAttribute("role", "status");
  const dot = document.createElement("span");
  dot.className = "dot";
  const label = document.createElement("span");
  label.textContent = "A Noyau agent is using this tab";
  const stop = document.createElement("button");
  stop.type = "button";
  stop.textContent = "Stop";
  stop.addEventListener("click", (event) => { event.stopPropagation(); chrome.runtime.sendMessage({ noyauLend: "stop" }).catch(() => {}); });
  bar.append(dot, label, stop);
  root.append(style, bar);
  document.documentElement.append(host);
  const watch = new AbortController();
  window.__noyauLendWatch = watch;
  let lastSentMs = 0;
  const onUser = (event) => {
    if (!event.isTrusted || event.composedPath().includes(host)) return;
    if (Date.now() - lastSentMs < 1000) return;
    lastSentMs = Date.now();
    chrome.runtime.sendMessage({ noyauLend: "user-active" }).catch(() => {});
  };
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, onUser, { capture: true, signal: watch.signal });
}

// ---------- the lending, run by the panel (lent by the user) or the background (asked for by an agent) ----------

export const AGENT_TABS_KEY = "agentTabs";

export class Lending {
  // requested: the agent asked Noyau for this tab; the background opened it and drives it, no panel needed.
  constructor({ client, chromeApi = globalThis.chrome, sessionId, agentName, tabId = null, serverOrigin, requested = false, onChange = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    Object.assign(this, { client, chromeApi, sessionId, agentName, tabId, serverOrigin, requested, onChange, sleep });
    this.controller = "agent";
    this.stopped = false;
    this.approval = null; // { site } the agent needs and the user has not allowed yet
    this.lastStep = "";
    this.page = { url: "", title: "" };
    this.granted = new Set();
    // The sites the user allowed for this lending (side panel, or Noyau when they are away): Chrome's own grant
    // may be wider, the agent acts only here.
    this.sites = new Set();
    this.remoteStatus = "off";
    this.remote = this.driver();
  }

  driver() {
    const sendStatus = inOrder((status, page) => this.client.lendRemote(this.sessionId, status, page));
    return new RemoteDriver({
      chromeApi: this.chromeApi,
      tabId: this.tabId,
      onFrame: (frame) => this.client.lendFrame(this.sessionId, frame),
      onStatus: (status) => {
        if (this.remoteStatus === status) return;
        this.remoteStatus = status;
        this.onChange();
        if (!this.stopped) void sendStatus(status, this.page);
      },
    });
  }

  // Called from the user's click, so the site prompt is tied to it.
  static async requestSite(chromeApi, url) {
    const pattern = sitePattern(url);
    if (!pattern) return false;
    return chromeApi.permissions.request({ origins: [pattern] }).catch(() => false);
  }

  // An agent's request from Noyau's inbox: a new tab in the window the user last used, already known to the server.
  async open(url) {
    const tab = await this.chromeApi.tabs.create({ url, active: true });
    this.tabId = tab.id;
    this.remote = this.driver();
    return this.start({ url, title: "" });
  }

  async start({ url, title }) {
    this.page = { url, title };
    if (!this.requested) {
      this.granted.add(sitePattern(url));
      this.sites.add(sitePattern(url));
      await this.client.lendStart({ sessionId: this.sessionId, url, title });
    }
    await this.remember(true);
    await this.mark(true);
    // Any new page in the tab (a link, a form, the user) gets the indicator back; a closed tab ends the lending.
    this.onTabUpdated = (id, change) => {
      if (id !== this.tabId || change.status !== "complete" || this.stopped) return;
      void this.mark(true);
      void this.remote.pageLoaded();
    };
    this.onTabRemoved = (id) => { if (id === this.tabId) void this.end("closed"); };
    this.chromeApi.tabs.onUpdated.addListener(this.onTabUpdated);
    this.chromeApi.tabs.onRemoved?.addListener(this.onTabRemoved);
    if (!this.requested) this.port = this.chromeApi.runtime.connect?.({ name: `lend:${this.tabId}:${this.sessionId}` });
    this.onChange();
    void this.loop();
    return this;
  }

  async loop() {
    while (!this.stopped) {
      let action;
      try {
        action = await this.client.lendNext(this.sessionId);
      } catch (error) {
        if (this.stopped) return;
        if (error instanceof ApiError && (error.status === 410 || error.code === "revoked")) { await this.end("ended"); return; }
        await this.sleep(RETRY_MS);
        continue;
      }
      // An extension call between long polls keeps the background's service worker alive while the agent works.
      await this.chromeApi.runtime?.getPlatformInfo?.().catch(() => {});
      if (!action || this.stopped) continue;
      const outcome = await this.run(action).catch((error) => ({ ok: false, code: error?.code || "failed" }));
      if (this.stopped) return;
      await this.client.lendResult(this.sessionId, { id: action.id, ...outcome, page: this.page }).catch(() => {});
      this.onChange();
    }
  }

  async currentTab() {
    try {
      return await this.chromeApi.tabs.get(this.tabId);
    } catch {
      await this.end("closed");
      throw Object.assign(new Error("The lent tab was closed."), { code: "not-web" });
    }
  }

  async allowed(url) {
    const pattern = sitePattern(url);
    if (!pattern) return false;
    // This lending's own Allows, a site the user allowed once for every agent, or, unless the user asks to Allow
    // each new site, any public web site.
    const known = this.sites.has(pattern) || (await rememberedSites(this.chromeApi)).includes(pattern);
    if (!known && (!autoAllowable(url, this.serverOrigin) || (await askingFirst(this.chromeApi)))) return false;
    return this.chromeApi.permissions.contains({ origins: [pattern] }).catch(() => false);
  }

  async run(action) {
    // From Noyau, not the agent: someone watches the tab, the user drives it from there, or who holds it changed.
    if (action.type === "watch") {
      await (action.on ? this.remote.watch(action.maxWidthPx) : this.remote.stop());
      return { ok: true };
    }
    if (action.type === "control") return this.handOver(action.controller);
    // The user allowed the waiting site from Noyau (signed in there): Chrome already grants it through the manifest.
    if (action.type === "allow") return { ok: await this.allowSite(action.site) };
    // "Show in Chrome" from Noyau: the tab and its window come to the front.
    if (action.type === "focus") {
      await this.remote.show();
      return { ok: true };
    }
    if (action.type === "input") {
      // Taps that arrive once the user handed the tab back (a queued one, a stale view) are dropped: only Take over gives control.
      if (this.controller !== "user") return { ok: false, code: "not-driving" };
      return this.remote.input(action.input || {});
    }
    if (this.controller === "user") return { ok: false, code: "taken-over" };
    // Only Noyau sends this, for a tab it opened itself: never one the user lent.
    if (action.type === "close") {
      if (!this.requested) return { ok: false, code: "failed" };
      await this.chromeApi.tabs.remove(this.tabId);
      return { ok: true };
    }
    const tab = await this.currentTab();
    // Without access to the page Chrome hides its address: the tab left the sites the user allowed.
    // A tab the agent asked for starts on a site not allowed yet: Chrome hides its address, the opened page names it.
    if (!tab.url || !(await this.allowed(tab.url))) return this.needs(tab.url || (this.requested ? this.page.url : ""));
    if (this.approval && action.type !== "navigate") { this.approval = null; this.onChange(); }
    this.page = { url: tab.url, title: tab.title || "" };
    if (action.type === "navigate") {
      if (siteOf(action.url) === siteOf(this.serverOrigin)) return { ok: false, code: "blocked" };
      if (!(await this.allowed(action.url))) return this.needs(action.url);
      this.approval = null;
      this.step(`Opened ${new URL(action.url).host}`);
      await this.navigate(() => this.chromeApi.tabs.update(this.tabId, { url: action.url }));
      return { ok: true };
    }
    if (["back", "forward", "reload"].includes(action.type)) {
      const call = { back: "goBack", forward: "goForward", reload: "reload" }[action.type];
      this.step(action.type === "reload" ? "Reloaded the page" : `Went ${action.type}`);
      await this.navigate(() => this.chromeApi.tabs[call](this.tabId));
      return { ok: true };
    }
    const [injected] = await this.chromeApi.scripting.executeScript({ target: { tabId: this.tabId }, func: operateInTab, args: [action] });
    const outcome = injected?.result || { ok: false, code: "failed" };
    if (outcome.ok) {
      this.step({ read: "Read the page", click: "Clicked", type: "Typed in a field", press: `Pressed ${action.key}`, scroll: "Scrolled", capture: "Saved a value to the vault" }[action.type] || action.type);
      // A click may start a navigation: give it a moment, then report where the tab is.
      if (action.type === "click" || action.type === "press") await this.sleep(SETTLE_MS);
      await this.refreshPage();
    }
    return outcome;
  }

  needs(url) {
    this.approval = { site: siteOf(url) };
    // Given back when this lending ends, like the sites allowed when lending.
    if (this.approval.site) this.granted.add(sitePattern(url));
    this.onChange();
    void this.remember(true);
    return { ok: false, code: "needs-approval", site: this.approval.site };
  }

  step(text) {
    this.lastStep = text;
    this.onChange();
  }

  async refreshPage() {
    const tab = await this.chromeApi.tabs.get(this.tabId).catch(() => null);
    if (tab?.url) this.page = { url: tab.url, title: tab.title || "" };
  }

  async navigate(start) {
    const loaded = new Promise((resolve) => {
      const timer = setTimeout(done, LOAD_TIMEOUT_MS);
      const chromeApi = this.chromeApi;
      const tabId = this.tabId;
      function listener(id, change) { if (id === tabId && change.status === "complete") done(); }
      function done() { clearTimeout(timer); chromeApi.tabs.onUpdated.removeListener(listener); resolve(); }
      chromeApi.tabs.onUpdated.addListener(listener);
    });
    await start();
    await loaded;
    await this.refreshPage();
    await this.mark(true);
  }

  // Badge on the toolbar icon for that tab, and the bar on the page; the page part fails quietly off allowed sites.
  async mark(on) {
    const action = this.chromeApi.action;
    await action?.setBadgeText({ tabId: this.tabId, text: on ? "ON" : "" }).catch(() => {});
    if (on) {
      await action?.setBadgeBackgroundColor({ tabId: this.tabId, color: BADGE_COLOR }).catch(() => {});
      await action?.setBadgeTextColor?.({ tabId: this.tabId, color: "#0c0d0c" }).catch(() => {});
    }
    await action?.setTitle({ tabId: this.tabId, title: on ? `${this.agentName || "An agent"} is using this tab. Open Noyau to stop.` : "Open Noyau" }).catch(() => {});
    await this.chromeApi.scripting.executeScript({ target: { tabId: this.tabId }, func: lendIndicator, args: [on] }).catch(() => {});
  }

  // A requested tab is kept in local storage: a restarted worker, or the extension reloaded by an update, drives
  // the same tab again (same page, nothing reloaded); the panel shows its Allow.
  async remember(on) {
    const storage = this.requested && this.chromeApi.storage?.local;
    if (!storage) return;
    const saved = (await storage.get(AGENT_TABS_KEY).catch(() => ({})))?.[AGENT_TABS_KEY] || {};
    if (on) saved[this.sessionId] = { tabId: this.tabId, agentName: this.agentName, approval: this.approval?.site || "", site: siteOf(this.page.url), controller: this.controller };
    else delete saved[this.sessionId];
    await storage.set({ [AGENT_TABS_KEY]: saved }).catch(() => {});
  }

  async allow() {
    const site = this.approval?.site;
    if (!site) return false;
    const granted = await Lending.requestSite(this.chromeApi, site);
    if (granted) await this.allowSite(site);
    this.onChange();
    return granted;
  }

  async allowSite(site) {
    if (!site || this.approval?.site !== site) return false;
    const pattern = `${site}/*`;
    if (!(await this.chromeApi.permissions.contains({ origins: [pattern] }).catch(() => false))) return false;
    this.sites.add(pattern);
    this.approval = null;
    await rememberSite({ chromeApi: this.chromeApi, client: this.client, site });
    await this.remember(true);
    this.onChange();
    return true;
  }

  dismissApproval() {
    this.approval = null;
    this.onChange();
  }

  async setController(controller) {
    if (this.stopped || this.controller === controller) return;
    this.controller = controller;
    this.onChange();
    await this.client.lendControl(this.sessionId, controller).catch(() => {});
  }

  // The user took the tab over (or handed it back) from Noyau: they drive it there, so their current Chrome tab,
  // often Noyau itself, stays in front. "Show in Chrome" brings the lent one forward.
  async handOver(controller) {
    if (!["agent", "user"].includes(controller)) return { ok: false, code: "failed" };
    this.controller = controller;
    this.onChange();
    return { ok: true };
  }

  // Stop from the panel, the page or Noyau: the agent loses the tab, the indicator goes, site access is given back.
  async end(reason = "stopped") {
    if (this.stopped) return;
    this.stopped = true;
    this.endReason = reason;
    this.chromeApi.tabs.onUpdated.removeListener(this.onTabUpdated);
    this.chromeApi.tabs.onRemoved?.removeListener(this.onTabRemoved);
    this.port?.postMessage?.({ stopped: true });
    this.port?.disconnect?.();
    await this.remote.stop();
    if (reason !== "closed") await this.remote.restorePlace();
    if (reason !== "ended") await this.client.lendStop(this.sessionId).catch(() => {});
    await this.mark(false);
    await this.remember(false);
    const serverPattern = sitePattern(this.serverOrigin);
    // A site allowed for every agent keeps Chrome's access: the next lending does not ask again.
    const kept = new Set(await rememberedSites(this.chromeApi));
    const sites = [...this.granted].filter((pattern) => pattern && pattern !== serverPattern && !kept.has(pattern));
    // One by one: Chrome refuses to remove a site the manifest always grants, and that must not keep the others.
    for (const pattern of sites) await this.chromeApi.permissions.remove({ origins: [pattern] }).catch(() => {});
    this.onChange();
  }
}
