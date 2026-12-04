// SPDX-License-Identifier: AGPL-3.0-only
// M11: the session token never reaches a web page's JavaScript, nor a URL.
import assert from "node:assert/strict";
import test from "node:test";
import { redirectTarget, sessionTokenExposable, withoutWebToken } from "./session-exposure.js";

const req = (headers) => ({ headers: { host: "noyau.example:4242", ...headers } });

test("a browser page never reads the session token", () => {
  assert.equal(sessionTokenExposable(req({ "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" })), false);
  assert.equal(sessionTokenExposable(req({ "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" })), false);
  // Old browsers without Fetch Metadata still send Origin on a POST.
  assert.equal(sessionTokenExposable(req({ origin: "https://noyau.example:4242" })), false);
  assert.equal(sessionTokenExposable(req({ origin: "https://localhost", "sec-fetch-site": "same-site", host: "localhost:4242" })), false);
  assert.deepEqual(withoutWebToken(req({ "sec-fetch-site": "same-origin" }), { ok: true, token: "secret", profile: { id: "sam" } }), { ok: true, profile: { id: "sam" } });
});

test("non-browser clients and the native app keep the token", () => {
  assert.equal(sessionTokenExposable(req({})), true);
  assert.equal(sessionTokenExposable(req({ "sec-fetch-mode": "cors" })), true, "Node's fetch is not a browser");
  assert.equal(sessionTokenExposable(req({ origin: "capacitor://localhost" })), true);
  assert.equal(sessionTokenExposable(req({ origin: "https://localhost", "sec-fetch-site": "cross-site" })), true);
  assert.deepEqual(withoutWebToken(req({}), { ok: true, token: "secret" }), { ok: true, token: "secret" });
});

test("the HTTP to HTTPS redirect drops credentials from the URL", () => {
  assert.equal(redirectTarget("/"), "/");
  assert.equal(redirectTarget("/api/x?a=1&b=two%20words"), "/api/x?a=1&b=two%20words");
  assert.equal(redirectTarget("/api/x?token=secret"), "/api/x");
  assert.equal(redirectTarget("/api/x?a=1&token=secret&access_token=s2&b=2"), "/api/x?a=1&b=2");
});
