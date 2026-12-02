// SPDX-License-Identifier: AGPL-3.0-only
// M11 on a real server: web pages use the HttpOnly cookie only, ?token= is no login, previews go through grants.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { ATLAS, hasTmux, request, startServer } from "./test-support/real-server.js";

const plain = (port, url) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path: url }, (res) => { res.resume(); res.on("end", () => resolve({ status: res.statusCode, location: res.headers.location })); }).on("error", reject);
});

test("the session token stays out of web pages and URLs", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ data }) {
      await fs.mkdir(path.join(data, "project-files", ATLAS), { recursive: true });
      await fs.writeFile(path.join(data, "project-files", ATLAS, "plan.txt"), "plan");
    },
  });
  const { port } = server;
  const browser = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty", origin: `https://127.0.0.1:${port}` };

  const login = await request(port, "", "POST", "/api/auth", { json: { identifier: "sam", password: "motdepasse-test-1" }, headers: browser });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.equal(login.data.profile?.id, "sam");
  assert.equal("token" in login.data, false, "a web login gets the cookie, not the token");
  const setCookie = [].concat(login.headers["set-cookie"] || []).join(";");
  assert.match(setCookie, /noyau_session=[^;]+;.*HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Secure/);
  const cookieToken = decodeURIComponent(/noyau_session=([^;]+)/.exec(setCookie)[1]);
  const cookie = { cookie: `noyau_session=${encodeURIComponent(cookieToken)}` };
  const page = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty", ...cookie };

  const session = await request(port, "", "GET", "/api/auth/session", { headers: page });
  assert.equal(session.status, 200);
  assert.equal(session.data.authenticated, true);
  assert.equal(session.data.profile?.name, "Sam");
  assert.equal("token" in session.data, false, "the cookie is never swapped for a readable token");
  assert.equal((await request(port, "", "GET", "/api/sessions", { headers: page })).status, 200, "the cookie alone authenticates");
  assert.equal((await request(port, "", "POST", "/api/projects", { json: { name: "Ailleurs" }, headers: { ...cookie, "sec-fetch-site": "same-site" } })).status, 403, "CSRF guard still refuses a cookie write from another site");

  // Non-browser clients (CLI, scripts, native HTTP stack) still read and use a bearer.
  const native = await request(port, cookieToken, "GET", "/api/auth/session");
  assert.equal(native.data.token, cookieToken);
  assert.equal((await request(port, cookieToken, "GET", "/api/sessions")).status, 200);

  // ?token= is never a credential, for a session token or the master key.
  for (const credential of [cookieToken, server.master]) {
    for (const url of ["/api/sessions", "/api/profiles", `/api/projects/${ATLAS}/files/plan.txt?inline=1`, `/api/projects/${ATLAS}/files/plan.txt/grant`]) {
      const answer = await request(port, "", "GET", `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(credential)}`);
      assert.equal(answer.status, 401, `${url} ?token= → ${answer.status}`);
    }
    const asked = await request(port, "", "GET", `/api/auth/session?token=${encodeURIComponent(credential)}`);
    assert.equal(asked.status, 401);
    assert.equal(asked.data.token ?? null, null);
  }

  // Previews: same-origin cookie for <img>/<video>, a short-lived grant for a new tab.
  const inline = await request(port, "", "GET", `/api/projects/${ATLAS}/files/plan.txt?inline=1`, { headers: { ...cookie, "sec-fetch-site": "same-origin", "sec-fetch-dest": "image" } });
  assert.equal(inline.status, 200);
  const issued = await request(port, "", "GET", `/api/projects/${ATLAS}/files/plan.txt/grant`, { headers: page });
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  const granted = await request(port, "", "GET", `/api/projects/${ATLAS}/files/plan.txt?inline=1&grant=${encodeURIComponent(issued.data.grant)}`);
  assert.equal(granted.status, 200);

  // The plain-HTTP redirect never carries the token into the HTTPS URL.
  const redirected = await plain(port, `/api/sessions?token=${encodeURIComponent(cookieToken)}&view=x`);
  assert.equal(redirected.status, 308);
  assert.equal(redirected.location.includes(cookieToken), false);
  assert.match(redirected.location, /\/api\/sessions\?view=x$/);
});
