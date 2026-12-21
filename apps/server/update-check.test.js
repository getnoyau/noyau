// SPDX-License-Identifier: AGPL-3.0-only
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { compareSemver, fetchLatestRelease, pickRelease, UpdateChecker, updateRepo } from "./update-check.js";
import { updateRoutes } from "./update-routes.js";

const created = [];
const tmp = async () => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-update-check-")); created.push(dir); return dir; };
after(() => Promise.all(created.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const COMMIT = "a".repeat(40);
const TAG_OBJECT = "b".repeat(40);
const releases = [
  { tag_name: "v1.3.0-beta.1", prerelease: true, draft: false, body: "bêta", html_url: "https://github.com/acme/noyau/releases/tag/v1.3.0-beta.1" },
  { tag_name: "v1.4.0", prerelease: false, draft: true, body: "brouillon" },
  { tag_name: "v1.2.0", prerelease: false, draft: false, name: "Noyau 1.2", body: "## Nouveautés\n- tout", html_url: "https://github.com/acme/noyau/releases/tag/v1.2.0", published_at: "2026-11-01T00:00:00Z" },
];
/** Simulated GitHub API: records each request to verify what leaves the instance. */
function fakeGitHub({ status = 200 } = {}) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, headers: options.headers });
    if (status !== 200) return new Response("{}", { status });
    const route = url.replace("https://api.github.com/repos/acme/noyau", "");
    if (route === "/releases/latest") return Response.json(releases[2]);
    if (route.startsWith("/releases?")) return Response.json(releases);
    if (route.startsWith("/git/ref/tags/")) return Response.json({ object: { type: "tag", sha: TAG_OBJECT } });
    if (route === `/git/tags/${TAG_OBJECT}`) return Response.json({ object: { type: "commit", sha: COMMIT } });
    return new Response("{}", { status: 404 });
  };
  return { fetchImpl, requests };
}

test("compareSemver: prerelease before the final version, numeric order", () => {
  assert.equal(compareSemver("1.10.0", "1.9.9"), 1);
  assert.equal(compareSemver("1.2.0-beta.2", "1.2.0"), -1);
  assert.equal(compareSemver("1.2.0-beta.10", "1.2.0-beta.2"), 1);
  assert.equal(compareSemver("v1.2.0", "1.2.0"), 0);
});

test("pickRelease: ignores drafts and prereleases, except prereleases on the beta channel", () => {
  assert.equal(pickRelease(releases).version, "1.2.0");
  assert.equal(pickRelease(releases, { channel: "beta" }).version, "1.3.0-beta.1");
  assert.equal(pickRelease([{ tag_name: "nightly" }]), null);
});

test("fetchLatestRelease: releases/latest, annotated tag commit, generic headers only", async () => {
  const { fetchImpl, requests } = fakeGitHub();
  const latest = await fetchLatestRelease({ repo: "acme/noyau", fetchImpl });
  assert.equal(latest.version, "1.2.0");
  assert.equal(latest.commit, COMMIT);
  assert.equal(requests[0].url, "https://api.github.com/repos/acme/noyau/releases/latest");
  for (const { url, headers } of requests) {
    assert.deepEqual(Object.keys(headers).sort(), ["accept", "user-agent", "x-github-api-version"]);
    assert.equal(headers["user-agent"], "noyau-update-check");
    assert.ok(!url.includes("?v=") && !url.includes("version="), "aucune donnée de l'instance dans l'URL");
  }
});

test("updateRepo: NOYAU_UPDATE_REPO, default otherwise", () => {
  assert.equal(updateRepo({ NOYAU_UPDATE_REPO: "https://github.com/acme/noyau.git" }), "acme/noyau");
  assert.equal(updateRepo({ NOYAU_UPDATE_REPO: "../../etc" }), "getnoyau/noyau");
});

test("UpdateChecker: 6 h cache, network error kept, can be disabled by setting or NOYAU_UPDATE_CHECK=0", async () => {
  const dir = await tmp();
  let now = Date.UTC(2026, 10, 1);
  const github = fakeGitHub();
  const checker = new UpdateChecker({ file: path.join(dir, "check.json"), currentVersion: "1.1.0", env: { NOYAU_UPDATE_REPO: "acme/noyau" }, fetchImpl: github.fetchImpl, now: () => now });
  const first = await checker.check();
  assert.equal(first.available, true);
  assert.equal(first.latest.notes, "## Nouveautés\n- tout");
  const count = github.requests.length;
  now += 60 * 60 * 1000;
  await checker.check();
  assert.equal(github.requests.length, count, "pas de nouvelle requête avant 6 h");
  await checker.setSettings({ enabled: false });
  assert.equal((await checker.check({ force: true })).latest, null);
  assert.equal(github.requests.length, count);
  const locked = new UpdateChecker({ file: path.join(dir, "other.json"), currentVersion: "1.1.0", env: { NOYAU_UPDATE_CHECK: "0" }, fetchImpl: github.fetchImpl });
  assert.equal(locked.settings().enabled, false);
  assert.equal(locked.settings().lockedByEnv, true);
  const down = new UpdateChecker({ file: path.join(dir, "down.json"), currentVersion: "1.1.0", env: { NOYAU_UPDATE_REPO: "acme/noyau" }, fetchImpl: fakeGitHub({ status: 403 }).fetchImpl });
  assert.match((await down.check()).error, /403/);
});

