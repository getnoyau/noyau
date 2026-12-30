// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A new device from the Internet waits here until a person allows it on a device already signed in to the account.
// The waiting side never learns whether its password was right: a wrong password, an unknown account, a refusal, an expired
// request and one too many all look like "waiting" until the same end time. So only real requests are kept, and the answer
// to a poll is computed the same way for all of them.
import crypto from "node:crypto";
import { swallow } from "./observability.js";

export const APPROVAL_TTL_MS = 10 * 60_000;
export const MAX_WAITING_PER_PROFILE = 3;
export const MAX_ALERTS_PER_HOUR = 3;
const HOUR_MS = 3_600_000;
// No I, L, O, 0 or 1: the code is compared by eye and may be typed on the computer.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 6;
const newCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");
export const formatCode = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;
const normalizeCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });

/** @typedef {{ id: string, code: string, profileId: string, device: string, address: string, method: string, remember: boolean, createdAt: number, expiresAt: number, approvedBy: string | null, state: "waiting" | "approved" }} Waiting */

export class DeviceApprovals {
  /** @param {{ now?: () => number, notify?: (request: Waiting) => unknown, audit?: (action: string, details: object) => void }} [deps] */
  constructor({ now = () => Date.now(), notify = () => {}, audit = () => {} } = {}) {
    Object.assign(this, { now, notify, audit });
    this.now = now; this.notify = notify; this.audit = audit;
    /** @type {Map<string, Waiting>} hash of the waiting device's secret -> request */
    this.requests = new Map();
    /** @type {Map<string, number[]>} */
    this.alerts = new Map();
    // Signs the end time inside the secret: every poll knows it without the server keeping anything for a false request.
    this.key = crypto.randomBytes(32);
  }

  prune() { const at = this.now(); for (const [hash, entry] of this.requests) if (entry.expiresAt <= at) this.requests.delete(hash); }
  sign(body) { return crypto.createHmac("sha256", this.key).update(body).digest("base64url"); }

  /**
   * Answers a sign-in. `profileId` is null when the credentials were wrong: nothing is kept and nobody is told.
   * @param {{ profileId: string | null, device: string, address: string, method: string, remember?: boolean }} input
   */
  open({ profileId, device, address, method, remember = false }) {
    this.prune();
    const createdAt = this.now();
    const expiresAt = createdAt + APPROVAL_TTL_MS;
    const body = `${crypto.randomBytes(32).toString("base64url")}.${expiresAt}`;
    const secret = `${body}.${this.sign(body)}`;
    const code = newCode();
    const entry = /** @type {Waiting} */ ({ id: crypto.randomBytes(8).toString("hex"), code, profileId, device, address, method, remember, createdAt, expiresAt, approvedBy: null, state: "waiting" });
    const hash = digest(secret);
    // After the answer has left: keeping a request and telling the owner must not make a right password slower.
    if (profileId) setImmediate(() => this.keep(hash, entry));
    return { status: "approval", request: secret, code: formatCode(code), device, address, expiresAt };
  }

  keep(hash, entry) {
    const waiting = this.list(entry.profileId);
    if (waiting.length >= MAX_WAITING_PER_PROFILE) { this.audit("device-approval.too-many", { profileId: entry.profileId }); return; }
    this.requests.set(hash, entry);
    this.audit("device-approval.request", { profileId: entry.profileId, requestId: entry.id, device: entry.device, address: entry.address });
    const recent = (this.alerts.get(entry.profileId) || []).filter((at) => at > entry.createdAt - HOUR_MS);
    if (recent.length >= MAX_ALERTS_PER_HOUR) return;
    this.alerts.set(entry.profileId, [...recent, entry.createdAt]);
    Promise.resolve().then(() => this.notify(entry)).catch(swallow("device-approval.notify"));
  }

  /** @param {string | null} [profileId] every account when null (the command on this computer) */
  list(profileId = null) {
    this.prune();
    return [...this.requests.values()].filter((entry) => entry.state === "waiting" && (!profileId || entry.profileId === profileId)).sort((a, b) => a.createdAt - b.createdAt);
  }
  static view({ id, code, device, address, method, createdAt, expiresAt }) { return { id, code: formatCode(code), device, address, method, createdAt, expiresAt }; }

  /** The person's answer. Synchronous, so that of two answers at the same moment only the first counts. */
  decide({ profileId = null, id = null, code = null, approve, approvedBy = null }) {
    const entry = this.list(profileId).find((item) => (id ? item.id === id : item.code === normalizeCode(code)));
    if (!entry) throw fail("This request is no longer waiting.", 404, "request-gone");
    if (approve) { entry.state = "approved"; entry.approvedBy = approvedBy; } else this.cancel(entry.profileId);
    this.audit(approve ? "device-approval.allowed" : "device-approval.refused", { profileId: entry.profileId, requestId: entry.id });
    return entry;
  }

  /** Refusal, new password, sign-out everywhere: nothing of this account waits any more, allowed or not. */
  cancel(profileId) { for (const [hash, entry] of this.requests) if (entry.profileId === profileId) this.requests.delete(hash); }

  /** The waiting device asks. The request leaves the list with the first answer, so it opens one session. */
  collect(secret) {
    this.prune();
    const text = String(secret || "");
    const at = text.lastIndexOf(".");
    const body = text.slice(0, Math.max(0, at));
    const given = Buffer.from(text.slice(at + 1)); const expected = Buffer.from(this.sign(body));
    const isOurs = given.length === expected.length && crypto.timingSafeEqual(given, expected);
    const hash = digest(text);
    const entry = this.requests.get(hash);
    if (!isOurs || Number(body.split(".")[1]) <= this.now()) return { status: "expired" };
    if (entry?.state !== "approved") return { status: "waiting" };
    this.requests.delete(hash);
    return { status: "approved", entry };
  }
}
