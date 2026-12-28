// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The receiving side: the pairing window, the pairings and what each one may store. It stays passive: nothing here reads
// what it holds, or starts anything from it.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { FolderStore } from "../backup/repository.js";
import { follow, groupStore, memberOf } from "./group.js";
import { loadIdentity } from "./identity.js";
import { isFolderName, isObjectName, LIMITS, objectLimit, PeerError } from "./limits.js";
import { proven } from "./signed.js";
import { commitment, comparisonCode, envelopeKey, generateKeyPair, importPublicKey, open, randomNonce, ROLES, seal, transcriptHash } from "./protocol.js";

export const WINDOW_MS = 5 * 60_000;
const REVEAL_MS = 15_000;
const LOCK_MS = 10 * 60_000;
const missing = (error) => { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; return null; };
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const cleanName = (value) => String(value || "").replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "Noyau";
const INSTANCE = /^[\w-]{6,80}$/;
const freeBytesOf = async (folder) => { const { bavail, bsize } = await fs.statfs(folder); return bavail * bsize; };

/** A part file not written to for this long belongs to an upload that died. */
const PART_STALE_MS = 10 * 60_000;

/** Bytes and files under a folder, for the quota. Removes what a crash left half written. */
async function measure(folder) {
  let bytes = 0, objects = 0;
  for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(missing) || []) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) { const inner = await measure(full); bytes += inner.bytes; objects += inner.objects; }
    else if (entry.isFile()) {
      const stat = await fs.stat(full).catch(missing);
      if (stat && entry.name.endsWith(".part") && Date.now() - stat.mtimeMs > PART_STALE_MS) { await fs.rm(full, { force: true }); continue; }
      bytes += stat?.size || 0;
      objects += 1;
    }
  }
  return { bytes, objects };
}

export class PeerKeeper {
  /**
   * @param {{ dataDir: string, instanceId: string, name: string, spki: () => Promise<string | null>, addresses?: () => { host: string, port: number }[],
   *   audit?: (action: string, details: object) => void, now?: () => number, freeBytes?: (folder: string) => Promise<number>, limits?: Partial<typeof LIMITS> }} options
   */
  constructor({ dataDir, instanceId, name, spki, addresses = () => [], audit = () => {}, now = Date.now, freeBytes = freeBytesOf, limits = {} }) {
    this.dataDir = dataDir;
    this.folder = path.join(dataDir, "peers");
    this.groups = groupStore(dataDir);
    this.instanceId = instanceId;
    this.name = cleanName(name);
    this.spki = spki;
    this.addresses = addresses;
    this.audit = audit;
    this.now = now;
    this.freeBytes = freeBytes;
    this.limits = { ...LIMITS, ...limits };
    this.window = null;
    /** Set when a request ended without pairing, so that the screen says so. */
    this.refused = false;
    this.usage = new Map();
    this.traffic = new Map();
    this.locks = new Map();
  }

  file() { return path.join(this.folder, "keeper.json"); }
  async pairings() { return (await readJsonFile(this.file(), {})).pairings || []; }
  /** One write at a time. */
  change(apply) {
    const write = async () => { const list = await this.pairings(); const result = apply(list); await writeJsonAtomic(this.file(), { pairings: list }, { mode: 0o600 }); return result; };
    const done = (this.writing || Promise.resolve()).then(write, write);
    this.writing = done;
    return done;
  }

  // ---- Pairing window ----

  /** The owner lets one Noyau ask, for a few minutes. Refused now rather than at the first copy when the disk is full. */
  async openWindow({ folder = "", quotaBytes = 0 } = {}) {
    let target = String(folder || "").trim();
    if (target) {
      if (!path.isAbsolute(target)) throw new PeerError(400, "folder", "Give the full path of a folder.");
      const real = await fs.realpath(target).catch(missing);
      if (!real || !(await fs.stat(real)).isDirectory()) throw new PeerError(400, "folder-missing", "This folder does not exist on this machine. Is the disk connected?");
      const data = await fs.realpath(this.dataDir);
      if (real === data || real.startsWith(`${data}${path.sep}`)) throw new PeerError(400, "folder", "A received copy cannot be kept inside this folder.");
      target = real;
    }
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
    const { free, available } = await this.room(target || this.folder);
    if (free - this.limits.freeFloorBytes <= 0) throw new PeerError(507, "disk-full", "This machine has less than 2 GB free for a copy. Free some space or choose another disk.");
    if (available < this.limits.quotaMinBytes) throw new PeerError(507, "space-promised", "The free space of this disk is already promised to other copies. Allow one of them less, or delete one.");
    const proposed = Math.min(this.limits.quotaBytes, available, Math.max(Math.floor(available / 2), this.limits.quotaStartBytes));
    const quota = Math.floor(Number.isSafeInteger(quotaBytes) && quotaBytes > 0 ? Math.min(quotaBytes, available) : proposed);
    this.refused = false;
    this.window = { folder: target, quotaBytes: quota, expiresAt: this.now() + WINDOW_MS, request: null };
    this.audit("peer.window-opened", {});
    return this.windowStatus();
  }