test("UpdateChecker: GitHub's rate limit keeps the last release, shows no error and waits for the reset", async (t) => {
  const dir = await tmp();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let clock = Date.parse("2026-12-10T18:00:00Z");
  let limited = false;
  const github = fakeGitHub();
  let calls = 0;
  const fetchImpl = async (url, options) => (calls += 1, limited)
    ? new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(clock / 1000 + 1800) } })
    : github.fetchImpl(url, options);
  const checker = new UpdateChecker({ file: path.join(dir, "check.json"), currentVersion: "1.1.0", env: { NOYAU_UPDATE_REPO: "acme/noyau" }, fetchImpl, now: () => clock });
  const first = await checker.check();
  limited = true;
  clock += 7 * 60 * 60 * 1000;
  const state = await checker.check({ force: true });
  assert.equal(state.error, null);
  assert.deepEqual(state.latest, first.latest);
  assert.equal(state.retryAt, new Date(clock + 1800 * 1000).toISOString());
  const count = calls;
  await checker.check({ force: true });
  assert.equal(calls, count, "no request before the reset");
  limited = false;
  clock += 1801 * 1000;
  const after = await checker.check({ force: true });
  assert.equal(after.retryAt, null);
  assert.equal(after.checkedAt, new Date(clock).toISOString());
});

async function routesApp({ admin = true, apply = [] } = {}) {
  const dataDir = await tmp();
  const checker = new UpdateChecker({ file: path.join(dataDir, "check.json"), currentVersion: "1.1.0", env: { NOYAU_UPDATE_REPO: "acme/noyau" }, fetchImpl: fakeGitHub().fetchImpl });
  await checker.check();
  const audit = { entries: [], record: async (entry) => audit.entries.push(entry) };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "p1" }; next(); });
  app.use("/u", updateRoutes({
    checker, secret: "s", audit, appDir: "/app", dataDir, port: 1, host: "127.0.0.1", rp: () => ({ rpID: "localhost", origin: "https://localhost" }),
    profiles: { isAdmin: () => admin, authenticate: (password) => password === "bon", getPublic: () => ({ hasPassword: true }) },
    throttle: { retryAfter: () => 0, fail: () => {}, clear: () => {} },
    implementation: { service: { status: async () => ({ installed: true }), restartCommand: () => ["true", []] } },
    kind: async () => ({ kind: "git", inPlace: true, command: "noyau update" }),
    spawnJob: async ({ job }) => { apply.push(job); return 4242; },
  }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/u`;
  return { base, audit, dataDir, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("routes: admin only, password asked again, job started on the exact release", async () => {
  const member = await routesApp({ admin: false });
  try { assert.equal((await fetch(member.base)).status, 403); } finally { await member.close(); }
  const jobs = [];
  const { base, audit, close } = await routesApp({ apply: jobs });
  try {
    const view = await (await fetch(base)).json();
    assert.equal(view.available, true);
    assert.equal(view.install.inPlace, true);
    const post = (body) => fetch(`${base}/apply`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await post({ version: "1.2.0" })).status, 401);
    assert.equal((await post({ version: "1.2.0", password: "faux" })).status, 401);
    assert.equal((await post({ version: "9.9.9", password: "bon" })).status, 409);
    const accepted = await post({ version: "1.2.0", password: "bon" });
    assert.equal(accepted.status, 202);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].release.tag, "v1.2.0");
    assert.equal(jobs[0].release.commit, COMMIT);
    assert.equal(audit.entries.at(-1).action, "update.start");
  } finally { await close(); }
});

test("routes: a truncated update status does not block the page nor a new update", async (t) => {
  t.mock.method(console, "warn", () => {});
  const jobs = [];
  const { base, dataDir, close } = await routesApp({ apply: jobs });
  const statusFile = path.join(dataDir, "update", "status.json");
  const truncate = async () => { await fs.mkdir(path.dirname(statusFile), { recursive: true }); await fs.writeFile(statusFile, '{"state":"runn'); };
  try {
    await truncate();
    const view = await fetch(base);
    assert.equal(view.status, 200);
    assert.equal((await view.json()).status, null);
    await truncate();
    const accepted = await fetch(`${base}/apply`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: "1.2.0", password: "bon" }) });
    assert.equal(accepted.status, 202);
    assert.equal(jobs.length, 1);
    assert.equal(JSON.parse(await fs.readFile(statusFile, "utf8")).to, "1.2.0");
  } finally { await close(); }
});
