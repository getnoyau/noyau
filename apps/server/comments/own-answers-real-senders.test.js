// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end adversarial HTTP route tests using REAL YouTubeCommentSender and REAL SocialReplySender with fake fetch.
// Covers all 9 own-answer findings: YouTube nested/stranger reply, omitted API text/author, Facebook ID-only ownership,
// server postKey + permalink enforcing 2/person/post across varied URLs, TikTok real ownership (no echoed accountId),
// Zernio /v2/comments paths + Idempotency-Key, full untruncated >1500 char triage, handle-change consent clearing, and incoming list.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { CommentService } from "./comment-service.js";
import { YouTubeCommentSender } from "./youtube-sender.js";
import { SocialReplySender } from "./social-reply-senders.js";
import { agentCommentRoutes, commentRoutes } from "../routes/comments.js";

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function startRealSendersHarness(t, fetchHandlers) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-real-senders-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const posted = [];
  const makeFetch = (network) => async (url, options = {}) => {
    const method = options.method || "GET";
    const headers = options.headers || {};
    const body = options.body ? JSON.parse(options.body) : null;
    if (method === "POST") posted.push({ network, url, headers, body });
    return fetchHandlers[network](url, { method, headers, body });
  };

  const senders = {
    youtube: new YouTubeCommentSender({ dir, apiOrigin: "https://yt.fake", fetchImpl: makeFetch("youtube") }),
    instagram: new SocialReplySender({ network: "instagram", dir, apiOrigin: "https://ig.fake", fetchImpl: makeFetch("instagram") }),
    facebook: new SocialReplySender({ network: "facebook", dir, apiOrigin: "https://fb.fake", fetchImpl: makeFetch("facebook") }),
    threads: new SocialReplySender({ network: "threads", dir, apiOrigin: "https://th.fake", fetchImpl: makeFetch("threads") }),
    tiktok: new SocialReplySender({ network: "tiktok", dir, apiOrigin: "https://zk.fake", fetchImpl: makeFetch("tiktok") }),
  };
  await Promise.all(Object.values(senders).map((s) => s.load()));

  const comments = new CommentService({
    file: path.join(dir, "comments.json"),
    senders,
    ownAnswerChecker: async () => ({ action: "auto", verdict: "yes", code: null, reason: "Grounded in project docs." }),
    deps: { runStatus: () => "active", productName: () => "Acme" },
  });
  await comments.load();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const as = req.headers["x-as"];
    req.profile = { id: "owner", name: "Ana" };
    if (as === "agent") req.agentSessionId = "s1";
    next();
  });
  app.use("/api/agent/comments", agentCommentRoutes({ comments, callerProject: () => ({ projectId: "p1", agentId: "s1", name: "Comments" }) }));
  app.use("/api", commentRoutes({ comments, readProject: (r) => r.params.id, ownerProject: (r) => r.params.id }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const call = async (as, method, pathname, body) => {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: { "content-type": "application/json", "x-as": as },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { call, posted };
}

test("real senders HTTP tests: YouTube nested/stranger, omitted text/author, FB ID-only, IG postKey 2-limit, TikTok ownership & Zernio paths, >1500 triage, handle consent, incoming list", async (t) => {
  const { call, posted } = await startRealSendersHarness(t, {
    youtube: (url, { method }) => {
      if (url.includes("/channels")) return jsonRes(200, { items: [{ id: "UC_MINE", snippet: { title: "Acme", customUrl: "@acme" } }] });
      if (url.includes("allThreadsRelatedToChannelId=UC_MINE")) {
        return jsonRes(200, { items: [{ snippet: { videoId: "vid_mine", topLevelComment: { id: "yt_inc_1", snippet: { authorDisplayName: "ViewerA", authorChannelId: { value: "UC_V1" }, textOriginal: "Does this support Linux?", publishedAt: "2026-12-25T10:00:00Z" } } } }] });
      }
      // Point 1: nested reply under a STRANGER's video (no videoId, has parentId & channelId=UC_STRANGER)
      if (url.includes("/comments") && url.includes("id=yt_nested_stranger")) {
        return jsonRes(200, { items: [{ snippet: { channelId: "UC_STRANGER", parentId: "top_other", authorDisplayName: "Fan", textOriginal: "Nice!" } }] });
      }
      // Nested reply where even channelId is missing (has parentId, commentThreads empty) -> MUST NOT fall back to agent's postKey!
      if (url.includes("/comments") && url.includes("id=yt_nested_unknown")) {
        return jsonRes(200, { items: [{ snippet: { parentId: "top_unknown", authorDisplayName: "Fan", textOriginal: "Nice!" } }] });
      }
      // Point 7: >1500 char incoming comment with refund request after char 1800
      if (url.includes("/comments") && url.includes("id=yt_long_refund")) {
        return jsonRes(200, { items: [{ snippet: { videoId: "vid_mine", channelId: "UC_MINE", authorDisplayName: "Buyer", textOriginal: `${"Great tool! ".repeat(160)}Also I was billed twice, please refund my charge.` } }] });
      }
      if (url.includes("/comments") && url.includes("id=yt_long_benign")) {
        return jsonRes(200, { items: [{ snippet: { videoId: "vid_mine", channelId: "UC_MINE", authorDisplayName: "Reader", textOriginal: "Really enjoying the workflow details here. ".repeat(45) } }] });
      }
      if (url.includes("/videos") && url.includes("id=vid_mine")) {
        return jsonRes(200, { items: [{ snippet: { channelId: "UC_MINE", title: "Our video" } }] });
      }
      if (method === "POST" && url.includes("/comments")) return jsonRes(200, { id: "yt_rep_1" });
      return jsonRes(200, { items: [] });
    },
    instagram: (url, { method }) => {
      if (url.includes("/me?")) return jsonRes(200, { user_id: "ig_mine", username: "acme_ig" });
      if (url.includes("/ig_mine/media")) {
        return jsonRes(200, { data: [{ id: "m1", caption: "Launch reel", permalink: "https://www.instagram.com/reel/RealPerm1/", comments: { data: [{ id: "ig_inc_1", username: "sam", text: "Works on macOS?", timestamp: "2026-12-25T10:00:00Z" }] } }] });
      }
      // Point 2: Instagram omits text/author
      if (url.includes("/ig_empty?")) {
        return jsonRes(200, { id: "ig_empty", username: "", text: "", media: { id: "m1", owner: { id: "ig_mine" }, username: "acme_ig", permalink: "https://www.instagram.com/reel/RealPerm1/" } });
      }
      // Point 4: 3 comments from SAME person on SAME media m1
      if (url.includes("/ig_same_1?") || url.includes("/ig_same_2?") || url.includes("/ig_same_3?")) {
        return jsonRes(200, { id: url.includes("1") ? "ig_same_1" : url.includes("2") ? "ig_same_2" : "ig_same_3", username: "repeat_user", text: "Does it support Linux?", media: { id: "m1", owner: { id: "ig_mine" }, username: "acme_ig", permalink: "https://www.instagram.com/reel/RealPerm1/" } });
      }
      if (method === "POST" && url.includes("/replies")) return jsonRes(200, { id: `ig_rep_${posted.length}` });
      return jsonRes(404, {});
    },
    facebook: (url, { method }) => {
      if (url.includes("/me")) return jsonRes(200, { id: "fb1", name: "Acme", username: "acmepage" });
      // Point 3: Stranger Facebook Page fb2 with SAME display name "Acme"!
      if (url.includes("/fb_same_name?")) {
        return jsonRes(200, { id: "fb_same_name", message: "Nice post!", from: { id: "u1", name: "Viewer" }, object: { id: "obj_stranger", from: { id: "fb2", name: "Acme" }, permalink_url: "https://www.facebook.com/stranger/posts/1" } });
      }
      if (method === "POST") return jsonRes(200, { id: "fb_rep_bad" });
      return jsonRes(404, {});
    },
    threads: (url) => {
      if (url.includes("/v1.0/me")) return jsonRes(200, { id: "th1", username: "acme_th" });
      return jsonRes(404, {});
    },
    tiktok: (url, { method }) => {
      if (url.includes("/v2/profiles")) return jsonRes(200, { data: [{ id: "zk1", platform: "tiktok", username: "acme_tt" }] });
      // Point 5: Zernio echoes accountId: "zk1" on a stranger's video (not in /v2/posts)!
      if (url.includes("/v2/comments/tt_stranger")) {
        return jsonRes(200, { data: { id: "tt_stranger", accountId: "zk1", accountHandle: "acme_tt", postId: "vid_stranger_99", authorUsername: "fan", text: "Cool!" } });
      }
      // Point 6: Real own video present in /v2/posts
      if (url.includes("/v2/comments/tt_own_1")) {
        return jsonRes(200, { data: { id: "tt_own_1", accountId: "zk1", postId: "vid_own_42", postUrl: "https://www.tiktok.com/@acme_tt/video/42", authorUsername: "fan2", text: "Does it run on Linux?" } });
      }
      if (url.includes("/v2/posts?accountId=zk1")) {
        return jsonRes(200, { data: [{ id: "vid_own_42", url: "https://www.tiktok.com/@acme_tt/video/42", caption: "Our TikTok" }] });
      }
      if (url.includes("/v2/comments?accountId=zk1&postId=vid_own_42")) {
        return jsonRes(200, { data: [{ id: "tt_inc_1", postId: "vid_own_42", authorUsername: "tt_fan", text: "Open source?" }] });
      }
      if (method === "POST" && url.includes("/v2/comments/tt_own_1/replies")) return jsonRes(200, { data: { id: "tt_rep_1" } });
      return jsonRes(404, {});
    },
  });

  const P = "/api/projects/p1/comments";
  // Connect all senders
  for (const [net, creds] of [
    ["youtube", { accessToken: "ya29.fake-yt" }],
    ["instagram", { accessToken: "ig-tok" }],
    ["facebook", { accessToken: "fb-tok" }],
    ["threads", { accessToken: "th-tok" }],
    ["tiktok", { accessToken: "zk-tok", handle: "acme_tt" }],
  ]) {
    assert.equal((await call("owner", "PUT", `${P}/senders/${net}`, creds)).status, 200);
  }

  // Point 8: confirmConsent (others' posts) does NOT satisfy confirmOwnConsent; changing handle while off clears ALL consents (own, auto, browser, browserAuto)!
  const wrongConsent = await call("owner", "PUT", `${P}/networks/youtube`, { isOn: false, ownAnswersOn: true, handle: "acme", ownMode: "auto", confirmConsent: true });
  assert.deepEqual([wrongConsent.status, wrongConsent.body.code], [400, "consentNotConfirmed"]);
  assert.equal((await call("owner", "PUT", `${P}/networks/youtube`, { isOn: false, ownAnswersOn: true, handle: "acme", ownMode: "auto", confirmOwnConsent: true })).status, 200);
  // Turn off -> change handle -> turn back on WITHOUT confirmOwnConsent -> MUST require new consent!
  assert.equal((await call("owner", "PUT", `${P}/networks/youtube`, { ownAnswersOn: false })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/youtube`, { handle: "other_yt" })).status, 200);
  const staleConsent = await call("owner", "PUT", `${P}/networks/youtube`, { ownAnswersOn: true, ownMode: "auto" });
  assert.deepEqual([staleConsent.status, staleConsent.body.code], [400, "consentNotConfirmed"]);
  // Point 8 (others' posts): turn off -> change handle -> turn back on WITHOUT new consent/risk -> MUST be refused for auto, browser, AND browserAuto!
  assert.equal((await call("owner", "PUT", `${P}/networks/youtube`, { isOn: true, handle: "acme", mode: "auto", confirmConsent: true })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/youtube`, { isOn: false })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/youtube`, { handle: "other_yt_auto" })).status, 200);
  const staleAuto = await call("owner", "PUT", `${P}/networks/youtube`, { isOn: true });
  assert.deepEqual([staleAuto.status, staleAuto.body.code], [400, "consentNotConfirmed"]);

  assert.equal((await call("owner", "PUT", `${P}/networks/instagram`, { isOn: true, handle: "acme_ig", mode: "browser", confirmRisk: true })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/instagram`, { isOn: false })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/instagram`, { handle: "other_ig_br" })).status, 200);
  const staleBrowser = await call("owner", "PUT", `${P}/networks/instagram`, { isOn: true });
  assert.deepEqual([staleBrowser.status, staleBrowser.body.code], [400, "riskNotConfirmed"]);

  assert.equal((await call("owner", "PUT", `${P}/networks/tiktok`, { isOn: true, handle: "acme_tt", mode: "browserAuto", confirmRisk: true })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/tiktok`, { isOn: false })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/tiktok`, { handle: "other_tt_ba" })).status, 200);
  const staleBrowserAuto = await call("owner", "PUT", `${P}/networks/tiktok`, { isOn: true });
  assert.deepEqual([staleBrowserAuto.status, staleBrowserAuto.body.code], [400, "riskNotConfirmed"]);

  // Restore @acme with fresh confirmOwnConsent + enable IG, FB, TikTok (mode reset to copy so others' posts stay off)
  assert.equal((await call("owner", "PUT", `${P}/networks/youtube`, { isOn: false, mode: "copy", ownAnswersOn: true, handle: "acme", ownMode: "auto", confirmOwnConsent: true })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/instagram`, { isOn: false, mode: "copy", ownAnswersOn: true, handle: "acme_ig", ownMode: "auto", confirmOwnConsent: true })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/facebook`, { isOn: false, mode: "copy", ownAnswersOn: true, handle: "acmepage", ownMode: "auto", confirmOwnConsent: true })).status, 200);
  assert.equal((await call("owner", "PUT", `${P}/networks/tiktok`, { isOn: false, mode: "copy", ownAnswersOn: true, handle: "acme_tt", ownMode: "auto", confirmOwnConsent: true })).status, 200);

  // Point 9: Server-side incoming list returns authoritative API parentCommentIds across YouTube, Instagram and TikTok!
  const inc = await call("agent", "GET", "/api/agent/comments/incoming");
  assert.equal(inc.status, 200);
  assert.ok(inc.body.items.some((i) => i.network === "youtube" && i.parentCommentId === "yt_inc_1"));
  assert.ok(inc.body.items.some((i) => i.network === "instagram" && i.parentCommentId === "ig_inc_1"));
  assert.ok(inc.body.items.some((i) => i.network === "tiktok" && i.parentCommentId === "tt_inc_1"));

  await call("agent", "POST", "/api/agent/comments/rounds");

  // Point 1: YouTube nested reply under stranger's video (agent lies with our video URL!) -> REFUSED notOwnPost, 0 sent!
  const ytStr = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "youtube", url: "https://www.youtube.com/watch?v=vid_mine", parentCommentId: "yt_nested_stranger",
    author: "Fan", title: "Our video", incomingText: "Nice!", text: "Thanks for watching our video walkthrough!",
  });
  assert.deepEqual([ytStr.status, ytStr.body.status, ytStr.body.code], [200, "refused", "notOwnPost"]);

  // Point 1b: YouTube nested reply without channelId -> NEVER falls back to agent's postKey, waits for a person!
  const ytUnk = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "youtube", url: "https://www.youtube.com/watch?v=vid_mine", parentCommentId: "yt_nested_unknown",
    author: "Fan", title: "Our video", incomingText: "Nice!", text: "Thanks for watching our video walkthrough!",
  });
  assert.deepEqual([ytUnk.status, ytUnk.body.status, ytUnk.body.needsPerson, ytUnk.body.escalationCode], [200, "ready", true, "nestedComment"]);

  // Point 2: Empty text/author from Instagram API -> NEVER keeps agent's copy, waits for a person!
  const igEmpty = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "instagram", url: "https://www.instagram.com/reel/Fake1/", parentCommentId: "ig_empty",
    author: "nice_fan", title: "Reel", incomingText: "Nice video!", text: "Thank you for watching our reel!",
  });
  assert.deepEqual([igEmpty.status, igEmpty.body.status, igEmpty.body.needsPerson, igEmpty.body.escalationCode], [200, "ready", true, "parentUnreadable"]);

  // Point 3: Facebook stranger Page fb2 with SAME display name "Acme" -> REFUSED notOwnPost!
  const fbSame = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "facebook", url: "https://www.facebook.com/acmepage/posts/100", parentCommentId: "fb_same_name",
    author: "Viewer", title: "Post", incomingText: "Nice post!", text: "Thanks for following our Facebook page!",
  });
  assert.deepEqual([fbSame.status, fbSame.body.status, fbSame.body.code], [200, "refused", "notOwnPost"]);

  // Point 4: Same commenter on Instagram media m1 with DIFFERENT URLs -> server postKey m1 enforces max 2 AND stores real permalink!
  const ig1 = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "instagram", url: "https://www.instagram.com/reel/FakeUrlA/", parentCommentId: "ig_same_1",
    author: "repeat_user", title: "Reel", incomingText: "Does it support Linux?", text: "Yes, Linux is fully supported out of the box.",
  });
  const ig2 = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "instagram", url: "https://www.instagram.com/reel/FakeUrlB/", parentCommentId: "ig_same_2",
    author: "repeat_user", title: "Reel", incomingText: "Does it support Linux?", text: "Yes, Linux builds are available directly.",
  });
  const ig3 = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "instagram", url: "https://www.instagram.com/reel/FakeUrlC/", parentCommentId: "ig_same_3",
    author: "repeat_user", title: "Reel", incomingText: "Does it support Linux?", text: "Yes, Linux runs smoothly on Node 22.",
  });
  assert.deepEqual([ig1.body.status, ig1.body.postKey, ig1.body.url], ["sent", "m1", "https://www.instagram.com/reel/RealPerm1/"]);
  assert.equal(ig2.body.status, "sent");
  assert.deepEqual([ig3.body.status, ig3.body.code], ["refused", "maxRepliesToPerson"]);

  // Point 5: TikTok echoed accountId on stranger video (not in /v2/posts) -> REFUSED notOwnPost!
  const ttStr = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "tiktok", url: "https://www.tiktok.com/@acme_tt/video/99", parentCommentId: "tt_stranger",
    author: "fan", title: "Video", incomingText: "Cool!", text: "Thanks for checking out our video!",
  });
  assert.deepEqual([ttStr.status, ttStr.body.status, ttStr.body.code], [200, "refused", "notOwnPost"]);

  // Point 6: TikTok real own video -> sent via POST /v2/comments/tt_own_1/replies with Idempotency-Key and { text }!
  const ttOwn = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "tiktok", url: "https://www.tiktok.com/@acme_tt/video/999", parentCommentId: "tt_own_1",
    author: "fan2", title: "Our TikTok", incomingText: "Does it run on Linux?", text: "Yes, it runs natively on Linux with Node 22.",
  });
  assert.deepEqual([ttOwn.body.status, ttOwn.body.postKey], ["sent", "vid_own_42"]);
  const ttPost = posted.find((p) => p.network === "tiktok");
  assert.ok(ttPost.url.endsWith("/v2/comments/tt_own_1/replies"), ttPost.url);
  assert.ok(ttPost.headers["idempotency-key"], "Idempotency-Key header required by Zernio");
  assert.deepEqual(ttPost.body, { text: "Yes, it runs natively on Linux with Node 22." });

  // Point 7: >1500 char comment with refund request after char 1800 -> caught on FULL text; benign >1500 -> incomingTooLong!
  const longRef = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "youtube", url: "https://www.youtube.com/watch?v=vid_mine", parentCommentId: "yt_long_refund",
    author: "Buyer", title: "Our video", incomingText: "Great tool!", text: "Glad you liked it, thanks for watching!",
  });
  assert.deepEqual([longRef.body.status, longRef.body.needsPerson, longRef.body.escalationCode], ["ready", true, "refund"]);
  const longOk = await call("agent", "POST", "/api/agent/comments/own-answers", {
    network: "youtube", url: "https://www.youtube.com/watch?v=vid_mine", parentCommentId: "yt_long_benign",
    author: "Reader", title: "Our video", incomingText: "Nice!", text: "Thanks for sharing your thoughts on our workflow!",
  });
  assert.deepEqual([longOk.body.status, longOk.body.needsPerson, longOk.body.escalationCode], ["ready", true, "incomingTooLong"]);
});
