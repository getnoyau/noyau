// SPDX-License-Identifier: AGPL-3.0-only
// One mission's browser: an isolated Chromium context the agent drives and the user watches, takes over and annotates.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { detectBotCheck } from "./bot-check.js";
import { describeElementAt, probeBotCheck, readPageContent } from "./page-scripts.js";
import { Recording } from "./recording.js";
import { generatePassword, validEntryName } from "./secrets.js";

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};
const ACTION_TIMEOUT_MS = 8000;
const NAVIGATION_TIMEOUT_MS = 30_000;
const MAX_STEPS = 200;
const MAX_ANNOTATIONS = 50;
const MAX_TEXT_CHARS = 20_000;
const MAX_CONTROLS = 150;
const MAX_TYPED_CHARS = 5000;
const MAX_SCROLL_PX = 5000;
const MAX_NOTE_CHARS = 2000;
const FRAME_QUALITY = 60;
const SMALL_FRAME_QUALITY = 50;
const MIN_FRAME_WIDTH_PX = 240;
const MAX_FRAME_WIDTH_PX = 4096;
const MAX_ASK_WAIT_MS = 60_000;
const MAX_ASK_OUTCOMES = 20;
const MAX_FIELD_CHARS = 300;
const BOT_CHECK_SETTLE_MS = 400;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0"]);
export const ALLOWED_KEYS = /^(?:(?:Control|Shift|Alt|Meta)\+)*(?:[A-Za-z0-9]|Enter|Tab|Escape|Backspace|Delete|Space|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|F\d{1,2})$/;

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// Any web page, but never Noyau itself: the mission page must not reach the server that hosts it.
export function missionBrowserUrl(rawUrl, blockedPorts = []) {
  const text = String(rawUrl || "").trim();
  if (!text) return null;
  let parsed;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `http://${text}`);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return null;
  return isBlockedTarget(parsed, blockedPorts) ? null : parsed;
}

export function isBlockedTarget(parsed, blockedPorts = []) {
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return false;
  const portNumber = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  return blockedPorts.map(Number).includes(portNumber);
}

export class MissionBrowserSession {
  constructor({ sessionId, browser, dir, blockedPorts = [], viewport = "desktop", now = () => Date.now() }) {
    this.sessionId = sessionId;
    this.browser = browser;
    this.dir = dir;
    this.blockedPorts = blockedPorts;
    this.viewportName = VIEWPORTS[viewport] ? viewport : "desktop";
    this.now = now;
    this.controller = "agent";
    this.steps = [];
    this.annotations = [];
    // listener -> widest frame (px) its screen can show; null = full size.
    this.subscribers = new Map();
    this.frameWidthPx = null;
    this.ask = null;
    this.askSaved = [];
    this.askWaiters = new Set();
    this.askOutcomes = new Map();
    this.vaultDraft = null;
    this.draftValue = null;
    this.botCheck = null;
    this.botCheckTimer = null;
    this.lastFrame = null;
    this.canGoBack = false;
    this.recording = null;
    this.lastActiveAtMs = now();
  }

  get storagePath() {
    return path.join(this.dir, "storage.json");
  }

  get recordingsDir() {
    return path.join(this.dir, "recordings");
  }

