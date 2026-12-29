// SPDX-License-Identifier: AGPL-3.0-only
// Server-side reply senders for own-post answers on Instagram, Facebook, Threads, and TikTok (via Zernio).
// Credentials are sealed per project (AES-256-GCM), verified against the exact ticked handle before every reply,
// protected against disconnect races by record versioning, and redacted from all errors.
// Facebook, Threads and TikTok report triedOnRealService = false until their first successful send (per SPEC).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";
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

// Never the display name: two accounts can have the same one, and the answer would leave from the wrong one.
function handleMatches(account, expectedHandle) {
  const expected = normalName(expectedHandle);
  if (!expected) return false;
  return [account.handle, account.accountId].map(normalName).filter(Boolean).includes(expected);
}

function mismatchDetail(network, account, expectedHandle) {
  const { label } = COMMENT_NETWORKS[network];
  const expected = clean(expectedHandle);
  if (!expected) return `No ${label} account is chosen for this project: choose ${account.handle} or connect the right account.`;
  if (normalName(account.title) !== normalName(expected)) return `The connected ${label} account (${account.handle}) is not the one chosen for this project (${expected}): choose it or connect the right account.`;
  return `"${expected}" is only the display name of the connected ${label} account, and another account can have the same one: choose ${account.handle} as the account of this project, or connect ${label} again.`;
}

