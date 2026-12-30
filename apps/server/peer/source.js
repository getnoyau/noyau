// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The Noyau being copied: pairing from its side, then the copies it sends to each paired keeper. A paired Noyau is one
// more destination: the disk or NAS backup, its schedule and its status are not touched.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { backupError, newRecoveryKey } from "../backup/format.js";
import { Repository } from "../backup/repository.js";
import { prune, runBackup } from "../backup/run.js";
import { parseAddress, peerError, peerRequest, PinnedAgent } from "./client.js";
import { cleanName } from "./keeper.js";
import { groupStore } from "./group.js";
import { loadIdentity } from "./identity.js";
import { namesOf, syncGroup } from "./source-group.js";
import { PeerError } from "./limits.js";
import { comparisonCode, envelopeKey, generateKeyPair, open, randomNonce, ROLES, seal, transcriptHash, verifyCommitment } from "./protocol.js";
import { PeerStore } from "./peer-store.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const PEER_RETENTION = { allDays: 0, latest: 12, hourly: 24, daily: 14, weekly: 8, monthly: 0 };
export const ALERT_HOURS = [1, 6, 24, 168];
const BACKOFF_MS = [2, 4, 8, 16, 30].map((minutes) => minutes * 60_000);
// One sign-in per machine: two refreshing the same token can invalidate both.
const SIGN_IN = /(^|\/)(\.credentials\.json|auth\.json|\.noyau-oauth|oauth_creds\.json|\.claude\.json)$|accounts\/\.[^/]+\.key$/;
export const staysOnMachine = (item) => (SIGN_IN.test(item.p) && (item.r === "home" || /account|sandbox/.test(item.p)) ? "signInStays" : null);
// An error that trying again will not mend.
const FINAL = new Set(["revoked", "superseded"]);
/** Copies at once, at most: each holds a pack and an index in memory. */
export const MAX_RUNNING = 4;
/** Copies whose content list is kept. */
const HISTORY_COPIES = 30;
/** The keeper's addresses kept for one pairing. */
const ADDRESSES = 12;

export class PeerSource {
  /**
   * @param {{ dataDir: string, home?: string, instanceId: string, name: string, workspaceRoot?: string,
   *   projects?: () => { id: string, name?: string, root: string }[], uploadNames?: () => Record<string, string>,
   *   choice?: () => Promise<object> | object, flush?: () => Promise<any>, busy?: () => boolean, pace?: () => Promise<any>,
   *   notify?: (entry: object) => any, audit?: (action: string, details: object) => void, now?: () => number,
   *   log?: (message: string) => void, allowed?: (ip: string) => boolean, discover?: () => Promise<{ address: string }[]>,
   *   self?: () => Promise<{ pin: string, addresses: { host: string, port: number }[] }> | { pin: string, addresses: { host: string, port: number }[] },
   *   superseded?: () => void }} options
   */
  constructor({ dataDir, home = os.homedir(), instanceId, name, workspaceRoot = "", projects = () => [], uploadNames = () => ({}), choice = () => ({}), flush, busy = () => false, pace, notify = () => {}, audit = () => {}, now = Date.now, log = () => {}, allowed, discover = async () => [], self = () => ({ pin: "", addresses: [] }), superseded = () => {} }) {
    this.options = { dataDir, home, instanceId, name: cleanName(name), workspaceRoot, projects, uploadNames, choice, flush, busy, pace, notify, audit, now, log, allowed, discover, self, superseded };
    this.folder = path.join(dataDir, "peers");
    this.groups = groupStore(dataDir);
    /** This machine's identity, once read. @type {import("./identity.js").Identity | null} */
    this.self = null;
    /** @type {any} */
    this.pending = null;
    this.refused = false;
    /** The copies being sent now. @type {Map<string, { done: number, total: number }>} */
    this.running = new Map();
    /** Those waiting for their turn, set by the schedule. @type {Set<string>} */
    this.queued = new Set();
    /** Why copies are not starting, set by the schedule. */
    this.waiting = "";
  }

