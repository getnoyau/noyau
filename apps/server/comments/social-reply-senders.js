// SPDX-License-Identifier: AGPL-3.0-only
// Server-side reply senders for own-post answers on Instagram, Facebook, Threads, and TikTok (via Zernio).
// Credentials are sealed per project (AES-256-GCM), verified against the exact ticked handle before every reply,
// protected against disconnect races by record versioning, and redacted from all errors.
// Facebook, Threads and TikTok report triedOnRealService = false until their first successful send (per SPEC).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SecretBox, writePrivate } from "../secret-box.js";
import { normalName } from "./comment-rules.js";
import { redactSecrets } from "./youtube-sender.js";

const REQUEST_TIMEOUT_MS = 20_000;
const META_VERSION = "v22.0";
const DEFAULT_ORIGINS = {
  instagram: "https://graph.instagram.com",
  facebook: "https://graph.facebook.com",
  threads: "https://graph.threads.net",
  tiktok: "https://api.zernio.com",
};
const UNTESTED_BY_DEFAULT = new Set(["facebook", "threads", "tiktok"]);

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const clean = (value) => String(value ?? "").trim();

function handleMatches(record, expectedHandle) {
  const expected = normalName(expectedHandle);
  if (!expected) return false;
  return [record.handle, record.accountId, record.title].map(normalName).filter(Boolean).includes(expected);
}

function classifyHttpFailure(status, body, secrets) {
  const raw = body?.error?.message || body?.message || (typeof body?.error === "string" ? body.error : "") || `Service answered ${status}`;
  const detail = redactSecrets(raw, secrets);
  const codeNum = body?.error?.code;
  if (status === 429 || codeNum === 4 || codeNum === 17 || codeNum === 32 || /rate\s*limit|quota/i.test(detail)) {
    return { status: "failed", code: "busy", detail };
  }
  if (status === 401 || codeNum === 190) return { status: "failed", code: "authExpired", detail };
  if (status === 404 || /not\s*found|disabled|deleted/i.test(detail)) return { status: "failed", code: "postUnavailable", detail };
  if (status === 403 || /spam|blocked|restrict|policy|violation/i.test(detail)) return { status: "refused", code: "siteRefused", detail };
  if (status >= 500) return { status: "unknown", code: "unknown", detail };
  return { status: "failed", code: "sendFailed", detail };
}

