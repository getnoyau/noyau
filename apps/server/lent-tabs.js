// SPDX-License-Identifier: AGPL-3.0-only
// A Chrome tab the user lent to one agent from Noyau for Chrome. The agent drives it with the mission-browser commands;
// the extension pulls each action (long poll), runs it in the tab and posts the result. Nothing runs without a lending.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { EXTENSION_SCOPE } from "./api-tokens.js";
import { cleanPageUrl } from "./chrome-extension.js";
import { BrowserAsks, MAX_NOTE_CHARS } from "./mission-browser/ask.js";
import { BAD_ENTRY_NAME, CODE_FIELD, NOT_A_CODE_FIELD, NOT_A_PASSWORD_FIELD, generatePassword, vaultDraft } from "./mission-browser/secrets.js";
import { maskPage, maskText, onlySecret, checkedKey } from "./mission-browser/secret-mask.js";
import { ALLOWED_KEYS, missionBrowserUrl } from "./mission-browser/session.js";
import { validSessionId } from "./tmux.js";

const POLL_WAIT_MS = 25_000;
const ACTION_TIMEOUT_MS = 30_000;
const NAVIGATION_TIMEOUT_MS = 45_000;
// No poll for this long: the panel was closed or the browser went away, the lending ends.
const IDLE_STOP_MS = 60_000;
// A paired extension that polled its inbox this recently can take a hand-over.
const ONLINE_MS = 90_000;
// A hand-over outlives a sleeping Chrome worker (woken by its 30 s alarm): it ends only when the tab is closed or Chrome is gone this long.
const HANDOVER_IDLE_MS = 3 * 60_000;
// A paired browser seen within this can still take a page. A running Chrome is seen far more often (25 s long poll, a
// sleeping worker woken by its 30 s alarm, a stalled listener replaced after 90 s); past it a waiting page is dropped anyway.
const SEEN_MS = HANDOVER_IDLE_MS;
// An offered hand-over the extension has not started driving yet is offered again after this long:
// the long poll that took it may belong to a worker Chrome stopped meanwhile.
const REOFFER_MS = 8000;
const LOST_TAB_MS = POLL_WAIT_MS + 20_000;
const MAX_STEPS = 100;
const MAX_SELECTOR_CHARS = 500;
const MAX_TYPED_CHARS = 5000;
const MAX_SCROLL_PX = 5000;
const MAX_TEXT_CHARS = 20_000;
const MAX_CONTROLS = 150;
const ACTIONS = new Set(["navigate", "click", "type", "press", "scroll", "back", "forward", "reload"]);
const USER_INPUTS = new Set(["click", "type", "press", "release", "scroll", "back", "reload"]);
// A JPEG of the lent tab, already scaled to the watching screen by the extension.
const MAX_FRAME_CHARS = 1_500_000;
const MAX_FRAME_SIDE_PX = 8192;
// An image sent into a file field of the lent tab (avatar, banner), as base64.
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const UPLOAD_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
// What the extension says about driving the tab from Noyau (chrome.debugger): the pane explains each one.
const REMOTE_STATES = new Set(["off", "starting", "on", "hidden", "needs-permission", "canceled", "unavailable"]);

export const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, code });

// What the extension may answer instead of a result; the wording the agent sees is the server's.
const EXTENSION_ERRORS = {
  "needs-approval": [409, (site) => `${site || "This site"} is not allowed in the lent tab yet. The user allows it from Noyau (the run or the agent's browser) or in the Noyau panel in Chrome; ask them with noyau-browser ask, then retry.`],
  "sensitive-field": [403, () => "This is a password, payment or one-time-code field. Ask the user to fill it in themselves."],
  "not-found": [404, () => "No element matches this selector in the lent tab. Run read again."],
  "taken-over": [409, () => "The user has taken over the lent tab. Stop acting in it and do not retry: wait, without working on this step, for the message saying they handed it back; then read the page again before acting."],
  "not-driving": [409, () => "The agent drives this tab: take it over first."],
  blocked: [403, () => "The lent tab cannot open Noyau itself."],
  "not-web": [409, () => "The lent tab is not on a web page right now."],
  "no-remote": [409, () => "Driving this tab from Noyau is off: allow it in the Noyau panel in Chrome."],
  "wrong-site": [409, () => "The page changed just before typing, so nothing was typed. Read the page again, or hand over with ask."],
  "no-file-field": [404, () => "No file field matches this selector in the lent tab. Run read again and pick the file input or its button."],
};

const text = (value, limit) => String(value ?? "").slice(0, limit);
const EXTENSION_MANIFEST = new URL("../chrome-extension/manifest.json", import.meta.url);
const siteOf = (url) => { try { return new URL(url).origin; } catch { return ""; } };

export const passwordSelector = (selector) => heldTo('input[type="password"]', selector, NOT_A_PASSWORD_FIELD);
export const codeSelector = (selector) => heldTo(CODE_FIELD, selector, NOT_A_CODE_FIELD);

// The agent's selector, held to one kind of field by CSS itself: every installed extension enforces it, without an update.
// One that closes a bracket it did not open would escape the condition, so it must be balanced.
function heldTo(kind, selector, refusal) {
  const wanted = String(selector || "").trim();
  const closers = { "(": ")", "[": "]" };
  const open = [];
  let quote = null;
  let isBalanced = Boolean(wanted) && wanted.length <= MAX_SELECTOR_CHARS && !/[\p{Cc}{}]|\/\*|\\$/u.test(wanted);
  for (let index = 0; isBalanced && index < wanted.length; index += 1) {
    const char = wanted[index];
    if (char === "\\") index += 1;
    else if (quote) quote = char === quote ? null : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (closers[char]) open.push(closers[char]);
    else if (char === ")" || char === "]") isBalanced = open.pop() === char;
  }
  if (!isBalanced || quote || open.length) throw fail(refusal, 403);
  return `${kind}:is(${wanted})`;
}

