// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { YouTubeCommentSender, redactSecrets } from "./youtube-sender.js";

const SECRET_ACCESS = "ya29.super-secret-access-token-12345";
const SECRET_FRESH = "ya29.refreshed-access-token-67890";
const SECRET_REFRESH = "1//0gSuperSecretRefreshToken999";
const SECRET_CLIENT = "GOCSPX-SuperSecretClientSecret";

async function makeSender(t, handler, extra = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-yt-sender-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET", headers: options.headers || {}, body: options.body || "" });
    return handler(url, options, calls);
  };
  const sender = new YouTubeCommentSender({ dir, fetchImpl, ...extra });
  await sender.load();
  return { sender, dir, calls };
}

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test("seals credentials on disk, verifies exact handle before sending, and never leaks tokens", async (t) => {
  const { sender, dir, calls } = await makeSender(t, (url) => {
    if (url.includes("/channels")) return jsonRes(200, { items: [{ id: "UC123", snippet: { title: "Acme Dev", customUrl: "@AcmeDev" } }] });
    if (url.includes("/commentThreads")) return jsonRes(200, { id: "UgxComment1" });
    return jsonRes(404, {});
  });

  const status = await sender.connect("p1", { accessToken: SECRET_ACCESS, refreshToken: SECRET_REFRESH, clientId: "cid-1", clientSecret: SECRET_CLIENT });
  assert.deepEqual({ connected: status.connected, channelId: status.channelId, handle: status.handle, title: status.title }, { connected: true, channelId: "UC123", handle: "AcmeDev", title: "Acme Dev" });
  assert.equal(status.accessToken, undefined);

  // Raw file on disk must not contain any plaintext secret.
  const rawDisk = await fs.readFile(path.join(dir, "youtube-senders.json"), "utf8");
  for (const secret of [SECRET_ACCESS, SECRET_REFRESH, SECRET_CLIENT]) assert.equal(rawDisk.includes(secret), false, "plaintext secret found on disk");

  // Project isolation: p2 cannot use p1's sealed credentials.
  const other = await sender.send({ projectId: "p2", expectedHandle: "AcmeDev", videoId: "vid1", text: "Helpful comment." });
  assert.deepEqual([other.status, other.code], ["failed", "senderMissing"]);

  // Wrong handle is refused BEFORE calling commentThreads.insert.
  const wrong = await sender.send({ projectId: "p1", expectedHandle: "OtherChannel", videoId: "vid1", text: "Helpful comment." });
  assert.deepEqual([wrong.status, wrong.code], ["failed", "handleMismatch"]);
  assert.equal(calls.some((call) => call.url.includes("/commentThreads")), false, "must not post when handle mismatches");

  // Exact handle match (case and @ insensitive) posts and returns permalink.
  const ok = await sender.send({ projectId: "p1", expectedHandle: "@acmedev", videoId: "vid1", text: "Helpful comment." });
  assert.deepEqual(ok, { status: "sent", commentId: "UgxComment1", commentUrl: "https://www.youtube.com/watch?v=vid1&lc=UgxComment1" });
});

test("refreshes expired access token automatically and redacts secrets from every error", async (t) => {
  let clock = 1_000_000;
  let tokenChecks = 0;
  const { sender } = await makeSender(t, (url, options) => {
    if (url.includes("oauth2.googleapis.com/token")) {
      return jsonRes(200, { access_token: SECRET_FRESH, expires_in: 3600 });
    }
    if (url.includes("/channels")) {
      tokenChecks += 1;
      if (tokenChecks === 2) return jsonRes(401, { error: { message: `Invalid token ${SECRET_ACCESS}` } });
      return jsonRes(200, { items: [{ id: "UC1", snippet: { title: "Acme", customUrl: "@acme" } }] });
    }
    if (url.includes("/commentThreads")) {
      assert.equal(options.headers.authorization, `Bearer ${SECRET_FRESH}`);
      return jsonRes(403, { error: { message: `Spam rejected for ${SECRET_FRESH} and ${SECRET_CLIENT}`, errors: [{ reason: "commentSpam" }] } });
    }
    return jsonRes(404, {});
  }, { now: () => clock });

  await sender.connect("p1", { accessToken: SECRET_ACCESS, refreshToken: SECRET_REFRESH, clientId: "cid", clientSecret: SECRET_CLIENT });
  clock += 60 * 60_000;
  const res = await sender.send({ projectId: "p1", expectedHandle: "acme", videoId: "vid1", text: "Comment." });
  assert.deepEqual([res.status, res.code], ["refused", "siteRefused"]);
  for (const secret of [SECRET_ACCESS, SECRET_FRESH, SECRET_REFRESH, SECRET_CLIENT]) {
    assert.equal(res.detail.includes(secret), false, "secret leaked into error detail");
  }
  assert.match(res.detail, /\[redacted\]/);
});

