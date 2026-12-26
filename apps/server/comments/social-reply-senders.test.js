// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SocialReplySender } from "./social-reply-senders.js";

const SECRET = "super-secret-social-token-98765";
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function setupSender(t, network, handler) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `noyau-${network}-reply-`));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [];
  const sender = new SocialReplySender({
    network,
    dir,
    apiOrigin: "https://fake.local",
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, method: options.method || "GET", body: options.body || "" });
      return handler(url, options, calls);
    },
  });
  await sender.load();
  return { sender, dir, calls };
}

test("Instagram, Facebook, Threads and TikTok (Zernio) reply senders seal secrets, verify handle, track notTriedOnRealService and guard disconnect", async (t) => {
  // 1. Instagram
  const ig = await setupSender(t, "instagram", (url) => {
    if (url.includes("/me")) return jsonRes(200, { user_id: "ig1", username: "acme_ig" });
    if (url.includes("/replies")) return jsonRes(200, { id: "ig_reply_1" });
    return jsonRes(404, {});
  });
  assert.equal(ig.sender.status("p1").notTriedOnRealService, false);
  await ig.sender.connect("p1", { accessToken: SECRET });
  const raw = await fs.readFile(path.join(ig.dir, "instagram-senders.json"), "utf8");
  assert.equal(raw.includes(SECRET), false, "plaintext secret never stored on disk");
  const badHandle = await ig.sender.reply({ projectId: "p1", expectedHandle: "other_ig", parentCommentId: "c1", text: "Hello!" });
  assert.deepEqual([badHandle.status, badHandle.code], ["failed", "handleMismatch"]);
  const igOk = await ig.sender.reply({ projectId: "p1", expectedHandle: "@acme_ig", parentCommentId: "c1", text: "Yes, Linux and macOS are supported!" });
  assert.deepEqual([igOk.status, igOk.commentId], ["sent", "ig_reply_1"]);

  // 2. Facebook (notTriedOnRealService starts true -> becomes false after first send)
  const fb = await setupSender(t, "facebook", (url) => {
    if (url.includes("/me")) return jsonRes(200, { id: "fb1", name: "Acme Page", username: "acmepage" });
    if (url.includes("/comments")) return jsonRes(200, { id: "fb_reply_1" });
    return jsonRes(404, {});
  });
  assert.equal(fb.sender.status("p1").notTriedOnRealService, true);
  await fb.sender.connect("p1", { accessToken: SECRET });
  assert.equal(fb.sender.status("p1").notTriedOnRealService, true);
  const fbOk = await fb.sender.reply({ projectId: "p1", expectedHandle: "acmepage", parentCommentId: "c2", text: "Thanks for asking!" });
  assert.deepEqual([fbOk.status, fbOk.commentId], ["sent", "fb_reply_1"]);
  assert.equal(fb.sender.status("p1").notTriedOnRealService, false);

  // 3. Threads (2-step container + publish)
  const th = await setupSender(t, "threads", (url) => {
    if (url.includes("/v1.0/me")) return jsonRes(200, { id: "th1", username: "acme_threads" });
    if (url.includes("/threads_publish")) return jsonRes(200, { id: "th_reply_1" });
    if (url.includes("/threads")) return jsonRes(200, { id: "container_1" });
    return jsonRes(404, {});
  });
  assert.equal(th.sender.status("p1").notTriedOnRealService, true);
  await th.sender.connect("p1", { accessToken: SECRET });
  const thOk = await th.sender.reply({ projectId: "p1", expectedHandle: "@acme_threads", parentCommentId: "c3", text: "It runs on Node 22!" });
  assert.deepEqual([thOk.status, thOk.commentId], ["sent", "th_reply_1"]);
  assert.equal(th.sender.status("p1").notTriedOnRealService, false);

  // 4. TikTok via Zernio + error secret redaction
  let failSpam = false;
  const tt = await setupSender(t, "tiktok", (url) => {
    if (url.includes("/v2/profiles")) return jsonRes(200, { data: [{ id: "zk1", platform: "tiktok", username: "acme_tt" }] });
    if (failSpam) return jsonRes(403, { error: `Spam blocked with ${SECRET}` });
    return jsonRes(200, { data: { id: "tt_reply_1" } });
  });
  assert.equal(tt.sender.status("p1").notTriedOnRealService, true);
  await tt.sender.connect("p1", { accessToken: SECRET, handle: "acme_tt" });
  const ttOk = await tt.sender.reply({ projectId: "p1", expectedHandle: "@acme_tt", parentCommentId: "c4", text: "Yes, open source under MIT!" });
  assert.deepEqual([ttOk.status, ttOk.commentId], ["sent", "tt_reply_1"]);
  assert.equal(tt.sender.status("p1").notTriedOnRealService, false);

  failSpam = true;
  const ttSpam = await tt.sender.reply({ projectId: "p1", expectedHandle: "@acme_tt", parentCommentId: "c5", text: "Another reply" });
  assert.deepEqual([ttSpam.status, ttSpam.code], ["refused", "siteRefused"]);
  assert.equal(ttSpam.detail.includes(SECRET), false, "secret redacted from refusal detail");
});

