// SPDX-License-Identifier: AGPL-3.0-only
// The person's own Chrome, held for a few seconds by Noyau itself (no agent): through Noyau for Chrome when it is paired, else the real screen.
import crypto from "node:crypto";

const HOLD_MS = 90_000;
// The person has just clicked: the screen is refused while their hand is still on the mouse.
const SCREEN_TRIES = 6;
const SCREEN_RETRY_MS = 2_500;
const CLOSE_MS = 3_000;
const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// whyNot({ projectId, profileId }): the sentence that says what computer control misses.
export function createAccountBrowser({ sessions, lentTabs, computerBrowser, whyNot = () => "", holdMs = HOLD_MS, retryMs = SCREEN_RETRY_MS }) {
  const stopped = () => fail("The check was stopped.", 409, "stopped");

  async function throughExtension({ id, profileId }) {
    let tab = null;
    return {
      async goto(url) {
        if (tab) { await tab.act("agent", { type: "navigate", url }); return; }
        tab = lentTabs().request({ sessionId: id, profileId, url, agentName: "Noyau: account check" });
      },
      read: () => tab.read(),
      // By its place: a selector can also match another control of the page, such as one more suggested account.
      click: (control) => tab.act("agent", { type: "click", x: control.center.x, y: control.center.y }),
      // An older Noyau for Chrome does not know "close": its tab stays open, as before.
      closeTab: () => Promise.race([tab.dispatch({ type: "close" }).catch(() => {}), pause(CLOSE_MS)]),
      release: () => { lentTabs().stop(id, "agent"); },
    };
  }

  // own: an agent asked. Its own screen session is used, so the approvals the person set for it still apply.
  async function throughScreen({ id, profileId, projectId, own = false }) {
    const browser = computerBrowser();
    const open = async (url) => {
      for (let attempt = 1; ; attempt += 1) {
        // Stopped from the screen itself (Ctrl+Alt+Escape): nothing moves again.
        if (!own && !sessions.has(id)) throw stopped();
        try {
          if (await browser.route({ sessionId: id, profileId, body: { url } })) return;
          throw fail(whyNot({ projectId, profileId }) || "Noyau cannot use this computer from here.", 409, "computerMissing");
        } catch (error) {
          if (error.statusCode !== 409 || error.code === "computerMissing" || attempt >= SCREEN_TRIES) throw error;
          await pause(retryMs);
        }
      }
    };
    return {
      goto: open,
      read: async () => { const tab = browser.get(id); if (!tab) throw stopped(); return tab.read(); },
      click: (control) => browser.get(id).act("agent", { type: "click", selector: `@${control.center.x},${control.center.y}` }),
      // Its tabs stay open: on a screen nothing proves that the tab in front is Noyau's own, and the person's could hold a draft.
      closeTab: async () => {},
      release: () => { if (!own) browser.stop(id); },
    };
  }

  return {
    // One at a time per call; whatever happens, Chrome is given back. closesTab(result): the page is of no more use to the person. Only the extension closes it.
    // signal: the person closed the window that asked.
    async use({ projectId, profileId }, work, { closesTab = () => false, signal = null, agentSession = null } = {}) {
      const isPaired = lentTabs().extensionReachable(profileId);
      // With the extension the account is read in a tab of its own: the agent's page, and the text typed there, stay as they are.
      const own = Boolean(agentSession) && !isPaired;
      const id = own ? agentSession : `noyau-check-${crypto.randomBytes(6).toString("hex")}`;
      if (!own) sessions.set(id, { profileId, projectId, name: "Noyau: account check" });
      const browser = await (isPaired ? throughExtension : throughScreen)({ id, profileId, projectId, own });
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