// Everything the extension returns is the page's content: capped and reshaped here, never passed through as is.
function cleanRead(result = {}) {
  const controls = Array.isArray(result.controls) ? result.controls.slice(0, MAX_CONTROLS) : [];
  const body = text(result.text, MAX_TEXT_CHARS * 2);
  return {
    title: text(result.title, 300),
    text: body.slice(0, MAX_TEXT_CHARS),
    isTruncated: Boolean(result.isTruncated) || body.length > MAX_TEXT_CHARS,
    controls: controls.map((control) => ({
      tag: text(control?.tag, 20),
      type: text(control?.type, 30),
      label: text(control?.label, 80),
      href: cleanPageUrl(control?.href),
      selector: text(control?.selector, MAX_SELECTOR_CHARS),
      center: { x: Math.round(Number(control?.center?.x) || 0), y: Math.round(Number(control?.center?.y) || 0) },
      ...(control?.inMenu === true ? { inMenu: true } : {}),
    })),
  };
}

export function validLentAction(action, blockedPorts = []) {
  const type = String(action?.type || "");
  if (!ACTIONS.has(type)) throw fail("Unknown browser action.");
  if (type === "navigate") {
    const target = missionBrowserUrl(action.url, blockedPorts);
    if (!target) throw fail("Only http(s) addresses are allowed, and never Noyau itself.");
    return { type, url: cleanPageUrl(target.toString()) };
  }
  if (type === "click") {
    if (action.selector) return { type, selector: text(action.selector, MAX_SELECTOR_CHARS) };
    const x = Math.round(Number(action.x));
    const y = Math.round(Number(action.y));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 10_000 || y > 10_000) throw fail("Point outside the page.");
    return { type, x, y };
  }
  if (type === "type") return { type, selector: action.selector ? text(action.selector, MAX_SELECTOR_CHARS) : undefined, text: text(action.text, MAX_TYPED_CHARS), secret: Boolean(action.secret) };
  if (type === "press") {
    const key = String(action.key || "");
    if (!ALLOWED_KEYS.test(key)) throw fail("Unknown key.");
    return { type, key };
  }
  if (type === "scroll") return { type, deltaY: Math.max(-MAX_SCROLL_PX, Math.min(MAX_SCROLL_PX, Number(action.deltaY) || 0)) };
  return { type };
}

// The user's own taps and keys from the Noyau pane, replayed in the lent tab as real input (chrome.debugger).
export function validUserInput(input) {
  const type = String(input?.type || "");
  if (!USER_INPUTS.has(type)) throw fail("Unknown browser action.");
  const point = () => {
    const x = Math.round(Number(input.x));
    const y = Math.round(Number(input.y));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 10_000 || y > 10_000) throw fail("Point outside the page.");
    return { x, y };
  };
  if (type === "click") return { type, ...point() };
  if (type === "type") return { type, text: text(input.text, MAX_TYPED_CHARS), ...(input.paste ? { paste: true } : {}) };
  if (type === "press") {
    const key = String(input.key || "");
    if (!ALLOWED_KEYS.test(key)) throw fail("Unknown key.");
    return { type, key };
  }
  if (type === "scroll") return { type, deltaY: Math.max(-MAX_SCROLL_PX, Math.min(MAX_SCROLL_PX, Number(input.deltaY) || 0)) };
  return { type };
}

export class LentTab {
  // mode "handover": a tab Noyau opened in the user's Chrome for the user alone (no agent action, no read).
  // requested: the agent asked Noyau to open this tab in the user's Chrome; the extension's background drives it.
  constructor({ sessionId, profileId, tokenId, url, title, now, mode = "lend", requested = false }) {
    Object.assign(this, { sessionId, profileId, tokenId, now, mode, requested });
    this.url = url;
    this.title = title;
    this.startedAtMs = now();
    this.lastPollAtMs = now();
    this.controller = "agent";
    this.steps = [];
    this.queue = [];
    this.pending = new Map();
    this.waiters = new Set();
    this.stopped = false;
    this.asks = new BrowserAsks({ now });
    // listener -> widest frame its screen can use (px); the extension streams only while someone watches.
    this.subscribers = new Map();
    // type -> the last watch/control message and when a poll took it, until the extension answers.
    this.signals = new Map();
    this.watchWidthPx = null;
    this.lastFrame = null;
    this.remote = "off";
    this.askSaved = [];
    this.vaultDraft = null;
    this.approval = null;
    this.draftValue = null;
    if (mode === "handover") this.controller = "user";
  }

  get ask() {
    return this.asks.current;
  }

  state() {
    return {
      lent: true,
      handover: this.mode === "handover",
      requested: this.requested,
      url: this.url,
      title: this.title,
      site: siteOf(this.url),
      controller: this.controller,
      startedAtMs: this.startedAtMs,
      steps: this.steps.slice(-10),
      remote: this.remote,
      widthPx: this.lastFrame?.widthPx || null,
      heightPx: this.lastFrame?.heightPx || null,
      // A hand-over shows the question the agent is waiting on in its own browser, while it still waits.
      ask: this.ask || this.relayedAskView(),
      askWithdrawn: Boolean(this.relayedAsk && !this.relayedAskView()),
      botCheck: null,
      canGoBack: true,
      vaultDraft: this.vaultDraft,
      vaultSaved: this.vaultSaved || null,
      approval: this.approval || null,
    };
  }

  // The user, signed in to Noyau, allows the site the agent waits for; the extension checks it is that very site.
  allowSite(site) {
    if (this.mode !== "lend") throw fail("This tab is the user's own.", 409);
    if (!this.approval || this.approval.site !== siteOf(site)) throw fail("No site waits for an Allow in this tab.", 409);
    this.signal({ type: "allow", site: this.approval.site });
    this.approval = null;
    this.changed();
    return this.state();
  }

