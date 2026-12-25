// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { CommentService } from "./comment-service.js";
import { agentCommentRoutes, commentRoutes } from "../routes/comments.js";
import { listCommentAccountCandidates, mergeAccountCandidates, parseCommentProfileUrl } from "./account-candidates.js";

test("parseCommentProfileUrl parses profile links for all 8 networks and ignores posts or share URLs", () => {
  assert.deepEqual(parseCommentProfileUrl("https://www.instagram.com/Acme_IG/"), { network: "instagram", handle: "Acme_IG" });
  assert.equal(parseCommentProfileUrl("https://www.instagram.com/reel/abc123/"), null);
  assert.deepEqual(parseCommentProfileUrl("https://www.tiktok.com/@acme_tt"), { network: "tiktok", handle: "acme_tt" });
  assert.equal(parseCommentProfileUrl("https://www.tiktok.com/@acme_tt/video/123"), null);
  assert.deepEqual(parseCommentProfileUrl("https://www.youtube.com/@AcmeChannel"), { network: "youtube", handle: "AcmeChannel" });
  assert.deepEqual(parseCommentProfileUrl("https://www.facebook.com/AcmePage"), { network: "facebook", handle: "AcmePage" });
  assert.equal(parseCommentProfileUrl("https://www.facebook.com/sharer.php"), null);
  assert.deepEqual(parseCommentProfileUrl("https://www.threads.net/@acme_th"), { network: "threads", handle: "acme_th" });
  assert.deepEqual(parseCommentProfileUrl("https://x.com/acme_x"), { network: "x", handle: "acme_x" });
  assert.equal(parseCommentProfileUrl("https://x.com/acme_x/status/12345"), null);
  assert.deepEqual(parseCommentProfileUrl("https://www.linkedin.com/company/acme-labs/"), { network: "linkedin", handle: "company/acme-labs" });
  assert.deepEqual(parseCommentProfileUrl("https://www.reddit.com/u/acme_bot"), { network: "reddit", handle: "acme_bot" });
  assert.equal(parseCommentProfileUrl("https://www.reddit.com/r/selfhosted"), null);
});

test("mergeAccountCandidates merges API, Social and folder links with case/@ deduplication and trust priority", () => {
  const { accounts } = mergeAccountCandidates({
    senders: {
      youtube: { connected: true, handle: "@AcmeYT", title: "Acme Dev" },
      instagram: { connected: false, handle: "ignored_when_disconnected" },
    },
    socialAccounts: [
      { network: "YouTube", handle: "acmeyt", pluginName: "Social" },
      { network: "Instagram", handle: "@Acme_IG", pluginName: "Social" },
      { network: "Instagram", handle: "@Second_IG", pluginName: "Social" },
    ],
    folderLinks: [
      { url: "https://www.youtube.com/@acmeyt", file: "README.md", count: 2 },
      { url: "https://www.instagram.com/acme_ig/", file: "index.html", count: 1 },
      { url: "https://www.instagram.com/third_ig/", file: "docs/links.md", count: 1 },
      { url: "https://www.reddit.com/u/acme_red", file: "README.md", count: 1 },
    ],
  });

  // YouTube: API verified beats Social and folder duplicate (same handle modulo @ and case).
  assert.deepEqual(accounts.youtube, [{ handle: "AcmeYT", source: "api", verified: true, detail: "Acme Dev" }]);
  // Instagram: Social beats folder for acme_ig; second_ig from Social; third_ig from folder (unverified).
  assert.deepEqual(accounts.instagram, [
    { handle: "Acme_IG", source: "social", verified: false, detail: "Social" },
    { handle: "Second_IG", source: "social", verified: false, detail: "Social" },
    { handle: "third_ig", source: "folder", verified: false, detail: "docs/links.md" },
  ]);
  // Reddit: found in folder, marked unverified.
  assert.deepEqual(accounts.reddit, [{ handle: "acme_red", source: "folder", verified: false, detail: "README.md" }]);
});

