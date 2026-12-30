// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { activityTracker, httpsRedirect, isHumanActivity, securityHeaders, todoStateGeneration } from "./pipeline.js";

function fakeResponse() {
  const headers = {};
  const listeners = {};
  return {
    headers, listeners, statusCode: 200, redirected: null, body: null,
    setHeader(name, value) { headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
    redirect(code, url) { this.redirected = { code, url }; },
    once(event, listener) { listeners[event] = listener; },
  };
}

test("isHumanActivity counts writes, not polling or static assets", () => {
  assert.equal(isHumanActivity({ path: "/api/todos", method: "POST" }), false);
  assert.equal(isHumanActivity({ path: "/api/system/power/x", method: "POST" }), false);
  assert.equal(isHumanActivity({ path: "/assets/app.js", method: "POST" }), false);
  assert.equal(isHumanActivity({ path: "/api/notes", method: "GET" }), false);
  assert.equal(isHumanActivity({ path: "/api/notes", method: "PATCH" }), true);
});

test("activityTracker wakes the machine on a human write and disables caching of HTML", () => {
  const calls = [];
  const powerService = { touchActivity: () => calls.push("touch"), canWakeOnActivity: () => true, wakeUp: async () => calls.push("wake") };
  const response = fakeResponse();
  let passed = false;
  activityTracker({ powerService })({ path: "/api/notes", method: "POST", headers: { accept: "text/html" } }, response, () => { passed = true; });
  assert.deepEqual(calls, ["touch", "wake"]);
  assert.equal(response.headers["Cache-Control"], "no-store, no-cache, must-revalidate");
  assert.equal(passed, true);
});

test("securityHeaders adds HSTS only on secure requests", () => {
  const plain = fakeResponse();
  securityHeaders({ secure: false }, plain, () => {});
  assert.equal(plain.headers["X-Frame-Options"], "DENY");
  assert.equal(plain.headers["Strict-Transport-Security"], undefined);
  const secure = fakeResponse();
  securityHeaders({ secure: true }, secure, () => {});
  assert.equal(secure.headers["Strict-Transport-Security"], "max-age=31536000");
});

test("the easy address never gets a lasting HSTS: switched off, its name must stay usable", () => {
  for (const [host, expected] of [["noyau.local", "max-age=0"], ["noyau-2.local:4243", "max-age=0"], ["noyau.local.example.com", "max-age=31536000"]]) {
    const headers = {};
    securityHeaders({ secure: true, headers: { host } }, { setHeader: (name, value) => { headers[name] = value; } }, () => {});
    assert.equal(headers["Strict-Transport-Security"], expected);
  }
});

test("httpsRedirect redirects plain HTTP and refuses the remote gateway", (t) => {
  const previous = process.env.NOYAU_TLS_CERT;
  process.env.NOYAU_TLS_CERT = "/cert.pem";
  t.after(() => { if (previous === undefined) delete process.env.NOYAU_TLS_CERT; else process.env.NOYAU_TLS_CERT = previous; });
  const redirect = httpsRedirect({ behindProxy: () => false, loopbackRequest: () => false, redirectTarget: (url) => url });
  const page = fakeResponse();
  redirect({ secure: false, path: "/x", originalUrl: "/x?a=1", headers: { host: "box:4242" } }, page, () => assert.fail("should redirect"));
  assert.deepEqual(page.redirected, { code: 308, url: "https://box:4242/x?a=1" });
  const gateway = fakeResponse();
  redirect({ secure: false, path: "/v1/chat", headers: { host: "box" } }, gateway, () => assert.fail("should refuse"));
  assert.equal(gateway.statusCode, 403);
  assert.equal(gateway.body.error.code, "https_required");
  let passed = false;
  httpsRedirect({ behindProxy: () => true, loopbackRequest: () => false, redirectTarget: (url) => url })({ secure: false, path: "/x", headers: {} }, fakeResponse(), () => { passed = true; });
  assert.equal(passed, true);
});

test("todoStateGeneration bumps around writes only", () => {
  let bumps = 0;
  const middleware = todoStateGeneration({ todoRuntimeService: { bumpStateGeneration: () => { bumps += 1; } } });
  middleware({ method: "GET" }, fakeResponse(), () => {});
  assert.equal(bumps, 0);
  const response = fakeResponse();
  middleware({ method: "POST" }, response, () => {});
  response.listeners.finish();
  response.listeners.close();
  assert.equal(bumps, 3);
});