  askView() {
    return this.ask ? { ...this.ask, lent: true, url: this.url } : null;
  }

  // askOf reads the agent's live ask: one it withdrew (timeout, cancel) or lost (browser closed) stops showing.
  relayedAskView() {
    if (!this.relayedAsk) return null;
    if (!this.askOf) return this.relayedAsk;
    const ask = this.askOf();
    return ask ? { id: ask.id, reason: ask.reason, atMs: ask.atMs } : null;
  }

  broadcast(event, payload) {
    for (const listener of this.subscribers.keys()) {
      try { listener(event, payload); } catch { /* a closed stream drops itself on close */ }
    }
  }

  changed() {
    this.broadcast("state", this.state());
  }

  // A message to the extension that nobody awaits: start or stop streaming, who drives.
  // Kept until the extension answers it: a poll whose worker Chrome stopped never will, so it goes out again.
  signal(message) {
    if (this.stopped) return;
    this.queue = this.queue.filter((entry) => entry.type !== message.type);
    const entry = { id: crypto.randomUUID(), ...message };
    this.signals.set(message.type, { entry, sentAtMs: null });
    this.queue.push(entry);
    for (const wake of this.waiters) wake();
  }

  take() {
    for (const signal of this.signals.values()) {
      if (signal.sentAtMs === null || signal.sentAtMs > this.now() - REOFFER_MS || this.queue.includes(signal.entry)) continue;
      signal.sentAtMs = null;
      this.queue.push(signal.entry);
    }
    const entry = this.queue.shift() || null;
    const signal = entry && this.signals.get(entry.type);
    if (signal?.entry === entry) {
      signal.sentAtMs = this.now();
      const retry = setTimeout(() => { for (const wake of [...this.waiters]) wake(); }, REOFFER_MS + 50);
      retry.unref?.();
    }
    return entry;
  }

  wantedWidthPx() {
    const hints = [...this.subscribers.values()];
    return hints.length ? Math.max(...hints) : null;
  }

  refreshWatch() {
    const widthPx = this.wantedWidthPx();
    if (widthPx === this.watchWidthPx) return;
    this.watchWidthPx = widthPx;
    this.signal(widthPx ? { type: "watch", on: true, maxWidthPx: widthPx } : { type: "watch", on: false });
  }

  subscribe(listener, { maxWidthPx } = {}) {
    const hint = Number(maxWidthPx);
    this.subscribers.set(listener, Number.isFinite(hint) && hint > 0 ? Math.round(Math.max(240, Math.min(MAX_FRAME_SIDE_PX, hint))) : 1280);
    listener("state", this.state());
    if (this.lastFrame) listener("frame", this.lastFrame);
    this.refreshWatch();
    return () => {
      this.subscribers.delete(listener);
      this.refreshWatch();
    };
  }

  // A frame from the extension: the size is the page's (CSS px), the image may be smaller.
  pushFrame({ data, widthPx, heightPx } = {}) {
    const image = String(data || "");
    const width = Math.round(Number(widthPx));
    const height = Math.round(Number(heightPx));
    if (!image || image.length > MAX_FRAME_CHARS || !/^[A-Za-z0-9+/]+=*$/.test(image)) throw fail("Not a frame.");
    if (!(width > 0 && width <= MAX_FRAME_SIDE_PX && height > 0 && height <= MAX_FRAME_SIDE_PX)) throw fail("Not a frame.");
    // A frame sent before Chrome stopped drawing the tab, arriving after it said so: an old picture, not a live one.
    if (this.remote === "hidden") return { watching: this.subscribers.size > 0 };
    const sizeChanged = width !== this.lastFrame?.widthPx || height !== this.lastFrame?.heightPx;
    this.lastFrame = { data: image, widthPx: width, heightPx: height, atMs: this.now() };
    if (sizeChanged) this.changed();
    this.broadcast("frame", this.lastFrame);
    return { watching: this.subscribers.size > 0 };
  }

  setRemote(status, page) {
    if (!REMOTE_STATES.has(status)) throw fail("Unknown state.");
    const url = cleanPageUrl(page?.url);
    if (url) { this.url = url; this.title = text(page?.title, 300); }
    this.remote = status;
    if (status !== "on") this.lastFrame = null;
    // Chrome stopped streaming on its side (a restarted worker, a lost debugger): ask again if someone still watches.
    if (status === "off" && this.subscribers.size) { this.watchWidthPx = null; this.refreshWatch(); }
    this.changed();
    return this.state();
  }

  logStep(actor, action, detail = {}) {
    const step = { atMs: this.now(), actor, action, ...detail, url: maskText(this.url) };
    this.steps.push(step);
    if (this.steps.length > MAX_STEPS) this.steps.shift();
    return step;
  }