// Until 0.384.3 a Facebook Page without a username, and a TikTok account without one at Zernio, were kept with their display name as handle.
const KEPT_NAMES = new Set(["facebook", "tiktok"]);
const isNameKept = (network, item) => !item.isHandleExact && KEPT_NAMES.has(network) && !clean(item.title).startsWith("@") && normalName(item.handle) === normalName(item.title);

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
    const needsCheck = isNameKept(this.network, item);
    return { connected: true, accountId: item.accountId || "", handle: (needsCheck ? item.accountId : item.handle) || "", ...(needsCheck ? { needsCheck } : {}), title: item.title || "", updatedAt: item.updatedAt || null, notTriedOnRealService: notTried, isRefused: Boolean(item.refusedAt) };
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
    // isRefused: the service says no to this permission; a network error or a busy service proves nothing.
    const notVerified = (res) => {
      if (res.networkError) return { ok: false, status: 503, detail: res.detail };
      const { code, detail } = classifyHttpFailure(res.status, res.body, secrets);
      return { ok: false, status: res.status || 503, detail, isRefused: code === "authExpired" };
    };
    const auth = { authorization: `Bearer ${creds.token}`, accept: "application/json" };
    if (this.network === "instagram") {
      const res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/me?fields=id,user_id,username`, { headers: auth }, secrets);
      const acct = Array.isArray(res.body?.data) ? res.body.data[0] : res.body;
      if (res.networkError || !res.ok || !acct?.username) return notVerified(res);
      return { ok: true, account: { accountId: clean(acct.user_id || acct.id), handle: clean(acct.username).replace(/^@/, ""), title: `@${clean(acct.username).replace(/^@/, "")}` } };
    }
    if (this.network === "facebook") {
      const res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/me?fields=id,name,username`, { headers: auth }, secrets);
      if (res.networkError || !res.ok || !res.body?.id) return notVerified(res);
      const handle = clean(res.body.username || res.body.id).replace(/^@/, "");
      return { ok: true, account: { accountId: clean(res.body.id), handle, title: clean(res.body.name || handle) } };
    }
    if (this.network === "threads") {
      const res = await this.fetchJson(`${this.apiOrigin}/v1.0/me?fields=id,username,name`, { headers: auth }, secrets);
      if (res.networkError || !res.ok || !res.body?.id) return notVerified(res);
      const handle = clean(res.body.username || res.body.id).replace(/^@/, "");
      return { ok: true, account: { accountId: clean(res.body.id), handle, title: clean(res.body.name || `@${handle}`) } };
    }
    // TikTok through Zernio
    const res = await this.fetchJson(`${this.apiOrigin}/v2/profiles?limit=100`, { headers: auth }, secrets);
    if (res.networkError || !res.ok) return notVerified(res);
    const profiles = [res.body?.data, res.body?.profiles, res.body?.accounts].flat().filter(Boolean);
    const wantedHandle = normalName(creds.handle || "");
    const accounts = profiles.filter((p) => ["", "tiktok"].includes(String(p.platform || p.network || "").toLowerCase()));
    // The id decides when it is known, then the @username. With neither, only a single account is no guess.
    const isWanted = creds.accountId ? (p) => clean(p.id || p._id) === creds.accountId : wantedHandle ? (p) => normalName(p.username || p.handle) === wantedHandle : () => true;
    const found = accounts.filter(isWanted);
    if (!found.length) return { ok: false, status: 400, detail: "No matching TikTok account found in this Zernio connection: enter its @username or its account ID, a display name is not enough." };
    if (found.length > 1) return { ok: false, status: 400, detail: "Several TikTok accounts match in this Zernio connection: enter the account ID of the right one." };
    const [tiktok] = found;
    const accountId = clean(tiktok.id || tiktok._id);
    const handle = clean(tiktok.username || tiktok.handle || accountId).replace(/^@/, "");
    if (!handle) return { ok: false, status: 400, detail: "Zernio gives neither the @username nor the ID of this TikTok account: connect it again in Zernio." };
    return { ok: true, account: { accountId, handle, title: clean(tiktok.name || `@${handle}`) } };
  }

  async connect(projectId, input = {}, { expectedVersion = null } = {}) {
    const token = clean(input.accessToken || input.token || input.apiKey);
    if (!token) throw fail(`Provide a valid ${this.network} API token.`, 400, "missingCredentials");
    const creds = { token, accountId: clean(input.accountId), handle: clean(input.handle).replace(/^@/, "") };
    const verified = await this.verifyAccount(creds);
    if (!verified.ok) throw Object.assign(fail(verified.detail, verified.status === 401 ? 401 : 400, "invalidCredentials"), { isRefused: Boolean(verified.isRefused) });
    const existing = this.records[projectId];
    if (expectedVersion && existing?.version !== expectedVersion) throw fail("The connection changed during the check: nothing was kept.", 409, "connectionChanged");
    this.records[projectId] = {
      version: expectedVersion || crypto.randomBytes(8).toString("hex"),
      accountId: verified.account.accountId,
      handle: verified.account.handle,
      title: verified.account.title,
      isHandleExact: true,
      triedOnRealService: Boolean(existing?.triedOnRealService),
      updatedAt: this.now(),
      sealed: this.box.seal(JSON.stringify({ ...creds, accountId: verified.account.accountId })),
    };
    await this.save();
    return this.status(projectId);
  }

  // Asks the service again who this connection is. Writes nothing there.
  async verify(projectId) {
    const expectedVersion = this.records[projectId]?.version;
    if (!expectedVersion) throw fail(`${this.network} is not connected for this project.`, 409, "senderMissing");
    try {
      return await this.connect(projectId, this.readCredentials(projectId) || {}, { expectedVersion });
    } catch (error) {
      if (error.isRefused && this.records[projectId]?.version === expectedVersion) {
        this.records[projectId].refusedAt = this.now();
        await this.save();
      }
      throw error;
    }
  }

  async disconnect(projectId) {
    delete this.records[projectId];
    await this.save();
    return this.status(projectId);
  }

  // Reads the parent comment and its post owner directly from the official API using the sealed connection.
  // Refuses unless the post belongs to the connected account; missing text/author/postKey returns parentUnreadable.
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
      return { ok: false, unreadable: true, code: "handleMismatch", detail: mismatchDetail(this.network, verified.account, expectedHandle) };
    }

    const auth = { authorization: `Bearer ${creds.token}`, accept: "application/json" };
    const ownId = verified.account.accountId;
    const ownHandle = normalName(verified.account.handle);
    // When both IDs exist, ONLY the IDs decide (never fall back to display name). Facebook names are never unique.
    const matchesOwner = (ownerId, ownerName, { allowNameOnly = true } = {}) => {
      const id = clean(ownerId);
      if (id && ownId) return id === ownId;
      if (!allowNameOnly) return false;
      return Boolean(ownerName && normalName(ownerName) === ownHandle);
    };

    if (this.network === "instagram") {
      const res = await this.fetchJson(
        `${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(parentCommentId)}?fields=id,text,username,from,media{id,owner,username,permalink}`,
        { headers: auth },
        secrets,
      );
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the Instagram comment from Meta API." };
      const media = res.body.media;
      const postKey = clean(media?.id || "");
      const ownerId = clean(media?.owner?.id || media?.owner_id || "");
      const ownerName = clean(media?.username || media?.owner?.username || "");
      if (!postKey || (!ownerId && !ownerName)) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the post or owner on Instagram." };
      if (!matchesOwner(ownerId, ownerName)) return { ok: false, owned: false, code: "notOwnPost", detail: "This Instagram post does not belong to the connected account." };
      const author = clean(res.body.username || res.body.from?.username || res.body.from?.name || "");
      const text = clean(res.body.text || "");
      if (!author || !text) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Instagram API omitted comment text or author; waits for a person." };
      const isOwnComment = matchesOwner(res.body.from?.id, author);
      return { ok: true, owned: true, postKey, permalink: clean(media?.permalink || ""), author, text, isOwnComment };
    }

    if (this.network === "facebook") {
      const res = await this.fetchJson(
        `${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(parentCommentId)}?fields=id,message,from,object{id,from,permalink_url}`,
        { headers: auth },
        secrets,
      );
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the Facebook comment from Meta API." };
      const obj = res.body.object;
      const postKey = clean(obj?.id || "");
      const ownerId = clean(obj?.from?.id || "");
      // Facebook display names are not unique: require exact Page ID match.
      if (!postKey || !ownerId) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the Facebook post owner ID." };
      if (!matchesOwner(ownerId, "", { allowNameOnly: false })) return { ok: false, owned: false, code: "notOwnPost", detail: "This Facebook post does not belong to the connected page." };
      const author = clean(res.body.from?.name || res.body.from?.id || "");
      const text = clean(res.body.message || "");
      if (!author || !text) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Facebook API omitted comment text or author; waits for a person." };
      const isOwnComment = matchesOwner(res.body.from?.id, "", { allowNameOnly: false });
      return { ok: true, owned: true, postKey, permalink: clean(obj?.permalink_url || ""), author, text, isOwnComment };
    }

    if (this.network === "threads") {
      const res = await this.fetchJson(
        `${this.apiOrigin}/v1.0/${encodeURIComponent(parentCommentId)}?fields=id,text,username,owner,root_post{id,username,owner,permalink}`,
        { headers: auth },
        secrets,
      );
      if (res.networkError || !res.ok || !res.body?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the Threads reply from the API." };
      const root = res.body.root_post;
      const postKey = clean(root?.id || "");
      const ownerId = clean(root?.owner?.id || "");
      const ownerName = clean(root?.username || root?.owner?.username || "");
      if (!postKey || (!ownerId && !ownerName)) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the owner of this Threads post." };
      if (!matchesOwner(ownerId, ownerName)) return { ok: false, owned: false, code: "notOwnPost", detail: "This Threads post does not belong to the connected account." };
      const author = clean(res.body.username || "");
      const text = clean(res.body.text || "");
      if (!author || !text) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Threads API omitted comment text or author; waits for a person." };
      const isOwnComment = matchesOwner(res.body.owner?.id, author);
      return { ok: true, owned: true, postKey, permalink: clean(root?.permalink || ""), author, text, isOwnComment };
    }

    // TikTok through Zernio: public docs GET /v2/comments?accountId=&... (never trust echoed request accountId as ownership proof).
    let item = null;
    const directRes = await this.fetchJson(
      `${this.apiOrigin}/v2/comments/${encodeURIComponent(parentCommentId)}?accountId=${encodeURIComponent(ownId)}`,
      { headers: auth },
      secrets,
    );
    if (!directRes.networkError && directRes.ok) {
      const candidate = directRes.body?.data || directRes.body;
      if (candidate?.id) item = candidate;
    }
    if (!item) {
      const listRes = await this.fetchJson(
        `${this.apiOrigin}/v2/comments?accountId=${encodeURIComponent(ownId)}`,
        { headers: auth },
        secrets,
      );
      const list = [listRes.body?.data, listRes.body?.comments, listRes.body?.items].flat().filter(Boolean);
      item = list.find((entry) => clean(entry?.id) === clean(parentCommentId)) || null;
    }
    if (!item?.id) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the TikTok comment from Zernio." };
    const postKey = clean(item.postId || item.videoId || item.post?.id || "");
    if (!postKey) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Zernio comment is missing its post ID." };
    // Never fall back to item.accountId / accountHandle (request echo). Require real post owner fields OR verify postKey in our own posts list.
    const explicitOwnerId = clean(item.postOwnerId || item.post?.ownerId || item.post?.authorId || "");
    const explicitOwnerName = clean(item.postOwnerUsername || item.post?.ownerUsername || item.post?.authorUsername || "");
    if (explicitOwnerId || explicitOwnerName) {
      if (!matchesOwner(explicitOwnerId, explicitOwnerName)) {
        return { ok: false, owned: false, code: "notOwnPost", detail: "This TikTok video does not belong to the connected account." };
      }
    } else {
      const postsRes = await this.fetchJson(`${this.apiOrigin}/v2/posts?accountId=${encodeURIComponent(ownId)}&limit=50`, { headers: auth }, secrets);
      if (postsRes.networkError || !postsRes.ok) {
        return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify whether this TikTok video belongs to the connected account." };
      }
      const ownPosts = [postsRes.body?.data, postsRes.body?.posts, postsRes.body?.items].flat().filter(Boolean);
      const isOurs = ownPosts.some((post) => [post.id, post._id, post.platformPostId, post.externalId].map(clean).includes(postKey));
      if (!isOurs) return { ok: false, owned: false, code: "notOwnPost", detail: "This TikTok video is not in the connected account's posts." };
    }
    const author = clean(item.authorUsername || item.author || "");
    const text = clean(item.text || "");
    if (!author || !text) return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Zernio omitted comment text or author; waits for a person." };
    const isOwnComment = matchesOwner(item.authorId, author);
    return { ok: true, owned: true, postKey, permalink: clean(item.postUrl || item.permalink || item.post?.url || ""), author, text, isOwnComment };
  }

  // Lists recent comments under our own posts with authoritative API parentCommentIds.
  async listRecentOwnComments({ projectId, expectedHandle, limit = 20 }) {
    const creds = this.readCredentials(projectId);
    if (!creds) return { ok: false, code: "senderMissing", detail: `${this.network} API is not connected.` };
    const secrets = [creds.token];
    const verified = await this.verifyAccount(creds);
    if (!verified.ok) return { ok: false, code: "channelCheckFailed", detail: verified.detail };
    if (!handleMatches(verified.account, expectedHandle)) return { ok: false, code: "handleMismatch", detail: mismatchDetail(this.network, verified.account, expectedHandle) };
    const auth = { authorization: `Bearer ${creds.token}`, accept: "application/json" };
    const ownId = verified.account.accountId;
    const max = Math.min(50, Math.max(1, Number(limit) || 20));
    const items = [];

    if (this.network === "instagram") {
      const res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(ownId)}/media?fields=id,caption,permalink,comments{id,text,username,timestamp}&limit=10`, { headers: auth }, secrets);
      if (res.networkError || !res.ok) return { ok: false, code: "listFailed", detail: res.networkError ? res.detail : classifyHttpFailure(res.status, res.body, secrets).detail };
      for (const media of res.body?.data || []) {
        for (const c of media?.comments?.data || []) {
          if (!c?.id || !c.text || !c.username || normalName(c.username) === normalName(verified.account.handle)) continue;
          items.push({ parentCommentId: clean(c.id), postKey: clean(media.id), url: clean(media.permalink), title: clean(media.caption || "").slice(0, 120), author: clean(c.username), text: clean(c.text), publishedAt: clean(c.timestamp) });
          if (items.length >= max) return { ok: true, items };
        }
      }
      return { ok: true, items };
    }

    if (this.network === "facebook") {
      const res = await this.fetchJson(`${this.apiOrigin}/${META_VERSION}/${encodeURIComponent(ownId)}/posts?fields=id,message,permalink_url,comments{id,message,from,created_time}&limit=10`, { headers: auth }, secrets);
      if (res.networkError || !res.ok) return { ok: false, code: "listFailed", detail: res.networkError ? res.detail : classifyHttpFailure(res.status, res.body, secrets).detail };
      for (const post of res.body?.data || []) {
        for (const c of post?.comments?.data || []) {
          if (!c?.id || !c.message || !c.from?.name || clean(c.from?.id) === ownId) continue;
          items.push({ parentCommentId: clean(c.id), postKey: clean(post.id), url: clean(post.permalink_url), title: clean(post.message || "").slice(0, 120), author: clean(c.from.name), text: clean(c.message), publishedAt: clean(c.created_time) });
          if (items.length >= max) return { ok: true, items };
        }
      }
      return { ok: true, items };
    }

    if (this.network === "threads") {
      const res = await this.fetchJson(`${this.apiOrigin}/v1.0/${encodeURIComponent(ownId)}/threads?fields=id,text,permalink&limit=10`, { headers: auth }, secrets);
      if (res.networkError || !res.ok) return { ok: false, code: "listFailed", detail: res.networkError ? res.detail : classifyHttpFailure(res.status, res.body, secrets).detail };
      for (const post of res.body?.data || []) {
        const rep = await this.fetchJson(`${this.apiOrigin}/v1.0/${encodeURIComponent(post.id)}/replies?fields=id,text,username,timestamp`, { headers: auth }, secrets);
        if (!rep.ok) continue;
        for (const c of rep.body?.data || []) {
          if (!c?.id || !c.text || !c.username || normalName(c.username) === normalName(verified.account.handle)) continue;
          items.push({ parentCommentId: clean(c.id), postKey: clean(post.id), url: clean(post.permalink), title: clean(post.text || "").slice(0, 120), author: clean(c.username), text: clean(c.text), publishedAt: clean(c.timestamp) });
          if (items.length >= max) return { ok: true, items };
        }
      }
      return { ok: true, items };
    }

    // TikTok through Zernio: GET /v2/posts?accountId= + GET /v2/comments?accountId=&postId=
    const postsRes = await this.fetchJson(`${this.apiOrigin}/v2/posts?accountId=${encodeURIComponent(ownId)}&limit=10`, { headers: auth }, secrets);
    if (postsRes.networkError || !postsRes.ok) return { ok: false, code: "listFailed", detail: postsRes.networkError ? postsRes.detail : classifyHttpFailure(postsRes.status, postsRes.body, secrets).detail };
    const posts = [postsRes.body?.data, postsRes.body?.posts, postsRes.body?.items].flat().filter(Boolean);
    for (const post of posts) {
      const postId = clean(post.id || post._id || post.platformPostId);
      if (!postId) continue;
      const cRes = await this.fetchJson(`${this.apiOrigin}/v2/comments?accountId=${encodeURIComponent(ownId)}&postId=${encodeURIComponent(postId)}`, { headers: auth }, secrets);
      if (!cRes.ok) continue;
      const list = [cRes.body?.data, cRes.body?.comments, cRes.body?.items].flat().filter(Boolean);
      for (const c of list) {
        const author = clean(c.authorUsername || c.author);
        if (!c?.id || !c.text || !author || normalName(author) === normalName(verified.account.handle)) continue;
        items.push({ parentCommentId: clean(c.id), postKey: postId, url: clean(post.url || post.permalink || c.postUrl || ""), title: clean(post.caption || post.title || "").slice(0, 120), author, text: clean(c.text), publishedAt: clean(c.createdAt || "") });
        if (items.length >= max) return { ok: true, items };
      }
    }
    return { ok: true, items };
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
      return { status: "failed", code: "handleMismatch", detail: mismatchDetail(this.network, verified.account, expectedHandle) };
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
      // Zernio public docs: POST /v2/comments/{commentId}/replies with required Idempotency-Key header and { text }.
      const idempotencyKey = crypto.createHash("sha256").update(`${projectId}:${parentCommentId}:${text}`).digest("hex").slice(0, 32);
      res = await this.fetchJson(
        `${this.apiOrigin}/v2/comments/${encodeURIComponent(parentCommentId)}/replies`,
        { method: "POST", headers: { ...headers, "idempotency-key": idempotencyKey }, body: JSON.stringify({ text: String(text) }) },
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