  /**
   * The disk behind `folder`: its free space, and what of it is not yet promised. A pairing may still write up to its
   * quota: that part counts as taken for every other one. `except` is the pairing whose own promise is being changed.
   */
  async room(folder, except = "") {
    const free = await this.freeBytes(folder);
    const disk = (await fs.stat(folder)).dev;
    let promised = 0;
    for (const pairing of await this.pairings()) {
      if (!pairing.tokenHash || pairing.id === except) continue;
      const stat = await fs.stat(pairing.root).catch(missing);
      // A disk that is away is not this one.
      if (stat?.dev !== disk) continue;
      promised += Math.max(0, pairing.quotaBytes - (await this.used(pairing)).bytes);
    }
    if (this.window && except && (await fs.stat(this.window.folder || this.folder)).dev === disk) promised += this.window.quotaBytes;
    return { free, available: free - this.limits.freeFloorBytes - promised };
  }

  /** The owner gives a copy more or less room. */
  async setQuota(id, quotaBytes) {
    if (!Number.isSafeInteger(quotaBytes) || quotaBytes <= 0) throw new PeerError(400, "bad-request", "Invalid size.");
    const pairing = (await this.pairings()).find((item) => item.id === id && item.tokenHash);
    if (!pairing) throw new PeerError(404, "unknown", "Unknown pairing.");
    const used = (await this.used(pairing)).bytes;
    // Lowering is always possible: nothing already received is removed.
    if (quotaBytes > pairing.quotaBytes && quotaBytes - used > (await this.room(pairing.root, id)).available) throw new PeerError(507, "space-promised", "This disk does not have that much room left to promise.");
    await this.change((list) => { const item = list.find((entry) => entry.id === id); if (item) item.quotaBytes = quotaBytes; });
    this.audit("peer.quota", { name: pairing.sourceName });
  }

  closeWindow() { this.window = null; this.refused = false; return this.windowStatus(); }