  file() { return path.join(this.folder, "source.json"); }
  async saved() {
    const data = await readJsonFile(this.file(), {});
    return { ...data, destinations: data.destinations || [], removed: data.removed || [], told: data.told || {}, groupId: data.groupId || "" };
  }
  async identity() { return this.self ||= await loadIdentity(this.options.dataDir); }
  /** One write at a time. */
  change(apply) {
    const write = async () => {
      const data = await this.saved();
      const result = apply(data);
      await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
      await writeJsonAtomic(this.file(), data, { mode: 0o600 });
      return result;
    };
    const done = (this.writing || Promise.resolve()).then(write, write);
    this.writing = done;
    return done;
  }
  async destination(id) {
    const data = await this.saved();
    const found = data.destinations.find((item) => item.id === id);
    if (!found) throw new PeerError(404, "unknown", "Unknown pairing.");
    return this.signedAs(found, data.groupId);
  }

  /** A member of the group is written to under the group's current epoch, with this machine's signature. */
  async signedAs(destination, groupId) {
    if (!destination.grouped) return destination;
    await this.identity();
    return { ...destination, groupId, epoch: (await this.groups.get(groupId))?.epoch || destination.epoch };
  }
  update(id, patch) {
    return this.change((data) => { const item = data.destinations.find((entry) => entry.id === id); if (item) Object.assign(item, typeof patch === "function" ? patch(item) : patch); return item; });
  }

  // ---- Pairing, from the source ----

