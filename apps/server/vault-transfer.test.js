// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { vaultRoutes } from "./routes/vault.js";
import { VaultService } from "./vault.js";
import { VaultTransfer } from "./vault-transfer/service.js";
import { readImport } from "./vault-transfer/formats.js";
import { parseCsv } from "./vault-transfer/csv.js";
import { vaultInput } from "./vault-transfer/entry.js";
import { encryptString, splitKey, stretchKey, deriveMasterKey, encryptBytes } from "./vault-transfer/bitwarden-crypto.js";
import { pullFromBitwardenServer } from "./vault-transfer/bitwarden-server.js";
import { recordsFromKdbx } from "./vault-transfer/keepass.js";
import { recordsFromBitwarden } from "./vault-transfer/bitwarden.js";

const FIXTURES = path.join(import.meta.dirname, "vault-transfer", "fixtures");
const PASSWORD = "fixture-password-123";
const fixture = (name) => fs.readFile(path.join(FIXTURES, name));
const read = async (name, options = {}) => readImport({ bytes: await fixture(name), ...options });
const temps = [];
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const make = async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-transfer-"));
  temps.push(dataDir);
  const vault = new VaultService({ dataDir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  const audits = [];
  const transfer = new VaultTransfer({ vault, audit: async (event) => { audits.push(event); } });
  const { token } = await vault.setup("project-p", "mot de passe maître solide");
  return { dataDir, vault, transfer, token, audits };
};

test("CSV parser keeps quoted commas, quotes and line breaks", () => {
  assert.deepEqual(parseCsv("a,b\r\n\"x, y\",\"say \"\"hi\"\"\nthere\"\n"), [["a", "b"], ["x, y", "say \"hi\"\nthere"]]);
  assert.throws(() => parseCsv("a,\"open"), /unclosed quote/);
});

test("CSV exports of Chrome, Firefox, Proton Pass, KeePassXC, 1Password and Bitwarden map to vault entries", async () => {
  const chrome = await read("chrome.csv");
  assert.equal(chrome.format, "csv");
  assert.deepEqual(chrome.records.map((record) => [record.name, record.username, record.password, record.notes]), [["example.test", "alice@example.test", "Fake-Chrome-1", ""], ["shop.example.test", "alice", "Fake,with \"quotes\"", "second line"]]);
  const firefox = vaultInput((await read("firefox.csv")).records[0]);
  assert.deepEqual([firefox.service, firefox.username, firefox.values.password], ["forum.example.test", "bob", "Fake-Firefox-1"]);
  const proton = vaultInput((await read("proton.csv")).records[0]);
  assert.equal(proton.username, "carol@example.test");
  assert.deepEqual(Object.keys(proton.values).sort(), ["email", "password", "totp"]);
  const keepass = (await read("keepassxc.csv")).records[0];
  assert.deepEqual([keepass.folder, keepass.notes], ["Root/Work", "multi\nline note"]);
  assert.equal((await read("1password.csv")).records[0].password, "Fake-1P-1");
  const bitwarden = vaultInput((await read("bitwarden.csv")).records[0]);
  assert.deepEqual(bitwarden.values, { password: "Fake-BW-CSV-1", totp: "JBSWY3DPEHPK3PXP", "api key": "fake-key-123", region: "eu" });
  assert.match(bitwarden.notes, /git2\.example\.test/);
  await assert.rejects(readImport({ bytes: Buffer.from("foo,bar\n1,2\n") }), /Unrecognized CSV columns/);
});

test("Bitwarden JSON: logins, notes, cards; deleted and linked fields left out; encrypted export needs its password", async () => {
  const plain = await read("bitwarden.json");
  assert.equal(plain.format, "bitwarden");
  assert.equal(plain.skipped, 1);
  const [login, note, card] = plain.records.map(vaultInput);
  assert.deepEqual([login.service, login.username, login.url], ["Cloud Example", "frank@example.test", "https://cloud.example.test"]);
  assert.deepEqual(login.values, { password: "Fake-BW-1", totp: "JBSWY3DPEHPK3PXP", "Recovery code 1": "fake-recovery-1" });
  assert.equal(plain.records[0].folder, "Work");
  assert.deepEqual([note.service, note.notes, note.values], ["Wifi note", "fake wifi passphrase", {}]);
  assert.equal(card.values["card number"], "4111111111111111");

  await assert.rejects(read("bitwarden-encrypted.json"), (error) => error.code === "password" && error.statusCode === 422);
  await assert.rejects(read("bitwarden-encrypted.json", { password: "wrong password" }), (error) => error.code === "password" && error.statusCode === 403);
  const encrypted = await read("bitwarden-encrypted.json", { password: PASSWORD });
  assert.equal(encrypted.records[0].password, "Fake-BW-Encrypted-1");
  await assert.rejects(recordsFromBitwarden({ encrypted: true, data: "2.x|y|z" }), /locked to its account/);
});

test("KeePass KDBX 4 with master password, KeePass XML without the recycle bin, 1Password .1pux", async () => {
  await assert.rejects(read("keepass.kdbx"), (error) => error.code === "password");
  await assert.rejects(read("keepass.kdbx", { password: "wrong password" }), /Wrong master password/);
  const kdbx = await read("keepass.kdbx", { password: PASSWORD });
  assert.equal(kdbx.format, "kdbx");
  const entry = kdbx.records[0];
  assert.deepEqual([entry.name, entry.folder, entry.username, entry.password], ["NAS Example", "Servers", "heidi", "Fake-KDBX-1"]);
  assert.match(entry.totp, /^otpauth:/);
  assert.deepEqual(entry.fields, [{ name: "recovery", value: "fake-rc-1 fake-rc-2" }]);
  assert.equal(Buffer.from(entry.files[0].data, "base64").toString(), "ssh-ed25519 AAAAFAKE fake@example.test");

  const xml = await read("keepass.xml");
  assert.equal(xml.format, "keepass-xml");
  assert.deepEqual(xml.records.map((record) => record.name), ["Router Example"]);
  assert.deepEqual(vaultInput(xml.records[0]).values, { password: "Fake-KeePass-XML-1", totp: "JBSWY3DPEHPK3PXP", PIN: "0000" });

  const onepux = await read("onepassword.1pux");
  assert.equal(onepux.format, "1pux");
  assert.equal(onepux.skipped, 1);
  assert.deepEqual(vaultInput(onepux.records[0]).values, { password: "Fake-1PUX-1", totp: "otpauth://totp/Ex:ivan?secret=JBSWY3DPEHPK3PXP", "recovery codes": "fake-backup-1 fake-backup-2", "Security pin": "9999" });
});

test("import preview flags duplicates and conflicts without values, commit writes the chosen entries and audits counts", async () => {
  const { vault, transfer, token, audits, dataDir } = await make();
  await vault.save("project-p", token, { service: "example.test", username: "alice@example.test", url: "https://login.example.test/", values: { password: "Fake-Chrome-1" } });
  await vault.save("project-p", token, { service: "Shop", username: "alice", url: "https://shop.example.test", values: { password: "older" } });
  const data = (await fixture("chrome.csv")).toString("base64");
  const preview = await transfer.preview("project-p", token, { profileId: "owner", data });
  assert.deepEqual(preview.entries.map((entry) => entry.status), ["duplicate", "conflict"]);
  assert.ok(!JSON.stringify(preview).includes("Fake-Chrome-1") && !JSON.stringify(preview).includes("quotes"));
  assert.deepEqual(preview.entries[1].secrets, ["password"]);
  await assert.rejects(transfer.commit("project-p", token, { profileId: "someone-else", importId: preview.importId, choices: {} }), /expired/);
  const result = await transfer.commit("project-p", token, { profileId: "owner", projectId: "p", importId: preview.importId, choices: { 0: "skip", 1: "update" } });
  assert.deepEqual(result, { created: 0, updated: 1, skipped: 1 });
  const shop = (await vault.decryptedEntries("project-p", token)).find((entry) => entry.service === "shop.example.test");
  assert.equal(shop.values.password, "Fake,with \"quotes\"");
  await assert.rejects(transfer.commit("project-p", token, { profileId: "owner", importId: preview.importId, choices: {} }), /expired/);
  assert.deepEqual(audits, [{ profileId: "owner", action: "vault.import", projectId: "p", details: { format: "csv", created: 0, updated: 1, skipped: 1 } }]);
  const journal = await fs.readFile(path.join(dataDir, "vault", "project-p.log.jsonl"), "utf8");
  assert.ok(journal.includes("\"action\":\"import\"") && !journal.includes("Fake"));

  const again = await transfer.preview("project-p", token, { profileId: "owner", data: (await fixture("firefox.csv")).toString("base64") });
  vault.lock("project-p");
  await assert.rejects(transfer.commit("project-p", token, { profileId: "owner", importId: again.importId, choices: { 0: "add" } }), (error) => error.statusCode === 423);
});

test("exports: encrypted Bitwarden JSON and KDBX read back; plain formats need re-authentication; counts are audited", async () => {
  const { vault, transfer, token, audits } = await make();
  await vault.save("project-p", token, { service: "GitHub", username: "judy", url: "https://github.example.test", notes: "n", values: { password: "Fake-Export-1", totp: "JBSWY3DPEHPK3PXP", "recovery codes": "a b c", "api key": "k" }, files: [{ name: "key.pem", data: Buffer.from("fake pem").toString("base64") }] });
  await assert.rejects(transfer.export("project-p", token, { profileId: "owner", format: "kdbx", password: "short" }), /too short/);
  const bw = await transfer.export("project-p", token, { profileId: "owner", projectId: "p", format: "bitwarden-encrypted", password: "export-password-1" });
  assert.equal(bw.filesLeftOut, 1);
  const bwText = Buffer.from(bw.data, "base64").toString();
  assert.ok(!bwText.includes("Fake-Export-1"));
  const back = await recordsFromBitwarden(JSON.parse(bwText), "export-password-1");
  assert.deepEqual(vaultInput(back.records[0]).values, { password: "Fake-Export-1", totp: "JBSWY3DPEHPK3PXP", "recovery codes": "a b c", "api key": "k" });

  const kdbx = await transfer.export("project-p", token, { profileId: "owner", projectId: "p", format: "kdbx", password: "export-password-1" });
  const fromKdbx = (await recordsFromKdbx(Buffer.from(kdbx.data, "base64"), "export-password-1")).records[0];
  assert.deepEqual([fromKdbx.name, fromKdbx.password, fromKdbx.totp, fromKdbx.files[0].name], ["GitHub", "Fake-Export-1", "otpauth://totp/GitHub%3Ajudy?secret=JBSWY3DPEHPK3PXP&issuer=GitHub", "key.pem"]);

  await assert.rejects(transfer.export("project-p", token, { profileId: "owner", format: "csv" }), (error) => error.code === "reauth");
  await assert.rejects(vault.checkPassword("project-p", token, "wrong one"), /Incorrect/);
  await vault.checkPassword("project-p", token, "mot de passe maître solide");
  const csv = await transfer.export("project-p", token, { profileId: "owner", projectId: "p", format: "csv", reauthenticated: true });
  const reread = (await readImport({ bytes: Buffer.from(csv.data, "base64") })).records[0];
  assert.deepEqual(vaultInput(reread).values, { password: "Fake-Export-1", totp: "JBSWY3DPEHPK3PXP", "recovery codes": "a b c", "api key": "k" });
  assert.deepEqual(audits.map((event) => [event.action, event.details.format, event.details.entries, event.details.plain]), [["vault.export", "bitwarden-encrypted", 1, false], ["vault.export", "kdbx", 1, false], ["vault.export", "csv", 1, true]]);
  assert.ok(!JSON.stringify(audits).includes("Fake"));
});

test("Bitwarden server pull: off by default, then decrypts personal items from a Vaultwarden-like API", async () => {
  const { vault, transfer, token } = await make();
  await assert.rejects(transfer.preview("project-p", token, { profileId: "owner", source: "bitwarden-server", server: {} }), (error) => error.statusCode === 403);
  await vault.updateSettings("project-p", token, { serverPull: true });

  const email = "kim@example.test";
  const password = "remote master password";
  const kdf = { kdf: 0, kdfIterations: 5000 };
  const masterKey = await deriveMasterKey(password, email, { kdfType: 0, kdfIterations: 5000 });
  const userKeyBytes = Buffer.alloc(64, 7);
  const userKey = splitKey(userKeyBytes);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.endsWith("/identity/accounts/prelogin")) return reply(200, { Kdf: kdf.kdf, KdfIterations: kdf.kdfIterations });
    if (url.endsWith("/identity/connect/token")) {
      const form = new URLSearchParams(init.body);
      if (!form.get("twoFactorToken")) return reply(400, { error: "invalid_grant", TwoFactorProviders: ["0"] });
      return reply(200, { access_token: "fake-access", Key: encryptBytes(userKeyBytes, stretchKey(masterKey)) });
    }
    if (url.includes("/api/sync")) {
      assert.equal(init.headers.Authorization, "Bearer fake-access");
      return reply(200, { Folders: [{ Id: "f1", Name: encryptString("Remote", userKey) }], Ciphers: [
        { Type: 1, FolderId: "f1", Name: encryptString("Remote Example", userKey), Notes: null, Login: { Username: encryptString("kim", userKey), Password: encryptString("Fake-Remote-1", userKey), Uris: [{ Uri: encryptString("https://remote.example.test", userKey) }] }, Fields: [] },
        { Type: 1, OrganizationId: "org-without-key", Name: "2.a|b|c" },
      ] });
    }
    return reply(404, {});
  };
  const pulling = new VaultTransfer({ vault, fetchImpl });
  const server = { serverUrl: "https://vault.example.test/", email, password };
  await assert.rejects(pulling.preview("project-p", token, { profileId: "owner", source: "bitwarden-server", server }), (error) => error.code === "totp");
  const preview = await pulling.preview("project-p", token, { profileId: "owner", source: "bitwarden-server", server: { ...server, totpCode: "123 456" } });
  assert.equal(preview.format, "bitwarden-server");
  assert.equal(preview.skipped, 1);
  assert.deepEqual(preview.entries.map((entry) => [entry.service, entry.username, entry.folder, entry.status]), [["Remote Example", "kim", "Remote", "new"]]);
  assert.ok(calls.every((url) => url.startsWith("https://vault.example.test/")));
  await assert.rejects(pullFromBitwardenServer({ serverUrl: "http://vault.example.test", email, password, fetchImpl }), /https/);
});

