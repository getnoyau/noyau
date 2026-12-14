// SPDX-License-Identifier: AGPL-3.0-only
// Watching and driving a lent tab from Noyau (the user's phone, or Noyau on the same computer): frames from the tab's screencast, and the user's own
// taps and keys replayed as real input, both through chrome.debugger. Chrome shows its "started debugging" bar the whole
// time. Only the Page and Input domains are used (plus focus emulation): nothing reads the page, its cookies or its fields.
const PROTOCOL = "1.3";
const FRAME_QUALITY = 55;
// Without the debugger (Chrome refuses it on a page holding another extension's frame, such as a password manager's):
// a still of the tab every second, and the user's taps and keys replayed in the page itself. Chrome allows two captures a second.
const FALLBACK_FRAME_MS = 1000;
// Chrome can leave the debugger attached yet refuse every command, with no detach event (another extension's frame
// loading just after the attach): the frames stop silently, so the session is asked now and then if it still answers.
const PULSE_MS = 2000;
const MAX_MISSED_PULSES = 2;
// A window Chrome does not draw (minimized, covered on some systems) never answers a capture.
const CAPTURE_TIMEOUT_MS = 2500;
const FOCUS_SETTLE_MS = 400;
// tabId -> where a tab moved to its own window came from; session storage outlives a stopped service worker.
const HOMES_KEY = "lentTabHomes";
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const KEYS = {
  Enter: [13, "\r"], Tab: [9, ""], Escape: [27, ""], Backspace: [8, ""], Delete: [46, ""], Space: [32, " "],
  ArrowLeft: [37, ""], ArrowUp: [38, ""], ArrowRight: [39, ""], ArrowDown: [40, ""],
  Home: [36, ""], End: [35, ""], PageUp: [33, ""], PageDown: [34, ""],
};

const withTimeout = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(""), ms);
  promise.then(resolve, () => resolve("")).finally(() => clearTimeout(timer));
});

// "Control+Shift+a" -> the CDP key events for it.
export function keyEvents(combo) {
  const parts = String(combo || "").split("+");
  const key = parts.pop();
  const modifiers = parts.reduce((mask, name) => mask | (MODIFIERS[name] || 0), 0);
  let code = key;
  let keyCode = 0;
  let text = "";
  if (KEYS[key]) [keyCode, text] = KEYS[key];
  else if (/^F\d{1,2}$/.test(key)) keyCode = 111 + Number(key.slice(1));
  else if (/^[a-z]$/i.test(key)) { code = `Key${key.toUpperCase()}`; keyCode = key.toUpperCase().charCodeAt(0); text = key; }
  else if (/^\d$/.test(key)) { code = `Digit${key}`; keyCode = key.charCodeAt(0); text = key; }
  // A shortcut types nothing: Control+a selects, it does not write "a".
  if (modifiers & (MODIFIERS.Control | MODIFIERS.Alt | MODIFIERS.Meta)) text = "";
  const name = key === "Space" ? " " : key;
  const base = { key: name, code: key === "Space" ? "Space" : code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
  return [{ type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) }, { type: "keyUp", ...base }];
}

// A key the remote view left pressed (focus lost mid-shortcut): a keyUp for every modifier, with none held.
export function releaseEvents() {
  return ["Control", "Meta", "Alt", "Shift"].map((key) => ({ type: "keyUp", key, code: `${key}Left`, modifiers: 0 }));
}

// Statuses reach Noyau one after the other: an "on" overtaken by a later "off" would leave it showing a dead view.
export function inOrder(send) {
  let last = Promise.resolve();
  return (...args) => { last = last.then(() => send(...args)).catch(() => {}); return last; };
}

export class RemoteDriver {
  constructor({ chromeApi, tabId, onFrame, onStatus, pulseMs = PULSE_MS }) {
    Object.assign(this, { chromeApi, tabId, onFrame, onStatus, pulseMs });
    this.missedPulses = 0;
    this.attached = false;
    this.watching = false;
    this.maxWidthPx = 0;
    this.size = { widthPx: 0, heightPx: 0 };
    this.sending = false;
    this.nextFrame = null;
    this.fallback = false;
    this.pollTimer = null;
    this.capturing = false;
    this.isWindowRefused = false;
    this.onEvent = (source, method, params) => {
      if (source.tabId !== this.tabId) return;
      if (method === "Page.screencastFrame") this.handleFrame(params);
    };
    this.onDetach = (source, reason) => {
      if (source.tabId !== this.tabId || !this.attached) return;
      this.attached = false;
      this.watching = false;
      clearInterval(this.pollTimer);
      this.onStatus(reason === "canceled_by_user" ? "canceled" : "off");
    };
  }

  send(method, params = {}) {
    return this.chromeApi.debugger.sendCommand({ tabId: this.tabId }, method, params);
  }