export class SocialReplySender {
  constructor({ network, dir, fetchImpl = fetch, now = () => Date.now(), apiOrigin = null }) {
    if (!Object.hasOwn(DEFAULT_ORIGINS, network)) throw new Error(`Unsupported social reply network: ${network}`);
    const envOrigin = {
      instagram: process.env.NOYAU_INSTAGRAM_API_ORIGIN,
      facebook: process.env.NOYAU_FACEBOOK_API_ORIGIN,
      threads: process.env.NOYAU_THREADS_API_ORIGIN,
      tiktok: process.env.NOYAU_ZERNIO_API_ORIGIN,
    }[network];
    Object.assign(this, { network, dir, fetchImpl, now, apiOrigin: String(apiOrigin || envOrigin || DEFAULT_ORIGINS[network]).replace(/\/+$/, "") });
    this.file = path.join(dir, `${network}-senders.json`);
    this.box = new SecretBox(path.join(dir, `${network}-senders.key`));
    this.records = {};
    this.saveChain = Promise.resolve();
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.box.load();
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.records = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  save() {
    const run = this.saveChain.catch(() => {}).then(() => writePrivate(this.file, `${JSON.stringify(this.records, null, 2)}\n`));
    this.saveChain = run;
    return run;
  }

  status(projectId) {
    const item = this.records[projectId];
    const notTried = UNTESTED_BY_DEFAULT.has(this.network) && !item?.triedOnRealService;
    if (!item?.sealed) return { connected: false, accountId: "", handle: "", title: "", updatedAt: null, notTriedOnRealService: UNTESTED_BY_DEFAULT.has(this.network) };
    return { connected: true, accountId: item.accountId || "", handle: item.handle || "", title: item.title || "", updatedAt: item.updatedAt || null, notTriedOnRealService: notTried };
  }

  readCredentials(projectId) {
    const item = this.records[projectId];
    if (!item?.sealed) return null;
    try {
      const parsed = JSON.parse(this.box.open(item.sealed) || "null");
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch { return null; }
  }

  async fetchJson(url, options, secrets) {
    let response;
    try {
      response = await this.fetchImpl(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      return { networkError: true, detail: redactSecrets(error?.message || `Network error contacting ${this.network}.`, secrets) };
    }
    const body = await response.json().catch(() => ({}));
    return { networkError: false, ok: response.ok, status: response.status, body };
  }

  async verifyAccount(creds) {
    const secrets = [creds.token];
    const auth = { authorization: `Bearer ${creds.token}`, accept: "application/json" };
    if (this.network === "instagram") {
      const res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/me?fields=id,user_id,username`, { headers: auth }, secrets);
      const acct = Array.isArray(res.body?.data) ? res.body.data[0] : res.body;
      if (res.networkError || !res.ok || !acct?.username) return { ok: false, status: res.status || 503, detail: res.networkError ? res.detail : classifyHttpFailure(res.status, res.body, secrets).detail };
      return { ok: true, account: { accountId: clean(acct.user_id || acct.id), handle: clean(acct.username).replace(/^@/, ""), title: `@${clean(acct.username).replace(/^@/, "")}` } };
    }
    if (this.network === "facebook") {
      const res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/me?fields=id,name,username`, { headers: auth }, secrets);
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, status: res.status || 503, detail: res.networkError ? res.detail : classifyHttpFailure(res.status, res.body, secrets).detail };
      const handle = clean(res.body.username || res.body.name || res.body.id).replace(/^@/, "");
      return { ok: true, account: { accountId: clean(res.body.id), handle, title: clean(res.body.name || handle) } };
    }
    if (this.network === "threads") {
      const res = await this.fetchJson(`${this.apiOrigin}/v1.0/me?fields=id,username,name`, { headers: auth }, secrets);
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, status: res.status || 503, detail: res.networkError ? res.detail : classifyHttpFailure(res.status, res.body, secrets).detail };
      const handle = clean(res.body.username || res.body.id).replace(/^@/, "");
      return { ok: true, account: { accountId: clean(res.body.id), handle, title: clean(res.body.name || `@${handle}`) } };
    }
    // TikTok through Zernio
    const res = await this.fetchJson(`${this.apiOrigin}/v2/profiles?limit=100`, { headers: auth }, secrets);
    if (res.networkError || !res.ok) return { ok: false, status: res.status || 503, detail: res.networkError ? res.detail : classifyHttpFailure(res.status, res.body, secrets).detail };
    const profiles = [res.body?.data, res.body?.profiles, res.body?.accounts].flat().filter(Boolean);
    const wantedHandle = normalName(creds.handle || "");
    const tiktok = profiles.find((p) => {
      const plat = String(p.platform || p.network || "").toLowerCase();
      if (plat && plat !== "tiktok") return false;
      if (creds.accountId && String(p.id || p._id) === creds.accountId) return true;
      if (wantedHandle && normalName(p.username || p.handle || p.name) === wantedHandle) return true;
      return !creds.accountId && !wantedHandle;
    });
    if (!tiktok) return { ok: false, status: 400, detail: "No matching TikTok account found in this Zernio connection." };
    const handle = clean(tiktok.username || tiktok.handle || tiktok.name).replace(/^@/, "");
    return { ok: true, account: { accountId: clean(tiktok.id || tiktok._id), handle, title: clean(tiktok.name || `@${handle}`) } };
  }

  async connect(projectId, input = {}) {
    const token = clean(input.accessToken || input.token || input.apiKey);
    if (!token) throw fail(`Provide a valid ${this.network} API token.`, 400, "missingCredentials");
    const creds = { token, accountId: clean(input.accountId), handle: clean(input.handle).replace(/^@/, "") };
    const verified = await this.verifyAccount(creds);
    if (!verified.ok) throw fail(verified.detail, verified.status === 401 ? 401 : 400, "invalidCredentials");
    const existing = this.records[projectId];
    this.records[projectId] = {
      version: crypto.randomBytes(8).toString("hex"),
      accountId: verified.account.accountId,
      handle: verified.account.handle,
      title: verified.account.title,
      triedOnRealService: Boolean(existing?.triedOnRealService),
      updatedAt: this.now(),
      sealed: this.box.seal(JSON.stringify({ ...creds, accountId: verified.account.accountId })),
    };
    await this.save();
    return this.status(projectId);
  }

  async disconnect(projectId) {
    delete this.records[projectId];
    await this.save();
    return this.status(projectId);
  }

