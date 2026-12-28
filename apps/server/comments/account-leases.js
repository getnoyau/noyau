// SPDX-License-Identifier: AGPL-3.0-only
// One Chrome, several projects, each with its own account: one comment at a time per Chrome and network, across all projects.
// Held from before the account is changed until the earlier one is back. Kept on disk, so a restart does not let a second one in.
import { SessionStore } from "../session-store.js";
import { swallow } from "../observability.js";
import { isOnNetwork } from "./account-readers.js";
import { holdsKeys } from "./typed-text.js";

// Without a sign of the agent for this long, the next comment may take over.
export const LEASE_IDLE_MS = 15 * 60_000;
// An account read this long ago says nothing of the page the agent acts on now.
export const ACCOUNT_FRESH_MS = 60_000;
const LEAVES_PAGE = new Set(["navigate", "go", "back", "forward", "reload"]);
const LOOKS = new Set(["scroll", "read", "wait-text"]);
const TYPES = new Set(["type", "fill"]);
// After the text is typed, each of these can send it. Before, only a click: a key would type without the account being read.
const CAN_SEND = new Set(["click", "press"]);
const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });

export class AccountLeases {
  // isAgentAlive(sessionId); isPrepared({ profileId, network }): a comment typed for the person already waits in that Chrome.
  constructor({ file, now = () => Date.now(), isAgentAlive = () => true, isPrepared = () => false }) {
    this.store = new SessionStore(file);
    Object.assign(this, { now, isAgentAlive, isPrepared });
  }

  load() { return this.store.load(); }

  isLive(lease) {
    return Boolean(lease?.cardId) && (lease.cardId === "restore" || this.isAgentAlive(lease.sessionId)) && this.now() - lease.touchedAt < LEASE_IDLE_MS;
  }

  active(profileId, network) {
    const lease = this.store.get(`${profileId}:${network}`);
    return this.isLive(lease) ? lease : null;
  }

  list(profileId) { return Object.values(this.store.all()).filter((lease) => lease.profileId === String(profileId || "") && this.isLive(lease)); }

  forSession(sessionId) {
    return sessionId ? Object.values(this.store.all()).find((lease) => lease.sessionId === sessionId && this.isLive(lease)) || null : null;
  }

  forCard(cardId) {
    return Object.values(this.store.all()).find((lease) => lease.cardId === cardId) || null;
  }

  // In memory at once: the next claim sees it even while the disk is busy.
  save(lease) { void this.store.set(lease.key, lease).catch(swallow("comments.lease")); }

  current(lease) {
    const now = this.store.get(lease.key);
    return now && now.cardId === lease.cardId && now.at === lease.at ? now : null;
  }

  // Left by an agent that stopped before the earlier account was back.
  abandoned() {
    return Object.values(this.store.all()).filter((lease) => lease.earlier && !lease.hasTriedAlone && !this.isLive(lease));
  }

  takeBack(left) {
    if (this.isLive(this.store.get(left.key))) return null;
    const lease = { ...left, cardId: "restore", sessionId: null, at: this.now(), touchedAt: this.now(), checkedAt: null, hasTyped: false, isStopped: true };
    this.save(lease);
    return lease;
  }

  assertFree(profileId, network, cardId = null) {
    const lease = this.active(profileId, network);
    if ((lease && lease.cardId !== cardId) || this.isPrepared({ profileId, network })) throw fail("Another comment is using this site in the same browser: this one waits, and stays in the list.", 409, "accountBusy");
  }

  // Checked and taken in one step, before anything is awaited: two claims at the same moment never both get it.
  take({ profileId, network, projectId, cardId, sessionId, account }) {
    this.assertFree(profileId, network);
    if (this.forSession(sessionId)) throw fail("Finish the comment you already claimed first.", 409, "leaseOpen");
    const left = this.store.get(`${profileId}:${network}`);
    const now = this.now();
    // left: another agent stopped before the earlier account was back. It counts only while Chrome still shows the account it had chosen.
    const lease = { key: `${profileId}:${network}`, profileId, network, projectId, cardId, sessionId, account, earlier: "", left: left?.earlier ? { earlier: left.earlier, account: left.account } : left?.left || null, at: now, touchedAt: now, checkedAt: null, hasTyped: false, isStopped: false };
    this.save(lease);
    return lease;
  }

  async update(lease, change) {
    const current = this.current(lease);
    // Taken over meanwhile: the late answer of the first agent changes nothing.
    if (!current) return null;
    const next = { ...current, ...change };
    await this.store.set(lease.key, next);
    return next;
  }

  // restored false: the earlier account is remembered for whoever comes next, and Noyau does not try again by itself.
  async release(lease, { restored = true } = {}) {
    const current = this.current(lease);
    if (!current) return;
    const left = current.earlier ? (restored ? null : { earlier: current.earlier, account: lease.account }) : current.left;
    if (!left) return this.store.remove(lease.key);
    await this.store.set(lease.key, { key: lease.key, profileId: lease.profileId, network: lease.network, projectId: lease.projectId, ...left, cardId: null, sessionId: null, touchedAt: this.now(), hasTriedAlone: true });
  }

