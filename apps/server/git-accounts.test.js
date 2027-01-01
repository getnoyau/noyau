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
