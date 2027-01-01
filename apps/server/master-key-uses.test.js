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