  dispatch(action) {
    if (this.stopped) return Promise.reject(fail("The user stopped lending this tab.", 410, "stopped"));
    const id = crypto.randomUUID();
    const timeoutMs = action.type === "navigate" ? NAVIGATION_TIMEOUT_MS : ACTION_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.queue = this.queue.filter((entry) => entry.id !== id);
        reject(fail(this.requested ? "Chrome did not answer in time: is the computer awake and Chrome open?" : "The lent tab did not answer in time. The Noyau panel may be closed.", 504, "timeout"));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer, action });
      this.queue.push({ id, ...action });
      for (const wake of this.waiters) wake();
    });
  }

  async act(actor, rawAction, { blockedPorts = [] } = {}) {
    this.assertAgentCanAct(actor);
    const action = validLentAction(rawAction, blockedPorts);
    await this.dispatch(action);
    const detail = action.type === "navigate" ? { target: action.url }
      : action.type === "type" ? { selector: action.selector, text: action.secret ? "•••" : action.text }
      : action.type === "click" ? (action.selector ? { selector: action.selector } : { x: action.x, y: action.y })
      : action.type === "press" ? { key: action.key }
      : action.type === "scroll" ? { deltaY: action.deltaY }
      : {};
    const step = this.logStep(actor, action.type, detail);
    this.changed();
    return step;
  }

  // The user drives from the pane: only while they hold the tab, and never logged with what they typed.
  async input(rawInput) {
    const input = validUserInput(rawInput);
    // The agent drives: a tap on the frames is ignored, never a take-over (only the Take over button gives control).
    if (this.controller !== "user") return { ignored: true, controller: this.controller };
    await this.dispatch({ type: "input", input });
    if (input.type === "release") return { released: true };
    // What the user typed or pasted never reaches the log: only where they tapped, the key, the scroll.
    const detail = input.type === "press" ? { key: input.key } : input.type === "scroll" ? { deltaY: input.deltaY } : input.type === "click" ? { x: input.x, y: input.y } : {};
    const step = this.logStep("user", input.paste ? "paste" : input.type, detail);
    this.broadcast("step", step);
    return step;
  }

  // The agent asks the user to act in the tab: it is handed over until the user hands it back.
  requestUser(reason) {
    if (this.ask) this.settleAsk("replaced");
    const ask = this.asks.request(reason);
    this.setController("user", { notify: true });
    this.logStep("agent", "ask", { note: ask.reason });
    this.changed();
    return this.askView();
  }

  settleAsk(status, extra = {}) {
    if (!this.ask) return null;
    const outcome = this.asks.settle(status, { url: maskText(this.url), lent: true, vaultSaved: this.askSaved, ...extra });
    this.askSaved = [];
    this.changed();
    return outcome;
  }

  waitForAsk(id, waitMs) {
    return this.asks.wait(id, waitMs);
  }

  cancelAsk(id) {
    this.asks.assertWaiting(id);
    return this.settleAsk("cancelled");
  }

  assertAgentCanAct(actor) {
    if (this.mode === "handover") throw fail("This tab is the user's own: agents never act in it.", 403);
    if (actor === "agent" && this.controller === "user") throw fail(EXTENSION_ERRORS["taken-over"][1](), 409, "taken-over");
  }

  async readPage() {
    return this.dispatch({ type: "read" });
  }

  // The address of the page at this moment, from a new read: the last one known may be of a page left since.
  async addressNow() {
    this.assertAgentCanAct("agent");
    this.seenUrl = null;
    await this.readPage();
    if (!this.seenUrl) throw fail("The address of this page could not be read, so nothing was typed. Read the page again, or hand over with ask.", 409, "no-address");
    return this.seenUrl;
  }

  // The value goes to the extension, which types it even in a password field; never into the step log or to the agent.
  async typeSecret(actor, selector, value, { isPasswordOnly = false, isCode = false, assertPlace = null } = {}) {
    const target = isPasswordOnly ? passwordSelector(selector) : isCode ? codeSelector(selector) : selector ? text(selector, MAX_SELECTOR_CHARS) : undefined;
    // host: the extension looks again at the page it types in; one from before that check types as it always did.
    const host = assertPlace?.(this.url);
    await this.dispatch({ type: "fill", selector: target, text: value, ...(host ? { host } : {}) }).catch((error) => {
      throw (isPasswordOnly || isCode) && error.code === "not-found" ? fail(isCode ? NOT_A_CODE_FIELD : NOT_A_PASSWORD_FIELD, 403) : error;
    });
  }

  async fillSecret(actor, { name, username, email, url, notes, generate = true, selector, length, assertPlace = null } = {}, store = null) {
    this.assertAgentCanAct(actor);
    const value = generate ? generatePassword(length) : null;
    const draft = vaultDraft({ name, username, email, url, notes, hasPassword: Boolean(value), pageUrl: this.url, now: this.now() });
    if (!draft) throw fail(BAD_ENTRY_NAME);
    // Stored before it is typed: an account must never exist whose password lives only in this process.
    const stored = value && store ? await Promise.resolve().then(() => store({ name: draft.name, username: draft.username, email: draft.email, url: draft.url, notes: draft.notes, password: value })).then((result) => ({ pending: Boolean(result?.pending) }), (error) => ({ error: error.message })) : null;
    if (value) await this.typeSecret(actor, selector || (assertPlace ? "input[type='password']" : undefined), value, { isGenerated: true, isPasswordOnly: Boolean(assertPlace), assertPlace });
    const saved = Boolean(stored && !stored.error);
    this.draftValue = saved ? null : value;
    this.vaultDraft = saved ? null : draft;
    this.vaultSaved = saved ? { name: draft.name, pending: stored.pending, atMs: this.now() } : null;
    this.logStep(actor, "fill-secret", { name: draft.name, selector: selector ? String(selector) : undefined });
    this.changed();
    if (!stored) return { name: draft.name, filled: Boolean(value) };
    return saved ? { name: draft.name, filled: true, saved: true, pending: stored.pending } : { name: draft.name, filled: true, saved: false, reason: stored.error };
  }

  // site.assertPlace(address), site.note(): see fillSecretAt (screen-control/session.js); the extension types in one step.
  async fillFromVault(actor, { entry, secret = "password", selector, isPasswordOnly = false, isCode = false, site = null }, useValue) {
    this.assertAgentCanAct(actor);
    const result = await useValue({ entry, name: secret }, (value) => this.typeSecret(actor, selector, value, { isPasswordOnly, isCode, ...(site ? { assertPlace: site.assertPlace, note: site.note() } : {}) }));
    this.logStep(actor, "fill-secret", { name: result.service, secrets: [result.secret], selector: selector ? String(selector) : undefined });
    this.changed();
    return { name: result.service, secret: result.secret, filled: true };
  }

  // What a field holds now, for Noyau's own check of an answer it types. The extension says "not found" of an empty one.
  async fieldText(selector) {
    try { return String((await this.dispatch({ type: "capture", selector: text(selector, MAX_SELECTOR_CHARS) }))?.value ?? ""); } catch (error) {
      if (error.code === "not-found") return "";
      throw error;
    }
  }

  // A key the page shows, read by the extension and stored in the vault at once: the agent gets the names back, never the value.
  async captureSecret(actor, { name, secret, selector, shape }, store) {
    this.assertAgentCanAct(actor);
    const value = selector
      ? String((await this.dispatch({ type: "capture", selector: text(selector, MAX_SELECTOR_CHARS) }))?.value ?? "").trim()
      : onlySecret(cleanRead(await this.dispatch({ type: "read" })), shape);
    if (!value) throw fail("That element shows no value.", 404);
    const saved = await store(checkedKey(this, value, { shape }));
    this.logStep(actor, "save-secret", { name: saved.service, secrets: [secret], ...(selector ? { selector: text(selector, MAX_SELECTOR_CHARS) } : {}) });
    this.changed();
    return { name: saved.service, secret, saved: true, pending: Boolean(saved.pending) };
  }

  draftPassword() {
    if (!this.vaultDraft) throw fail("Nothing is waiting to be saved.", 404);
    return { value: this.draftValue || "" };
  }

  discardDraft() {
    this.vaultDraft = null;
    this.vaultSaved = null;
    this.draftValue = null;
    this.changed();
    return this.state();
  }

  noteVaultSave({ entry, secrets }) {
    const saved = { entry, secrets };
    this.askSaved.push(saved);
    this.vaultDraft = null;
    this.draftValue = null;
    this.logStep("user", "vault", { name: entry, secrets });
    this.changed();
    return saved;
  }

  // An image from the agent's working folder, put into the page's file field by the extension.
  async upload(actor, { selector, name, bytes }) {
    this.assertAgentCanAct(actor);
    const type = UPLOAD_TYPES[String(name).split(".").pop().toLowerCase()];
    if (!type) throw fail("Only PNG, JPG, WebP or GIF images can be uploaded.");
    if (!bytes?.length || bytes.length > MAX_UPLOAD_BYTES) throw fail("The image is empty or larger than 15 MB.");
    await this.dispatch({ type: "upload", selector: text(selector, MAX_SELECTOR_CHARS), name: text(name, 120), mime: type, data: Buffer.from(bytes).toString("base64") });
    const step = this.logStep(actor, "upload", { selector: text(selector, MAX_SELECTOR_CHARS), name: text(name, 120) });
    this.changed();
    return step;
  }

  async read() {
    if (this.mode === "handover") throw fail("This tab is the user's own: agents never read it.", 403);
    if (this.controller === "user") throw fail(EXTENSION_ERRORS["taken-over"][1](), 409, "taken-over");
    const result = cleanRead(await this.dispatch({ type: "read" }));
    return maskPage(this, { url: this.url, ...result, untrusted: true });
  }

  // Long poll from the extension: the next action, or null once the wait is over.
  next(waitMs = POLL_WAIT_MS) {
    this.lastPollAtMs = this.now();
    this.taken = true;
    if (this.stopped) return Promise.reject(fail("This tab is no longer lent.", 410, "stopped"));
    const ready = this.take();
    if (ready) return Promise.resolve(ready);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(done);
        this.lastPollAtMs = this.now();
        resolve(this.stopped ? null : this.take());
      };
      const timer = setTimeout(done, waitMs);
      this.waiters.add(done);
    });
  }

  complete(id, { ok, result, code, page, site } = {}) {
    const key = String(id || "");
    for (const [type, signal] of this.signals) if (signal.entry.id === key) { this.signals.delete(type); return true; }
    const entry = this.pending.get(key);
    if (!entry) return false;
    this.pending.delete(key);
    clearTimeout(entry.timer);
    const url = cleanPageUrl(page?.url);
    if (url) { this.url = url; this.seenUrl = url; this.title = text(page?.title, 300); }
    if (ok) {
      if (this.approval) { this.approval = null; this.changed(); }
      entry.resolve(result || {});
    } else {
      // The site the agent waits for: the user can allow it from Noyau, even away from this Chrome.
      if (code === "needs-approval") {
        const waiting = siteOf(site || entry.action?.url || this.url);
        if (waiting && waiting !== this.approval?.site) { this.approval = { site: waiting }; this.changed(); this.onApproval?.(this, waiting); }
      }
      const [status, message] = EXTENSION_ERRORS[code] || [502, () => "The lent tab could not do this."];
      if (code === "taken-over" && entry.action?.type !== "input" && this.controller !== "user") { this.controller = "user"; this.changed(); }
      entry.reject(fail(message(siteOf(entry.action?.url) || ""), status, code || "failed"));
    }
    return true;
  }

  // notify: the change comes from Noyau (pane, ask), so the extension panel is told; from the extension it already knows.
  setController(controller, { note, notify = false } = {}) {
    if (!["agent", "user"].includes(controller)) throw fail("Unknown controller.");
    const handedBack = controller === "agent" && this.controller === "user" && !this.ask;
    this.controller = controller;
    if (notify) this.signal({ type: "control", controller });
    if (controller === "agent" && this.ask) this.settleAsk("done", { note: String(note || "").trim().slice(0, MAX_NOTE_CHARS) });
    // Taken over at any moment, without an ask: the agent waits for a message, sent here, rather than polling.
    if (handedBack && this.mode === "lend") this.onHandBack?.(this);
    this.changed();
    return this.state();
  }

  stop() {
    this.stopped = true;
    const hadAsk = Boolean(this.ask);
    this.settleAsk("closed");
    this.broadcast("closed", { hadAsk, lent: true });
    this.subscribers.clear();
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(fail("The user stopped lending this tab.", 410, "stopped"));
      this.pending.delete(id);
    }
    this.queue = [];
    for (const wake of [...this.waiters]) wake();
  }
}

