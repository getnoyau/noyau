// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { VaultService, upsertEnv } from "./vault.js";

const fastKdf = { N: 2 ** 10, r: 8, p: 1 };
const make = async (extra = {}) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-"));
  return { dataDir, vault: new VaultService({ dataDir, kdf: fastKdf, ...extra }) };
};

test("values are encrypted at rest and only readable with the UI token", async () => {
  const { dataDir, vault } = await make();
  await assert.rejects(vault.setup("p", "court"), /too short/);
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const { id } = await vault.save("p", token, { service: "YouTube", username: "user@example.test", values: { password: "S3cret-value!" } });
  const raw = await fs.readFile(path.join(dataDir, "vault", "p.json"), "utf8");
  assert.ok(!raw.includes("S3cret-value!") && !raw.includes("user@example.test"));
  assert.ok(raw.includes("YouTube") && raw.includes("password"));
  await assert.rejects(vault.entries("p", "wrong-token"), (error) => error.statusCode === 423);
  assert.equal((await vault.entries("p", token))[0].username, "user@example.test");
  assert.equal((await vault.reveal("p", token, id, "password")).value, "S3cret-value!");
  const names = await vault.names("p");
  assert.deepEqual((await vault.names("other")).entries, []);
  assert.deepEqual(names.entries.map((entry) => [entry.service, entry.secrets, entry.missing]), [["YouTube", ["password"], []]]);
  assert.ok(!JSON.stringify(names).includes("S3cret"));
  const log = await vault.history("p");
  assert.equal(log[0].action, "reveal");
  assert.ok(!JSON.stringify(log).includes("S3cret"));
});

test("wrong password is refused, then throttled; lock forgets the key; idle relocks", async () => {
  let now = 1_000_000;
  const { vault } = await make({ now: () => now, idleMs: 60_000 });
  await vault.setup("p", "mot de passe maître solide");
  vault.lock("p");
  for (let i = 0; i < 5; i += 1) await assert.rejects(vault.unlock("p", "nope nope nope"), /Incorrect/);
  await assert.rejects(vault.unlock("p", "mot de passe maître solide"), /Too many attempts/);
  now += 61_000;
  const { token } = await vault.unlock("p", "mot de passe maître solide");
  assert.equal((await vault.status("p", token)).unlocked, true);
  now += 61_000;
  assert.equal((await vault.status("p", token)).unlocked, false);
});

test("inject writes the value in the agent's ignored .env and never returns it", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
  execFileSync("git", ["init", "-q", project]);
  await fs.writeFile(path.join(project, ".gitignore"), ".env\n");
  await fs.writeFile(path.join(project, ".env"), "OTHER=1\nZERNIO_KEY=old\n");
  await vault.save("p", token, { service: "Zernio", values: { "api key": "ab c\"d" } });
  const result = await vault.inject("p", { entry: "zernio", name: "api key", envKey: "ZERNIO_KEY", cwd: project, agent: "Nimbus" });
  assert.ok(!JSON.stringify(result).includes("ab c"));
  assert.equal(await fs.readFile(path.join(project, ".env"), "utf8"), "OTHER=1\nZERNIO_KEY=\"ab c\\\"d\"\n");
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", file: "../.env", cwd: project }), /project folder/);
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", file: "config.js", cwd: project }), /\.env/);
  await assert.rejects(vault.inject("other", { entry: "zernio", name: "api key", envKey: "X", cwd: project }), (error) => error.statusCode === 423);
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", file: ".env.local", cwd: project }), /not gitignored/);
  vault.lock("p");
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", cwd: project }), (error) => error.statusCode === 423);
});

