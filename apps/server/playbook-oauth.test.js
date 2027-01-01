// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { PlaybookOAuth } from "./playbook-oauth.js";

const YOUTUBE = {
  id: "youtube", service: "YouTube", oauth: { provider: "google", scopes: ["https://www.googleapis.com/auth/youtube.upload"] },
  fields: [{ name: "YOUTUBE_ACCESS_TOKEN" }, { name: "YOUTUBE_REFRESH_TOKEN", role: "refresh" }, { name: "YOUTUBE_CLIENT_ID", role: "clientId" }, { name: "YOUTUBE_CLIENT_SECRET", role: "clientSecret" }],
};

function fakeVault(values) {
  const deposits = [];
  return {
    deposits,
    async useValue(scope, { entry, name }, consume) {
      if (values[name] === undefined) throw Object.assign(new Error(`"${name}" is not set for ${entry}`), { statusCode: 404 });
      await consume(values[name]);
      return { service: entry, secret: name };
    },
    async deposit(scope, input, meta) { deposits.push({ scope, input, meta }); return { id: "e1", service: input.service, pending: false }; },
  };
}

test("an authorization URL for the client in the vault, then the code is exchanged and the tokens stored, once", async () => {
  const vault = fakeVault({ YOUTUBE_CLIENT_ID: "client-1", YOUTUBE_CLIENT_SECRET: "secret-1" });
  const requests = [];
  const connected = [];
  const fetchImpl = async (url, options) => { requests.push({ url, body: String(options?.body || "") }); return new Response(JSON.stringify({ access_token: "at-1", refresh_token: "rt-1" }), { status: 200 }); };
  const oauth = new PlaybookOAuth({ vault, fetchImpl, redirect: () => "https://noyau.test/api/oauth/playbook/callback", onConnected: async (info) => { connected.push(info); } });
  const { url, redirectUri } = await oauth.start({ scope: "project-p1", projectId: "p1", runId: "pbr-1", item: YOUTUBE, agent: "agent-1" });
  const authorize = new URL(url);
  assert.equal(authorize.origin + authorize.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.deepEqual([authorize.searchParams.get("client_id"), authorize.searchParams.get("redirect_uri"), authorize.searchParams.get("access_type"), authorize.searchParams.get("prompt")], ["client-1", redirectUri, "offline", "consent"]);
  assert.ok(!url.includes("secret-1"), "the client secret never leaves the server");
  const state = authorize.searchParams.get("state");

  const result = await oauth.finish({ state, code: "code-1" });
  assert.deepEqual(result, { service: "YouTube", stored: ["YOUTUBE_ACCESS_TOKEN", "YOUTUBE_REFRESH_TOKEN"] });
  const sent = new URLSearchParams(requests[0].body);
  assert.deepEqual([requests[0].url, sent.get("client_id"), sent.get("client_secret"), sent.get("code"), sent.get("redirect_uri")], ["https://oauth2.googleapis.com/token", "client-1", "secret-1", "code-1", redirectUri]);
  assert.deepEqual(vault.deposits[0].input, { service: "YouTube", values: { YOUTUBE_ACCESS_TOKEN: "at-1", YOUTUBE_REFRESH_TOKEN: "rt-1" } });
  assert.deepEqual(connected, [{ projectId: "p1", runId: "pbr-1", itemId: "youtube" }]);
  await assert.rejects(oauth.finish({ state, code: "code-1" }), /expired or was already used/);
});