test("routes: owner only, plain export after master password or the owner's passkey, unexpected errors without detail", async () => {
  const { vault, transfer, token } = await make();
  await vault.save("project-p", token, { service: "Route Example", values: { password: "Fake-Route-1" } });
  const passkeys = {
    authenticationOptions: async ({ profileId }) => ({ challengeId: `c-${profileId}`, options: {} }),
    authenticate: async ({ challengeId }) => ({ profileId: challengeId === "c-me" ? "me" : "other" }),
  };
  const ownerAccess = { requireOwner: (request) => { if (request.profile.id !== "me") throw Object.assign(new Error("Only the project owner can open its vault."), { statusCode: 403 }); return "p"; } };
  const app = express();
  app.use(express.json({ limit: "16mb" }));
  app.use((request, _response, next) => { request.profile = { id: request.get("x-test-profile") || "me" }; next(); });
  app.use(vaultRoutes({ vault, transfer, passkeys, relyingParty: () => ({ rpID: "localhost", origin: "http://localhost" }), ownerAccess }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  const base = `http://127.0.0.1:${server.address().port}/api/projects/p/vault`;
  const call = async (url, body, headers = {}) => {
    const response = await fetch(base + url, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-noyau-vault": token, ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.equal((await call("/transfer/settings", null, { "x-test-profile": "intruder" })).status, 403);
    assert.equal((await call("/import/preview", { data: "" }, { "x-test-profile": "intruder" })).status, 403);
    assert.deepEqual((await call("/transfer/settings")).body, { serverPull: false });
    const needsReauth = await call("/export", { format: "csv" });
    assert.deepEqual([needsReauth.status, needsReauth.body.code], [428, "reauth"]);
    assert.equal((await call("/export", { format: "csv", reauth: { password: "nope nope" } })).status, 403);
    const byPassword = await call("/export", { format: "csv", reauth: { password: "mot de passe maître solide" } });
    assert.equal(byPassword.status, 200);
    assert.match(Buffer.from(byPassword.body.data, "base64").toString(), /Fake-Route-1/);
    const options = await call("/export/passkey-options", {});
    assert.equal((await call("/export", { format: "bitwarden-json", reauth: { passkey: { challengeId: options.body.challengeId } } })).status, 200);
    assert.equal((await call("/export", { format: "bitwarden-json", reauth: { passkey: { challengeId: "c-other" } } })).status, 403);
    const preview = await call("/import/preview", { data: (await fixture("chrome.csv")).toString("base64") });
    assert.equal(preview.status, 200);
    assert.equal((await call("/import/commit", { importId: preview.body.importId, choices: { 0: "add" } })).body.created, 1);
    const broken = new VaultTransfer({ vault, fetchImpl: fetch });
    broken.preview = async () => { throw new TypeError("secret-looking Fake-Route-1 detail"); };
    const brokenApp = express().use(express.json()).use((request, _response, next) => { request.profile = { id: "me" }; next(); }).use(vaultRoutes({ vault, transfer: broken, ownerAccess }));
    const brokenServer = await new Promise((resolve) => { const listening = brokenApp.listen(0, "127.0.0.1", () => resolve(listening)); });
    const failed = await fetch(`http://127.0.0.1:${brokenServer.address().port}/api/projects/p/vault/import/preview`, { method: "POST", headers: { "content-type": "application/json", "x-noyau-vault": token }, body: "{}" });
    brokenServer.close();
    assert.equal(failed.status, 500);
    assert.ok(!(await failed.text()).includes("Fake-Route-1"));
  } finally { server.close(); }
});
