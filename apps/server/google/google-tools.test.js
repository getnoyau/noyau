// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { GoogleTools } from "./google-tools.js";

const SCOPE = "https://www.googleapis.com/auth/";
const READ_SCOPES = ["openid", "email", `${SCOPE}gmail.readonly`, `${SCOPE}calendar.readonly`, `${SCOPE}drive.readonly`];

// A linked member as GoogleConnect reports it, without OAuth.
function fakeConnect({ scopes = READ_SCOPES, connectors = {} } = {}) {
  const touched = [];
  const prefs = { gmail: { enabled: true, write: false }, calendar: { enabled: true, write: false }, drive: { enabled: true, write: false }, ...connectors };
  return {
    touched,
    status: (profileId) => ({ account: profileId === "alex" ? { email: "anna@example.com", scopes, needsReconnect: false } : null, connectors: prefs }),
    accessToken: async (profileId) => { assert.equal(profileId, "alex", "only the member's own account"); return "ya29.token"; },
    touch: async (profileId, connector) => { touched.push([profileId, connector]); },
  };
}

// Google's REST APIs: route by method and path, record every call.
function fakeApis(routes) {
  const calls = [];
  const fetchFn = async (href, options = {}) => {
    const url = new URL(href);
    const key = `${options.method || "GET"} ${url.origin}${url.pathname}`;
    calls.push({ key, url, options });
    assert.equal(options.headers.authorization, "Bearer ya29.token");
    const handler = routes[key];
    if (!handler) return { ok: false, status: 404, json: async () => ({ error: { message: `no route ${key}` } }) };
    const reply = await handler({ url, options });
    const text = typeof reply === "string" ? reply : JSON.stringify(reply);
    return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
  };
  return { fetchFn, calls };
}

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

test("tools are refused when the connector is off, writes are not allowed, or Google did not grant the scope", async () => {
  const off = new GoogleTools({ connect: fakeConnect({ connectors: { drive: { enabled: false, write: false } } }), fetchFn: async () => assert.fail("no call") });
  await assert.rejects(off.call("alex", "drive_search", {}), (error) => error.statusCode === 403 && /connector is off/.test(error.message));
  await assert.rejects(off.call("alex", "gmail_draft", { to: "a@b.c" }), /Writing with gmail is not allowed/);
  const notGranted = new GoogleTools({ connect: fakeConnect({ connectors: { gmail: { enabled: true, write: true } } }), fetchFn: async () => assert.fail("no call") });
  await assert.rejects(notGranted.call("alex", "gmail_send", { to: "a@b.c" }), /has not granted/);
  await assert.rejects(off.call("sam", "gmail_search", {}), (error) => error.code === "google_not_connected");
  await assert.rejects(off.call("alex", "gmail_delete_everything", {}), (error) => error.statusCode === 404);
  assert.deepEqual(off.available("alex").map((tool) => tool.name), ["gmail_search", "gmail_read", "calendar_list"]);
});

test("gmail_send waits for the member's approval, then sends once", async () => {
  const notified = [];
  const sent = [];
  const apis = fakeApis({ [`POST ${GMAIL}/messages/send`]: ({ options }) => { sent.push(JSON.parse(options.body)); return { id: "s1", threadId: "t9" }; } });
  const tools = new GoogleTools({ connect: fakeConnect({ scopes: [...READ_SCOPES, `${SCOPE}gmail.compose`], connectors: { gmail: { enabled: true, write: true } } }), fetchFn: apis.fetchFn, onApproval: (approval, profileId) => notified.push([approval.id, profileId]) });
  const reply = await tools.call("alex", "gmail_send", { to: "bob@example.com", subject: "Report", body: "Attached." }, { agent: { id: "agent-1", name: "Writer" } });
  assert.equal(reply.status, "pending_approval");
  assert.deepEqual(reply.approval.preview, { to: "bob@example.com", cc: undefined, subject: "Report", body: "Attached." });
  assert.equal(reply.approval.args, undefined, "arguments stay on the server");
  assert.deepEqual(notified, [[reply.approval.id, "alex"]]);
  assert.equal(sent.length, 0, "nothing sent before approval");
  assert.equal(tools.list("alex", { sessionId: "agent-1" }).length, 1);
  assert.equal(tools.list("alex", { sessionId: "agent-2" }).length, 0);
  await assert.rejects(tools.decide("sam", reply.approval.id, true), (error) => error.statusCode === 404, "another member cannot approve");

  const waiting = tools.wait("alex", reply.approval.id, 5000);
  const decided = await tools.decide("alex", reply.approval.id, true);
  assert.equal(decided.status, "done");
  assert.deepEqual(decided.result, { sent: true, messageId: "s1", threadId: "t9" });
  assert.equal((await waiting).status, "done", "the waiting agent hears the decision");
  assert.equal(sent.length, 1);
  assert.match(Buffer.from(sent[0].raw, "base64url").toString(), /To: bob@example\.com/);
  await assert.rejects(tools.decide("alex", reply.approval.id, true), (error) => error.statusCode === 409, "approved once");
});

test("a denied or expired request never runs", async () => {
  let clock = 0;
  const tools = new GoogleTools({ connect: fakeConnect({ scopes: [...READ_SCOPES, `${SCOPE}calendar.events`], connectors: { calendar: { enabled: true, write: true } } }), fetchFn: async () => assert.fail("no call"), now: () => clock });
  const denied = await tools.call("alex", "calendar_create", { summary: "Lunch", start: "2026-12-08T12:00:00+01:00", end: "2026-12-08T13:00:00+01:00" });
  assert.equal((await tools.decide("alex", denied.approval.id, false)).status, "denied");
  const late = await tools.call("alex", "calendar_update", { eventId: "e1", summary: "Dinner" });
  clock += 31 * 60_000;
  assert.equal((await tools.wait("alex", late.approval.id, 0)).status, "expired");
});