  #current() {
    const window = this.window;
    if (window && (window.expiresAt <= this.now() || (window.request?.state === "committed" && window.request.revealBy <= this.now()))) this.window = null;
    return this.window;
  }

  /** What the owner's screen shows. It holds the half of the code this screen displays, never the half it asks for. */
  windowStatus() {
    const window = this.#current();
    if (!window) return { open: false, request: null, refused: this.refused };
    const request = window.request;
    return { open: true, expiresAt: window.expiresAt, quotaBytes: window.quotaBytes, folder: window.folder,
      request: request && request.state !== "committed" ? { id: request.id, name: request.terms.sourceName, role: request.terms.role, code: request.code.slice(6), confirmed: request.confirmed, done: request.done } : null };
  }

  /** Any failure after the code exists closes the window: one draw per window for a machine in the middle. */
  #abort(reason) {
    this.audit("peer.pairing-refused", { reason });
    this.window = null;
    this.refused = true;
  }

  /** The source asks, while its owner reads the codes, whether the request still stands. */
  alive({ pairingId }) { this.#request(pairingId); return { alive: true }; }

  #request(pairingId) {
    const request = this.#current()?.request;
    if (!request || typeof pairingId !== "string" || !same(request.id, pairingId)) throw new PeerError(404, "unknown", "This pairing request expired. Start again.");
    return request;
  }

  async start({ sourceKey, sourceId, sourceName, role }) {
    const window = this.#current();
    if (!window || window.request) throw new PeerError(403, "closed", "The other Noyau is not waiting for a pairing.");
    try { await importPublicKey(sourceKey); } catch { throw new PeerError(400, "bad-key", "Invalid key."); }
    if (!ROLES.includes(role) || !INSTANCE.test(String(sourceId || ""))) throw new PeerError(400, "bad-request", "Invalid pairing request.");
    const spki = await this.spki();
    if (!spki) throw new PeerError(503, "no-tls", "This Noyau has no HTTPS certificate of its own.");
    const keys = await generateKeyPair();
    const keeperNonce = randomNonce();
    const terms = { spki, sourceKey, keeperKey: keys.publicKey, role, sourceId, sourceName: cleanName(sourceName), keeperId: this.instanceId, keeperName: this.name };
    // Checked again after the awaits: two requests at once must not replace each other.
    if (this.window !== window || window.request) throw new PeerError(403, "closed", "The other Noyau is not waiting for a pairing.");
    window.request = { id: crypto.randomBytes(16).toString("hex"), terms, privateKey: keys.privateKey, keeperNonce, state: "committed", revealBy: this.now() + REVEAL_MS, confirmed: false, proof: false, done: false };
    this.audit("peer.pairing-requested", { name: terms.sourceName, role });
    return { pairingId: window.request.id, commitment: commitment({ keeperNonce, ...terms }), keeperKey: keys.publicKey, keeperId: this.instanceId, keeperName: this.name };
  }

  async reveal({ pairingId, sourceNonce }) {
    const request = this.#request(pairingId);
    if (request.state !== "committed") { this.#abort("replay"); throw new PeerError(409, "replay", "Step already completed."); }
    const input = { pairingId, sourceNonce, keeperNonce: request.keeperNonce, ...request.terms };
    try { request.code = comparisonCode(input); } catch { throw new PeerError(400, "bad-nonce", "Invalid nonce."); }
    request.transcript = transcriptHash(input);
    request.state = "awaiting";
    return { keeperNonce: request.keeperNonce };
  }

  /** The keeper's owner types the half shown on the source. One try. */
  confirm({ pairingId, digits }) {
    const request = this.#request(pairingId);
    if (request.state !== "awaiting") throw new PeerError(409, "not-ready", "The other machine has not shown its code yet.");
    if (String(digits) !== request.code.slice(0, 6)) { this.#abort("wrong-digits"); throw new PeerError(403, "wrong-digits", "These are not the digits of the other machine. Nothing was paired."); }
    request.confirmed = true;
    return this.windowStatus();
  }

  cancel({ pairingId }) {
    this.#request(pairingId);
    this.#abort("cancelled");
    return { cancelled: true };
  }

  /**
   * The source says its owner typed the right digits, under a key only that exchange has. Once both sides confirmed,
   * the token leaves once, sealed to the source.
   */
  async complete({ pairingId, proof }) {
    const request = this.#request(pairingId);
    if (request.state !== "awaiting") throw new PeerError(409, "not-ready", "The pairing is not ready.");
    request.key ||= await envelopeKey({ privateKey: request.privateKey, peerKey: request.terms.sourceKey, transcript: request.transcript });
    const claim = await open(request.key, proof).catch(() => null);
    if (claim?.confirmed !== true) { this.#abort("bad-proof"); throw new PeerError(403, "bad-proof", "The confirmation of the other machine is not valid."); }
    if (!request.confirmed) return { state: "waiting" };
    const window = this.window;
    if (!window || window.request !== request || request.done) throw new PeerError(404, "unknown", "This pairing request expired. Start again.");
    request.done = true;
    const token = crypto.randomBytes(32).toString("base64url");
    const id = crypto.randomBytes(12).toString("hex");
    const { sourceId, sourceName, role } = request.terms;
    const root = path.join(window.folder ? path.join(window.folder, "noyau-received", id) : path.join(this.folder, "received", id), "noyau-backup", sourceId);
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    await this.change((list) => { list.push({ id, sourceId, sourceName, role, tokenHash: sha256(token), root, quotaBytes: window.quotaBytes, epoch: 1, createdAt: new Date(this.now()).toISOString(), lastWriteAt: null }); });
    this.audit("peer.paired", { name: sourceName, role });
    const envelope = await seal(request.key, { token, repository: id, addresses: this.addresses() });
    this.window = null;
    return { state: "paired", envelope };
  }

  // ---- What a paired source may do ----

  /** The pairing this token opens. It opens one repository, and only that one. */
  async authenticate(token, repository) {
    const hash = sha256(String(token || ""));
    const pairing = (await this.pairings()).find((item) => same(item.tokenHash, hash));
    if (!pairing) throw new PeerError(401, "revoked", "This pairing no longer exists.");
    if (pairing.id !== repository) throw new PeerError(403, "other-repository", "This token does not open that copy.");
    if (pairing.groupId) throw new PeerError(401, "signature", "This copy now takes requests signed by its group.");
    return pairing;
  }

  /** A signed request of the machine that is active for the current epoch, and of no other. */
  async authorize(repository, request, body) {
    const pairing = (await this.pairings()).find((item) => item.id === repository);
    if (pairing?.moved) throw new PeerError(409, "moved", "This machine had taken over: it needs another copy.");
    if (!pairing?.tokenHash || !pairing.groupId) throw new PeerError(401, "revoked", "This pairing no longer exists.");
    const list = await this.groups.get(pairing.groupId);
    const active = memberOf(list, list?.activeId);
    const epoch = Number(request.headers["x-noyau-epoch"]);
    if (list && epoch < list.epoch) throw new PeerError(409, "superseded", "Another machine took over since: this one no longer writes.");
    if (!proven(request.headers, active, { method: request.method, url: request.originalUrl, to: repository, body })) throw new PeerError(403, "not-active", "Only the active machine of this group writes here.");
    // The list says who is active: a newer epoch is first shown with its list.
    if (epoch !== list.epoch) throw new PeerError(409, "stale-list", "Send the membership list first.");
    return pairing;
  }

  /** Who this machine is, as a member of the group this pairing may join. */
  async card(pairing) {
    const identity = await loadIdentity(this.dataDir);
    return { id: identity.id, name: this.name, signKey: identity.signKey, boxKey: identity.boxKey, pin: await this.spki(), addresses: this.addresses(), role: pairing.role };
  }

  /** The source, known by the pairing's token, brings this machine into its group. */
  async join(pairing, list) {
    const identity = await loadIdentity(this.dataDir);
    const me = memberOf(list, identity.id);
    if (!me || me.signKey !== identity.signKey || me.repository !== pairing.id || me.role !== pairing.role) throw new PeerError(400, "bad-request", "Invalid membership list.");
    const held = await this.groups.get(list.groupId);
    if (held) await this.groups.accept(list.groupId, [list]);
    else {
      const active = memberOf(list, list.activeId);
      // Signed by the machine it names as active, which is one that can take over.
      follow({ ...list, version: 0, members: active ? [active] : [] }, list);
      await this.groups.set(list);
    }
    await this.change((items) => { const item = items.find((entry) => entry.id === pairing.id); if (item) item.groupId = list.groupId; });
    this.audit("peer.group-joined", { name: pairing.sourceName });
    return {};
  }

  /** A copy for the group's active machine on a member that had none, such as the machine it took over from. */
  async openForGroup(groupId, sourceName) {
    const existing = (await this.pairings()).find((item) => item.groupId === groupId && item.tokenHash);
    if (existing) return existing;
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
    const { free, available } = await this.room(this.folder);
    if (free - this.limits.freeFloorBytes <= 0) throw new PeerError(507, "disk-full", "This machine has less than 2 GB free for a copy. Free some space or choose another disk.");
    if (available < this.limits.quotaMinBytes) throw new PeerError(507, "space-promised", "The free space of this disk is already promised to other copies. Allow one of them less, or delete one.");
    const id = crypto.randomBytes(12).toString("hex");
    const root = path.join(this.folder, "received", id, "noyau-backup", groupId);
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const quotaBytes = Math.floor(Math.min(this.limits.quotaBytes, available, Math.max(available / 2, this.limits.quotaStartBytes)));
    // No token was ever made: nothing but the group's signature opens it.
    const pairing = { id, sourceId: groupId, sourceName: cleanName(sourceName), role: "takeover", tokenHash: "group", groupId, root, quotaBytes, epoch: 1, createdAt: new Date(this.now()).toISOString(), lastWriteAt: null };
    await this.change((list) => { list.push(pairing); });
    this.audit("peer.paired", { name: pairing.sourceName, role: "takeover" });
    return pairing;
  }

  /** Bounds how fast and how much at once one pairing asks. Returns the function that frees the slot. */
  enter(pairing) {
    const at = this.now();
    const traffic = this.traffic.get(pairing.id) || { since: at, count: 0, running: 0 };
    if (at - traffic.since >= 60_000) { traffic.since = at; traffic.count = 0; }
    this.traffic.set(pairing.id, traffic);
    if (traffic.running >= this.limits.concurrent || traffic.count >= this.limits.perMinute) throw new PeerError(429, "busy", "Too many requests. Try again shortly.");
    traffic.count += 1;
    traffic.running += 1;
    return () => { traffic.running -= 1; };
  }

  /** A write from an older active machine would overwrite the newer history. */
  async checkEpoch(pairing, epoch) {
    if (!Number.isSafeInteger(epoch) || epoch < 1) throw new PeerError(400, "bad-request", "Invalid epoch.");
    if (epoch < pairing.epoch) throw new PeerError(409, "superseded", "Another machine took over since: this one no longer writes.");
    if (epoch > pairing.epoch) await this.change((list) => { const item = list.find((entry) => entry.id === pairing.id); if (item) item.epoch = epoch; });
  }

  store(pairing) {
    // The folder of a received copy must still be there: an unmounted disk must not fill this one instead.
    return new FolderStore(pairing.root);
  }

  async used(pairing) {
    if (!(await fs.stat(pairing.root).catch(missing))) throw new PeerError(503, "folder-missing", "The disk that keeps the copy is not connected.");
    let usage = this.usage.get(pairing.id);
    if (!usage) { usage = await measure(pairing.root); this.usage.set(pairing.id, usage); }
    return usage;
  }

  /**
   * Writes one object from a stream: whole, with the announced length and hash, or not at all.
   * @param {any} pairing @param {string} name @param {AsyncIterable<Buffer>} source @param {{ length: number, hash: string }} announced
   */
  async put(pairing, name, source, { length, hash }) {
    if (!isObjectName(name)) throw new PeerError(400, "bad-name", "Unknown object name.");
    if (!Number.isSafeInteger(length) || length < 0 || length > objectLimit(name)) throw new PeerError(413, "too-big", "This object is larger than allowed.");
    const usage = await this.used(pairing);
    const store = this.store(pairing);
    const previous = (await fs.stat(store.file(name)).catch(missing))?.size;
    // Reserved before the first byte: several uploads at once cannot slip past the quota together.
    const grows = length - (previous ?? 0);
    if (usage.bytes + grows > pairing.quotaBytes) throw new PeerError(507, "over-quota", "The copy reached the size allowed on the other machine.");
    if (previous === undefined && usage.objects >= this.limits.objects) throw new PeerError(507, "over-quota", "The copy holds as many files as allowed.");
    if (await this.freeBytes(pairing.root) - length < this.limits.freeFloorBytes) throw new PeerError(507, "disk-full", "The disk of the other machine is full.");
    usage.bytes += grows;
    if (previous === undefined) usage.objects += 1;
    const file = store.file(name);
    const part = `${file}.${crypto.randomBytes(4).toString("hex")}.part`;
    let ok = false;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      const handle = await fs.open(part, "wx", 0o600);
      const digest = crypto.createHash("sha256");
      let written = 0;
      try {
        for await (const chunk of source) {
          written += chunk.length;
          if (written > length) throw new PeerError(400, "bad-length", "More was sent than announced.");
          digest.update(chunk);
          await handle.write(chunk);
        }
        await handle.sync().catch(() => {});
      } finally { await handle.close(); }
      if (written !== length || digest.digest("hex") !== hash) throw new PeerError(400, "bad-content", "What arrived is not what was sent.");
      await fs.rename(part, file);
      ok = true;
    } finally {
      if (!ok) { await fs.rm(part, { force: true }); usage.bytes -= grows; if (previous === undefined) usage.objects -= 1; }
    }
    pairing.lastWriteAt = new Date(this.now()).toISOString();
    await this.change((list) => { const item = list.find((entry) => entry.id === pairing.id); if (item) item.lastWriteAt = pairing.lastWriteAt; });
  }

  async remove(pairing, name) {
    if (!isObjectName(name)) throw new PeerError(400, "bad-name", "Unknown object name.");
    const usage = await this.used(pairing);
    const store = this.store(pairing);
    const stat = await fs.stat(store.file(name)).catch(missing);
    if (!stat) return;
    await store.delete(name);
    usage.bytes -= stat.size;
    usage.objects -= 1;
  }

  async read(pairing, name, offset = 0, length = null) {
    if (!isObjectName(name)) throw new PeerError(400, "bad-name", "Unknown object name.");
    if (length === null) return this.store(pairing).get(name);
    if (![offset, length].every((value) => Number.isSafeInteger(value) && value >= 0) || length > objectLimit(name)) throw new PeerError(400, "bad-range", "Invalid range.");
    return this.store(pairing).range(name, offset, length);
  }

  async modified(pairing, name) {
    if (!isObjectName(name)) throw new PeerError(400, "bad-name", "Unknown object name.");
    return this.store(pairing).modified(name);
  }

  /** Only sets a damaged version aside. */
  async move(pairing, from, to) {
    if (!isObjectName(from) || !isObjectName(to) || !from.startsWith("snapshots/") || to !== `damaged/${from.slice(10)}`) throw new PeerError(400, "bad-name", "Only a version can be set aside.");
    await this.store(pairing).move(from, to, new Date(this.now()));
  }

  async list(pairing, dir) {
    if (!isFolderName(dir)) throw new PeerError(400, "bad-name", "Unknown folder.");
    return this.store(pairing).list(dir);
  }

  /**
   * The hashes of what the disk holds now, read again, for the names asked: as many as fit in one answer (by bytes and
   * time, so a large copy on a slow disk still answers in time). `done` says how many names were looked at.
   */
  async hashes(pairing, names) {
    if (!Array.isArray(names) || names.some((name) => !isObjectName(name))) throw new PeerError(400, "bad-name", "Unknown object name.");
    await this.used(pairing);
    const store = this.store(pairing);
    const hashes = {};
    const started = Date.now();
    let done = 0, read = 0;
    for (const name of names) {
      if (done && (read >= this.limits.hashBytes || Date.now() - started >= this.limits.hashMs)) break;
      const bytes = await store.get(name);
      if (bytes) { hashes[name] = sha256(bytes); read += bytes.length; }
      done += 1;
    }
    return { hashes, done };
  }

  /** One writer at a time, with an expiry the source renews: a source that restarts waits it out. */
  lock(pairing, owner) {
    const held = this.locks.get(pairing.id);
    if (held && held.owner !== owner && held.until > this.now()) throw new PeerError(409, "busy", "Another copy is being written.");
    this.locks.set(pairing.id, { owner: String(owner), until: this.now() + LOCK_MS });
  }

  /** Another machine leads the group: the writer's lock of the former one is dropped. */
  async releaseGroup(groupId) {
    for (const pairing of await this.pairings()) if (pairing.groupId === groupId) this.locks.delete(pairing.id);
  }

  unlock(pairing, owner) { if (this.locks.get(pairing.id)?.owner === owner) this.locks.delete(pairing.id); }

  /** The repository key of a "can take over" pairing, sent by the source after its owner consented. */
  async keepKey(pairing, key) {
    if (pairing.groupId) throw new PeerError(409, "grouped", "The keys of a group travel in its membership list.");
    if (pairing.role !== "takeover") throw new PeerError(403, "role", "This pairing only keeps the copy: it takes no key.");
    if (!/^[A-Za-z0-9+/]{43}=$/.test(String(key))) throw new PeerError(400, "bad-request", "Invalid key.");
    const dir = path.join(this.folder, "keys");
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(dir, pairing.id), `${key}\n`, { mode: 0o600 });
  }

  /** Revoked at once, from either side. The stored copy stays until the owner of this machine deletes it. */
  /** `moved`: this machine took over, so the copy became its own data; the next active one is given another. */
  async revoke(id, { moved = false } = {}) {
    const found = await this.change((list) => {
      const item = list.find((entry) => entry.id === id);
      if (item) { item.tokenHash = ""; item.revokedAt = new Date(this.now()).toISOString(); if (moved) item.moved = true; }
      return item;
    });
    if (!found) throw new PeerError(404, "unknown", "Unknown pairing.");
    this.locks.delete(id);
    await fs.rm(path.join(this.folder, "keys", id), { force: true });
    this.audit("peer.revoked", { name: found.sourceName });
  }

  async deleteCopy(id) {
    const item = (await this.pairings()).find((entry) => entry.id === id);
    if (!item) throw new PeerError(404, "unknown", "Unknown pairing.");
    // root is <copy>/noyau-backup/<source>: the whole <copy> folder was made for this pairing.
    const copy = path.dirname(path.dirname(item.root));
    // Without the folder that holds the copies, the disk is away: forgetting now would leave its files there for good.
    if (!(await fs.stat(path.dirname(copy)).catch(missing))) throw new PeerError(503, "folder-missing", "The disk that keeps the copy is not connected.");
    await this.revoke(id);
    if (path.basename(copy) === id) await fs.rm(copy, { recursive: true, force: true });
    await this.change((list) => { list.splice(list.findIndex((entry) => entry.id === id), 1); });
    this.usage.delete(id);
    this.audit("peer.copy-deleted", { name: item.sourceName });
  }

  async received() {
    return Promise.all((await this.pairings()).map(async ({ tokenHash, root, ...item }) => ({ ...item, revoked: !tokenHash, folder: root, bytes: await this.used({ ...item, root }).then((usage) => usage.bytes, () => null) })));
  }
}