// The member owns its project: a .env that is a link (soft or hard) or a FIFO must never copy a host file into it.
test("inject refuses a .env that is a symlink, a hard link or a FIFO, and leaves the target alone", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { token } = await vault.setup("p", "mot de passe maître solide");
  await vault.save("p", token, { service: "Zernio", values: { "api key": "v" } });
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", project]);
  await fs.writeFile(path.join(project, ".gitignore"), ".env*\n");
  const secret = path.join(dataDir, "master-token");
  await fs.writeFile(secret, "MASTER=secret\n");
  const inject = (file) => vault.inject("p", { entry: "zernio", name: "api key", envKey: "K", file, cwd: project });
  await fs.symlink(secret, path.join(project, ".env"));
  await assert.rejects(inject(".env"), (error) => error.statusCode === 403);
  await fs.link(secret, path.join(project, ".env.local"));
  await assert.rejects(inject(".env.local"), (error) => error.statusCode === 403);
  execFileSync("mkfifo", [path.join(project, ".env.test")]);
  await assert.rejects(inject(".env.test"), (error) => error.statusCode === 403);
  assert.equal(await fs.readFile(secret, "utf8"), "MASTER=secret\n");
  assert.equal((await fs.readdir(project)).filter((name) => name.endsWith(".tmp")).length, 0);
  await inject(".env.production");
  assert.equal(await fs.readFile(path.join(project, ".env.production"), "utf8"), "K=v\n");
});

test("an agent request creates an empty entry the founder fills later", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  await vault.request("p", { service: "Instagram", names: ["password", "2fa backup"], agent: "Nimbus" });
  const [entry] = await vault.entries("p", token);
  assert.equal(entry.requestedBy.agent, "Nimbus");
  assert.deepEqual(entry.secrets.map((secret) => secret.filled), [false, false]);
  await vault.save("p", token, { id: entry.id, service: "Instagram", values: { password: "x1", "2fa backup": "y2" } });
  assert.equal((await vault.entries("p", token))[0].requestedBy, null);
  const changed = await vault.changePassword("p", token, "mot de passe maître solide", "un autre mot de passe long");
  assert.equal((await vault.reveal("p", changed.token, entry.id, "password")).value, "x1");
});

test("upsertEnv replaces or appends one line", () => {
  assert.deepEqual(upsertEnv("A=1\nexport B=2\n", "B", "x"), { content: "A=1\nB=x\n", updated: true });
  assert.deepEqual(upsertEnv("A=1", "C", "a b"), { content: "A=1\nC=\"a b\"\n", updated: false });
});

test("encrypted files can be saved, listed, downloaded, re-encrypted on password change, and removed", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const raw = Buffer.from("-----BEGIN " + "PRIVATE KEY-----\nSECRET\n-----END " + "PRIVATE KEY-----\n", "utf8");
  const { id } = await vault.save("p", token, {
    service: "Apple APNs",
    files: [{ name: "AuthKey.p8", mime: "application/octet-stream", data: raw.toString("base64") }],
  });
  const [entry] = await vault.entries("p", token);
  assert.deepEqual(entry.files, [{ name: "AuthKey.p8", size: raw.length, mime: "application/octet-stream" }]);
  const downloaded = await vault.readFile("p", token, id, "AuthKey.p8");
  assert.equal(Buffer.from(downloaded.data, "base64").toString("utf8"), raw.toString("utf8"));
  const changed = await vault.changePassword("p", token, "mot de passe maître solide", "nouveau mot de passe maître");
  assert.equal(Buffer.from((await vault.readFile("p", changed.token, id, "AuthKey.p8")).data, "base64").toString("utf8"), raw.toString("utf8"));
  await vault.save("p", changed.token, { id, service: "Apple APNs", removeFiles: ["AuthKey.p8"] });
  assert.deepEqual((await vault.entries("p", changed.token))[0].files, []);
});

test("useValue hands a value to a server-side consumer, logs it and never returns it", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { token } = await vault.setup("p", "mot de passe maître solide");
  await vault.save("p", token, { service: "INSTAGRAM_NOYAU", values: { password: "Typed-in-page!" } });
  const typed = [];
  const result = await vault.useValue("p", { entry: "instagram_noyau", name: "password", agent: "Atlas", purpose: "browser-fill" }, async (value) => typed.push(value));
  assert.deepEqual(result, { service: "INSTAGRAM_NOYAU", secret: "password" });
  assert.deepEqual(typed, ["Typed-in-page!"]);
  assert.equal((await vault.history("p"))[0].action, "browser-fill");
  await assert.rejects(vault.useValue("p", { entry: "nope", name: "password" }, async () => {}), /No entry/);
  vault.lock("p");
  await assert.rejects(vault.useValue("p", { entry: "INSTAGRAM_NOYAU", name: "password" }, async () => {}), (error) => error.statusCode === 423);
});