  // --- What an agent may do in Chrome while a comment is claimed ---

  onHost(url, profileId) {
    return Object.values(this.store.all()).find((lease) => lease.profileId === String(profileId || "") && this.isLive(lease) && isOnNetwork(lease.network, url)) || null;
  }

  // Another agent holds a site in this Chrome: what this one does there depends on the address of its page, asked before each action.
  needsAddress({ sessionId, profileId }) {
    return Object.values(this.store.all()).some((lease) => lease.profileId === String(profileId || "") && lease.sessionId !== sessionId && this.isLive(lease));
  }

  // A tab of this site opened before the claim shows the account of the claim too: tabs share the session.
  assertPlace({ sessionId, profileId, url, isApart = false }) {
    if (!this.needsAddress({ sessionId, profileId })) return;
    // isApart: Noyau's own browser, which does not share the sessions of the person's Chrome.
    if (!url && !isApart) throw fail("A comment is being sent in this browser and the address of your page could not be read: wait until it is over.", 409, "accountBusy");
    const lease = this.onHost(url, profileId);
    if (lease && lease.sessionId !== sessionId) throw fail(`${lease.network} is in use by another comment in this browser: wait until it is over.`, 409, "accountBusy");
  }

  assertOpen({ sessionId, profileId, url }) {
    const own = this.forSession(sessionId);
    const lease = this.onHost(url, profileId);
    if (lease && lease !== own) throw fail(`${lease.network} is in use by another comment in this browser: wait until it is over.`, 409, "accountBusy");
    // hasTyped stays: the site can keep the text as a draft, and show it again on the next page.
    if (own) this.touch(own, { checkedAt: null });
  }

  touch(lease, change = {}) {
    Object.assign(lease, change, { touchedAt: this.now() });
    this.save(lease);
  }

  // The account is read again before the text is typed, and again before anything that can send it. Whatever is not named here is refused.
  // pageUrl: read by the server, never told by the agent.
  assertAction({ sessionId, profileId, action = {}, pageUrl = "", isApart = false }) {
    const type = String(action.type || "").toLowerCase();
    if (type === "navigate" || type === "go") return this.assertOpen({ sessionId, profileId, url: action.url || "" });
    if (type !== "read") this.assertPlace({ sessionId, profileId, url: pageUrl, isApart });
    const own = this.forSession(sessionId);
    if (!own) return;
    if (LEAVES_PAGE.has(type)) { this.touch(own, { checkedAt: null }); return; }
    if (LOOKS.has(type)) { this.touch(own); return; }
    if (own.isStopped) throw fail(`The account changed: nothing is sent. Run: node scripts/noyau-comments.mjs result ${own.cardId} notSent`, 409, "accountStopped");
    const isTyping = TYPES.has(type);
    if (!isTyping && !CAN_SEND.has(type)) throw fail(`"${type || "unknown"}" is not allowed while a comment is claimed: read, scroll, click and type only.`, 403, "leaseAction");
    if (type === "press" && !own.hasTyped) throw fail("Type the comment with the type command first: no key is pressed before.", 403, "leaseAction");
    if (isTyping && holdsKeys(action.text)) throw fail("Type the comment without line breaks: Enter can send it.", 403, "lineBreak");
    const isFresh = own.checkedAt !== null && this.now() - own.checkedAt < ACCOUNT_FRESH_MS;
    if (!isFresh && (isTyping || own.hasTyped)) throw fail(`Read the account first: node scripts/noyau-comments.mjs account ${own.cardId}`, 409, "accountUnchecked");
    // One reading serves one step: after the text is typed, the account is read again.
    this.touch(own, isTyping ? { hasTyped: true, checkedAt: null } : own.hasTyped ? { checkedAt: null } : {});
  }

  // Mouse and keys sent outside the page tools would go around these checks.
  // windows: the browser windows now on the screen, null when the computer cannot tell; undefined before the screen is open.
  // One click or one key reaches any of them, not only the one in front.
  assertScreen({ sessionId, profileId, windows, action = {} }) {
    if (this.forSession(sessionId)) throw fail("While a comment is claimed, use noyau-browser: the screen is not driven directly.", 403, "leaseScreen");
    if (this.onHost(action.url, profileId)) throw fail("This site is in use by a comment in this browser: wait until it is over.", 409, "accountBusy");
    if (windows === undefined || !this.needsAddress({ sessionId, profileId })) return;
    if (!windows) throw fail("A comment is being sent in your browser and the windows of this screen could not be read: wait until it is over.", 409, "accountBusy");
    for (const { url } of windows) this.assertPlace({ sessionId, profileId, url });
  }
}
