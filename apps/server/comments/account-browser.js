// SPDX-License-Identifier: AGPL-3.0-only
// The person's own browser, held for a few seconds by Noyau itself (no agent): on the real screen when this computer can be used, else through Noyau for Chrome.
import crypto from "node:crypto";
import { COMMENT_NETWORKS, parsePostUrl } from "../../../packages/shared/comment-networks.js";
import { isOnNetwork, isSiteAsked } from "./account-readers.js";

const HOLD_MS = 90_000;
// The person has just clicked: the screen is refused while their hand is still on the mouse.
const SCREEN_TRIES = 6;
const SCREEN_RETRY_MS = 2_500;
const CLOSE_MS = 3_000;
const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The site may write the address of a post another way than the agent did.
export function isSamePage(address, wanted) {
  const network = Object.keys(COMMENT_NETWORKS).find((id) => isOnNetwork(id, wanted));
  const key = network && parsePostUrl(network, wanted)?.key;
  if (key) return parsePostUrl(network, address)?.key === key;
  try { const [one, two] = [address, wanted].map((value) => { const url = new URL(value); return url.origin + url.pathname.replace(/\/$/, "") + url.search; }); return one === two; } catch { return false; }
}

// whyNot({ projectId, profileId }): the sentence that says what computer control misses.
// wayOf({ projectId, profileId }): "screen", "extension", or null when neither can be used.
export function createAccountBrowser({ sessions, lentTabs, computerBrowser, wayOf = () => "screen", whyNot = () => "", holdMs = HOLD_MS, retryMs = SCREEN_RETRY_MS }) {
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
  // isBeside: the page of the comment stays as it is, with the text typed there: the account is read in a window next to it.
  async function throughScreen({ id, profileId, projectId, own = false, isBeside = false }) {
    const browser = computerBrowser();
    if (isBeside) {
      if (!browser.usable(id)) throw fail("Computer control was stopped for this agent, or is off: nothing is sent.", 409, "screenLost");
      const tab = browser.tabOf({ sessionId: id, profileId, url: "" });
      if (!(await tab.session()).closesWindows) throw fail("This computer cannot show the account without leaving the page of the comment: nothing is sent.", 409, "accountUnreadable");
      return {
        goto: (url) => (tab.beside ? tab.goBeside(url) : tab.openBeside(url, { isSiteAsked, isSamePage })),
        read: () => tab.readWhole(),
        click: (control) => tab.act("agent", { type: "click", selector: `@${control.center.x},${control.center.y}` }),
        closeTab: async () => {},
        release: () => tab.closeBeside(),
      };
    }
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
      read: async () => { const tab = browser.get(id); if (!tab) throw stopped(); return tab.readWhole(); },
      click: (control) => browser.get(id).act("agent", { type: "click", selector: `@${control.center.x},${control.center.y}` }),
      // The tab the check itself opened, and only that one (screen-control/tidy.js). In an agent's session it waits for its done.
      closeTab: async () => { if (!own) await browser.tidy(id); },
      release: () => { if (!own) browser.stop(id); },
    };
  }

  return {
    // One at a time per call; whatever happens, Chrome is given back. closesTab(result): the page is of no more use to the person. Only the extension closes it.
    // signal: the person closed the window that asked.
    // way: "screen" or "extension" for an answer under our own post, whose page and account are read the same way; isBeside: see throughScreen.
    async use({ projectId, profileId }, work, { closesTab = () => false, signal = null, agentSession = null, way = null, isBeside = false } = {}) {
      const isPaired = (way || wayOf({ projectId, profileId })) === "extension";
      // With the extension the account is read in a tab of its own: the agent's page, and the text typed there, stay as they are.
      const own = Boolean(agentSession) && !isPaired;
      const id = own ? agentSession : `noyau-check-${crypto.randomBytes(6).toString("hex")}`;
      if (!own) sessions.set(id, { profileId, projectId, name: "Noyau: account check" });
      const browser = await (isPaired ? throughExtension : throughScreen)({ id, profileId, projectId, own, isBeside: own && isBeside });
      let timer;
      const late = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(fail("The browser did not answer in time: is the computer awake and the browser open?", 504, "timeout")), holdMs); });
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
        // The page of the comment that did not come back: the answer counts for nothing.
        try { await browser.release(); } finally { sessions.delete(id); }
      }
    },
  };
}
