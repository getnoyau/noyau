// SPDX-License-Identifier: AGPL-3.0-only
// Server-side YouTube comment sender: holds sealed OAuth write credentials per project (AES-256-GCM),
// refreshes access tokens automatically, verifies the exact channel handle before every send, and redacts secrets from errors.
// Never uses a default connection across projects, and never exposes any token to agents, logs or UI.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SecretBox, writePrivate } from "../secret-box.js";
import { normalName } from "./comment-rules.js";

const DEFAULT_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_API_ORIGIN = "https://www.googleapis.com";
const CHANNELS_PATH = "/youtube/v3/channels?part=snippet&mine=true";
const COMMENT_THREADS_PATH = "/youtube/v3/commentThreads?part=snippet";
const COMMENTS_REPLY_PATH = "/youtube/v3/comments?part=snippet";
const COMMENTS_READ_PATH = "/youtube/v3/comments?part=snippet";
const VIDEOS_READ_PATH = "/youtube/v3/videos?part=snippet";
// commentThreads.insert and comments.insert: "Requires the following OAuth scope: https://www.googleapis.com/auth/youtube.force-ssl"
// (developers.google.com/youtube/v3/docs/commentThreads/insert).
const WRITE_SCOPE = /\/auth\/youtube\.force-ssl(?:\s|$)/;
const REFRESH_BUFFER_MS = 2 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const SPAM_REASONS = new Set(["commentSpam", "forbidden", "abuse", "channelSuspended", "accountSuspended", "insufficientPermissions"]);
const UNAVAILABLE_REASONS = new Set(["commentsDisabled", "videoNotFound", "channelNotFound"]);
const QUOTA_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded"]);
const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const clean = (value) => String(value ?? "").trim();

// Removes known secrets and OAuth token patterns from any error string before it reaches logs, UI or agents.
export function redactSecrets(text, secrets = []) {
  let out = String(text ?? "");
  for (const secret of secrets) {
    const value = clean(secret);
    if (value.length >= 6) out = out.replaceAll(value, "[redacted]");
  }
  return out
    .replace(/ya29\.[A-Za-z0-9._-]+/g, "[redacted]")
    .replace(/1\/\/[A-Za-z0-9._-]+/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/GOCSPX-[A-Za-z0-9._-]+/g, "[redacted]")
    .slice(0, 300);
}

function parseYouTubeError(status, body, secrets) {
  const err = body?.error;
  const reasons = [err?.errors, err?.details].flat().filter(Boolean).map((entry) => entry?.reason).filter(Boolean);
  const rawMessage = err?.message || (typeof err === "string" ? err : "") || `YouTube answered ${status}`;
  const detail = redactSecrets(rawMessage, secrets);
  if (reasons.some((reason) => QUOTA_REASONS.has(reason))) return { kind: "busy", code: "quotaExceeded", detail };
  if (reasons.some((reason) => RATE_REASONS.has(reason)) || status === 429) return { kind: "busy", code: "busy", detail };
  if (reasons.some((reason) => UNAVAILABLE_REASONS.has(reason)) || status === 404) return { kind: "failed", code: "postUnavailable", detail };
  if (reasons.some((reason) => SPAM_REASONS.has(reason)) || status === 403) return { kind: "refused", code: "siteRefused", detail };
  if (status >= 500) return { kind: "unknown", code: "unknown", detail };
  return { kind: "failed", code: "sendFailed", detail };
}

function handleMatches(channel, expectedHandle) {
  const expected = normalName(expectedHandle);
  if (!expected) return false;
  const candidates = [channel.handle, channel.customUrl, channel.id].map(normalName).filter(Boolean);
  return candidates.includes(expected);
}

export class YouTubeCommentSender {
  constructor({ dir, fetchImpl = fetch, now = () => Date.now(), apiOrigin = process.env.NOYAU_YOUTUBE_API_ORIGIN || DEFAULT_API_ORIGIN, tokenUrl = process.env.NOYAU_GOOGLE_TOKEN_URL || DEFAULT_TOKEN_URL }) {
    Object.assign(this, { dir, fetchImpl, now, apiOrigin: String(apiOrigin).replace(/\/+$/, ""), tokenUrl });
    this.file = path.join(dir, "youtube-senders.json");
    this.box = new SecretBox(path.join(dir, "youtube-senders.key"));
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
    if (!item?.sealed) return { connected: false, channelId: "", handle: "", title: "", updatedAt: null };
    return { connected: true, channelId: item.channelId || "", handle: item.handle || "", title: item.title || "", updatedAt: item.updatedAt || null, canWrite: item.canWrite ?? null, isRefused: Boolean(item.refusedAt) };
  }