export class LentTabs {
  // pairedTokens(profileId): ids of the profile's live extension keys, listening or not.
  // onHandBack(sessionId, url): the user handed a lent tab back to its agent after taking it over without an ask.
  // onApproval(tab, site): an agent waits for the user to allow a site, so the user hears it away from Chrome.
  constructor({ now = () => Date.now(), audit = () => {}, blockedPorts = [], pairedTokens = () => [], pairedBrowsers = null, onHandBack = () => {}, onApproval = () => {} } = {}) {
    // pairedBrowsers(profileId) -> [{ id, name, lastUsedAt }]: the same keys with what names them. Without it nothing
    // says when a key was used, so pairing alone counts.
    const browsers = pairedBrowsers || ((profileId) => pairedTokens(profileId).map((id) => ({ id, name: "Chrome", lastUsedAt: now() })));
    Object.assign(this, { now, audit, blockedPorts, pairedTokens, pairedBrowsers: browsers, onHandBack, onApproval });
    this.tabs = new Map();
    // sessionId -> LentTab in "handover" mode: separate from lendings, so the agent's own browser keeps its routes.
    this.handovers = new Map();
    // tokenId -> { profileId, seenAtMs, queue, waiters }: each paired extension's long-polled inbox.
    this.inboxes = new Map();
    this.sweeper = setInterval(() => this.sweep(), 15_000);
    this.sweeper.unref?.();
  }