test("distinguishes commentsDisabled, quotaExceeded, and network errors (unknown)", async (t) => {
  let mode = "disabled";
  const { sender } = await makeSender(t, (url) => {
    if (url.includes("/channels")) return jsonRes(200, { items: [{ id: "UC1", snippet: { title: "Acme", customUrl: "@acme" } }] });
    if (mode === "disabled") return jsonRes(403, { error: { message: "Comments disabled.", errors: [{ reason: "commentsDisabled" }] } });
    if (mode === "quota") return jsonRes(403, { error: { message: "Quota exceeded.", errors: [{ reason: "quotaExceeded" }] } });
    throw new Error(`socket hang up with Bearer ${SECRET_ACCESS}`);
  });
  await sender.connect("p1", { accessToken: SECRET_ACCESS });

  const disabled = await sender.send({ projectId: "p1", expectedHandle: "acme", videoId: "v1", text: "Comment." });
  assert.deepEqual([disabled.status, disabled.code], ["failed", "postUnavailable"]);

  mode = "quota";
  const quota = await sender.send({ projectId: "p1", expectedHandle: "acme", videoId: "v1", text: "Comment." });
  assert.deepEqual([quota.status, quota.code], ["failed", "quotaExceeded"]);

  mode = "network";
  const dropped = await sender.send({ projectId: "p1", expectedHandle: "acme", videoId: "v1", text: "Comment." });
  assert.deepEqual([dropped.status, dropped.code], ["unknown", "unknown"]);
  assert.equal(dropped.detail.includes(SECRET_ACCESS), false);
  assert.equal(redactSecrets(`err ${SECRET_ACCESS} ${SECRET_REFRESH}`).includes("secret"), false);
});

test("disconnect during an in-flight send prevents re-writing credentials and stops posting", async (t) => {
  let releaseChannel;
  let posted = false;
  const { sender } = await makeSender(t, async (url) => {
    if (url.includes("/channels")) {
      if (!releaseChannel) return jsonRes(200, { items: [{ id: "UC1", snippet: { title: "Acme", customUrl: "@acme" } }] });
      await new Promise((resolve) => { releaseChannel = resolve; });
      return jsonRes(200, { items: [{ id: "UC1", snippet: { title: "Acme", customUrl: "@acme" } }] });
    }
    if (url.includes("/commentThreads")) { posted = true; return jsonRes(200, { id: "should-not-post" }); }
    return jsonRes(404, {});
  });
  await sender.connect("p1", { accessToken: SECRET_ACCESS });
  releaseChannel = () => {};
  const inFlight = sender.send({ projectId: "p1", expectedHandle: "acme", videoId: "v1", text: "Comment." });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await sender.disconnect("p1");
  assert.equal(sender.status("p1").connected, false);
  releaseChannel();
  const outcome = await inFlight;
  assert.deepEqual([outcome.status, outcome.code], ["failed", "senderMissing"]);
  assert.equal(sender.status("p1").connected, false, "disconnect must not be undone by in-flight send");
  assert.equal(posted, false, "must not post after disconnect");
});