  async attach() {
    if (this.attached) return;
    if (!this.chromeApi.debugger) throw Object.assign(new Error("chrome.debugger is unavailable."), { code: "no-remote" });
    try {
      await this.chromeApi.debugger.attach({ tabId: this.tabId }, PROTOCOL);
    } catch (error) {
      // Still attached from before the service worker restarted: take the session over.
      if (!/already attached/i.test(error?.message || "")) throw error;
      await this.chromeApi.debugger.detach({ tabId: this.tabId }).catch(() => {});
      await this.chromeApi.debugger.attach({ tabId: this.tabId }, PROTOCOL);
    }
    this.attached = true;
    this.chromeApi.debugger.onEvent.addListener(this.onEvent);
    this.chromeApi.debugger.onDetach.addListener(this.onDetach);
    await this.send("Page.enable");
    // Keeps a background tab painting (no frames otherwise) and gives it focus, so typed and pasted text lands in it
    // while the user is in another tab, another window or on their phone.
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  }

  async watch(maxWidthPx) {
    this.maxWidthPx = Math.max(240, Number(maxWidthPx) || 1280);
    this.onStatus("starting");
    try {
      await this.attach();
      if (this.watching) await this.send("Page.stopScreencast").catch(() => {});
      this.watching = true;
      this.fallback = false;
      this.missedPulses = 0;
      await this.send("Page.startScreencast", { format: "jpeg", quality: FRAME_QUALITY, maxWidth: this.maxWidthPx, maxHeight: this.maxWidthPx * 2, everyNthFrame: 1 });
      this.onStatus("on");
      clearInterval(this.pollTimer);
      this.pollTimer = setInterval(() => { void this.pulse(); }, this.pulseMs);
      // The screencast only paints on change: a still page still gets one frame.
      await this.still();
    } catch (error) {
      if (this.chromeApi.tabs?.captureVisibleTab) return this.watchByCapture();
      this.watching = false;
      this.onStatus("unavailable");
      throw Object.assign(error, { code: error.code || "no-remote" });
    }
  }

  async pulse() {
    if (!this.watching || this.fallback) return;
    const isAnswering = await this.send("Page.getLayoutMetrics").then(() => true, () => false);
    if (!this.watching || this.fallback || !this.attached) return;
    this.missedPulses = isAnswering ? 0 : this.missedPulses + 1;
    if (this.missedPulses < MAX_MISSED_PULSES) return;
    if (this.chromeApi.tabs?.captureVisibleTab) return this.watchByCapture();
    clearInterval(this.pollTimer);
    this.onStatus("hidden");
  }

  // A new page: the frame that kept the debugger out may be gone, and with it the one-picture-a-second view.
  async pageLoaded() {
    if (this.watching && this.fallback) await this.watch(this.maxWidthPx).catch(() => {});
    else await this.still();
  }

  async watchByCapture() {
    this.fallback = true;
    this.watching = true;
    clearInterval(this.pollTimer);
    // A session Chrome no longer answers would never recover: the next page attaches afresh.
    await this.letGo();
    this.pollTimer = setInterval(() => { void this.still(); }, FALLBACK_FRAME_MS);
    await this.still();
  }

