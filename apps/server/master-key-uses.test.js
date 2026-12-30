// SPDX-License-Identifier: AGPL-3.0-only
// Guards the key rotation: a store sealed with the access key or the signing key must be listed in SEALED_STORES,
// otherwise what it holds is lost the next time the owner replaces the key.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { SEALED_STORES } from "./master-key-rotation.js";

const SERVER = path.dirname(fileURLToPath(import.meta.url));
const MASTER = new Set(["accessToken", "signingSecret", "accessTokenState"]);
const HELP = "Does it seal or stamp something on disk with the access key or the signing key? Then carry it over in master-key-rotation.js (SEALED_STORES) and test it. Otherwise list it here with the reason.";

/** Where index.js hands over the keys: the chain of calls around each use, with the data file named in the closest one. */
function keyUses(source) {
  const tree = ts.createSourceFile("index.js", source, ts.ScriptTarget.Latest, true);
  const uses = [];
  const visit = (node) => {
    const parent = node.parent;
    const isUse = ts.isIdentifier(node) && MASTER.has(node.text)
      && !(ts.isPropertyAccessExpression(parent) && parent.name === node)
      && !(ts.isPropertyAssignment(parent) && parent.name === node)
      && !(ts.isVariableDeclaration(parent) && parent.name === node);
    if (isUse) {
      const calls = [];
      let holder = "";
      for (let up = parent; up; up = up.parent) {
        if (ts.isCallExpression(up) || ts.isNewExpression(up)) calls.push(up);
        else if (ts.isVariableDeclaration(up)) holder ||= `const ${up.name.getText()}`;
        else if (ts.isIfStatement(up)) holder ||= "if";
      }
      const file = calls.map((call) => /["'`]([\w.-]+\.json)["'`]/.exec(call.getText())?.[1]).find(Boolean);
      const chain = calls.map((call) => call.expression.getText()).filter((name) => name !== "app.use");
      uses.push(`${node.text}: ${chain.join(" < ") || holder || "other"}${file && chain.length < 3 && !chain[0].endsWith("Routes") ? ` (${file})` : ""}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return uses.sort();
}

// Carried over by the rotation.
const CARRIED = [
  "accessToken: BiometricAuthService (biometric-devices.json)",
  "accessToken: PasskeyService (passkeys.json)",
  "accessToken: automationSecretKey < AutomationService (automations.json)",
  "accessToken: oneNoteSecretKey < OneNoteSync", // onenote-sync.json, named inside the class
  "signingSecret: LinearAccountStore (linear-accounts.json)",
  "signingSecret: LinkedEnvironmentsStore (linked-environments.json)",
  "signingSecret: McpOAuthManager (mcp-oauth-tokens.json)",
];
// Nothing sealed on disk: tokens and cookies held by browsers and agents (one new sign-in, agents relaunched),
// password checks in memory, masking of error messages.
const NOTHING_STORED = [
  "accessToken: createHttpAuthService",
  "accessToken: createIdentityCheck < authDeviceRoutes", // checks a password or a passkey, writes nothing
  "accessToken: createIdentityCheck < easyAddressRoutes", // the same
  "accessToken: createIdentityCheck < deviceApprovalRoutes", // the same check
  "accessToken: createIdentityCheck", // and again, before a new device removes an older one
  "accessToken: createProbeKey < registerExposureRoutes", // key of one probe, sent and forgotten
  "accessToken: if",
  "accessToken: loadSigningSecret",
  "accessToken: passkeyManageRoutes",
  "accessToken: probeKeyMatches",
  "accessToken: publicErrorMessage < response.status(status).json",
  "accessToken: sessionHistoryRoutes",
  "accessToken: updateRoutes",
  "accessTokenState: const accessToken",
  "accessTokenState: if",
  "signingSecret: KnownDevices (known-devices.json)", // signs cookies; the file holds no key and no seal
  "signingSecret: agentToken < TmuxController",
  "signingSecret: biometricSessionRoutes",
  "signingSecret: createHttpAuthService",
  "signingSecret: createSessionToken < WifiPairing",
  "signingSecret: if",
  "signingSecret: oidcPublicRoutes",
  "signingSecret: passkeyManageRoutes",
  "signingSecret: passkeySessionRoutes",
];

const indexSource = fs.readFileSync(path.join(SERVER, "index.js"), "utf8");

test("every use of the access key and the signing key in index.js is known to the rotation", () => {
  assert.deepEqual(keyUses(indexSource), [...CARRIED, ...NOTHING_STORED].sort(), HELP);
});

test("the rotation carries exactly the stores index.js opens with these keys", () => {
  const named = CARRIED.map((use) => /\((.+)\)/.exec(use)?.[1]).filter(Boolean);
  const stamped = ["biometric-devices.json", "passkeys.json"];
  assert.deepEqual([...named, "onenote-sync.json"].sort(), [...SEALED_STORES.map((store) => store.file), ...stamped].sort());
});

test("a new store, a second file or a renamed key is noticed", () => {
  const known = keyUses(indexSource).length;
  for (const [line, expected] of [
    ['const extra = new ExtraStore(path.join(dataDir, "extra.json"), signingSecret);', "signingSecret: ExtraStore (extra.json)"],
    ['const second = new LinearAccountStore(path.join(dataDir, "second.json"), signingSecret);', "signingSecret: LinearAccountStore (second.json)"],
    ["const renamed = accessToken;", "accessToken: const renamed"],
    ["app.use(extraRoutes({ secret: accessTokenState.token }));", "accessTokenState: extraRoutes"],
  ]) {
    const uses = keyUses(`${indexSource}\n${line}\n`);
    assert.equal(uses.length, known + 1);
    assert.ok(uses.includes(expected), `${expected} in ${uses.join(", ")}`);
    assert.equal([...CARRIED, ...NOTHING_STORED].includes(expected), false);
  }
});

// Every server file that seals, signs or derives a key, and which key it uses.
const CRYPTO = /createCipheriv|createHmac|hkdf|createSign\b|subtle\.(encrypt|sign|importKey)|new SecretBox\b|SealedAccountStore\b|\bcipherKey\(|\bseal\(|\b(read|load)SigningSecret\(/;
const FILES = {
  "access key or signing key, carried over": ["automations.js", "biometric-auth.js", "linear-client.js", "linked-environments.js", "master-key-rotation.js", "mcp-oauth-gateway.js", "onenote.js", "passkey-auth.js"],
  "access key or signing key, nothing stored": ["agent-tokens.js", "index.js", "known-device.js", "probe-key.js", "security.js"],
};
const OWN_KEY = {
  "backup/format.js": "random key of each backup repository, wrapped by its random recovery key",
  "backup/repository.js": "the same repository key",
  "build-grant.js": "random key made at start",
  "claude-long-token.js": "random key file next to the accounts",
  "comments/social-reply-senders.js": "random key file per network",
  "comments/youtube-sender.js": "random key file",
  "credential-broker.js": "random key file",
  "device-approval.js": "random key made at start",
  "gateway-store.js": "random key file",
  "git-accounts.js": "random key file, through SealedAccountStore",
  "google/google-connect.js": "random key file",
  "jira-accounts.js": "random key file, through SealedAccountStore",
  "noyau-home-e2e.js": "keys of one connection",
  "oidc-auth.js": "random key file; the signing key only signs the session it opens",
  "peer/identity.js": "random key pair of this machine, never restored on another",
  "plugins/api-token.js": "random key made at start",
  "plugins/frames.js": "random key made at start",
  "plugins/service.js": "random key file of the plugins",
  "plugins/storage.js": "random key file of the plugins",
  "peer/keeper.js": "keys of one pairing, never on disk",
  "peer/protocol.js": "keys of one pairing",
  "peer/source.js": "keys of one pairing; the repository key of a paired copy is random",
  "pr-review.js": "random key file",
  "runner-service.js": "random seed of each runner",
  "sealed-account-store.js": "random key file",
  "secret-box.js": "random key file; cipherKey is called by the stores above",
  "telegram/telegram-store.js": "random key file",
  "vault-transfer/bitwarden-crypto.js": "password of the imported or exported file",
  "vault-crypto.js": "password of each vault",
  "vault-kept.js": "random key per kept file, sealed in the vault's inbox",
  "wifi-pairing.js": "keys of one pairing",
};

const sourceFiles = (dir = SERVER) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return ["node_modules", "test-support"].includes(entry.name) ? [] : sourceFiles(full);
  return /\.(js|mjs|cjs)$/.test(entry.name) && !/\.test\.\w+$/.test(entry.name) ? [full] : [];
});

test("every server file that seals or signs says which key it uses", () => {
  const found = sourceFiles().filter((file) => CRYPTO.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(SERVER, file).split(path.sep).join("/"));
  assert.deepEqual(found.sort(), [...Object.values(FILES).flat(), ...Object.keys(OWN_KEY)].sort(), HELP);
});