  // Reads the parent comment and its post owner directly from the official API using the sealed connection.
  // Refuses unless the post belongs to the connected account; returns unreadable when the API cannot confirm it.
  async readParentComment({ projectId, expectedHandle, parentCommentId }) {
    const snapshot = this.records[projectId];
    const snapshotVersion = snapshot?.version || null;
    const creds = this.readCredentials(projectId);
    if (!creds || !snapshot) return { ok: false, unreadable: true, code: "senderMissing", detail: `${this.network} API is not connected for this project.` };
    const isStillCurrent = () => Boolean(this.records[projectId]) && this.records[projectId].version === snapshotVersion;
    const secrets = [creds.token];

    const verified = await this.verifyAccount(creds);
    if (!isStillCurrent()) return { ok: false, unreadable: true, code: "senderMissing", detail: `${this.network} API was disconnected.` };
    if (!verified.ok) return { ok: false, unreadable: true, code: "parentUnreadable", detail: verified.detail };
    if (!handleMatches(verified.account, expectedHandle)) {
      return { ok: false, unreadable: true, code: "handleMismatch", detail: `Connected ${this.network} account (${verified.account.handle}) does not match the ticked account (${clean(expectedHandle)}).` };
    }

    const auth = { authorization: `Bearer ${creds.token}`, accept: "application/json" };
    const ownId = verified.account.accountId;
    const ownHandle = normalName(verified.account.handle);
    const matchesOwner = (ownerId, ownerName) => Boolean(
      (ownerId && clean(ownerId) === ownId) || (ownerName && normalName(ownerName) === ownHandle)
    );

    if (this.network === "instagram") {
      const res = await this.fetchJson(
        `${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(parentCommentId)}?fields=id,text,username,from,media{id,owner,username}`,
        { headers: auth },
        secrets,
      );
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the Instagram comment from Meta API." };
      const media = res.body.media;
      const ownerId = media?.owner?.id || media?.owner_id || "";
      const ownerName = media?.username || media?.owner?.username || "";
      if (!ownerId && !ownerName) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the owner of this Instagram post." };
      if (!matchesOwner(ownerId, ownerName)) return { ok: false, owned: false, code: "notOwnPost", detail: "This Instagram post does not belong to the connected account." };
      const author = clean(res.body.username || res.body.from?.username || res.body.from?.name || "");
      const text = clean(res.body.text || "");
      const isOwnComment = matchesOwner(res.body.from?.id, author);
      return { ok: true, owned: true, author, text, isOwnComment };
    }

    if (this.network === "facebook") {
      const res = await this.fetchJson(
        `${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(parentCommentId)}?fields=id,message,from,object{id,from}`,
        { headers: auth },
        secrets,
      );
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the Facebook comment from Meta API." };
      const obj = res.body.object;
      const ownerId = obj?.from?.id || "";
      const ownerName = obj?.from?.name || "";
      if (!ownerId && !ownerName) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the owner of this Facebook post." };
      if (!matchesOwner(ownerId, ownerName)) return { ok: false, owned: false, code: "notOwnPost", detail: "This Facebook post does not belong to the connected page." };
      const author = clean(res.body.from?.name || res.body.from?.id || "");
      const text = clean(res.body.message || "");
      const isOwnComment = matchesOwner(res.body.from?.id, author);
      return { ok: true, owned: true, author, text, isOwnComment };
    }

    if (this.network === "threads") {
      const res = await this.fetchJson(
        `${this.apiOrigin}/v1.0/${encodeURIComponent(parentCommentId)}?fields=id,text,username,owner,root_post{id,username,owner}`,
        { headers: auth },
        secrets,
      );
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the Threads reply from the API." };
      const root = res.body.root_post;
      const ownerId = root?.owner?.id || "";
      const ownerName = root?.username || root?.owner?.username || "";
      if (!ownerId && !ownerName) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the owner of this Threads post." };
      if (!matchesOwner(ownerId, ownerName)) return { ok: false, owned: false, code: "notOwnPost", detail: "This Threads post does not belong to the connected account." };
      const author = clean(res.body.username || "");
      const text = clean(res.body.text || "");
      const isOwnComment = matchesOwner(res.body.owner?.id, author);
      return { ok: true, owned: true, author, text, isOwnComment };
    }

    // TikTok through Zernio
    const res = await this.fetchJson(
      `${this.apiOrigin}/v2/inbox/comments/${encodeURIComponent(parentCommentId)}?accountId=${encodeURIComponent(ownId)}`,
      { headers: auth },
      secrets,
    );
    const item = res.body?.data || res.body;
    if (res.networkError || !res.ok || !item?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the TikTok comment from Zernio." };
    const ownerId = item.postOwnerId || item.accountId || "";
    const ownerName = item.postOwnerUsername || item.accountHandle || "";
    if (!ownerId && !ownerName) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the owner of this TikTok video." };
    if (!matchesOwner(ownerId, ownerName)) return { ok: false, owned: false, code: "notOwnPost", detail: "This TikTok video does not belong to the connected account." };
    const author = clean(item.authorUsername || item.author || "");
    const text = clean(item.text || "");
    const isOwnComment = matchesOwner(item.authorId, author);
    return { ok: true, owned: true, author, text, isOwnComment };
  }

  async reply({ projectId, expectedHandle, parentCommentId, postUrl = "", text }) {
    const snapshot = this.records[projectId];
    const snapshotVersion = snapshot?.version || null;
    const creds = this.readCredentials(projectId);
    if (!creds || !snapshot) return { status: "failed", code: "senderMissing", detail: `${this.network} API is not connected for this project.` };
    const isStillCurrent = () => Boolean(this.records[projectId]) && this.records[projectId].version === snapshotVersion;
    const secrets = [creds.token];

    const verified = await this.verifyAccount(creds);
    if (!isStillCurrent()) return { status: "failed", code: "senderMissing", detail: `${this.network} API was disconnected before replying.` };
    if (!verified.ok) return { status: "failed", code: verified.status === 401 ? "authExpired" : "channelCheckFailed", detail: verified.detail };
    if (!handleMatches(verified.account, expectedHandle)) {
      return { status: "failed", code: "handleMismatch", detail: `Connected ${this.network} account (${verified.account.handle}) does not match the ticked account (${clean(expectedHandle)}).` };
    }

    const headers = { authorization: `Bearer ${creds.token}`, "content-type": "application/json", accept: "application/json" };
    let res;
    if (this.network === "instagram") {
      res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(parentCommentId)}/replies`, { method: "POST", headers, body: JSON.stringify({ message: String(text) }) }, secrets);
    } else if (this.network === "facebook") {
      res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(parentCommentId)}/comments`, { method: "POST", headers, body: JSON.stringify({ message: String(text) }) }, secrets);
    } else if (this.network === "threads") {
      const created = await this.fetchJson(
        `${this.apiOrigin}/v1.0/${encodeURIComponent(verified.account.accountId)}/threads`,
        { method: "POST", headers, body: JSON.stringify({ media_type: "TEXT", reply_to_id: String(parentCommentId), text: String(text) }) },
        secrets,
      );
      if (created.networkError) return { status: "unknown", code: "unknown", detail: created.detail };
      if (!created.ok || !created.body?.id) return classifyHttpFailure(created.status, created.body, secrets);
      if (!isStillCurrent()) return { status: "failed", code: "senderMissing", detail: "Threads API was disconnected before publishing reply." };
      res = await this.fetchJson(
        `${this.apiOrigin}/v1.0/${encodeURIComponent(verified.account.accountId)}/threads_publish`,
        { method: "POST", headers, body: JSON.stringify({ creation_id: String(created.body.id) }) },
        secrets,
      );
    } else {
      res = await this.fetchJson(
        `${this.apiOrigin}/v2/inbox/comments/${encodeURIComponent(parentCommentId)}/reply`,
        { method: "POST", headers, body: JSON.stringify({ accountId: verified.account.accountId, text: String(text) }) },
        secrets,
      );
    }

    if (res.networkError) {
      return { status: "unknown", code: "unknown", detail: `${this.network} did not confirm the reply (${res.detail}). Check the post before sending again.` };
    }
    if (res.ok && (res.body?.id || res.body?.data?.id)) {
      const replyId = clean(res.body.id || res.body.data.id);
      if (isStillCurrent() && !this.records[projectId].triedOnRealService) {
        this.records[projectId].triedOnRealService = true;
        await this.save();
      }
      return { status: "sent", commentId: replyId, commentUrl: clean(res.body?.permalink || res.body?.url || postUrl) };
    }
    if (res.ok) return { status: "unknown", code: "unknown", detail: `${this.network} answered without a reply ID.` };
    return classifyHttpFailure(res.status, res.body, secrets);
  }
}