  async start() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const storageState = await fs.readFile(this.storagePath, "utf8").then(JSON.parse).catch(() => undefined);
    this.context = await this.browser.newContext({ viewport: VIEWPORTS[this.viewportName], storageState, acceptDownloads: false, serviceWorkers: "block" });
    await this.context.route((url) => isBlockedTarget(url, this.blockedPorts), (route) => route.abort("blockedbyclient"));
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    this.page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    // A popup would open where nobody watches: keep the mission on one tab.
    this.context.on("page", (popup) => {
      if (popup === this.page) return;
      const target = popup.url();
      popup.close().catch(() => {});
      if (/^https?:/i.test(target)) this.page.goto(target).catch(() => {});
    });
    this.page.on("framenavigated", (frame) => {
      if (frame === this.page.mainFrame()) this.updateHistory().finally(() => this.broadcast("state", this.state()));
      this.scheduleBotCheck();
    });
    this.page.on("load", () => this.scheduleBotCheck());
    this.cdp = await this.context.newCDPSession(this.page);
    this.cdp.on("Page.screencastFrame", (frame) => this.handleFrame(frame));
    await this.startScreencast();
    return this;
  }

  // Frames no wider than the widest screen watching (a phone gets smaller, faster frames); recordings keep full size.
  wantedFrameWidth() {
    const hints = [...this.subscribers.values()];
    if (this.recording || !hints.length || hints.some((hint) => !hint)) return null;
    const widest = Math.max(...hints);
    return widest >= VIEWPORTS[this.viewportName].width ? null : widest;
  }

  async startScreencast() {
    const viewport = VIEWPORTS[this.viewportName];
    const widthPx = this.wantedFrameWidth();
    this.frameWidthPx = widthPx;
    const size = widthPx ? { maxWidth: widthPx, maxHeight: Math.round(widthPx * viewport.height / viewport.width) } : {};
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: widthPx ? SMALL_FRAME_QUALITY : FRAME_QUALITY, everyNthFrame: 1, ...size });
  }

  async refreshScreencast() {
    if (!this.cdp || this.wantedFrameWidth() === this.frameWidthPx) return;
    await this.cdp.send("Page.stopScreencast").catch(() => {});
    await this.startScreencast().catch(() => {});
  }

  handleFrame({ data, metadata, sessionId }) {
    this.cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    const atMs = this.now();
    this.lastFrame = { data, widthPx: Math.round(metadata.deviceWidth), heightPx: Math.round(metadata.deviceHeight), atMs };
    if (this.recording?.addFrame(Buffer.from(data, "base64"), atMs) && this.recording.isFull) this.stopRecording().catch(() => {});
    this.broadcast("frame", this.lastFrame);
  }

  subscribe(listener, { maxWidthPx } = {}) {
    const hint = Number(maxWidthPx);
    this.subscribers.set(listener, Number.isFinite(hint) && hint > 0 ? Math.round(Math.max(MIN_FRAME_WIDTH_PX, Math.min(MAX_FRAME_WIDTH_PX, hint))) : null);
    listener("state", this.state());
    if (this.lastFrame) listener("frame", this.lastFrame);
    // The screencast only emits on repaint: a still page would leave a new viewer waiting forever.
    else this.snapshot({ maxWidthPx: this.subscribers.get(listener) }).then((frame) => { if (frame && this.subscribers.has(listener)) listener("frame", frame); }).catch(() => {});
    this.refreshScreencast().catch(() => {});
    return () => {
      this.subscribers.delete(listener);
      this.refreshScreencast().catch(() => {});
    };
  }

  // One still frame of the page as it is now, for viewers the screencast has not reached yet.
  async snapshot({ maxWidthPx } = {}) {
    if (!this.cdp) return null;
    const viewport = VIEWPORTS[this.viewportName];
    const widthPx = Number(maxWidthPx) > 0 ? Math.min(viewport.width, Number(maxWidthPx)) : viewport.width;
    const scale = widthPx / viewport.width;
    const { data } = await this.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: scale < 1 ? SMALL_FRAME_QUALITY : FRAME_QUALITY, clip: { x: 0, y: 0, width: viewport.width, height: viewport.height, scale } });
    if (!data) return null;
    const frame = { data, widthPx: viewport.width, heightPx: viewport.height, atMs: this.now() };
    if (!this.lastFrame) this.lastFrame = frame;
    return frame;
  }

  // Back is only offered toward a real earlier page: the blank page a session starts on would lose the mission.
  async updateHistory() {
    const history = await this.cdp?.send("Page.getNavigationHistory").catch(() => null);
    const previous = history?.entries?.[history.currentIndex - 1];
    this.canGoBack = /^https?:/i.test(previous?.url || "");
    return this.canGoBack;
  }

  // A challenge swaps frames and reloads itself: wait for it to settle before looking.
  scheduleBotCheck() {
    clearTimeout(this.botCheckTimer);
    this.botCheckTimer = setTimeout(() => this.refreshBotCheck().catch(() => {}), BOT_CHECK_SETTLE_MS);
    this.botCheckTimer.unref?.();
  }

  async refreshBotCheck() {
    if (!this.page || this.page.isClosed()) return this.botCheck;
    const probe = await this.page.evaluate(probeBotCheck).catch(() => null);
    if (!probe) return this.botCheck;
    const kind = detectBotCheck({ ...probe, frameUrls: this.page.frames().map((frame) => frame.url()) });
    if (kind !== this.botCheck) {
      this.botCheck = kind;
      this.broadcast("state", this.state());
    }
    return kind;
  }

  // The pending ask as the conversation card shows it: a bot check adds the page to open in the user's own browser.
  askView() {
    if (!this.ask) return null;
    return this.botCheck ? { ...this.ask, botCheck: this.botCheck, url: this.page?.url() || "" } : this.ask;
  }

  broadcast(event, payload) {
    for (const listener of this.subscribers.keys()) {
      try { listener(event, payload); } catch { /* a closed stream drops itself on close */ }
    }
  }

  state() {
    const viewport = VIEWPORTS[this.viewportName];
    return {
      url: this.page?.url() || "",
      controller: this.controller,
      viewport: this.viewportName,
      widthPx: viewport.width,
      heightPx: viewport.height,
      recording: this.recording ? { id: this.recording.id, startedAtMs: this.recording.startedAtMs, stepCount: this.recording.steps.length } : null,
      steps: this.steps.slice(-10),
      annotationCount: this.annotations.length,
      canGoBack: this.canGoBack,
      botCheck: this.botCheck,
      ask: this.ask,
      vaultDraft: this.vaultDraft,
    };
  }

  assertCanAct(actor) {
    this.lastActiveAtMs = this.now();
    if (actor === "agent" && this.controller === "user") throw httpError("The user has taken over this browser. Wait until they hand it back.", 409);
    if (actor === "user" && this.controller === "agent") throw httpError("Take over the browser before acting in it.", 409);
  }

  logStep(actor, action, detail = {}) {
    const step = { atMs: this.now(), actor, action, ...detail, url: this.page?.url() || "" };
    this.steps.push(step);
    if (this.steps.length > MAX_STEPS) this.steps.shift();
    this.recording?.addStep(step);
    this.broadcast("step", step);
    this.broadcast("state", this.state());
    return step;
  }

  async act(actor, action) {
    this.assertCanAct(actor);
    const type = String(action?.type || "");
    if (type === "navigate") {
      const target = missionBrowserUrl(action.url, this.blockedPorts);
      if (!target) throw httpError("Only http(s) addresses are allowed, and never Noyau itself.");
      await this.page.goto(target.toString(), { waitUntil: "domcontentloaded" });
      return this.logStep(actor, "navigate", { target: target.toString() });
    }
    if (type === "click") return this.click(actor, action);
    if (type === "type") {
      const text = String(action.text ?? "").slice(0, MAX_TYPED_CHARS);
      if (action.selector) await this.page.fill(String(action.selector), text);
      else await this.page.keyboard.type(text);
      return this.logStep(actor, "type", { selector: action.selector ? String(action.selector) : undefined, text: action.secret ? "•••" : text });
    }
    if (type === "press") {
      const key = String(action.key || "");
      if (!ALLOWED_KEYS.test(key)) throw httpError("Unknown key.");
      await this.page.keyboard.press(key);
      return this.logStep(actor, "press", { key });
    }
    if (type === "scroll") {
      const deltaPx = Math.max(-MAX_SCROLL_PX, Math.min(MAX_SCROLL_PX, Number(action.deltaY) || 0));
      await this.page.mouse.wheel(0, deltaPx);
      return this.logStep(actor, "scroll", { deltaY: deltaPx });
    }
    if (type === "back" && !(await this.updateHistory())) throw httpError("There is no earlier page to go back to.", 409);
    if (["back", "forward", "reload"].includes(type)) {
      await (type === "back" ? this.page.goBack() : type === "forward" ? this.page.goForward() : this.page.reload());
      return this.logStep(actor, type);
    }
    throw httpError("Unknown browser action.");
  }

  // file is an absolute path the route already checked; a button opens the file picker, an input takes the file directly.
  async upload(actor, { selector, file }) {
    this.assertCanAct(actor);
    const target = String(selector || "");
    if (!target) throw httpError("Give the file field, or the button that opens the file picker.");
    const isFileInput = await this.page.$eval(target, (element) => element.tagName === "INPUT" && element.type === "file").catch(() => false);
    if (isFileInput) await this.page.setInputFiles(target, file);
    else {
      const [chooser] = await Promise.all([this.page.waitForEvent("filechooser", { timeout: 10_000 }), this.page.click(target)]);
      await chooser.setFiles(file);
    }
    return this.logStep(actor, "upload", { selector: target, file: file.split(/[\\/]/).pop() });
  }

  async click(actor, { selector, x, y }) {
    if (selector) {
      const target = String(selector);
      await this.page.click(target);
      return this.logStep(actor, "click", { selector: target });
    }
    const point = this.pagePoint({ x, y });
    const element = await this.page.evaluate(describeElementAt, point).catch(() => null);
    await this.page.mouse.click(point.x, point.y);
    return this.logStep(actor, "click", { x: point.x, y: point.y, selector: element?.selector || undefined, text: element?.text?.slice(0, 80) || undefined });
  }

  pagePoint({ x, y }) {
    const viewport = VIEWPORTS[this.viewportName];
    const pointX = Number(x);
    const pointY = Number(y);
    if (!Number.isFinite(pointX) || !Number.isFinite(pointY) || pointX < 0 || pointY < 0 || pointX > viewport.width || pointY > viewport.height) throw httpError("Point outside the page.");
    return { x: Math.round(pointX), y: Math.round(pointY) };
  }

  pageRect(rect) {
    const viewport = VIEWPORTS[this.viewportName];
    const left = Math.max(0, Math.round(Number(rect?.x)));
    const top = Math.max(0, Math.round(Number(rect?.y)));
    const width = Math.min(viewport.width - left, Math.round(Number(rect?.width)));
    const height = Math.min(viewport.height - top, Math.round(Number(rect?.height)));
    if (![left, top, width, height].every(Number.isFinite) || width < 2 || height < 2) throw httpError("Box too small or outside the page.");
    return { x: left, y: top, width, height };
  }

  async read() {
    this.lastActiveAtMs = this.now();
    const content = await this.page.evaluate(readPageContent, { maxTextChars: MAX_TEXT_CHARS, maxControls: MAX_CONTROLS });
    const botCheck = await this.refreshBotCheck();
    return { url: this.page.url(), ...content, botCheck };
  }

  screenshot(clip) {
    return this.page.screenshot({ type: "png", clip });
  }

  // Handing back while the agent waits on an ask answers it.
  setController(controller, { note } = {}) {
    if (!["agent", "user"].includes(controller)) throw httpError("Unknown controller.");
    this.controller = controller;
    this.lastActiveAtMs = this.now();
    if (controller === "agent" && this.ask) this.settleAsk("done", { note: String(note || "").trim().slice(0, MAX_NOTE_CHARS) });
    this.broadcast("state", this.state());
    return this.state();
  }

  // The agent asks the user for what only a person may do (captcha, SMS code, sign-in): the browser is handed over.
  requestUser(reason) {
    const text = String(reason || "").trim().slice(0, MAX_NOTE_CHARS);
    if (!text) throw httpError("Say what the user should do in the browser.");
    this.settleAsk("replaced");
    this.lastActiveAtMs = this.now();
    this.ask = { id: `ask-${this.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`, reason: text, atMs: this.now() };
    this.askSaved = [];
    this.controller = "user";
    this.logStep("agent", "ask", { note: text });
    return this.askView();
  }

  settleAsk(status, extra = {}) {
    const ask = this.ask;
    if (!ask) return null;
    this.ask = null;
    const outcome = { id: ask.id, status, url: this.page?.url() || "", vaultSaved: this.askSaved, ...(this.botCheck ? { botCheck: this.botCheck } : {}), ...extra };
    this.askSaved = [];
    this.askOutcomes.set(ask.id, outcome);
    if (this.askOutcomes.size > MAX_ASK_OUTCOMES) this.askOutcomes.delete(this.askOutcomes.keys().next().value);
    for (const resolve of this.askWaiters) resolve(outcome);
    this.askWaiters.clear();
    this.broadcast("state", this.state());
    return outcome;
  }

  // Long poll: the CLI calls again on "pending" so no proxy holds one request for minutes.
  waitForAsk(id, waitMs = MAX_ASK_WAIT_MS) {
    if (this.askOutcomes.has(id)) return Promise.resolve(this.askOutcomes.get(id));
    if (this.ask?.id !== id) return Promise.resolve({ id, status: "unknown" });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.askWaiters.delete(finish);
        resolve({ id, status: "pending" });
      }, Math.max(0, Math.min(MAX_ASK_WAIT_MS, Number(waitMs) || MAX_ASK_WAIT_MS)));
      const finish = (outcome) => {
        clearTimeout(timer);
        resolve(outcome.id === id ? outcome : { id, status: "unknown" });
      };
      this.askWaiters.add(finish);
    });
  }

  cancelAsk(id) {
    if (this.ask?.id !== id) throw httpError("No such question is waiting.", 404);
    return this.settleAsk("cancelled");
  }

  // Generates a password, types it into the page and keeps it for the user's "Save to vault" sheet; nobody else reads it.
  async fillSecret(actor, { name, username, email, url, notes, generate = true, selector, length } = {}) {
    this.assertCanAct(actor);
    const entryName = String(name || "").trim();
    if (!validEntryName(entryName)) throw httpError("Give the vault entry a name: letters, digits, spaces and . _ @ : + - (80 at most).");
    const value = generate ? generatePassword(length) : null;
    if (value) {
      if (selector) await this.page.fill(String(selector), value);
      else await this.page.keyboard.type(value);
    }
    const clean = (text) => String(text ?? "").trim().slice(0, MAX_FIELD_CHARS);
    this.draftValue = value;
    this.vaultDraft = { id: `draft-${this.now().toString(36)}`, name: entryName, username: clean(username), email: clean(email), url: clean(url) || this.page?.url() || "", notes: String(notes ?? "").slice(0, MAX_NOTE_CHARS), hasPassword: Boolean(value), atMs: this.now() };
    this.logStep(actor, "fill-secret", { name: entryName, selector: selector ? String(selector) : undefined });
    return { name: entryName, filled: Boolean(value) };
  }

  // Types a value the vault hands over (fillFromVault never returns it): the agent gets the names back.
  async fillFromVault(actor, { entry, secret = "password", selector }, useValue) {
    this.assertCanAct(actor);
    const result = await useValue({ entry, name: secret }, async (value) => {
      if (selector) await this.page.fill(String(selector), value);
      else await this.page.keyboard.type(value);
    });
    this.logStep(actor, "fill-secret", { name: result.service, secrets: [result.secret], selector: selector ? String(selector) : undefined });
    return { name: result.service, secret: result.secret, filled: true };
  }

  draftPassword() {
    if (!this.vaultDraft) throw httpError("Nothing is waiting to be saved.", 404);
    return { value: this.draftValue || "" };
  }

  discardDraft() {
    this.vaultDraft = null;
    this.draftValue = null;
    this.broadcast("state", this.state());
    return this.state();
  }

  // Only names reach the agent: the step log and the ask outcome.
  noteVaultSave({ entry, secrets }) {
    const saved = { entry, secrets };
    this.askSaved.push(saved);
    this.vaultDraft = null;
    this.draftValue = null;
    this.logStep("user", "vault", { name: entry, secrets });
    return saved;
  }

  async setViewport(name) {
    if (!VIEWPORTS[name]) throw httpError("Unknown viewport.");
    this.viewportName = name;
    await this.page.setViewportSize(VIEWPORTS[name]);
    this.frameWidthPx = undefined;
    await this.refreshScreencast();
    this.broadcast("state", this.state());
    return this.state();
  }

  // Point = the element under the finger; box = a drawn area, described by the element at its center.
  async annotate({ kind, x, y, rect, note, saveImage }) {
    this.lastActiveAtMs = this.now();
    const viewport = VIEWPORTS[this.viewportName];
    let box;
    let element;
    if (kind === "box") {
      box = this.pageRect(rect);
      element = await this.page.evaluate(describeElementAt, { x: box.x + box.width / 2, y: box.y + box.height / 2 }).catch(() => null);
    } else {
      const point = this.pagePoint({ x, y });
      element = await this.page.evaluate(describeElementAt, point).catch(() => null);
      box = element?.rect ? this.pageRect({ ...element.rect, width: Math.min(element.rect.width, viewport.width), height: Math.min(element.rect.height, viewport.height) }) : this.pageRect({ x: point.x - 40, y: point.y - 40, width: 80, height: 80 });
    }
    const image = await this.screenshot(box);
    const imagePath = saveImage ? await saveImage(image) : null;
    const annotation = { id: `ann-${this.now().toString(36)}`, atMs: this.now(), kind: kind === "box" ? "box" : "point", url: this.page.url(), box, element, note: String(note || "").trim().slice(0, MAX_NOTE_CHARS), imagePath };
    this.annotations.push(annotation);
    if (this.annotations.length > MAX_ANNOTATIONS) this.annotations.shift();
    this.recording?.addStep({ atMs: annotation.atMs, actor: "user", action: "annotate", note: annotation.note, selector: element?.selector, url: annotation.url });
    this.broadcast("annotation", annotation);
    this.broadcast("state", this.state());
    return annotation;
  }

  startRecording({ title } = {}) {
    if (this.recording) throw httpError("A recording is already running.", 409);
    this.recording = new Recording({ dir: this.recordingsDir, title, nowMs: this.now() });
    if (this.lastFrame) {
      this.recording.addFrame(Buffer.from(this.lastFrame.data, "base64"), this.now());
    }
    this.refreshScreencast().catch(() => {});
    this.broadcast("state", this.state());
    return this.state().recording;
  }

  async stopRecording({ ffmpegPath } = {}) {
    const recording = this.recording;
    if (!recording) throw httpError("No recording is running.", 409);
    this.recording = null;
    this.refreshScreencast().catch(() => {});
    this.broadcast("state", this.state());
    const summary = await recording.stop({ nowMs: this.now(), ffmpegPath });
    this.broadcast("recording", summary);
    return summary;
  }

  async close() {
    if (this.recording) await this.stopRecording().catch(() => {});
    clearTimeout(this.botCheckTimer);
    const hadAsk = Boolean(this.ask);
    this.settleAsk("closed");
    this.draftValue = null;
    this.broadcast("closed", { hadAsk });
    this.subscribers.clear();
    if (!this.context) return;
    const state = await this.context.storageState().catch(() => null);
    if (state) await fs.writeFile(this.storagePath, JSON.stringify(state), { mode: 0o600 }).catch(() => {});
    await this.context.close().catch(() => {});
    this.context = null;
  }
}
