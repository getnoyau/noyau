// SPDX-License-Identifier: AGPL-3.0-only
// Core send guard for "Prepared in the browser" comments (docs/spec-comment-playbook.md).
// Protects by locking the tab before typing begins, not by recognising a button:
// - While preparing: agent may only open the exact post URL, scroll, click to focus, and type the exact card text once without line breaks.
// - Once typing starts: the tab is locked synchronously (and persisted on disk) against all further agent actions; the person's clicks still work.
// - Scope is limited to the same person's profile: other users' browsers and screens are never affected, and unknown screen windows are not blocked.
// - Confirmation reads only non-editable page text from the server (never agent-supplied text) and keeps nothing else of the page.
import { isOnNetwork } from "./account-readers.js";
import { holdsKeys, onOneLine } from "./typed-text.js";

const NETWORK_HOSTS = {
  youtube: ["youtube.com", "youtu.be"],
  threads: ["threads.net", "threads.com"],
  instagram: ["instagram.com"],
  facebook: ["facebook.com"],
  tiktok: ["tiktok.com"],
  x: ["x.com", "twitter.com"],
};

const NETWORK_TITLE_HINTS = {
  youtube: /\byoutube\b/i,
  threads: /\bthreads\b/i,
  instagram: /\binstagram\b/i,
  facebook: /\bfacebook\b/i,
  tiktok: /\btiktok\b/i,
  x: /\b(?:x\.com|twitter|\/\s*x\b)/i,
};