  // "on" only with a picture in hand: without one Noyau says so ("hidden") rather than show an old or endless view.
  async captureFrame() {
    if (this.capturing) return;
    this.capturing = true;
    try {
      const tab = await this.inFront();
      const url = tab ? await withTimeout(this.chromeApi.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: FRAME_QUALITY }), CAPTURE_TIMEOUT_MS) : "";
      // The user may have switched tabs during the capture: that picture would be another page.
      const isStillInFront = url && (await this.chromeApi.tabs.get(this.tabId).catch(() => null))?.active;
      if (!this.watching || !this.fallback) return;
      const data = isStillInFront ? String(url).replace(/^data:image\/\w+;base64,/, "") : "";
      if (!data || !tab.width || !tab.height) return void this.onStatus("hidden");
      this.onStatus("on");
      this.queueFrame({ data, widthPx: tab.width, heightPx: tab.height });
    } finally {
      this.capturing = false;
    }
  }

  // Only the tab in front of its window can be captured. One behind another tab gets a window of its own, once and
  // without focus, so the user's current tab stays where it is.
  async inFront() {
    const tab = await this.chromeApi.tabs.get(this.tabId).catch(() => null);
    if (!tab || tab.active) return tab;
    if (!this.chromeApi.windows?.create || this.isWindowRefused || (await this.home())) return null;
    const from = await this.chromeApi.windows.get(tab.windowId).catch(() => null);
    const place = from?.state === "normal" ? { left: from.left, top: from.top, width: from.width, height: from.height } : {};
    const open = (bounds) => this.chromeApi.windows.create({ tabId: this.tabId, focused: false, type: "normal", ...bounds });
    // Chrome refuses the place of a window that is partly off the screen: its own choice then.
    const own = await open(place).catch(() => open({})).catch(() => null);
    this.isWindowRefused = !own;
    if (!own) return null;
    await this.setHome({ windowId: tab.windowId, index: tab.index, ownWindowId: own.id });
    if (from?.focused) await this.chromeApi.windows.update(tab.windowId, { focused: true }).catch(() => {});
    else setTimeout(() => { void this.giveFocusBack(own.id); }, FOCUS_SETTLE_MS);
    return this.chromeApi.tabs.get(this.tabId).catch(() => null);
  }

  // Some window managers focus a new window whatever was asked: the user, busy in another app, gets the focus back.
  async giveFocusBack(windowId) {
    const own = await this.chromeApi.windows.get(windowId).catch(() => null);
    if (own?.focused && !(await this.home())?.isShown) await this.chromeApi.windows.update(windowId, { focused: false }).catch(() => {});
  }

  async homes() {
    return (await this.chromeApi.storage?.session?.get(HOMES_KEY).catch(() => ({})))?.[HOMES_KEY] || {};
  }

  async home() {
    return (await this.homes())[this.tabId] || null;
  }

  async setHome(home) {
    const { [this.tabId]: _previous, ...others } = await this.homes();
    await this.chromeApi.storage?.session?.set({ [HOMES_KEY]: home ? { ...others, [this.tabId]: home } : others }).catch(() => {});
  }

  // The tab is handed back: it returns where it was, unless the user moved it or asked to see it in that window.
  async restorePlace() {
    const home = await this.home();
    if (!home) return;
    await this.setHome(null);
    const tab = await this.chromeApi.tabs.get(this.tabId).catch(() => null);
    if (tab?.windowId !== home.ownWindowId || home.isShown) return;
    await this.chromeApi.tabs.move(this.tabId, { windowId: home.windowId, index: home.index })
      .catch(() => this.chromeApi.tabs.move(this.tabId, { windowId: home.windowId, index: -1 })).catch(() => {});
  }

  // "Show in Chrome": the tab and its window come to the front, only when the user asks for it.
  async show() {
    const home = await this.home();
    if (home) await this.setHome({ ...home, isShown: true });
    const tab = await this.chromeApi.tabs.update(this.tabId, { active: true }).catch(() => null);
    if (tab?.windowId === undefined) return;
    const current = await this.chromeApi.windows?.get?.(tab.windowId).catch(() => null);
    await this.chromeApi.windows?.update(tab.windowId, { focused: true, ...(current?.state === "minimized" ? { state: "normal" } : {}) }).catch(() => {});
    void this.still();
  }

  async still() {
    if (!this.watching) return;
    if (this.fallback) return this.captureFrame();
    const metrics = await this.send("Page.getLayoutMetrics").catch(() => null);
    const viewport = metrics?.cssVisualViewport || metrics?.layoutViewport;
    const widthPx = Math.round(viewport?.clientWidth || 0);
    const heightPx = Math.round(viewport?.clientHeight || 0);
    if (!widthPx || !heightPx) return;
    const scale = Math.min(1, this.maxWidthPx / widthPx);
    const shot = await this.send("Page.captureScreenshot", { format: "jpeg", quality: FRAME_QUALITY, clip: { x: viewport.pageX || 0, y: viewport.pageY || 0, width: widthPx, height: heightPx, scale } }).catch(() => null);
    if (shot?.data) this.queueFrame({ data: shot.data, widthPx, heightPx });
  }

  handleFrame({ data, metadata, sessionId }) {
    this.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    this.queueFrame({ data, widthPx: Math.round(metadata.deviceWidth), heightPx: Math.round(metadata.deviceHeight) });
  }

  // One upload at a time; frames that arrive meanwhile collapse into the newest.
  queueFrame(frame) {
    this.size = { widthPx: frame.widthPx, heightPx: frame.heightPx };
    this.nextFrame = frame;
    if (this.sending) return;
    void this.flush();
  }

  async flush() {
    this.sending = true;
    while (this.nextFrame && this.watching) {
      const frame = this.nextFrame;
      this.nextFrame = null;
      await Promise.resolve(this.onFrame(frame)).catch(() => {});
    }
    this.sending = false;
  }

  async input(input) {
    if (this.fallback) return this.inputInPage(input);
    try {
      await this.attach();
    } catch {
      // The debugger is taken: the input goes through the page itself.
      this.fallback = true;
      return this.inputInPage(input);
    }
    if (input.type === "click") {
      const at = { x: input.x, y: input.y };
      await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
      await this.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
      await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
      this.lastPoint = at;
    } else if (input.type === "type") {
      // A paste is one insertText, never key events; a page that refuses it gets the text from inside.
      if (input.text) {
        try {
          await this.send("Input.insertText", { text: input.text });
        } catch {
          return this.inputInPage(input);
        }
      }
    } else if (input.type === "press") {
      const [down, up] = keyEvents(input.key);
      try {
        await this.send("Input.dispatchKeyEvent", down);
      } finally {
        await this.send("Input.dispatchKeyEvent", up).catch(() => {});
      }
    } else if (input.type === "release") {
      for (const event of releaseEvents()) await this.send("Input.dispatchKeyEvent", event).catch(() => {});
    } else if (input.type === "scroll") {
      const at = this.lastPoint || { x: Math.round(this.size.widthPx / 2) || 100, y: Math.round(this.size.heightPx / 2) || 100 };
      await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...at, deltaX: 0, deltaY: input.deltaY });
    } else if (input.type === "back") {
      await this.chromeApi.tabs.goBack(this.tabId);
    } else if (input.type === "reload") {
      await this.chromeApi.tabs.reload(this.tabId);
    }
    return { ok: true };
  }

  // The user's input replayed in the page (not trusted events, but enough for fields, checkboxes, buttons and codes).
  async inputInPage(input) {
    if (input.type === "back") { await this.chromeApi.tabs.goBack(this.tabId); return { ok: true }; }
    if (input.type === "reload") { await this.chromeApi.tabs.reload(this.tabId); return { ok: true }; }
    if (input.type === "release") return { ok: true };
    if (input.type === "click") this.lastPoint = { x: input.x, y: input.y };
    const at = this.lastPoint || { x: Math.round(this.size.widthPx / 2) || 100, y: Math.round(this.size.heightPx / 2) || 100 };
    await this.chromeApi.scripting.executeScript({ target: { tabId: this.tabId }, func: replayInPage, args: [{ ...input, at }] });
    setTimeout(() => { void this.still(); }, 150);
    return { ok: true };
  }

  // Nobody watches for a moment (the user switched agents, the phone slept): the frames stop, the debugger stays,
  // so watching again resumes at once and an attached debugger keeps the worker awake.
  async pause() {
    if (!this.watching) return;
    this.watching = false;
    this.nextFrame = null;
    clearInterval(this.pollTimer);
    if (this.fallback) return;
    await this.send("Page.stopScreencast").catch(() => {});
  }

  async letGo() {
    const wasAttached = this.attached;
    this.attached = false;
    this.chromeApi.debugger?.onEvent.removeListener(this.onEvent);
    this.chromeApi.debugger?.onDetach.removeListener(this.onDetach);
    if (!wasAttached) return;
    await this.send("Page.stopScreencast").catch(() => {});
    await this.chromeApi.debugger.detach({ tabId: this.tabId }).catch(() => {});
  }

  // Watching stops: the debugger lets go of the tab, and Chrome's bar goes away.
  async stop() {
    clearInterval(this.pollTimer);
    this.fallback = false;
    this.watching = false;
    this.nextFrame = null;
    await this.letGo();
    this.onStatus("off");
  }
}