  lend({ sessionId, profileId, tokenId, url, title }) {
    const clean = cleanPageUrl(url);
    if (!clean) throw fail("Only a web page (http or https) can be lent.");
    this.stop(sessionId, "replaced");
    const tab = new LentTab({ sessionId, profileId, tokenId, url: clean, title: text(title, 300), now: this.now });
    tab.onHandBack = (handed) => this.onHandBack(sessionId, handed.url);
    tab.onApproval = (waiting, site) => this.onApproval(waiting, site);
    this.tabs.set(sessionId, tab);
    this.audit("chrome-extension.lend", { profileId, sessionId, tokenId, site: siteOf(clean) });
    return tab;
  }

  get(sessionId) {
    const tab = this.tabs.get(sessionId);
    // A requested tab is driven by the extension's background, which a sleeping worker may leave unpolled longer.
    if (tab && tab.lastPollAtMs < this.now() - (tab.requested ? HANDOVER_IDLE_MS : IDLE_STOP_MS)) { this.stop(sessionId, "idle"); return null; }
    return tab || null;
  }

  // The agent asks to work in the user's own Chrome: the extension opens the page in a new tab and its background
  // drives it like a lent tab. Refused when no Noyau for Chrome is paired: the caller says so, never a silent fallback.
  request({ sessionId, profileId, url, agentName = "" }) {
    const clean = cleanPageUrl(url);
    if (!clean) throw fail("Only a web page (http or https) can be opened in Chrome.");
    if (!this.extensionReachable(profileId)) throw fail(this.silentNotice(profileId) || "No Chrome is connected to Noyau on this computer. Ask the founder to turn on Computer control, or to connect Noyau for Chrome in Settings > Chrome for agents.", 409, "no-extension");
    this.stop(sessionId, "replaced");
    const tab = new LentTab({ sessionId, profileId, tokenId: this.onlineToken(profileId), url: clean, now: this.now, requested: true });
    tab.opening = { sessionId, url: clean, agentName: text(agentName, 80), drive: "agent" };
    tab.onHandBack = (handed) => this.onHandBack(sessionId, handed.url);
    tab.onApproval = (waiting, site) => this.onApproval(waiting, site);
    tab.offeredAtMs = 0;
    this.tabs.set(sessionId, tab);
    if (tab.tokenId) this.wakeInbox(tab.tokenId);
    this.audit("chrome-extension.request", { profileId, sessionId, tokenId: tab.tokenId, site: siteOf(clean) });
    return tab;
  }

  // Tabs waiting for a browser of the profile to open them: hand-overs and agent requests.
  *openings() {
    yield* this.handovers.values();
    for (const tab of this.tabs.values()) if (tab.requested) yield tab;
  }

  // The extension only reaches the lending it started.
  ownedBy(sessionId, tokenId) {
    const tab = this.get(sessionId);
    return tab && tab.tokenId === tokenId ? tab : null;
  }

  stop(sessionId, reason = "stopped") {
    const tab = this.tabs.get(sessionId);
    if (!tab) return false;
    this.tabs.delete(sessionId);
    tab.stop();
    this.audit("chrome-extension.lend-stop", { profileId: tab.profileId, sessionId, reason });
    return true;
  }

  // A revoked browser key ends its lendings at once.
  stopForToken(tokenId) {
    for (const [sessionId, tab] of this.tabs) if (tab.tokenId === tokenId) this.stop(sessionId, "revoked");
    for (const [sessionId, tab] of this.handovers) if (tab.tokenId === tokenId) this.endHandover(sessionId, "revoked");
    const inbox = this.inboxes.get(tokenId);
    this.inboxes.delete(tokenId);
    for (const wake of [...(inbox?.waiters || [])]) wake();
  }

  sweep() {
    for (const sessionId of [...this.tabs.keys()]) this.get(sessionId);
    for (const sessionId of [...this.handovers.keys()]) this.handoverOf(sessionId);
  }

