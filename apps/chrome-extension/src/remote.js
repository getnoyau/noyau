// SPDX-License-Identifier: AGPL-3.0-only
// Watching and driving a lent tab from Noyau (the user's phone): frames from the tab's screencast, and the user's own
// taps and keys replayed as real input, both through chrome.debugger. Chrome shows its "started debugging" bar the whole
// time. Only the Page and Input domains are used (plus focus emulation): nothing reads the page, its cookies or its fields.
const PROTOCOL = "1.3";
const FRAME_QUALITY = 55;
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const KEYS = {
  Enter: [13, "\r"], Tab: [9, ""], Escape: [27, ""], Backspace: [8, ""], Delete: [46, ""], Space: [32, " "],
  ArrowLeft: [37, ""], ArrowUp: [38, ""], ArrowRight: [39, ""], ArrowDown: [40, ""],
  Home: [36, ""], End: [35, ""], PageUp: [33, ""], PageDown: [34, ""],
};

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

export class RemoteDriver {
  constructor({ chromeApi, tabId, onFrame, onStatus }) {
    Object.assign(this, { chromeApi, tabId, onFrame, onStatus });
    this.attached = false;
    this.watching = false;
    this.maxWidthPx = 0;
    this.size = { widthPx: 0, heightPx: 0 };
    this.sending = false;
    this.nextFrame = null;
    this.onEvent = (source, method, params) => {
      if (source.tabId !== this.tabId) return;
      if (method === "Page.screencastFrame") this.handleFrame(params);
    };
    this.onDetach = (source, reason) => {
      if (source.tabId !== this.tabId || !this.attached) return;
      this.attached = false;
      this.watching = false;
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
    // The user is on their phone, not at this Chrome: without focus, typed and pasted text would go nowhere.
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  }

  async watch(maxWidthPx) {
    this.maxWidthPx = Math.max(240, Number(maxWidthPx) || 1280);
    this.onStatus("starting");
    try {
      await this.attach();
      if (this.watching) await this.send("Page.stopScreencast").catch(() => {});
      this.watching = true;
      await this.send("Page.startScreencast", { format: "jpeg", quality: FRAME_QUALITY, maxWidth: this.maxWidthPx, maxHeight: this.maxWidthPx * 2, everyNthFrame: 1 });
      this.onStatus("on");
      // The screencast only paints on change: a still page still gets one frame.
      await this.still();
    } catch (error) {
      this.watching = false;
      this.onStatus("unavailable");
      throw Object.assign(error, { code: error.code || "no-remote" });
    }
  }

  async still() {
    if (!this.watching) return;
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
    await this.attach();
    if (input.type === "click") {
      const at = { x: input.x, y: input.y };
      await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
      await this.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
      await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
      this.lastPoint = at;
    } else if (input.type === "type") {
      if (input.text) await this.send("Input.insertText", { text: input.text });
    } else if (input.type === "press") {
      for (const event of keyEvents(input.key)) await this.send("Input.dispatchKeyEvent", event);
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

  // Nobody watches for a moment (the user switched agents, the phone slept): the frames stop, the debugger stays,
  // so watching again resumes at once and an attached debugger keeps the worker awake.
  async pause() {
    if (!this.watching) return;
    this.watching = false;
    this.nextFrame = null;
    await this.send("Page.stopScreencast").catch(() => {});
  }

  // Watching stops: the debugger lets go of the tab, and Chrome's bar goes away.
  async stop() {
    const wasAttached = this.attached;
    this.watching = false;
    this.nextFrame = null;
    this.attached = false;
    this.chromeApi.debugger?.onEvent.removeListener(this.onEvent);
    this.chromeApi.debugger?.onDetach.removeListener(this.onDetach);
    if (wasAttached) {
      await this.send("Page.stopScreencast").catch(() => {});
      await this.chromeApi.debugger.detach({ tabId: this.tabId }).catch(() => {});
    }
    this.onStatus("off");
  }
}
