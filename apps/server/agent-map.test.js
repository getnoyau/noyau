// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { redact } from "./map-sources.js";

// Fake token assembled in pieces: otherwise GitHub secret scanners mistake it for a real one.
const FAKE_BOT_SECRET = ["AAHdqTcvCH1vGWJx", "fSeofSAs0K5PALDsawz"].join("");

test("redact masks tokens, keys and credentials but keeps prose", () => {
  const text = [
    "token=abcd1234efgh", // gitleaks:allow
    `TELEGRAM 123456789:${FAKE_BOT_SECRET}`,
    "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop", // gitleaks:allow
    "sk-" + "ant-api03-abcdefghijklmnopqrstuvwxyz", // split so secret scanners skip this fake key
    "https://user:hunter2@example.com/path",
    "Le bot tourne bien.",
  ].join("\n");
  const clean = redact(text);
  for (const secret of ["abcd1234efgh", FAKE_BOT_SECRET, "eyJhbGciOiJIUzI1NiJ9", "sk-ant-api03", "hunter2"]) assert.equal(clean.includes(secret), false, secret); // gitleaks:allow
  assert.match(clean, /Le bot tourne bien\./);
});