const ALLOWED_WHILE_PREPARING = new Set(["scroll", "click", "type", "fill", "wait-text", "read"]);
const fail = (message, statusCode = 403, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const hostMatches = (hostname, allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`);
// On the real screen these change nothing in a page. Everything else can press a button or write in a box.
const SCREEN_LOOKS = new Set(["read", "windows", "scroll", "move", "open", "focus", "wait", "release"]);
// Without a claim, the pages our answers go to are only read: a stopped or finished answer may still be in the box.
export const notClaimed = () => fail("Claim the answer first: before that, this page is only for reading (open, read, scroll, show more).", 403, "notClaimed");
const normalizeSpace = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// Line breaks are removed before typing because Enter sends on Instagram, Facebook, TikTok, Threads, X and YouTube.
export const sanitizePreparedText = onOneLine;

function hostOf(value) {
  try { return new URL(String(value || "")).hostname.toLowerCase(); } catch { return ""; }
}

export class CommentSendGuard {
  constructor({ now = () => Date.now(), onLock = null, onRelease = null, leases = null, readsOnly = () => [] } = {}) {
    this.now = now;
    // readsOnly(sessionId): the networks whose pages this agent only reads without a claim (comment-service.js).
    this.readsOnly = readsOnly;
    // A claimed comment holds its site in this Chrome: asked at the same places as the locks below.
    this.leases = leases;
    this.onLock = onLock;
    this.onRelease = onRelease;
    // cardId -> { cardId, projectId, profileId, sessionId, network, hosts, postUrl, text, state: "preparing" | "locked", browserKind, settledUnclosed, openedAt, typedAt }
    this.byCard = new Map();
    // sessionId -> cardId
    this.bySession = new Map();
  }

  setOnLock(handler) {
    this.onLock = typeof handler === "function" ? handler : null;
  }

  setOnRelease(handler) {
    this.onRelease = typeof handler === "function" ? handler : null;
  }

  openPrepared({ cardId, projectId, profileId = "", sessionId, network, postUrl, text, replaceExistingClosed = false }) {
    const hosts = NETWORK_HOSTS[network];
    if (!hosts) throw fail("Prepared browser mode is not offered on this network.", 403, "modeNotOffered");
    const existingForCard = this.byCard.get(cardId);
    if (existingForCard) {
      if (existingForCard.state === "locked" || existingForCard.settledUnclosed) {
        throw fail("Send guard: this comment still has a locked or unclosed browser tab.", 409, "sendGuardAlreadyLocked");
      }
      if (!replaceExistingClosed) {
        throw fail("Send guard: close the previous browser tab before preparing this comment again.", 409, "sendGuardCloseRequired");
      }
      this.release(cardId);
    }
    if (sessionId) {
      const existingId = this.bySession.get(sessionId);
      const existing = existingId && existingId !== cardId ? this.byCard.get(existingId) : null;
      if (existing) {
        if (existing.state === "locked" || existing.settledUnclosed) {
          throw fail("Send guard: this agent already has a locked prepared comment waiting for the person to click Send.", 409, "sendGuardAlreadyLocked");
        }
        if (!replaceExistingClosed) {
          throw fail("Send guard: close the previous browser tab before preparing another comment.", 409, "sendGuardCloseRequired");
        }
        this.release(existingId);
      }
    }
    const guard = {
      cardId,
      projectId,
      profileId: String(profileId || ""),
      sessionId: sessionId || null,
      network,
      hosts,
      postUrl: String(postUrl || ""),
      text: sanitizePreparedText(text),
      state: "preparing",
      browserKind: "unknown",
      settledUnclosed: false,
      openedAt: this.now(),
      typedAt: null,
    };
    this.byCard.set(cardId, guard);
    if (sessionId) this.bySession.set(sessionId, cardId);
    return guard;
  }

  // Rebuilds an active guard from persisted prepared or settled-unclosed cards on server startup.
  restorePrepared({ cardId, projectId, profileId = "", sessionId, network, postUrl, text, state = "preparing", browserKind = "unknown", settledUnclosed = false, openedAt = null, typedAt = null }) {
    const hosts = NETWORK_HOSTS[network];
    if (!hosts) return null;
    const guard = {
      cardId,
      projectId,
      profileId: String(profileId || ""),
      sessionId: sessionId || null,
      network,
      hosts,
      postUrl: String(postUrl || ""),
      text: sanitizePreparedText(text),
      state: state === "locked" ? "locked" : "preparing",
      browserKind: String(browserKind || "unknown"),
      settledUnclosed: Boolean(settledUnclosed),
      openedAt: openedAt || this.now(),
      typedAt: typedAt || (state === "locked" ? this.now() : null),
    };
    this.byCard.set(cardId, guard);
    if (sessionId) this.bySession.set(sessionId, cardId);
    return guard;
  }

  // Marks a locked guard as settled-but-unclosed so it stays locked until the tab is actually closed/gone.
  keepLockedUntilClosed(cardId) {
    const guard = this.byCard.get(cardId);
    if (!guard) return false;
    guard.state = "locked";
    guard.settledUnclosed = true;
    return true;
  }

  // Lifts a settled-unclosed guard once the server confirms the browser tab is genuinely closed, and persists the release.
  async releaseUnclosedForSession(sessionId) {
    const cardId = this.bySession.get(sessionId);
    const guard = cardId ? this.byCard.get(cardId) : null;
    if (!guard || !guard.settledUnclosed) return false;
    this.release(cardId);
    if (this.onRelease) await Promise.resolve(this.onRelease(guard)).catch(() => {});
    return true;
  }

  forSession(sessionId) {
    const cardId = this.bySession.get(sessionId);
    return cardId ? this.byCard.get(cardId) || null : null;
  }

  holds({ profileId, network }) {
    return [...this.byCard.values()].some((guard) => guard.network === network && guard.profileId === String(profileId || ""));
  }

  forCard(cardId) {
    return this.byCard.get(cardId) || null;
  }

  release(cardId) {
    const guard = this.byCard.get(cardId);
    if (!guard) return false;
    this.byCard.delete(cardId);
    if (guard.sessionId && this.bySession.get(guard.sessionId) === cardId) this.bySession.delete(guard.sessionId);
    return true;
  }

  releaseSession(sessionId) {
    const cardId = this.bySession.get(sessionId);
    return cardId ? this.release(cardId) : false;
  }

  // Matches any active guard owned by the same profile whose network owns the target URL's host.
  matchingSiteGuard(url, profileId = "") {
    const hostname = hostOf(url);
    if (!hostname) return null;
    const scope = String(profileId || "");
    for (const guard of this.byCard.values()) {
      if (guard.profileId !== scope) continue;
      if (guard.hosts.some((allowed) => hostMatches(hostname, allowed))) return guard;
    }
    return null;
  }

  // Called before opening any browser URL (mission browser, lent Chrome, computer browser).
  assertBrowserOpen({ sessionId, profileId = "", actor, url }) {
    if (actor === "user") return;
    this.leases?.assertOpen({ sessionId, profileId, url });
    const own = this.forSession(sessionId);
    if (own) {
      if (own.state === "locked") throw fail("Send guard: this tab is locked after typing. Only the person can click Send.", 403, "sendGuardLocked");
      if (url && String(url).trim() !== own.postUrl) throw fail("Send guard: while preparing a comment, only the card's post URL may be opened.", 403, "sendGuardNavBlocked");
      return;
    }
    const other = this.matchingSiteGuard(url, profileId);
    if (other) {
      throw fail(`Send guard: ${other.network} is locked while a prepared comment is open in another tab.`, 403, "sendGuardOtherTab");
    }
  }

  needsAddress({ sessionId, profileId = "", actor }) {
    return actor !== "user" && Boolean(this.leases?.needsAddress({ sessionId, profileId }));
  }

  // The same question for the real screen, where an agent that answers under our own posts is held to its pages too.
  needsWindows({ sessionId, profileId = "", actor, action = {} }) {
    return this.needsAddress({ sessionId, profileId, actor }) || (actor !== "user" && this.isHeldToReading(sessionId, action));
  }

  isHeldToReading(sessionId, action) {
    return !SCREEN_LOOKS.has(String(action?.type || "")) && this.readsOnly(sessionId).length > 0;
  }

  // Called before executing any action in a browser session (click, type, press, navigate, script, upload, fill-secret, etc.).
  // For type/fill: verifies exact match with the card text and locks synchronously BEFORE typing starts, recording browserKind.
  // pageUrl: the address the server has just read in this agent's page, asked when needsAddress says so.
  assertBrowserAction({ sessionId, profileId = "", actor, action = {}, browserKind = "unknown", pageUrl = "" }) {
    if (actor === "user") return null;
    this.leases?.assertAction({ sessionId, profileId, action, pageUrl, isApart: browserKind === "server" });
    const type = String(action?.type || "").toLowerCase();
    const own = this.forSession(sessionId);
    if (!own) {
      if (type === "navigate" || type === "go") {
        const other = this.matchingSiteGuard(action?.url, profileId);
        if (other) throw fail(`Send guard: ${other.network} is locked while a prepared comment is open.`, 403, "sendGuardOtherTab");
      }
      return null;
    }
    if (type === "read") return null;
    if (own.state === "locked") {
      throw fail("Send guard: this tab is locked after typing. Only the person can click Send.", 403, "sendGuardLocked");
    }
    if (type === "press" || type === "key" || type === "keyboard") {
      throw fail("Send guard: keyboard shortcuts and Enter are refused while preparing a comment.", 403, "sendGuardKeyBlocked");
    }
    if (type === "script" || type === "eval" || type === "evaluate") {
      throw fail("Send guard: running scripts is refused while preparing a comment.", 403, "sendGuardScriptBlocked");
    }
    if (type === "navigate" || type === "go" || type === "back" || type === "forward" || type === "reload") {
      if ((type === "navigate" || type === "go") && String(action?.url || "").trim() === own.postUrl) return null;
      throw fail("Send guard: navigation is refused while preparing a comment.", 403, "sendGuardNavBlocked");
    }
    if (!ALLOWED_WHILE_PREPARING.has(type)) {
      throw fail(`Send guard: action "${type || "unknown"}" is refused while preparing a comment.`, 403, "sendGuardActionBlocked");
    }
    if (type === "type" || type === "fill") {
      const raw = String(action?.text ?? "");
      if (holdsKeys(raw)) {
        throw fail("Send guard: line breaks are refused because Enter can send the comment.", 403, "sendGuardLineBreak");
      }
      if (raw !== own.text) {
        throw fail("Send guard: typed text must match the prepared comment card exactly.", 403, "sendGuardTextMismatch");
      }
      // Lock synchronously BEFORE the browser action begins so concurrent clicks are refused immediately.
      own.state = "locked";
      own.browserKind = String(browserKind || own.browserKind || "unknown");
      own.typedAt = this.now();
      return own;
    }
    return null;
  }

  // Persists the lock on disk before the browser executes typing so a server restart cannot lift the lock.
  async persistLock(guard) {
    if (guard && this.onLock) await this.onLock(guard);
  }

  // Kept for compatibility: locking already occurred synchronously in assertBrowserAction before typing started.
  noteBrowserActionDone({ sessionId, actor, action = {} }) {
    if (actor === "user") return;
    const own = this.forSession(sessionId);
    if (!own) return;
    const type = String(action?.type || "").toLowerCase();
    if ((type === "type" || type === "fill") && own.state !== "locked") {
      own.state = "locked";
      own.typedAt = this.now();
    }
  }

  // Called before any agent action on the real screen (screen-control): scoped to the same person's profile.
  // Never blocks another person's screen, and never blocks unrelated or unknown-title windows for other agents.
  assertScreenAction({ sessionId, profileId = "", actor, frontWindow = null, windows, action = {} }) {
    if (actor === "user") return;
    this.leases?.assertScreen({ sessionId, profileId, windows, action });
    // One click or one key reaches any window shown, and one whose address is unknown may be such a page.
    if (windows !== undefined && this.isHeldToReading(sessionId, action)) {
      const networks = this.readsOnly(sessionId);
      if (!windows || windows.some(({ url }) => !url || networks.some((network) => isOnNetwork(network, url)))) throw notClaimed();
    }
    if (!this.byCard.size) return;
    const own = this.forSession(sessionId);
    if (own) {
      throw fail("Send guard: real screen control is refused while a prepared comment card is open.", 403, "sendGuardScreenBlocked");
    }
    const scope = String(profileId || "");
    const title = String(frontWindow?.title || "");
    const windowHost = hostOf(frontWindow?.url || "");
    const actionHost = hostOf(action?.url || "");
    for (const guard of this.byCard.values()) {
      if (guard.profileId !== scope) continue;
      const hint = NETWORK_TITLE_HINTS[guard.network];
      const matchesTitle = Boolean(title && hint && hint.test(title));
      const matchesWindowHost = Boolean(windowHost && guard.hosts.some((allowed) => hostMatches(windowHost, allowed)));
      const matchesActionHost = Boolean(actionHost && guard.hosts.some((allowed) => hostMatches(actionHost, allowed)));
      if (matchesTitle || matchesWindowHost || matchesActionHost) {
        throw fail(`Send guard: real screen control is refused on ${guard.network} while a prepared comment card is open.`, 403, "sendGuardScreenBlocked");
      }
    }
  }

  // Looks only for the exact prepared comment text in server-read non-editable page text. Keeps nothing else of the page.
  confirmFromPage(cardId, pageText, pageUrl = "") {
    const guard = this.byCard.get(cardId);
    if (!guard || !guard.text || guard.state !== "locked") return { found: false };
    if (pageUrl) {
      const hostname = hostOf(pageUrl);
      if (!hostname || !guard.hosts.some((allowed) => hostMatches(hostname, allowed))) return { found: false };
    }
    const found = normalizeSpace(pageText).includes(normalizeSpace(guard.text));
    return { found };
  }
}
