// SPDX-License-Identifier: AGPL-3.0-only
// One Chrome, several projects, each with its own account: one comment at a time per Chrome and network, across all projects.
// Held from before the account is changed until the earlier one is back. Kept on disk, so a restart does not let a second one in.
import { SessionStore } from "../session-store.js";
import { swallow } from "../observability.js";
import { isOnNetwork } from "./account-readers.js";

// Without a sign of the agent for this long, the next comment may take over.
export const LEASE_IDLE_MS = 15 * 60_000;
// An account read this long ago says nothing of the page the agent acts on now.
export const ACCOUNT_FRESH_MS = 60_000;
const LINE_BREAK = /[\r\n\u2028\u2029]/;
const LEAVES_PAGE = new Set(["navigate", "go", "back", "forward", "reload"]);
const CAN_SEND = new Set(["click", "press", "key", "keyboard", "select", "script", "eval", "evaluate"]);
const TYPES = new Set(["type", "fill"]);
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
    if ((lease && lease.cardId !== cardId) || this.isPrepared({ profileId, network })) throw fail("Another comment is using this site in the same Chrome: this one waits, and stays in the list.", 409, "accountBusy");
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

  assertOpen({ sessionId, profileId, url }) {
    const own = this.forSession(sessionId);
    const lease = this.onHost(url, profileId);
    if (lease && lease !== own) throw fail(`${lease.network} is in use by another comment in this Chrome: wait until it is over.`, 409, "accountBusy");
    if (!own) return;
    this.touch(own, { checkedAt: null, hasTyped: false });
  }

  touch(lease, change = {}) {
    Object.assign(lease, change, { touchedAt: this.now() });
    this.save(lease);
  }

  // The account is read again before the text is typed, and again before anything that can send it.
  assertAction({ sessionId, profileId, action = {} }) {
    const type = String(action.type || "").toLowerCase();
    if (LEAVES_PAGE.has(type)) return this.assertOpen({ sessionId, profileId, url: action.url || "" });
    const own = this.forSession(sessionId);
    if (!own) return;
    if (own.isStopped && (TYPES.has(type) || CAN_SEND.has(type))) throw fail(`The account changed: nothing is sent. Run: node scripts/noyau-comments.mjs result ${own.cardId} notSent`, 409, "accountStopped");
    const isFresh = own.checkedAt !== null && this.now() - own.checkedAt < ACCOUNT_FRESH_MS;
    const isTyping = TYPES.has(type);
    if (isTyping && LINE_BREAK.test(String(action.text ?? ""))) throw fail("Type the comment without line breaks: Enter can send it.", 403, "lineBreak");
    if (!isFresh && (isTyping || (own.hasTyped && CAN_SEND.has(type)))) throw fail(`Read the account first: node scripts/noyau-comments.mjs account ${own.cardId}`, 409, "accountUnchecked");
    // One reading serves one step: after the text is typed, the account is read again.
    this.touch(own, isTyping ? { hasTyped: true, checkedAt: null } : own.hasTyped && CAN_SEND.has(type) ? { checkedAt: null } : {});
  }

  // Mouse and keys sent outside the page tools would go around these checks.
  assertScreen({ sessionId, profileId, frontWindow = null, action = {} }) {
    if (this.forSession(sessionId)) throw fail("While a comment is claimed, use noyau-browser: the screen is not driven directly.", 403, "leaseScreen");
    if (this.onHost(frontWindow?.url, profileId) || this.onHost(action.url, profileId)) throw fail("This site is in use by a comment in this Chrome: wait until it is over.", 409, "accountBusy");
  }
}
