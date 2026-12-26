// SPDX-License-Identifier: AGPL-3.0-only
// The person's own Chrome, held for a few seconds by Noyau itself (no agent): through Noyau for Chrome when it is paired, else the real screen.
import crypto from "node:crypto";

const HOLD_MS = 90_000;
// The person has just clicked: the screen is refused while their hand is still on the mouse.
const SCREEN_TRIES = 6;
const SCREEN_RETRY_MS = 2_500;
const CLOSE_MS = 3_000;
const CLOSE_SETTLE_MS = 500;
const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createAccountBrowser({ sessions, lentTabs, computerBrowser, holdMs = HOLD_MS, retryMs = SCREEN_RETRY_MS }) {
  const stopped = () => fail("The check was stopped.", 409, "stopped");

  async function throughExtension({ id, profileId }) {
    let tab = null;
    return {
      async goto(url) {
        if (tab) { await tab.act("agent", { type: "navigate", url }); return; }
        tab = lentTabs().request({ sessionId: id, profileId, url, agentName: "Noyau: account check" });
      },
      read: () => tab.read(),
      click: (control) => tab.act("agent", { type: "click", selector: control.selector }),
      // An older Noyau for Chrome does not know "close": its tab stays open, as before.
      closeTab: () => Promise.race([tab.dispatch({ type: "close" }).catch(() => {}), pause(CLOSE_MS)]),
      release: () => { lentTabs().stop(id, "agent"); },
    };
  }

  async function throughScreen({ id, profileId }) {
    const browser = computerBrowser();
    const opened = [];
    const open = async (url) => {
      for (let attempt = 1; ; attempt += 1) {
        // Stopped from the screen itself (Ctrl+Alt+Escape): nothing moves again.
        if (!sessions.has(id)) throw stopped();
        try {
          if (await browser.route({ sessionId: id, profileId, body: { url } })) { opened.push(new URL(url).host); return; }
          throw fail("Chrome is not connected to Noyau on this computer.", 409, "chromeMissing");
        } catch (error) {
          if (error.statusCode !== 409 || error.code === "chromeMissing" || attempt >= SCREEN_TRIES) throw error;
          await pause(retryMs);
        }
      }
    };
    return {
      goto: open,
      read: async () => { const tab = browser.get(id); if (!tab) throw stopped(); return tab.read(); },
      click: (control) => browser.get(id).act("agent", { type: "click", selector: `@${control.center.x},${control.center.y}` }),
      // Each address opened its own tab. One is closed only while it is the page in front: never a page of the person.
      async closeTab() {
        for (const host of opened.reverse()) {
          const tab = browser.get(id);
          const page = await tab?.read();
          if (!page || new URL(page.url).host !== host) return;
          await tab.perform("agent", { type: "press", key: "Control+w" });
          await pause(CLOSE_SETTLE_MS);
        }
      },
      release: () => { browser.stop(id); },
    };
  }

  return {
    // One at a time per call; whatever happens, Chrome is given back. closesTab(result): the page is of no more use to the person.
    // signal: the person closed the window that asked.
    async use({ projectId, profileId }, work, { closesTab = () => false, signal = null } = {}) {
      const id = `noyau-check-${crypto.randomBytes(6).toString("hex")}`;
      sessions.set(id, { profileId, projectId, name: "Noyau: account check" });
      const isPaired = lentTabs().extensionPaired(profileId);
      const browser = await (isPaired ? throughExtension : throughScreen)({ id, profileId });
      let timer;
      const late = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(fail("Chrome did not answer in time: is the computer awake and Chrome open?", 504, "timeout")), holdMs); });
      const left = new Promise((_resolve, reject) => { signal?.addEventListener("abort", () => reject(stopped()), { once: true }); });
      left.catch(() => {});
      const running = Promise.resolve().then(async () => {
        if (signal?.aborted) throw stopped();
        const result = await work(browser);
        // Tidying up never turns an answer into a failure.
        if (closesTab(result)) await browser.closeTab().catch(() => {});
        return result;
      });
      running.catch(() => {});
      try {
        return await Promise.race([running, late, left]);
      } finally {
        clearTimeout(timer);
        browser.release();
        sessions.delete(id);
      }
    },
  };
}