test("readParentComment verifies post ownership and reads real comment text/author for Instagram, Facebook, Threads and TikTok", async (t) => {
  const ig = await setupSender(t, "instagram", (url) => {
    if (url.includes("/me")) return jsonRes(200, { user_id: "ig1", username: "acme_ig" });
    if (url.includes("/c_own?")) return jsonRes(200, { id: "c_own", username: "buyer1", text: "Refund please", media: { id: "m1", owner: { id: "ig1" }, username: "acme_ig" } });
    if (url.includes("/c_other?")) return jsonRes(200, { id: "c_other", username: "fan", text: "Cool", media: { id: "m2", owner: { id: "ig_other" }, username: "stranger_ig" } });
    return jsonRes(404, {});
  });
  await ig.sender.connect("p1", { accessToken: SECRET });
  const igOwn = await ig.sender.readParentComment({ projectId: "p1", expectedHandle: "acme_ig", parentCommentId: "c_own" });
  assert.deepEqual([igOwn.ok, igOwn.owned, igOwn.author, igOwn.text], [true, true, "buyer1", "Refund please"]);
  const igOther = await ig.sender.readParentComment({ projectId: "p1", expectedHandle: "acme_ig", parentCommentId: "c_other" });
  assert.deepEqual([igOther.ok, igOther.owned, igOther.code], [false, false, "notOwnPost"]);

  const fb = await setupSender(t, "facebook", (url) => {
    if (url.includes("/me")) return jsonRes(200, { id: "fb1", name: "Acme Page", username: "acmepage" });
    if (url.includes("/c_fb?")) return jsonRes(200, { id: "c_fb", message: "Real question", from: { id: "u1", name: "Sam" }, object: { id: "p1", from: { id: "fb1", name: "Acme Page" } } });
    return jsonRes(404, {});
  });
  await fb.sender.connect("p1", { accessToken: SECRET });
  const fbOwn = await fb.sender.readParentComment({ projectId: "p1", expectedHandle: "acmepage", parentCommentId: "c_fb" });
  assert.deepEqual([fbOwn.ok, fbOwn.owned, fbOwn.author, fbOwn.text], [true, true, "Sam", "Real question"]);

  const th = await setupSender(t, "threads", (url) => {
    if (url.includes("/v1.0/me")) return jsonRes(200, { id: "th1", username: "acme_threads" });
    if (url.includes("/c_th?")) return jsonRes(200, { id: "c_th", username: "dev1", text: "Works on Linux?", root_post: { id: "r1", owner: { id: "th1" }, username: "acme_threads" } });
    return jsonRes(404, {});
  });
  await th.sender.connect("p1", { accessToken: SECRET });
  const thOwn = await th.sender.readParentComment({ projectId: "p1", expectedHandle: "acme_threads", parentCommentId: "c_th" });
  assert.deepEqual([thOwn.ok, thOwn.owned, thOwn.author, thOwn.text], [true, true, "dev1", "Works on Linux?"]);

  const tt = await setupSender(t, "tiktok", (url) => {
    if (url.includes("/v2/profiles")) return jsonRes(200, { data: [{ id: "zk1", platform: "tiktok", username: "acme_tt" }] });
    if (url.includes("/v2/comments/c_tt")) return jsonRes(200, { data: { id: "c_tt", postId: "post_tt_1", postOwnerUsername: "acme_tt", authorUsername: "user9", text: "Open source?" } });
    return jsonRes(404, {});
  });
  await tt.sender.connect("p1", { accessToken: SECRET, handle: "acme_tt" });
  const ttOwn = await tt.sender.readParentComment({ projectId: "p1", expectedHandle: "acme_tt", parentCommentId: "c_tt" });
  assert.deepEqual([ttOwn.ok, ttOwn.owned, ttOwn.postKey, ttOwn.author, ttOwn.text], [true, true, "post_tt_1", "user9", "Open source?"]);
});

test("a check keeps a disconnect made meanwhile, and tells a permission taken back from a service that is down", async (t) => {
  for (const network of ["instagram", "facebook", "threads", "tiktok"]) {
    const good = () => jsonRes(200, network === "tiktok" ? { data: [{ id: "a1", platform: "tiktok", username: "acme" }] } : { id: "a1", user_id: "a1", username: "acme" });
    let answer = good;
    const { sender } = await setupSender(t, network, () => answer());
    await sender.connect("p1", { accessToken: SECRET });
    const { version } = sender.records.p1;
    await sender.verify("p1");
    assert.equal(sender.records.p1.version, version, network);
    answer = () => { throw new Error("offline"); };
    await assert.rejects(sender.verify("p1"));
    assert.equal(sender.status("p1").isRefused, false, network);
    answer = () => jsonRes(network === "tiktok" ? 401 : 400, { error: { code: 190, message: "Token expired" } });
    await assert.rejects(sender.verify("p1"));
    assert.equal(sender.status("p1").isRefused, true, network);
    answer = async () => { await sender.disconnect("p1"); return good(); };
    await assert.rejects(sender.verify("p1"), { code: "connectionChanged" });
    assert.equal(sender.status("p1").connected, false, network);
  }
});
