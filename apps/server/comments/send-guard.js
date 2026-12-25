// SPDX-License-Identifier: AGPL-3.0-only
// Core send guard for "Prepared in the browser" comments (docs/spec-comment-playbook.md).
// Protects by locking the tab after typing, not by recognising a button:
// - While preparing: agent may only open the exact post URL, scroll, click to focus, and type once without line breaks.
// - After typing: every mutating/navigation action by the agent on that tab is refused; the person's clicks still work.
// - While a card is open: the same network's sites are refused on other tabs/sessions and on the real screen.
// - Confirmation checks only for the exact comment text and keeps nothing else of the page.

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
const LINE_BREAK = /[\r\n\u2028\u2029]/;
const fail = (message, statusCode = 403, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const hostMatches = (hostname, allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`);
const normalizeSpace = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// Line breaks are removed before typing because Enter sends on Instagram, Facebook, TikTok, Threads, X and YouTube.
export const sanitizePreparedText = (text) => String(text ?? "").replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();

function hostOf(value) {
  try { return new URL(String(value || "")).hostname.toLowerCase(); } catch { return ""; }
}

export class CommentSendGuard {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    // cardId -> { cardId, projectId, sessionId, network, hosts, postUrl, text, state: "preparing" | "locked", openedAt, typedAt }
    this.byCard = new Map();
    // sessionId -> cardId
    this.bySession = new Map();
  }

  openPrepared({ cardId, projectId, sessionId, network, postUrl, text }) {
    const hosts = NETWORK_HOSTS[network];
    if (!hosts) throw fail("Prepared browser mode is not offered on this network.", 403, "modeNotOffered");
    const existing = this.bySession.get(sessionId);
    if (existing && existing !== cardId) this.release(existing);
    const guard = {
      cardId,
      projectId,
      sessionId: sessionId || null,
      network,
      hosts,
      postUrl: String(postUrl || ""),
      text: sanitizePreparedText(text),
      state: "preparing",
      openedAt: this.now(),
      typedAt: null,
    };
    this.byCard.set(cardId, guard);
    if (sessionId) this.bySession.set(sessionId, cardId);
    return guard;
  }

  forSession(sessionId) {
    const cardId = this.bySession.get(sessionId);
    return cardId ? this.byCard.get(cardId) || null : null;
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

  // Matches any active guard whose network owns the target URL's host.
  matchingSiteGuard(url) {
    const hostname = hostOf(url);
    if (!hostname) return null;
    for (const guard of this.byCard.values()) {
      if (guard.hosts.some((allowed) => hostMatches(hostname, allowed))) return guard;
    }
    return null;
  }

  // Called before opening any browser URL (mission browser, lent Chrome, computer browser).
  assertBrowserOpen({ sessionId, actor, url }) {
    if (actor === "user") return;
    const own = this.forSession(sessionId);
    if (own) {
      if (own.state === "locked") throw fail("Send guard: this tab is locked after typing. Only the person can click Send.", 403, "sendGuardLocked");
      if (url && String(url).trim() !== own.postUrl) throw fail("Send guard: while preparing a comment, only the card's post URL may be opened.", 403, "sendGuardNavBlocked");
      return;
    }
    const other = this.matchingSiteGuard(url);
    if (other) {
      throw fail(`Send guard: ${other.network} is locked while a prepared comment is open in another tab.`, 403, "sendGuardOtherTab");
    }
  }

  // Called before executing any action in a browser session (click, type, press, navigate, script, upload, etc.).
  assertBrowserAction({ sessionId, actor, action = {} }) {
    if (actor === "user") return;
    const type = String(action?.type || "").toLowerCase();
    const own = this.forSession(sessionId);
    if (!own) {
      if (type === "navigate" || type === "go") {
        const other = this.matchingSiteGuard(action?.url);
        if (other) throw fail(`Send guard: ${other.network} is locked while a prepared comment is open.`, 403, "sendGuardOtherTab");
      }
      return;
    }
    if (type === "read") return;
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
      if ((type === "navigate" || type === "go") && String(action?.url || "").trim() === own.postUrl) return;
      throw fail("Send guard: navigation is refused while preparing a comment.", 403, "sendGuardNavBlocked");
    }
    if (!ALLOWED_WHILE_PREPARING.has(type)) {
      throw fail(`Send guard: action "${type || "unknown"}" is refused while preparing a comment.`, 403, "sendGuardActionBlocked");
    }
    if (type === "type" || type === "fill") {
      if (LINE_BREAK.test(String(action?.text ?? ""))) {
        throw fail("Send guard: line breaks are refused because Enter can send the comment.", 403, "sendGuardLineBreak");
      }
    }
  }

  // Called immediately after a browser type/fill succeeds on a guarded session: locks the tab against all further agent actions.
  noteBrowserActionDone({ sessionId, actor, action = {} }) {
    if (actor === "user") return;
    const own = this.forSession(sessionId);
    if (!own) return;
    const type = String(action?.type || "").toLowerCase();
    if (type === "type" || type === "fill") {
      own.state = "locked";
      own.typedAt = this.now();
    }
  }

  // Called before any agent action on the real screen (screen-control): prevents walking around the browser guard.
  assertScreenAction({ sessionId, actor, frontWindow = null }) {
    if (actor === "user") return;
    if (!this.byCard.size) return;
    const own = this.forSession(sessionId);
    if (own) {
      throw fail("Send guard: real screen control is refused while a prepared comment card is open.", 403, "sendGuardScreenBlocked");
    }
    const title = String(frontWindow?.title || "");
    for (const guard of this.byCard.values()) {
      const hint = NETWORK_TITLE_HINTS[guard.network];
      if (!title || (hint && hint.test(title))) {
        throw fail(`Send guard: real screen control is refused on ${guard.network} while a prepared comment card is open.`, 403, "sendGuardScreenBlocked");
      }
    }
  }

  // Looks only for the exact prepared comment text on the page. Keeps nothing else of the page.
  confirmFromPage(cardId, pageText) {
    const guard = this.byCard.get(cardId);
    if (!guard || !guard.text) return { found: false };
    const found = normalizeSpace(pageText).includes(normalizeSpace(guard.text));
    return { found };
  }
}