  inboxOf(tokenId, profileId) {
    let inbox = this.inboxes.get(tokenId);
    if (!inbox) { inbox = { profileId, seenAtMs: 0, waiters: new Set() }; this.inboxes.set(tokenId, inbox); }
    return inbox;
  }

  // Long poll from the extension's background: the next tab Noyau wants opened, or null once the wait is over.
  inboxNext(tokenId, profileId, waitMs = POLL_WAIT_MS) {
    const inbox = this.inboxOf(tokenId, profileId);
    inbox.seenAtMs = this.now();
    this.dropLost(tokenId);
    this.claimFor(tokenId, profileId);
    const ready = this.offer(tokenId);
    if (ready) return Promise.resolve(ready);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        inbox.waiters.delete(done);
        resolve(this.offer(tokenId));
      };
      const timer = setTimeout(done, waitMs);
      timer.unref?.();
      inbox.waiters.add(done);
    });
  }

  // The extension listens but no longer polls a tab it took: it was reloaded or restarted and lost that tab,
  // so the agent's next open starts a new one instead of waiting on a tab nobody drives.
  dropLost(tokenId) {
    for (const [sessionId, tab] of this.tabs) {
      if (tab.requested && tab.taken && !tab.pending.size && tab.tokenId === tokenId && tab.lastPollAtMs < this.now() - LOST_TAB_MS) this.stop(sessionId, "lost");
    }
  }

  // The most recently seen extension of this profile, if any is listening.
  onlineToken(profileId) {
    let best = null;
    for (const [tokenId, inbox] of this.inboxes) {
      if (inbox.profileId !== profileId || inbox.seenAtMs < this.now() - ONLINE_MS) continue;
      if (!best || inbox.seenAtMs > best.seenAtMs) best = { tokenId, seenAtMs: inbox.seenAtMs };
    }
    return best?.tokenId || null;
  }

  tokenOnline(tokenId) {
    return (this.inboxes.get(tokenId)?.seenAtMs || 0) >= this.now() - ONLINE_MS;
  }

  extensionOnline(profileId) {
    return Boolean(this.onlineToken(profileId));
  }

  // Paired, even if its worker sleeps right now: a hand-over is then taken by the first of its browsers to poll.
  extensionPaired(profileId) {
    return this.extensionOnline(profileId) || this.pairedTokens(profileId).length > 0;
  }

  // The paired browser seen last, { name, seenAt }. The key's stored use outlives a restart of Noyau.
  lastSeen(profileId) {
    const seen = this.pairedBrowsers(profileId).map(({ id, name, lastUsedAt }) => ({ name, seenAt: Math.max(this.inboxes.get(id)?.seenAtMs || 0, lastUsedAt || 0) || null }));
    return seen.sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))[0] || null;
  }

  // Paired is not enough to start work: a browser must listen now or have been seen a moment ago.
  extensionReachable(profileId) {
    return this.extensionOnline(profileId) || (this.lastSeen(profileId)?.seenAt || 0) >= this.now() - SEEN_MS;
  }

  // Why a paired Chrome cannot be counted on, in one sentence; null when one answers or none is paired.
  silentNotice(profileId) {
    const last = this.extensionReachable(profileId) ? null : this.lastSeen(profileId);
    if (!last) return null;
    const when = last.seenAt ? `was last seen on ${new Date(last.seenAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : "has never been seen";
    return `"${last.name}" ${when} and is not answering. Turn on Computer control, or open Chrome there.`;
  }

  // Hand-overs sent while no browser listened go to the first paired one of the profile that polls.
  claimFor(tokenId, profileId) {
    for (const tab of this.openings()) {
      if (tab.tokenId || tab.profileId !== profileId || !this.pairedTokens(profileId).includes(tokenId)) continue;
      tab.tokenId = tokenId;
      tab.lastPollAtMs = this.now();
    }
  }

  // The next hand-over this browser should open: offered until its tab polls (the extension took it for real).
  offer(tokenId) {
    for (const tab of this.openings()) {
      if (tab.tokenId !== tokenId || tab.taken || tab.offeredAtMs > this.now() - REOFFER_MS) continue;
      tab.offeredAtMs = this.now();
      tab.lastPollAtMs = this.now();
      const retry = setTimeout(() => this.wakeInbox(tokenId), REOFFER_MS + 50);
      retry.unref?.();
      return tab.opening;
    }
    return null;
  }

  wakeInbox(tokenId) {
    for (const wake of [...(this.inboxes.get(tokenId)?.waiters || [])]) wake();
  }

  // The user asks Noyau to open a page in their own Chrome and drive it from here (a bot check, a sign-in).
  handover({ sessionId, profileId, url, title = "", agentName = "", ask = null, askOf = null }) {
    const clean = cleanPageUrl(url);
    if (!clean) throw fail("Only a web page (http or https) can be opened in Chrome.");
    const tokenId = this.onlineToken(profileId);
    if (!tokenId && !this.extensionReachable(profileId)) throw fail(this.silentNotice(profileId) || "Connect Noyau for Chrome on your computer first.", 409, "no-extension");
    this.endHandover(sessionId, "replaced");
    const tab = new LentTab({ sessionId, profileId, tokenId, url: clean, title: text(title, 300), now: this.now, mode: "handover" });
    tab.relayedAsk = ask ? { id: ask.id, reason: ask.reason, atMs: ask.atMs } : null;
    tab.askOf = askOf;
    tab.opening = { sessionId, url: clean, agentName: text(agentName, 80) };
    this.handovers.set(sessionId, tab);
    tab.offeredAtMs = 0;
    if (tokenId) this.wakeInbox(tokenId);
    this.audit("chrome-extension.handover", { profileId, sessionId, tokenId, site: siteOf(clean) });
    return tab;
  }

  handoverOf(sessionId) {
    const tab = this.handovers.get(sessionId);
    if (tab && tab.lastPollAtMs < this.now() - HANDOVER_IDLE_MS) { this.endHandover(sessionId, "idle"); return null; }
    return tab || null;
  }

  handoverOwnedBy(sessionId, tokenId) {
    const tab = this.handoverOf(sessionId);
    return tab && tab.tokenId && tab.tokenId === tokenId ? tab : null;
  }

  // The agent's ask changed (new, withdrawn, its browser closed): the user driving their Chrome sees it at once.
  refreshHandoverAsk(sessionId) {
    const tab = this.handovers.get(sessionId);
    if (tab?.relayedAsk) tab.broadcast("state", tab.state());
  }

  // The tab stays open in the user's Chrome; the extension lets go of it on its next poll (410).
  endHandover(sessionId, reason = "done") {
    const tab = this.handovers.get(sessionId);
    if (!tab) return false;
    this.handovers.delete(sessionId);
    tab.stop();
    this.audit("chrome-extension.handover-end", { profileId: tab.profileId, sessionId, reason });
    return true;
  }

  close() {
    clearInterval(this.sweeper);
    for (const sessionId of [...this.tabs.keys()]) this.stop(sessionId, "shutdown");
    for (const sessionId of [...this.handovers.keys()]) this.endHandover(sessionId, "shutdown");
    for (const inbox of this.inboxes.values()) for (const wake of [...inbox.waiters]) wake();
  }
}

export function registerLentTabRoutes(app, { lentTabs, sessionWritable, allowedSites = null }) {
  const extensionOnly = (request, response, next) => {
    if (request.apiTokenScope !== EXTENSION_SCOPE) return response.status(403).json({ error: "Only a paired browser extension can use this." });
    next();
  };
  const handle = (work) => async (request, response, next) => {
    try {
      const result = await work(request, response);
      if (result !== undefined && !response.headersSent) response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      if (error.statusCode && !response.headersSent) return response.status(error.statusCode).json({ error: error.message, code: error.code });
      next(error);
    }
  };
  // The same tab protocol for a lending and a hand-over: poll, answer, frames, sharing state, stop.
  const tabRoutes = (prefix, ownedBy, stop) => {
    const owned = (request) => {
      const sessionId = request.params.id;
      const tab = validSessionId(sessionId) ? ownedBy(sessionId, request.apiTokenId) : null;
      if (!tab) throw fail("This tab is no longer lent.", 410, "stopped");
      return tab;
    };
    app.get(`${prefix}/:id`, extensionOnly, handle((request) => owned(request).state()));
    app.get(`${prefix}/:id/next`, extensionOnly, handle(async (request, response) => {
      const action = await owned(request).next();
      if (!action) { response.set("Cache-Control", "no-store").sendStatus(204); return undefined; }
      return { action };
    }));
    app.post(`${prefix}/:id/result`, extensionOnly, handle((request) => ({ accepted: owned(request).complete(request.body?.id, request.body || {}) })));
    app.post(`${prefix}/:id/control`, extensionOnly, handle((request) => owned(request).setController(request.body?.controller, { note: request.body?.note })));
    app.post(`${prefix}/:id/frame`, extensionOnly, handle((request) => owned(request).pushFrame(request.body || {})));
    app.post(`${prefix}/:id/remote`, extensionOnly, handle((request) => owned(request).setRemote(request.body?.status, request.body?.page)));
    app.delete(`${prefix}/:id`, extensionOnly, handle((request, response) => {
      owned(request);
      stop(request.params.id);
      response.sendStatus(204);
    }));
  };

  app.post("/api/extension/lend", extensionOnly, handle((request, response) => {
    const sessionId = request.body?.sessionId;
    if (!validSessionId(sessionId) || !sessionWritable(request.profile.id, sessionId)) throw fail("Agent not found.", 404);
    const tab = lentTabs.lend({ sessionId, profileId: request.profile.id, tokenId: request.apiTokenId, url: request.body?.url, title: request.body?.title });
    response.status(201);
    return tab.state();
  }));
  // Sites the user allowed once for every agent (side panel or Noyau): the extension keeps them across lendings.
  // askFirst false (the default): agents open any web site without an Allow.
  app.get("/api/extension/sites", extensionOnly, handle(async (request) => ({
    sites: allowedSites ? (await allowedSites.list(request.profile.id)).map((entry) => entry.site) : [],
    askFirst: allowedSites ? await allowedSites.askFirst(request.profile.id) : false,
  })));
  app.post("/api/extension/sites", extensionOnly, handle(async (request) => {
    if (!allowedSites) return { added: false };
    return allowedSites.add(request.profile.id, request.body?.site);
  }));
  // The version in this Noyau's folder: an unpacked extension loaded from it reloads itself when it is behind.
  app.get("/api/extension/version", extensionOnly, handle(async () => {
    const manifest = JSON.parse(await fs.readFile(EXTENSION_MANIFEST, "utf8").catch(() => "{}"));
    return { version: String(manifest.version || "") };
  }));
  // The extension's background listens here for tabs Noyau asks it to open (hand-over); it also says it is online.
  app.get("/api/extension/handovers/next", extensionOnly, handle(async (request, response) => {
    const handover = await lentTabs.inboxNext(request.apiTokenId, request.profile.id);
    if (!handover) { response.set("Cache-Control", "no-store").sendStatus(204); return undefined; }
    return { handover };
  }));
  tabRoutes("/api/extension/lend", (id, tokenId) => lentTabs.ownedBy(id, tokenId), (id) => lentTabs.stop(id, "user"));
  tabRoutes("/api/extension/handover", (id, tokenId) => lentTabs.handoverOwnedBy(id, tokenId), (id) => lentTabs.endHandover(id, "user"));
}