test("GET /api/projects/:id/comments/accounts enforces strict project isolation, works without plugins, and handle change still resets consent", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-accounts-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const owners = new Map([["proj-a", "owner-a"], ["proj-b", "owner-b"]]);
  const comments = new CommentService({
    file: path.join(dir, "comments.json"),
    senders: {
      youtube: { status: (id) => (id === "proj-a" ? { connected: true, handle: "alpha_yt", title: "Alpha" } : { connected: false }) },
    },
    deps: { runStatus: () => "active", productName: () => "Alpha" },
  });
  await comments.load();

  const socialByProject = {
    "proj-a": [{ network: "Instagram", handle: "@alpha_ig" }],
    "proj-b": [{ network: "Instagram", handle: "@beta_secret_ig" }, { network: "YouTube", handle: "@beta_yt" }],
  };
  const fakePlugins = {
    list: () => ({ plugins: [{ id: "noyau-social", name: "Social", enabled: true }] }),
    availableTo: () => true,
    granted: () => ["voice:read"],
    entry: () => ({
      manifest: {
        name: "Social",
        server: "server.js",
        contributes: {
          views: [{ id: "social" }],
          voice: { queries: [{ id: "accounts", route: "GET /voice/accounts", params: { project: "string" } }] },
        },
      },
    }),
    invoke: async (_id, _kind, _name, req) => ({ status: 200, body: { accounts: socialByProject[req.query.project] || [] } }),
  };

  const linksByProject = {
    "proj-a": [{ url: "https://www.instagram.com/alpha_folder/", file: "README.md" }],
    "proj-b": [{ url: "https://www.instagram.com/beta_folder/", file: "README.md" }],
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const actor = req.headers["x-actor"];
    if (actor === "owner-a") req.profile = { id: "owner-a", name: "Ana" };
    if (actor === "owner-b") req.profile = { id: "owner-b", name: "Ben" };
    next();
  });
  app.use("/api", commentRoutes({
    comments,
    readProject: (req) => {
      if (owners.get(req.params.id) !== req.profile?.id) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
      return req.params.id;
    },
    ownerProject: (req) => {
      if (owners.get(req.params.id) !== req.profile?.id) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
      return req.params.id;
    },
    listAccounts: (projectId, req, senders) => listCommentAccountCandidates({
      projectId,
      profileId: req.profile.id,
      senders,
      plugins: fakePlugins,
      findLinks: (id) => ({ links: linksByProject[id] || [] }),
    }),
  }));
  app.use("/api/agent/comments", agentCommentRoutes({ comments, callerProject: () => ({ projectId: "proj-a", agentId: "s1" }) }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (actor, method, pathname, body) => {
    const res = await fetch(`${url}${pathname}`, {
      method,
      headers: { "content-type": "application/json", "x-actor": actor },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  // Owner A sees ONLY proj-a candidates (never proj-b's).
  const aRes = await call("owner-a", "GET", "/api/projects/proj-a/comments/accounts");
  assert.equal(aRes.status, 200);
  assert.equal(aRes.body.socialView, "plugin:noyau-social/social");
  assert.deepEqual(aRes.body.accounts.instagram.map((x) => `${x.handle}:${x.source}`), ["alpha_ig:social", "alpha_folder:folder"]);
  assert.deepEqual(aRes.body.accounts.youtube.map((x) => `${x.handle}:${x.source}`), ["alpha_yt:api"]);

  // Owner A cannot read proj-b's candidates (403).
  assert.equal((await call("owner-a", "GET", "/api/projects/proj-b/comments/accounts")).status, 403);

  // Without any plugin installed, listCommentAccountCandidates still works cleanly.
  const noPlugin = await listCommentAccountCandidates({
    projectId: "proj-a",
    profileId: "owner-a",
    senders: { youtube: { connected: true, handle: "alpha_yt" } },
    plugins: null,
    findLinks: () => ({ links: [{ url: "https://www.instagram.com/alpha_folder/", file: "README.md" }] }),
  });
  assert.equal(noPlugin.socialView, null);
  assert.deepEqual(noPlugin.accounts.instagram.map((x) => x.handle), ["alpha_folder"]);

  // Choosing another account from the list STILL requires fresh risk/consent confirmation!
  assert.equal((await call("owner-a", "PUT", "/api/projects/proj-a/comments/networks/instagram", { isOn: true, handle: "alpha_ig", mode: "browserAuto", confirmRisk: true })).status, 200);
  const changedWithoutConfirm = await call("owner-a", "PUT", "/api/projects/proj-a/comments/networks/instagram", { isOn: true, handle: "alpha_folder", mode: "browserAuto" });
  assert.deepEqual([changedWithoutConfirm.status, changedWithoutConfirm.body.code], [400, "riskNotConfirmed"]);

  assert.equal((await call("owner-a", "PUT", "/api/projects/proj-a/comments/networks/youtube", { isOn: true, handle: "alpha_yt", mode: "auto", confirmConsent: true })).status, 200);
  const ytChanged = await call("owner-a", "PUT", "/api/projects/proj-a/comments/networks/youtube", { isOn: true, handle: "other_yt", mode: "auto" });
  assert.deepEqual([ytChanged.status, ytChanged.body.code], [400, "consentNotConfirmed"]);
});