// Runs inside the page (serialized by chrome.scripting): no closure, plain DOM.
export function replayInPage(input) {
  const target = document.elementFromPoint(input.at.x, input.at.y) || document.body;
  const active = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
  if (input.type === "click") {
    const options = { bubbles: true, cancelable: true, composed: true, clientX: input.at.x, clientY: input.at.y, button: 0 };
    for (const type of ["pointerdown", "mousedown"]) target.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, options));
    if (typeof target.focus === "function") target.focus({ preventScroll: true });
    for (const type of ["pointerup", "mouseup"]) target.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, options));
    target.click?.();
  } else if (input.type === "type" && input.text) {
    (active || target).focus?.();
    if (!document.execCommand("insertText", false, input.text) && active && "value" in active) {
      active.value += input.text;
      active.dispatchEvent(new Event("input", { bubbles: true }));
    }
  } else if (input.type === "press") {
    const key = String(input.key || "").split("+").pop();
    const field = active || target;
    const init = { key, code: key, bubbles: true, cancelable: true, composed: true };
    const allowed = field.dispatchEvent(new KeyboardEvent("keydown", init));
    if (allowed && key === "Backspace") document.execCommand("delete");
    else if (allowed && key === "Enter" && field.form && field.tagName !== "TEXTAREA") field.form.requestSubmit?.();
    else if (allowed && key === "Tab") {
      const items = [...document.querySelectorAll("input, select, textarea, button, a[href], [tabindex]:not([tabindex='-1'])")].filter((item) => !item.disabled && item.offsetParent !== null);
      items[(items.indexOf(field) + 1) % items.length]?.focus();
    }
    field.dispatchEvent(new KeyboardEvent("keyup", init));
  } else if (input.type === "scroll") {
    let box = target;
    while (box && box !== document.body && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    (box && box !== document.body ? box : window).scrollBy(0, input.deltaY || 0);
  }
  return true;
}