test("readParentComment verifies video ownership and returns real comment text and author from YouTube API", async (t) => {
  const { sender } = await makeSender(t, (url) => {
    if (url.includes("/channels")) return jsonRes(200, { items: [{ id: "UC_MINE", snippet: { title: "Acme", customUrl: "@acme" } }] });
    if (url.includes("/comments") && url.includes("id=c_own")) {
      return jsonRes(200, { items: [{ snippet: { videoId: "vid_mine", authorDisplayName: "RealViewer", authorChannelId: { value: "UC_VIEWER" }, textOriginal: "Can I get a refund?" } }] });
    }
    if (url.includes("/comments") && url.includes("id=c_stranger")) {
      return jsonRes(200, { items: [{ snippet: { videoId: "vid_stranger", authorDisplayName: "Other", textOriginal: "Nice!" } }] });
    }
    if (url.includes("/videos") && url.includes("id=vid_mine")) {
      return jsonRes(200, { items: [{ snippet: { channelId: "UC_MINE", title: "Our Demo" } }] });
    }
    if (url.includes("/videos") && url.includes("id=vid_stranger")) {
      return jsonRes(200, { items: [{ snippet: { channelId: "UC_OTHER", title: "Someone Else" } }] });
    }
    return jsonRes(404, {});
  });
  await sender.connect("p1", { accessToken: SECRET_ACCESS });

  const own = await sender.readParentComment({ projectId: "p1", expectedHandle: "acme", parentCommentId: "c_own", postKey: "vid_mine" });
  assert.deepEqual([own.ok, own.owned, own.author, own.text], [true, true, "RealViewer", "Can I get a refund?"]);

  const stranger = await sender.readParentComment({ projectId: "p1", expectedHandle: "acme", parentCommentId: "c_stranger", postKey: "vid_stranger" });
  assert.deepEqual([stranger.ok, stranger.owned, stranger.code], [false, false, "notOwnPost"]);

  const missing = await sender.readParentComment({ projectId: "p1", expectedHandle: "acme", parentCommentId: "c_missing", postKey: "vid_mine" });
  assert.deepEqual([missing.ok, missing.unreadable, missing.code], [false, true, "parentUnreadable"]);
});

test("listRecentOwnComments refreshes expired or 401 access token, persists it with version guard, and returns incoming comments", async (t) => {
  let clock = 1_700_000_000_000;
  let refreshes = 0;
  const { sender, dir } = await makeSender(t, async (url, init = {}) => {
    const auth = init.headers?.authorization || "";
    if (url.endsWith("/token")) {
      refreshes += 1;
      return jsonRes(200, { access_token: `ya29.fresh-${refreshes}`, expires_in: 3600 });
    }
    if (url.includes("/channels")) {
      if (auth === `Bearer ${SECRET_ACCESS}` && clock > 1_700_000_000_000) return jsonRes(401, { error: { message: "expired" } });
      return jsonRes(200, { items: [{ id: "UC_MINE", snippet: { customUrl: "@acme", title: "Acme" } }] });
    }
    if (url.includes("/commentThreads") && url.includes("allThreadsRelatedToChannelId=UC_MINE")) {
      assert.equal(auth, `Bearer ya29.fresh-${refreshes}`);
      return jsonRes(200, {
        items: [{
          snippet: {
            videoId: "vid_own_1",
            topLevelComment: {
              id: "yt_c_1",
              snippet: { authorDisplayName: "Viewer", authorChannelId: { value: "UC_VIEWER" }, textOriginal: "Works on Linux?", publishedAt: "2026-12-25T10:00:00Z" },
            },
          },
        }],
      });
    }
    return jsonRes(404, {});
  }, { now: () => clock });

  await sender.connect("p1", { accessToken: SECRET_ACCESS, refreshToken: SECRET_REFRESH, clientId: "cid", clientSecret: SECRET_CLIENT });

  // Advance clock past 1 hour so token is expired -> listRecentOwnComments refreshes proactively and returns list.
  clock += 3_700_000;
  const first = await sender.listRecentOwnComments({ projectId: "p1", expectedHandle: "acme" });
  assert.equal(first.ok, true);
  assert.equal(refreshes, 1);
  assert.equal(first.items.length, 1);
  assert.deepEqual([first.items[0].parentCommentId, first.items[0].postKey, first.items[0].text], ["yt_c_1", "vid_own_1", "Works on Linux?"]);

  // Reload from disk to confirm refreshed token was persisted, and verify 401 refresh path too!
  const reloaded = new YouTubeCommentSender({
    dir,
    now: () => clock,
    fetchImpl: async (url, init = {}) => {
      const auth = init.headers?.authorization || "";
      if (url.endsWith("/token")) { refreshes += 1; return jsonRes(200, { access_token: `ya29.fresh-${refreshes}`, expires_in: 3600 }); }
      if (url.includes("/channels")) {
        if (auth === "Bearer ya29.fresh-1") return jsonRes(401, { error: { message: "revoked early" } });
        return jsonRes(200, { items: [{ id: "UC_MINE", snippet: { customUrl: "@acme", title: "Acme" } }] });
      }
      if (url.includes("/commentThreads")) return jsonRes(200, { items: [] });
      return jsonRes(404, {});
    },
  });
  await reloaded.load();
  const second = await reloaded.listRecentOwnComments({ projectId: "p1", expectedHandle: "acme" });
  assert.equal(second.ok, true);
  assert.equal(refreshes, 2);
});

