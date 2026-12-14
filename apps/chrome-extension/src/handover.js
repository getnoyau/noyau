// SPDX-License-Identifier: AGPL-3.0-only
// Hand-over: Noyau asks this browser to open a page (a bot check, a sign-in) for the user, who watches and drives it
// from Noyau on their phone. Run by the background: no host permission, nothing read from the page, no agent action;
// only the user's screencast and input through chrome.debugger. The tab stays open in Chrome once handed back.
import { ApiError } from "./api.js";
import { RemoteDriver, inOrder } from "./remote.js";

const RETRY_MS = 2000;
const BADGE_COLOR = "#b8ff5e";
export const HANDOVER_KEY = "handovers";

export class Handover {
  constructor({ client, chromeApi = globalThis.chrome, sessionId, agentName = "", tabId = null, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), onEnd = () => {} }) {
    Object.assign(this, { client, chromeApi, sessionId, agentName, tabId, sleep, onEnd });
    this.stopped = false;
  }

  // A new tab in the window the user last used; resume() takes back a tab from before a service-worker restart.
  async open(url) {
    const tab = await this.chromeApi.tabs.create({ url, active: true });
    this.tabId = tab.id;
    await this.chromeApi.windows?.update(tab.windowId, { focused: true }).catch(() => {});
    return this.run();
  }

  async run() {
    const sendStatus = inOrder((status) => this.client.handoverRemote(this.sessionId, status));
    this.remote = new RemoteDriver({
      chromeApi: this.chromeApi,
      tabId: this.tabId,
      onFrame: (frame) => this.client.handoverFrame(this.sessionId, frame),
      onStatus: (status) => {
        if (this.stopped || (status === this.remoteStatus && status !== "off")) return;
        this.remoteStatus = status;
        void sendStatus(status);
      },
    });
    this.onTabRemoved = (id) => { if (id === this.tabId) void this.end("closed"); };
    this.chromeApi.tabs.onRemoved?.addListener(this.onTabRemoved);
    await this.remember(true);
    await this.mark(true);
    void this.loop();
    return this;
  }

  async loop() {
    while (!this.stopped) {
      let action;
      try {
        action = await this.client.handoverNext(this.sessionId);
      } catch (error) {
        if (this.stopped) return;
        if (error instanceof ApiError && (error.status === 410 || error.code === "revoked")) { await this.end("ended"); return; }
        await this.sleep(RETRY_MS);
        continue;
      }
      // An extension call between long polls keeps the service worker alive while the user drives.
      await this.chromeApi.runtime?.getPlatformInfo?.().catch(() => {});
      if (!action || this.stopped) continue;
      const outcome = await this.act(action).catch((error) => ({ ok: false, code: error?.code || "failed" }));
      if (this.stopped) return;
      await this.client.handoverResult(this.sessionId, { id: action.id, ...outcome }).catch(() => {});
    }
  }

  async act(action) {
    if (action.type === "watch") {
      // The hand-over lasts until the user hands back or closes the tab, watched or not: a pause, never a stop.
      await (action.on ? this.remote.watch(action.maxWidthPx) : this.remote.pause());
      return { ok: true };
    }
    if (action.type === "input") return this.remote.input(action.input || {});
    if (action.type === "control") return { ok: true };
    if (action.type === "focus") { await this.remote.show(); return { ok: true }; }
    // Anything an agent would send (read, click by selector, navigate) has no place in the user's own tab.
    return { ok: false, code: "blocked" };
  }

  async mark(on) {
    const action = this.chromeApi.action;
    await action?.setBadgeText({ tabId: this.tabId, text: on ? "YOU" : "" }).catch(() => {});
    if (on) await action?.setBadgeBackgroundColor({ tabId: this.tabId, color: BADGE_COLOR }).catch(() => {});
    await action?.setTitle({ tabId: this.tabId, title: on ? "Shared with Noyau: you drive this tab from your phone." : "Open Noyau" }).catch(() => {});
  }

  // Kept in local storage, so a restarted service worker, or the extension reloaded by an update, picks it back up.
  async remember(on) {
    const storage = this.chromeApi.storage?.local;
    if (!storage) return;
    const saved = (await storage.get(HANDOVER_KEY).catch(() => ({})))?.[HANDOVER_KEY] || {};
    if (on) saved[this.sessionId] = { tabId: this.tabId, agentName: this.agentName };
    else delete saved[this.sessionId];
    await storage.set({ [HANDOVER_KEY]: saved }).catch(() => {});
  }

  async end(reason = "stopped") {
    if (this.stopped) return;
    this.stopped = true;
    this.endReason = reason;
    this.chromeApi.tabs.onRemoved?.removeListener(this.onTabRemoved);
    await this.remote?.stop();
    if (reason !== "closed") await this.remote?.restorePlace();
    if (reason !== "ended") await this.client.handoverStop(this.sessionId).catch(() => {});
    await this.mark(false);
    await this.remember(false);
    this.onEnd(this);
  }
}
