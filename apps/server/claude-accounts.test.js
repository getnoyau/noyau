// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ClaudeAccounts } from "./claude-accounts.js";

test("an erased session is reported as lost, a never-signed-in account is not", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-account-erased-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "claude-0123456789abcdef01234567";
  const service = new ClaudeAccounts({ root, store: { get: () => ({ name: "test" }) }, run: async () => ({ stdout: JSON.stringify({ loggedIn: false, authMethod: "none" }) }) });
  await fs.mkdir(path.join(root, id), { recursive: true });
  assert.equal((await service.inspect(id)).sessionLost, undefined);
  await fs.writeFile(path.join(root, id, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0 } }));
  assert.equal((await service.inspect(id)).sessionLost, true);
  await fs.writeFile(path.join(root, id, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "a", refreshToken: "r" } }));
  assert.equal((await service.inspect(id)).sessionLost, undefined);
});

test("rename and removal preserve files and reject accounts still in use", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-account-edit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const entries = {};
  const store = { set: async (id, value) => { entries[id] = value; }, get: (id) => entries[id], all: () => entries, remove: async (id) => { delete entries[id]; } };
  const accounts = new ClaudeAccounts({ root, store });
  const account = await accounts.add("Ancien");
  await fs.writeFile(path.join(accounts.directory(account.id), "keep"), "retained");
  assert.equal((await accounts.rename(account.id, " Nouveau ")).name, "Nouveau");
  await assert.rejects(accounts.rename(account.id, ""), /Invalid account name/);
  await assert.rejects(accounts.remove(account.id, { one: { claudeAccountId: account.id } }), /account is used by an agent/);
  await accounts.remove(account.id, {});
  assert.equal(accounts.list().length, 0);
  assert.equal(await fs.readFile(path.join(root, account.id, "keep"), "utf8"), "retained");
});