  readCredentials(projectId) {
    const item = this.records[projectId];
    if (!item?.sealed) return null;
    try {
      const creds = JSON.parse(this.box.open(item.sealed) || "null");
      return creds && typeof creds === "object" ? creds : null;
    } catch { return null; }
  }

  async writeRecord(projectId, creds, channel, { expectedVersion = null } = {}) {
    if (expectedVersion !== null && this.records[projectId]?.version !== expectedVersion) return null;
    const now = this.now();
    this.records[projectId] = {
      version: expectedVersion || crypto.randomBytes(8).toString("hex"),
      channelId: channel.id,
      handle: channel.handle,
      title: channel.title,
      updatedAt: now,
      canWrite: creds.scope ? WRITE_SCOPE.test(creds.scope) : this.records[projectId]?.canWrite ?? null,
      sealed: this.box.seal(JSON.stringify(creds)),
    };
    await this.save();
    return this.status(projectId);
  }

  async fetchJson(url, options, secrets) {
    let response;
    try {
      response = await this.fetchImpl(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      return { networkError: true, detail: redactSecrets(error?.message || "Network error contacting YouTube.", secrets) };
    }
    const body = await response.json().catch(() => ({}));
    return { networkError: false, ok: response.ok, status: response.status, body };
  }

  async refreshAccessToken(creds) {
    const secrets = [creds.accessToken, creds.refreshToken, creds.clientSecret];
    if (!creds.refreshToken || !creds.clientId || !creds.clientSecret) return { ok: false, detail: "YouTube access expired and cannot be refreshed: reconnect YouTube." };
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: creds.refreshToken,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    });
    const res = await this.fetchJson(this.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: form.toString() }, secrets);
    if (res.networkError || !res.ok || !res.body?.access_token) {
      // Google says no to this permission itself; anything else (network, busy, a mistake in the client) proves nothing.
      return { ok: false, isRefused: !res.networkError && (res.status === 401 || res.body?.error === "invalid_grant"), detail: redactSecrets(res.body?.error_description || res.body?.error || res.detail || "Could not refresh YouTube token.", secrets) };
    }
    const expiresInSec = Number(res.body.expires_in) || 3600;
    return {
      ok: true,
      creds: { ...creds, accessToken: String(res.body.access_token), expiresAt: this.now() + expiresInSec * 1000, ...(res.body.scope ? { scope: String(res.body.scope) } : {}) },
    };
  }

  // What Google granted to this token: a key made to read figures signs in to the right channel and still cannot comment.
  async withScope(creds, secrets) {
    if (creds.scope) return creds;
    const url = new URL("tokeninfo", this.tokenUrl).toString();
    const res = await this.fetchJson(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams({ access_token: creds.accessToken }).toString() }, secrets);
    return !res.networkError && res.ok && res.body?.scope ? { ...creds, scope: String(res.body.scope) } : creds;
  }

  // Asks YouTube again who this connection is and what it may do. Writes nothing there.
  async verify(projectId) {
    const expectedVersion = this.records[projectId]?.version;
    if (!expectedVersion) throw fail("YouTube is not connected for this project.", 409, "senderMissing");
    const { scope: _old, ...creds } = this.readCredentials(projectId) || {};
    try {
      return await this.connect(projectId, creds.expiresAt > this.now() + REFRESH_BUFFER_MS || !creds.refreshToken ? creds : { ...creds, accessToken: "" }, { expectedVersion });
    } catch (error) {
      if (error.isRefused && this.records[projectId]?.version === expectedVersion) {
        this.records[projectId].refusedAt = this.now();
        await this.save();
      }
      throw error;
    }
  }

  async fetchChannel(accessToken, secrets) {
    const res = await this.fetchJson(`${this.apiOrigin}${CHANNELS_PATH}`, { headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" } }, secrets);
    if (res.networkError) return { ok: false, status: 503, detail: res.detail };
    if (!res.ok) return { ok: false, status: res.status, detail: parseYouTubeError(res.status, res.body, secrets).detail };
    const item = res.body?.items?.[0];
    if (!item?.id) return { ok: false, status: 400, detail: "No YouTube channel found on this Google account." };
    const customUrl = clean(item.snippet?.customUrl).replace(/^@/, "");
    const title = clean(item.snippet?.title);
    return { ok: true, channel: { id: clean(item.id), customUrl, handle: customUrl || clean(item.id), title } };
  }

  // Owner connects (or seals from OAuth callback) the write credentials for one project.
  async connect(projectId, input = {}, { expectedVersion = null } = {}) {
    const accessToken = clean(input.accessToken || input.YOUTUBE_COMMENTS_ACCESS_TOKEN || input.YOUTUBE_ACCESS_TOKEN);
    const refreshToken = clean(input.refreshToken || input.YOUTUBE_COMMENTS_REFRESH_TOKEN || input.YOUTUBE_REFRESH_TOKEN);
    const clientId = clean(input.clientId || input.YOUTUBE_COMMENTS_CLIENT_ID || input.YOUTUBE_CLIENT_ID);
    const clientSecret = clean(input.clientSecret || input.YOUTUBE_COMMENTS_CLIENT_SECRET || input.YOUTUBE_CLIENT_SECRET);
    let creds = { accessToken, refreshToken, clientId, clientSecret, expiresAt: accessToken ? this.now() + 50 * 60_000 : 0 };
    const secrets = [accessToken, refreshToken, clientSecret];
    if (!creds.accessToken && creds.refreshToken) {
      const refreshed = await this.refreshAccessToken(creds);
      if (!refreshed.ok) throw Object.assign(fail(refreshed.detail, 401, "invalidCredentials"), { isRefused: refreshed.isRefused });
      creds = refreshed.creds;
    }
    if (!creds.accessToken) throw fail("Provide a YouTube OAuth access token or refresh token.", 400, "missingCredentials");
    let channelRes = await this.fetchChannel(creds.accessToken, [...secrets, creds.accessToken]);
    if (!channelRes.ok && channelRes.status === 401 && creds.refreshToken) {
      const refreshed = await this.refreshAccessToken(creds);
      if (!refreshed.ok) throw Object.assign(fail(refreshed.detail, 401, "invalidCredentials"), { isRefused: refreshed.isRefused });
      creds = refreshed.creds;
      channelRes = await this.fetchChannel(creds.accessToken, [...secrets, creds.accessToken]);
    }
    if (!channelRes.ok) throw Object.assign(fail(channelRes.detail, channelRes.status === 401 ? 401 : 400, "invalidCredentials"), { isRefused: channelRes.status === 401 });
    const saved = await this.writeRecord(projectId, await this.withScope(creds, [...secrets, creds.accessToken]), channelRes.channel, { expectedVersion });
    if (!saved) throw fail("The connection changed during the check: nothing was kept.", 409, "connectionChanged");
    return saved;
  }

  async disconnect(projectId) {
    delete this.records[projectId];
    await this.save();
    return this.status(projectId);
  }

  // Sends one top-level comment on a YouTube video after verifying the authenticated channel matches expectedHandle.
  // Never leaks tokens; distinguishes clear pre-send failures, spam refusals, and ambiguous unknown outcomes.
  async send({ projectId, expectedHandle, videoId, text }) {
    return this.postComment({
      projectId, expectedHandle, videoId,
      path: COMMENT_THREADS_PATH,
      payload: { snippet: { videoId: String(videoId), topLevelComment: { snippet: { textOriginal: String(text) } } } },
    });
  }

  // Reads the parent comment AND its video directly from YouTube Data API using the project's sealed credentials,
  // verifying that the video belongs to the connected channel. Never trusts the agent's copy of URL, postKey, author or text.
  async readParentComment({ projectId, expectedHandle, parentCommentId }) {
    const snapshot = this.records[projectId];
    const snapshotVersion = snapshot?.version || null;
    let creds = this.readCredentials(projectId);
    if (!creds || !snapshot) return { ok: false, unreadable: true, code: "senderMissing", detail: "YouTube API is not connected for this project." };
    const isStillCurrent = () => Boolean(this.records[projectId]) && this.records[projectId].version === snapshotVersion;
    const secrets = () => [creds.accessToken, creds.refreshToken, creds.clientSecret];

    if (!creds.accessToken || (creds.expiresAt && this.now() >= creds.expiresAt - REFRESH_BUFFER_MS)) {
      if (creds.refreshToken && creds.clientId && creds.clientSecret) {
        const refreshed = await this.refreshAccessToken(creds);
        if (!refreshed.ok) return { ok: false, unreadable: true, code: "authExpired", detail: refreshed.detail };
        creds = refreshed.creds;
      }
    }

    let channelRes = await this.fetchChannel(creds.accessToken, secrets());
    if (!channelRes.ok && channelRes.status === 401 && creds.refreshToken) {
      const refreshed = await this.refreshAccessToken(creds);
      if (!refreshed.ok) return { ok: false, unreadable: true, code: "authExpired", detail: refreshed.detail };
      creds = refreshed.creds;
      channelRes = await this.fetchChannel(creds.accessToken, secrets());
    }
    if (!isStillCurrent()) return { ok: false, unreadable: true, code: "senderMissing", detail: "YouTube API was disconnected." };
    if (!channelRes.ok) return { ok: false, unreadable: true, code: "parentUnreadable", detail: channelRes.detail };
    if (!handleMatches(channelRes.channel, expectedHandle)) {
      return { ok: false, unreadable: true, code: "handleMismatch", detail: `Connected YouTube channel (${channelRes.channel.handle}) does not match the ticked account (${clean(expectedHandle)}).` };
    }

    const authHeaders = { authorization: `Bearer ${creds.accessToken}`, accept: "application/json" };
    let commentSnippet = null;
    let videoId = "";
    const cRes = await this.fetchJson(`${this.apiOrigin}${COMMENTS_READ_PATH}&id=${encodeURIComponent(parentCommentId)}`, { headers: authHeaders }, secrets());
    if (cRes.ok && cRes.body?.items?.[0]?.snippet) {
      commentSnippet = cRes.body.items[0].snippet;
      // comments.list snippet.channelId is the channel that owns the video: reject strangers immediately.
      if (commentSnippet.channelId && clean(commentSnippet.channelId) !== channelRes.channel.id) {
        return { ok: false, owned: false, code: "notOwnPost", detail: "This YouTube comment belongs to another channel's video." };
      }
      // Nested replies carry snippet.parentId and cannot be reliably resolved to a top-level thread automatically.
      if (commentSnippet.parentId) {
        return { ok: false, unreadable: true, code: "nestedComment", detail: "Nested YouTube reply requires a person's review." };
      }
      videoId = clean(commentSnippet.videoId);
    }
    if (!commentSnippet || !videoId) {
      const tRes = await this.fetchJson(`${this.apiOrigin}${COMMENT_THREADS_PATH}&id=${encodeURIComponent(parentCommentId)}`, { headers: authHeaders }, secrets());
      if (tRes.ok && tRes.body?.items?.[0]?.snippet) {
        const threadSnippet = tRes.body.items[0].snippet;
        if (threadSnippet.channelId && clean(threadSnippet.channelId) !== channelRes.channel.id) {
          return { ok: false, owned: false, code: "notOwnPost", detail: "This YouTube thread belongs to another channel's video." };
        }
        videoId = videoId || clean(threadSnippet.videoId);
        commentSnippet = commentSnippet || threadSnippet.topLevelComment?.snippet || null;
      }
    }
    if (!commentSnippet) {
      return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not read the original YouTube comment from the API." };
    }
    // Never fall back to the agent's postKey: if the API did not identify the video, wait for a person.
    if (!videoId) {
      return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify which YouTube video this comment belongs to." };
    }

    const vRes = await this.fetchJson(`${this.apiOrigin}${VIDEOS_READ_PATH}&id=${encodeURIComponent(videoId)}`, { headers: authHeaders }, secrets());
    const videoItem = vRes.ok ? vRes.body?.items?.[0] : null;
    if (!videoItem?.snippet?.channelId) {
      return { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify the owner of this YouTube video." };
    }
    if (clean(videoItem.snippet.channelId) !== channelRes.channel.id) {
      return { ok: false, owned: false, code: "notOwnPost", detail: "This YouTube video does not belong to the connected channel." };
    }
    const author = clean(commentSnippet.authorDisplayName || commentSnippet.authorChannelId?.value || "");
    const text = clean(commentSnippet.textOriginal || commentSnippet.textDisplay || "");
    if (!author || !text) {
      return { ok: false, unreadable: true, code: "parentUnreadable", detail: "YouTube API omitted comment text or author; waits for a person." };
    }
    const authorChannelId = clean(commentSnippet.authorChannelId?.value || "");
    const isOwnComment = Boolean(
      (authorChannelId && authorChannelId === channelRes.channel.id)
      || (!authorChannelId && normalName(author) === normalName(channelRes.channel.handle))
    );
    return {
      ok: true,
      owned: true,
      videoId,
      postKey: videoId,
      permalink: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      author,
      text,
      isOwnComment,
      title: clean(videoItem.snippet.title || ""),
    };
  }

  // Lists recent top-level comments across the connected channel's videos with authoritative API IDs.
  async listRecentOwnComments({ projectId, expectedHandle, limit = 20 }) {
    const snapshot = this.records[projectId];
    const snapshotVersion = snapshot?.version || null;
    let creds = this.readCredentials(projectId);
    if (!creds || !snapshot) return { ok: false, code: "senderMissing", detail: "YouTube API is not connected." };
    const isStillCurrent = () => Boolean(this.records[projectId]) && this.records[projectId].version === snapshotVersion;
    const secrets = () => [creds.accessToken, creds.refreshToken, creds.clientSecret];
    let didRefresh = false;

    if (!creds.accessToken || (creds.expiresAt && this.now() >= creds.expiresAt - REFRESH_BUFFER_MS)) {
      if (creds.refreshToken && creds.clientId && creds.clientSecret) {
        const refreshed = await this.refreshAccessToken(creds);
        if (!refreshed.ok) return { ok: false, code: "authExpired", detail: refreshed.detail };
        creds = refreshed.creds;
        didRefresh = true;
      }
    }

    let channelRes = await this.fetchChannel(creds.accessToken, secrets());
    if (!channelRes.ok && channelRes.status === 401 && creds.refreshToken) {
      const refreshed = await this.refreshAccessToken(creds);
      if (!refreshed.ok) return { ok: false, code: "authExpired", detail: refreshed.detail };
      creds = refreshed.creds;
      didRefresh = true;
      channelRes = await this.fetchChannel(creds.accessToken, secrets());
    }
    if (!isStillCurrent()) return { ok: false, code: "senderMissing", detail: "YouTube API was disconnected." };
    if (!channelRes.ok) return { ok: false, code: channelRes.status === 401 ? "authExpired" : "channelCheckFailed", detail: channelRes.detail };
    if (didRefresh) {
      const persisted = await this.writeRecord(projectId, creds, channelRes.channel, { expectedVersion: snapshotVersion });
      if (!persisted || !isStillCurrent()) return { ok: false, code: "senderMissing", detail: "YouTube API was disconnected." };
    }
    if (!handleMatches(channelRes.channel, expectedHandle)) return { ok: false, code: "handleMismatch", detail: "Channel handle mismatch." };
    const max = Math.min(50, Math.max(1, Number(limit) || 20));
    const res = await this.fetchJson(
      `${this.apiOrigin}${COMMENT_THREADS_PATH}&allThreadsRelatedToChannelId=${encodeURIComponent(channelRes.channel.id)}&maxResults=${max}`,
      { headers: { authorization: `Bearer ${creds.accessToken}`, accept: "application/json" } },
      secrets(),
    );
    if (res.networkError || !res.ok) return { ok: false, code: "listFailed", detail: res.networkError ? res.detail : parseYouTubeError(res.status, res.body, secrets()).detail };
    const items = [];
    for (const thread of res.body?.items || []) {
      const top = thread?.snippet?.topLevelComment;
      const snippet = top?.snippet;
      const videoId = clean(thread?.snippet?.videoId || snippet?.videoId);
      if (!top?.id || !snippet || !videoId) continue;
      const authorChannelId = clean(snippet.authorChannelId?.value || "");
      if (authorChannelId && authorChannelId === channelRes.channel.id) continue;
      items.push({
        parentCommentId: clean(top.id),
        postKey: videoId,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        author: clean(snippet.authorDisplayName || authorChannelId),
        text: clean(snippet.textOriginal || snippet.textDisplay),
        publishedAt: clean(snippet.publishedAt),
      });
    }
    return { ok: true, items };
  }

  // Replies to a comment under one of the project's own YouTube videos (comments.insert with parentId).
  async reply({ projectId, expectedHandle, parentCommentId, videoId = "", text }) {
    return this.postComment({
      projectId, expectedHandle, videoId,
      path: COMMENTS_REPLY_PATH,
      payload: { snippet: { parentId: String(parentCommentId), textOriginal: String(text) } },
    });
  }

  async postComment({ projectId, expectedHandle, videoId, path: endpointPath, payload }) {
    const snapshot = this.records[projectId];
    const snapshotVersion = snapshot?.version || null;
    let creds = this.readCredentials(projectId);
    if (!creds || !snapshot) return { status: "failed", code: "senderMissing", detail: "YouTube API is not connected for this project." };
    const isStillCurrent = () => Boolean(this.records[projectId]) && this.records[projectId].version === snapshotVersion;
    const secrets = () => [creds.accessToken, creds.refreshToken, creds.clientSecret];

    if (!creds.accessToken || (creds.expiresAt && this.now() >= creds.expiresAt - REFRESH_BUFFER_MS)) {
      if (creds.refreshToken && creds.clientId && creds.clientSecret) {
        const refreshed = await this.refreshAccessToken(creds);
        if (!refreshed.ok) return { status: "failed", code: "authExpired", detail: refreshed.detail };
        creds = refreshed.creds;
      }
    }

    // Verify exact channel handle live before posting: an unticked channel is never used.
    let channelRes = await this.fetchChannel(creds.accessToken, secrets());
    if (!channelRes.ok && channelRes.status === 401 && creds.refreshToken) {
      const refreshed = await this.refreshAccessToken(creds);
      if (!refreshed.ok) return { status: "failed", code: "authExpired", detail: refreshed.detail };
      creds = refreshed.creds;
      channelRes = await this.fetchChannel(creds.accessToken, secrets());
    }
    if (!isStillCurrent()) {
      return { status: "failed", code: "senderMissing", detail: "YouTube API was disconnected before sending." };
    }
    if (!channelRes.ok) {
      return { status: "failed", code: channelRes.status === 401 ? "authExpired" : "channelCheckFailed", detail: channelRes.detail };
    }
    const persisted = await this.writeRecord(projectId, creds, channelRes.channel, { expectedVersion: snapshotVersion });
    if (!persisted || !isStillCurrent()) {
      return { status: "failed", code: "senderMissing", detail: "YouTube API was disconnected before sending." };
    }

    if (!handleMatches(channelRes.channel, expectedHandle)) {
      return {
        status: "failed",
        code: "handleMismatch",
        detail: `Connected YouTube channel (${channelRes.channel.handle}) does not match the ticked account (${clean(expectedHandle)}).`,
      };
    }

    const res = await this.fetchJson(
      `${this.apiOrigin}${endpointPath}`,
      { method: "POST", headers: { authorization: `Bearer ${creds.accessToken}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload) },
      secrets(),
    );
    if (res.networkError) {
      return { status: "unknown", code: "unknown", detail: `YouTube did not confirm the comment (${res.detail}). Check the video before sending again.` };
    }
    if (res.ok && res.body?.id) {
      const commentId = clean(res.body.id);
      const commentUrl = videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&lc=${encodeURIComponent(commentId)}` : "";
      return { status: "sent", commentId, commentUrl };
    }
    if (res.ok) {
      return { status: "unknown", code: "unknown", detail: "YouTube answered without a comment ID. Check the video before sending again." };
    }
    const parsed = parseYouTubeError(res.status, res.body, secrets());
    if (parsed.kind === "busy") return { status: "failed", code: parsed.code, detail: parsed.detail };
    if (parsed.kind === "refused") return { status: "refused", code: "siteRefused", detail: parsed.detail };
    if (parsed.kind === "unknown") return { status: "unknown", code: "unknown", detail: parsed.detail };
    return { status: "failed", code: parsed.code, detail: parsed.detail };
  }
}