test("a connection says whether it may write: a read-only key signs in to the right channel and still cannot comment", async (t) => {
  let scope = "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube";
  const { sender, calls } = await makeSender(t, (url) => {
    if (url.endsWith("/tokeninfo")) return jsonRes(200, { scope });
    if (url.includes("/channels")) return jsonRes(200, { items: [{ id: "UC1", snippet: { customUrl: "@acme", title: "Acme" } }] });
    return jsonRes(404, {});
  });
  assert.equal((await sender.connect("p1", { accessToken: SECRET_ACCESS })).canWrite, false);
  scope = "openid https://www.googleapis.com/auth/youtube.force-ssl";
  assert.equal((await sender.verify("p1")).canWrite, true);
  assert.ok(calls.every((call) => !call.url.includes(SECRET_ACCESS)), "the token is never part of an address");
  assert.ok(calls.every((call) => call.method === "GET" || call.url.endsWith("/tokeninfo")), "a check writes nothing on YouTube");
});

test("when Google does not answer about the permission, nothing is assumed", async (t) => {
  const { sender } = await makeSender(t, (url) => (url.includes("/channels") ? jsonRes(200, { items: [{ id: "UC1", snippet: { customUrl: "@acme" } }] }) : jsonRes(503, {})));
  assert.equal((await sender.connect("p1", { accessToken: SECRET_ACCESS })).canWrite, null);
});

test("a check never undoes a disconnect nor another connection, and keeps the version of the one it read", async (t) => {
  let during = async () => {};
  let name = "acme";
  const { sender } = await makeSender(t, async (url) => {
    if (url.endsWith("/tokeninfo")) return jsonRes(200, { scope: "https://www.googleapis.com/auth/youtube.force-ssl" });
    const answer = jsonRes(200, { items: [{ id: `UC_${name}`, snippet: { customUrl: `@${name}` } }] });
    const work = during; during = async () => {};
    await work();
    return answer;
  });
  await sender.connect("p1", { accessToken: SECRET_ACCESS });
  const { version } = sender.records.p1;
  await sender.verify("p1");
  assert.equal(sender.records.p1.version, version);
  during = () => sender.disconnect("p1");
  await assert.rejects(sender.verify("p1"), { code: "connectionChanged" });
  assert.equal(sender.status("p1").connected, false);
  await sender.connect("p1", { accessToken: SECRET_ACCESS });
  during = async () => { name = "other"; await sender.connect("p1", { accessToken: "ya29.other-account" }); };
  await assert.rejects(sender.verify("p1"), { code: "connectionChanged" });
  assert.equal(sender.status("p1").handle, "other");
});

test("a permission taken back is told at the next check; a network error says nothing; connecting again clears it", async (t) => {
  let answer = () => jsonRes(200, { items: [{ id: "UC1", snippet: { customUrl: "@acme" } }] });
  const { sender } = await makeSender(t, (url) => (url.endsWith("/tokeninfo") ? jsonRes(200, { scope: "https://www.googleapis.com/auth/youtube.force-ssl" }) : answer()));
  const good = answer;
  await sender.connect("p1", { accessToken: SECRET_ACCESS });
  for (const broken of [() => { throw new Error("offline"); }, () => jsonRes(503, {})]) {
    answer = broken;
    await assert.rejects(sender.verify("p1"));
    assert.equal(sender.status("p1").isRefused, false);
  }
  answer = () => jsonRes(401, { error: { message: "Invalid Credentials" } });
  await assert.rejects(sender.verify("p1"));
  assert.equal(sender.status("p1").isRefused, true);
  answer = good;
  assert.equal((await sender.verify("p1")).isRefused, false);
});
