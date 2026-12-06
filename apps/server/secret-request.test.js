// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { detectSecretRequest } from "./secret-request.js";

test("detects an OAuth authorization code request with sign-in URL", () => {
  const result = detectSecretRequest([
    { direction: "in", text: "Setup colab", at: 1000 },
    {
      direction: "out",
      text: "Click the sign-in button at https://accounts.google.com/o/oauth2/auth and paste the authorization code Google displays.",
      at: 2000,
    },
  ], false);
  assert.ok(result);
  assert.equal(result.host, "accounts.google.com");
  assert.match(result.url, /^https:\/\/accounts\.google\.com/);
  assert.ok(result.id);
});

test("detects French API key request", () => {
  const result = detectSecretRequest([
    { direction: "out", text: "Pour continuer, colle ta clé API Linear ici.", at: 3000 },
  ], false);
  assert.ok(result);
  assert.match(result.title.toLowerCase(), /clé api/);
});

test("ignores ordinary messages and working state", () => {
  assert.equal(detectSecretRequest([{ direction: "out", text: "All tests passed!", at: 1000 }], false), null);
  assert.equal(detectSecretRequest([{ direction: "out", text: "Please paste your API key.", at: 1000 }], true), null);
  assert.equal(detectSecretRequest([{ direction: "in", text: "Please paste your API key.", at: 1000 }], false), null);
});
