// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GitAccountStore } from "./git-accounts.js";

const TOKEN = "glpat-secretvalue-ABCDEFGH1234";
const userFetch = (calls = []) => async (href, init) => {
  calls.push({ href, init });
  const url = new URL(href);
  if (url.pathname.endsWith("/user")) return new Response(JSON.stringify(url.hostname === "api.github.com" || url.pathname.startsWith("/api/v3/") ? { login: "octo", name: "Octo" } : { username: "tanuki", name: "Tanuki" }), { status: 200 });
  return new Response("{}", { status: 404 });
};

async function makeStore(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-git-accounts-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new GitAccountStore({ dir, fetchFn: userFetch(options.calls), lookup: async () => [{ address: "140.82.112.3", family: 4 }], ...options }).load();
  return { store, dir };
}

test("a saved token is sealed on disk and never part of a view", async (t) => {
  const { store, dir } = await makeStore(t);
  const account = await store.add("alex", { provider: "gitlab", baseUrl: "https://gitlab.example.com/", token: TOKEN });
  assert.equal(account.login, "tanuki");
  assert.equal(account.baseUrl, "https://gitlab.example.com");
  assert.equal(account.hint, "••••1234");
  assert.equal(account.tokenSealed, undefined);
  assert.ok(!JSON.stringify(account).includes(TOKEN));
  assert.ok(!JSON.stringify(store.list("alex")).includes(TOKEN));
  const raw = await fs.readFile(path.join(dir, "accounts.json"), "utf8");
  assert.ok(!raw.includes(TOKEN));
  assert.equal((await fs.stat(path.join(dir, "accounts.json"))).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.join(dir, "secret.key"))).mode & 0o777, 0o600);
  // Reloaded from disk, the server can still use it.
  const again = await new GitAccountStore({ dir, fetchFn: userFetch() }).load();
  assert.equal(again.client("alex", account.id).token, TOKEN);
});

test("accounts belong to one profile: others see them as missing", async (t) => {
  const { store } = await makeStore(t);
  const account = await store.add("alex", { provider: "github", token: TOKEN });
  assert.deepEqual(store.list("sam"), []);
  assert.throws(() => store.client("sam", account.id), (error) => error.statusCode === 404);
  await assert.rejects(store.remove("sam", account.id), (error) => error.statusCode === 404);
  assert.equal(store.list("alex").length, 1);
  await store.remove("alex", account.id);
  assert.equal(store.list("alex").length, 0);
});

test("reconnecting the same login replaces its token instead of duplicating", async (t) => {
  const { store } = await makeStore(t);
  const first = await store.add("alex", { provider: "github", token: TOKEN });
  const second = await store.add("alex", { provider: "github", token: `${TOKEN}-new9` });
  assert.equal(first.id, second.id);
  assert.equal(store.list("alex").length, 1);
  assert.equal(store.client("alex", first.id).token, `${TOKEN}-new9`);
});

test("token validation is rate limited per profile", async (t) => {
  let now = 0;
  const { store } = await makeStore(t, { now: () => now });
  for (let index = 0; index < 6; index += 1) await store.add("alex", { provider: "github", token: TOKEN });
  await assert.rejects(store.add("alex", { provider: "github", token: TOKEN }), (error) => error.statusCode === 429 && error.retryAfter > 0);
  await store.add("sam", { provider: "github", token: TOKEN });
  now = 61_000;
  await store.add("alex", { provider: "github", token: TOKEN });
});

test("bad input and internal servers are refused before any token use", async (t) => {
  const calls = [];
  const { store } = await makeStore(t, { calls, lookup: async () => [{ address: "192.168.1.10", family: 4 }] });
  await assert.rejects(store.add("alex", { provider: "bitbucket", token: TOKEN }), /GitHub ou GitLab/);
  await assert.rejects(store.add("alex", { provider: "github", token: "short" }), /Jeton invalide/);
  await assert.rejects(store.add("alex", { provider: "github", token: "has space inside token" }), /Jeton invalide/);
  await assert.rejects(store.add("alex", { provider: "gitlab", baseUrl: "http://gitlab.example.com", token: TOKEN }), /https/);
  await assert.rejects(store.add("alex", { provider: "gitlab", baseUrl: "https://intranet.example.com", token: TOKEN }), (error) => error.statusCode === 403);
  assert.equal(calls.length, 0);
});

test("removing a profile drops its accounts", async (t) => {
  const { store } = await makeStore(t);
  await store.add("alex", { provider: "github", token: TOKEN });
  await store.add("sam", { provider: "github", token: TOKEN });
  assert.equal(await store.removeProfile("alex"), 1);
  assert.equal(store.list("alex").length, 0);
  assert.equal(store.list("sam").length, 1);
});

test("GitHub Enterprise: optional server address, normalized; github.com variants stay github.com; internal servers refused", async (t) => {
  const calls = [];
  const { store } = await makeStore(t, { calls });
  const ghe = await store.add("alex", { provider: "github", baseUrl: "https://ghe.example.com/", token: TOKEN });
  assert.equal(ghe.baseUrl, "https://ghe.example.com");
  assert.equal(ghe.host, "ghe.example.com");
  assert.equal(calls.at(-1).href, "https://ghe.example.com/api/v3/user");
  for (const baseUrl of ["", "https://github.com", "https://www.github.com/", "https://api.github.com"]) {
    const account = await store.add("sam", { provider: "github", baseUrl, token: TOKEN });
    assert.equal(account.baseUrl, "https://github.com");
    assert.equal(calls.at(-1).href, "https://api.github.com/user");
  }
  const before = calls.length;
  await assert.rejects(store.add("alex", { provider: "github", baseUrl: "http://ghe.example.com", token: TOKEN }), /https/);
  const { store: internal } = await makeStore(t, { calls, lookup: async () => [{ address: "10.1.2.3", family: 4 }] });
  await assert.rejects(internal.add("alex", { provider: "github", baseUrl: "https://ghe.intranet.example.com", token: TOKEN }), (error) => error.statusCode === 403);
  assert.equal(calls.length, before, "no token sent to a refused server");
});