  async post(step, body) {
    const { agent, address } = this.pending;
    const response = await peerRequest(agent, address, "POST", `/api/peer/v1/pair/${step}`, { headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(body)), maxBytes: 64 * 1024 });
    if (response.status !== 200) throw peerError(response.status, response.body);
    return JSON.parse(response.body.toString("utf8"));
  }

  drop() { this.pending?.agent.destroy(); this.pending = null; this.refused = false; }
  /** The request ended without pairing: the screen says so until the next attempt. */
  refuse() { this.drop(); this.refused = true; }

  /** `consent` is the owner's agreement that the other machine will hold the vault and keys. */
  async pairStart({ address, role = "keep", consent = false }) {
    if (!ROLES.includes(role)) throw new PeerError(400, "bad-request", "Invalid role.");
    if (role === "takeover" && consent !== true) throw new PeerError(400, "consent", "Confirm that the other machine will hold the vault and keys.");
    this.drop();
    const target = parseAddress(address);
    const agent = new PinnedAgent({ allowed: this.options.allowed });
    this.pending = { agent, address: target, role };
    try {
      const keys = await generateKeyPair();
      const start = await this.post("start", { sourceKey: keys.publicKey, sourceId: this.options.instanceId, sourceName: this.options.name, role });
      const sourceNonce = randomNonce();
      const { keeperNonce } = await this.post("reveal", { pairingId: start.pairingId, sourceNonce });
      const terms = { spki: agent.seen || "", sourceKey: keys.publicKey, keeperKey: start.keeperKey, role, sourceId: this.options.instanceId, sourceName: this.options.name, keeperId: start.keeperId, keeperName: start.keeperName };
      if (!verifyCommitment({ commitment: start.commitment, keeperNonce, ...terms })) throw new PeerError(502, "bad-commitment", "The other machine did not keep its word. Nothing was paired.");
      const transcript = transcriptHash({ pairingId: start.pairingId, sourceNonce, keeperNonce, ...terms });
      Object.assign(this.pending, { pairingId: start.pairingId, name: cleanName(start.keeperName), code: comparisonCode({ sourceNonce, keeperNonce, ...terms }),
        key: await envelopeKey({ privateKey: keys.privateKey, peerKey: start.keeperKey, transcript }), state: "code", expiresAt: this.options.now() + 5 * 60_000 });
    } catch (error) { this.drop(); throw error; }
    return this.pairStatus();
  }

  /** What the source's screen shows: its half of the code, never the half it asks for. */
  async pairStatus() {
    const ended = () => ({ state: this.refused ? "refused" : "none" });
    const pending = this.pending;
    if (!pending?.state) return ended();
    if (pending.state !== "key" && pending.expiresAt <= this.options.now()) { this.refuse(); return ended(); }
    try {
      if (pending.state === "code") await this.post("alive", { pairingId: pending.pairingId });
      if (pending.state === "waiting") await this.finishPairing();
    } catch (error) {
      // A link that drops for a moment ends nothing; an answer from the keeper does.
      if (error.code !== "unreachable" && this.pending === pending) this.refuse();
    }
    const current = this.pending;
    if (!current) return ended();
    return { state: current.state, name: current.name, role: current.role,
      ...(current.state === "code" || current.state === "waiting" ? { code: current.code.slice(0, 6) } : {}),
      ...(current.state === "key" ? { recoveryKey: current.recoveryKey, askGroup: current.ask + 1 } : {}) };
  }

  /** The source's owner types the half shown on the keeper. One try. */
  async pairConfirm({ digits }) {
    const pending = this.pending;
    if (pending?.state !== "code") throw new PeerError(409, "not-ready", "Start the pairing again.");
    if (String(digits) !== pending.code.slice(6)) {
      await this.pairCancel();
      this.refused = true;
      throw new PeerError(403, "wrong-digits", "These are not the digits of the other machine. Nothing was paired.");
    }
    pending.state = "waiting";
    pending.proof = await seal(pending.key, { confirmed: true });
    return this.pairStatus();
  }

  async finishPairing() {
    const pending = this.pending;
    if (pending.finishing) return pending.finishing;
    pending.finishing = (async () => {
      const answer = await this.post("complete", { pairingId: pending.pairingId, proof: pending.proof });
      if (answer.state !== "paired") return;
      const sealed = await open(pending.key, answer.envelope);
      const recoveryKey = newRecoveryKey();
      Object.assign(pending, { state: "key", token: sealed.token, repository: sealed.repository, pin: pending.agent.seen,
        addresses: this.addresses(pending.address, sealed.addresses), recoveryKey, ask: crypto.randomInt(recoveryKey.split("-").length) });
    })().finally(() => { pending.finishing = null; });
    return pending.finishing;
  }

  /** The address that was typed first, then those the keeper gave over the pinned channel. */
  addresses(first, given = []) {
    const all = [first, ...(Array.isArray(given) ? given : []).slice(0, 10).map((item) => ({ host: String(item?.host || ""), port: Number(item?.port) }))];
    return all.filter((item, index) => item.host && Number.isInteger(item.port) && item.port > 0 && item.port < 65536 && all.findIndex((other) => other.host === item.host && other.port === item.port) === index);
  }

  async pairCancel() {
    const pending = this.pending;
    if (pending?.pairingId && pending.state !== "key") await this.post("cancel", { pairingId: pending.pairingId }).catch(() => {});
    // Paired on the keeper already: the token is given up there too.
    else if (pending?.state === "key") await this.storeFor(pending).ok("DELETE", "").catch(() => {});
    this.drop();
    return { state: "none" };
  }

  /** The typed group of the recovery key creates the repository on the keeper and turns the copy on. */
  async pairActivate({ confirmation = "" } = {}) {
    const pending = this.pending;
    if (pending?.state !== "key") throw new PeerError(409, "not-ready", "Start the pairing again.");
    if (String(confirmation).trim().toUpperCase() !== pending.recoveryKey.split("-")[pending.ask]) throw new PeerError(400, "confirmation", "This is not the group asked for. Check the key you wrote down.");
    // Kept with the request: a second try finds the repository the first one made.
    const key = pending.repositoryKey ||= crypto.randomBytes(32);
    const store = this.storeFor(pending);
    try {
      if (!(await Repository.describe(store))) await Repository.create(store, { key, recoveryKey: pending.recoveryKey });
      if (pending.role === "takeover") await store.ok("PUT", "/key", { json: { key: key.toString("base64") } });
      const destination = { id: pending.repository, name: pending.name, role: pending.role, addresses: pending.addresses, pin: pending.pin, token: pending.token,
        key: key.toString("base64"), epoch: 1, paused: false, alertHours: 24, pairedAt: new Date(this.options.now()).toISOString() };
      await this.change((data) => { data.destinations = [...data.destinations.filter((item) => item.id !== destination.id), destination]; });
      await this.writeLedger(destination.id, store.ledger);
      this.options.audit("peer.destination-added", { name: destination.name, role: destination.role });
    } finally { store.close(); }
    this.drop();
    // A machine that may take over makes a group with this one: the owner agreed to it when pairing.
    if (pending.role === "takeover") await this.change((data) => { data.groupId ||= crypto.randomBytes(18).toString("hex"); });
    if ((await this.saved()).groupId) {
      await syncGroup(this).catch((error) => this.options.log(`group: ${error.message}`));
    }
    return this.status();
  }

  // ---- Copies ----

  storeFor(destination, ledger = {}, extra = {}) {
    return new PeerStore({ addresses: destination.addresses, pin: destination.pin, repository: destination.repository || destination.id, token: destination.token,
      epoch: destination.epoch || 1, signed: destination.grouped && this.self ? { identity: this.self, groupId: destination.groupId } : null, ledger, cacheDir: path.join(this.folder, "cache", destination.repository || destination.id), allowed: this.options.allowed,
      candidates: () => this.found(), ...extra });
  }

  /** Addresses announced on the network: each one still has to show the pinned key. */
  async found() {
    const out = [];
    for (const item of await this.options.discover().catch(() => [])) { try { out.push(parseAddress(item.address)); } catch {} }
    return out.slice(0, 64);
  }

  /** The owner types where the keeper is now. Same pin, no new pairing. */
  async setAddress(id, address) {
    const destination = await this.destination(id);
    const target = parseAddress(address);
    const store = this.storeFor(destination, {}, { addresses: [target], candidates: null });
    try { await store.ok("GET", ""); } finally { store.close(); }
    await this.update(id, { addresses: this.addresses(target, destination.addresses).slice(0, ADDRESSES), nextTryAt: null });
    return this.status();
  }

  ledgerFile(id) { return path.join(this.folder, "sent", `${id}.json`); }
  async writeLedger(id, ledger) {
    await fs.mkdir(path.join(this.folder, "sent"), { recursive: true, mode: 0o700 });
    await writeJsonAtomic(this.ledgerFile(id), ledger, { space: 0, mode: 0o600 });
  }

  /** The disk or NAS backup is running: it goes first. */
  busy() { return this.options.busy(); }

  /**
   * One copy to one keeper. `complete` downloads and decrypts the whole copy, only when a person asks. True when the
   * copy reached the keeper and passed its checks.
   * @param {string} id @param {{ unchanged?: Set<string>, complete?: boolean }} [options]
   */
  async run(id, { unchanged = new Set(), complete = false } = {}) {
    // Null: nothing was tried. False: the copy ran and failed.
    if (this.busy() || this.running.has(id) || this.running.size >= MAX_RUNNING) return null;
    // Set before the first await: whoever asked for this run reads it at once, and no second one starts.
    this.running.set(id, { done: 0, total: 0 });
    try { return await this.copy(await this.destination(id), { unchanged, complete }); }
    finally { this.running.delete(id); }
  }

  async copy(destination, { unchanged, complete }) {
    const { id } = destination;
    const startedAt = new Date(this.options.now()).toISOString();
    let store = null, release = null, ok = false;
    try {
      // Unreadable: the run goes on, and the full check downloads what has no entry.
      const ledger = await readJsonFile(this.ledgerFile(id), {}).catch(() => ({}));
      store = this.storeFor(destination, ledger, { save: () => this.writeLedger(id, ledger).catch(() => {}) });
      const repository = await Repository.open(store, { key: Buffer.from(destination.key, "base64") });
      release = await repository.lock();
      const previous = (await repository.readAll({ first: true })).snapshots[0]?.manifest || null;
      const { dataDir, home, workspaceRoot, projects, uploadNames, choice, flush, pace } = this.options;
      const number = await this.change((data) => (data.copies = (data.copies || 0) + 1));
      const result = await runBackup(repository, { dataDir, home, workspaceRoot, projects: projects(), uploadNames: uploadNames(), choice: await choice(), previous, flush, pace,
        skip: staysOnMachine, unchanged, workDir: path.join(this.folder, "work", id), now: () => new Date(this.options.now()),
        suspended: Boolean(destination.pruneSuspended), extra: { machine: { instanceId: this.options.instanceId, epoch: destination.epoch, number, ...(this.self ? { memberId: this.self.id } : {}) } },
        onProgress: (done, total) => { this.running.set(id, { done, total }); } });
      let { lastPruneAt = startedAt, lastFullCheckAt = startedAt } = destination;
      const due = (since, every) => this.options.now() - Date.parse(since) >= every;
      // Nothing is removed while many files are missing, until the person looks.
      const suspended = destination.pruneSuspended || result.drops.length > 0;
      if (!suspended && due(lastPruneAt, DAY)) { await prune(repository, { now: new Date(this.options.now()), rules: PEER_RETENTION }); lastPruneAt = startedAt; }
      if (complete || due(lastFullCheckAt, 7 * DAY)) {
        const bad = await repository.check({ all: true, complete });
        if (bad.length) {
          // Forgotten here, so that the next run sends it again.
          await repository.forget(bad);
          throw backupError("damaged", `The check found ${bad.length} damaged parts in the copy. The next copy sends them again.`);
        }
        lastFullCheckAt = startedAt;
      }
      const { manifest } = result;
      // The keeper says where it is today.
      const given = await store.ok("GET", "").then((value) => value.addresses, () => []);
      await this.update(id, { lastRunAt: startedAt, lastError: null, failures: 0, nextTryAt: null, lastPruneAt, lastFullCheckAt, pruneSuspended: suspended,
        addresses: this.addresses(store.addresses[0], [...(given || []), ...store.addresses.slice(1)]).slice(0, ADDRESSES), ...(complete ? { lastCompleteCheckAt: startedAt } : {}),
        ...(manifest.status === "complete" ? { lastGoodAt: startedAt, alertedAt: null } : {}),
        last: { ...result.summary, at: startedAt, failedItems: manifest.failed.slice(0, 100) } });
      await this.remember(number, result.manifest).catch((error) => this.options.log(`paired copy: ${error.message}`));
      ok = true;
    } catch (error) {
      if (error.code === "superseded") this.options.superseded();
      const code = error.code || "failed";
      this.options.log(`paired copy failed: ${error.message}`);
      await this.update(id, (item) => {
        const failures = (item.failures || 0) + 1;
        return { ...(code === "moved" ? { lost: true } : {}), lastRunAt: startedAt, failures, lastError: { at: startedAt, code, message: String(error.message).slice(0, 300) },
          nextTryAt: FINAL.has(code) ? null : new Date(this.options.now() + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1]).toISOString(), stopped: FINAL.has(code) ? code : null };
      });
    } finally {
      await release?.();
      if (store) {
        await this.writeLedger(id, store.ledger).catch(() => {});
        store.close();
      }
      await fs.rm(path.join(this.folder, "work", id), { recursive: true, force: true }).catch(() => {});
    }
    return ok;
  }

  /** What a copy held, so that a machine that was replaced can tell what it had changed since. */
  async remember(number, manifest) {
    const folder = path.join(this.folder, "history");
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    await writeJsonAtomic(path.join(folder, `${number}.json`), { number, epoch: manifest.machine?.epoch || 1, at: manifest.createdAt,
      files: manifest.files.filter((entry) => !entry.d && !entry.r.startsWith("git:")).map((entry) => [entry.r, entry.p, entry.s, entry.m]),
      repos: manifest.repos.map((repo) => ({ root: repo.root, refs: repo.refs })) }, { space: 0, mode: 0o600 });
    const old = (await fs.readdir(folder)).map((name) => Number.parseInt(name, 10)).filter(Number.isSafeInteger).sort((a, b) => b - a).slice(HISTORY_COPIES);
    await Promise.all(old.map((item) => fs.rm(path.join(folder, `${item}.json`), { force: true })));
  }

  async pause(id, paused) { await this.update(id, { paused: paused === true }); return this.status(); }
  async setAlert(id, hours) {
    if (!ALERT_HOURS.includes(hours)) throw new PeerError(400, "bad-request", "Invalid delay.");
    await this.update(id, { alertHours: hours });
    return this.status();
  }

  /** The token and the key are deleted here at once; the keeper is told now, or at the next chance. */
  async unpair(id) {
    const destination = await this.destination(id);
    const { token, pin, addresses, grouped } = destination;
    await this.change((data) => {
      data.destinations = data.destinations.filter((item) => item.id !== id);
      data.removed.push({ id, token, pin, addresses, ...(grouped ? { grouped } : {}) });
    });
    await fs.rm(this.ledgerFile(id), { force: true });
    await fs.rm(path.join(this.folder, "cache", id), { recursive: true, force: true });
    this.options.audit("peer.destination-removed", { name: destination.name });
    await this.tellRemoved();
    await syncGroup(this);
    return this.status();
  }

  async tellRemoved() {
    // All at once: one keeper that does not answer holds back no other.
    const saved = await this.saved();
    await Promise.all(saved.removed.map(async (item) => {
      const store = this.storeFor(await this.signedAs(item, saved.groupId));
      try { await store.ok("DELETE", ""); }
      // Only the keeper itself can say the token is gone: anything else is tried again.
      catch (error) { if (error.code !== "revoked") return; }
      finally { store.close(); }
      await this.change((data) => { data.removed = data.removed.filter((entry) => entry.id !== item.id); });
    }));
  }

  stale(destination) {
    if (destination.paused) return false;
    const since = Date.parse(destination.lastGoodAt || destination.pairedAt || "");
    return Number.isFinite(since) && this.options.now() - since > destination.alertHours * HOUR;
  }

  async status() {
    const { destinations, groupId } = await this.saved();
    const list = groupId ? await this.groups.get(groupId) : null;
    return { waiting: this.waiting, group: list ? { epoch: list.epoch, active: list.activeId === (await this.identity()).id, names: namesOf(list) } : null,
      destinations: destinations.map(({ token, key, pin, ledger, card, ...item }) => ({ ...item, stale: this.stale(item), progress: this.running.get(item.id) || null, queued: this.queued.has(item.id) })) };
  }

  /** Alerts at most once a day for a copy that is too old. */
  async alerts() {
    for (const destination of (await this.saved()).destinations) {
      if (!this.stale(destination) || this.options.now() - Date.parse(destination.alertedAt || "1970-01-01") < DAY) continue;
      await this.update(destination.id, { alertedAt: new Date(this.options.now()).toISOString() });
      const missing = !destination.lastError && destination.last?.status === "incomplete" ? destination.last.failed : 0;
      const why = missing ? `${missing} ${missing === 1 ? "file is" : "files are"} missing from the copy.` : destination.lastError?.message || "the copy is too old.";
      await Promise.resolve(this.options.notify({ kind: "info", level: "alert", title: missing ? "Incomplete copy" : "No recent copy", body: `${destination.name}: ${why}`, tag: `peer-${destination.id}`, url: "/?view=admin&section=stockage" })).catch(() => {});
    }
  }
}
