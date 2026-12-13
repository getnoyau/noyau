// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { buildMime, messageText } from "./google-api.js";
import { GoogleTools } from "./google-tools.js";

const SCOPE = "https://www.googleapis.com/auth/";
const READ_SCOPES = ["openid", "email", `${SCOPE}gmail.readonly`, `${SCOPE}calendar.readonly`, `${SCOPE}drive.readonly`];
const b64 = (text) => Buffer.from(text, "utf8").toString("base64url");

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

test("gmail_search returns senders and subjects; the member's own token is used and the connector marked used", async () => {
  const connect = fakeConnect();
  const apis = fakeApis({
    [`GET ${GMAIL}/messages`]: ({ url }) => { assert.equal(url.searchParams.get("q"), "from:bob newer_than:7d"); return { messages: [{ id: "m1" }], resultSizeEstimate: 1 }; },
    [`GET ${GMAIL}/messages/m1`]: ({ url }) => {
      assert.deepEqual(url.searchParams.getAll("metadataHeaders"), ["From", "Subject", "Date"]);
      return { id: "m1", threadId: "t1", snippet: "Hi", labelIds: ["UNREAD"], payload: { headers: [{ name: "From", value: "Bob <bob@example.com>" }, { name: "Subject", value: "Invoice" }] } };
    },
  });
  const tools = new GoogleTools({ connect, fetchFn: apis.fetchFn });
  const reply = await tools.call("alex", "gmail_search", { query: "from:bob newer_than:7d" });
  assert.equal(reply.status, "done");
  assert.deepEqual(reply.result.messages[0], { id: "m1", threadId: "t1", snippet: "Hi", from: "Bob <bob@example.com>", subject: "Invoice", date: "", unread: true });
  assert.deepEqual(connect.touched, [["alex", "gmail"]]);
});

test("gmail_read prefers the plain-text part and lists attachments", () => {
  const { text, attachments } = messageText({
    mimeType: "multipart/mixed",
    parts: [
      { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64("Hello Anna") } }, { mimeType: "text/html", body: { data: b64("<p>Hello</p>") } }] },
      { mimeType: "application/pdf", filename: "invoice.pdf", body: { size: 1200 } },
    ],
  });
  assert.equal(text, "Hello Anna");
  assert.deepEqual(attachments, [{ name: "invoice.pdf", mimeType: "application/pdf", size: 1200 }]);
  assert.equal(messageText({ mimeType: "text/html", body: { data: b64("<style>x{}</style><p>Hi &amp; bye</p>") } }).text, "Hi & bye");
});

test("a message never lets a subject or an address inject headers", () => {
  const raw = Buffer.from(buildMime({ to: "anna@example.com\r\nBcc: spy@evil.example", subject: "Hello\r\nBcc: spy@evil.example", body: "Body" }), "base64url").toString("utf8");
  const headers = raw.split("\r\n\r\n")[0].split("\r\n");
  assert.ok(!headers.some((line) => line.startsWith("Bcc:")), raw);
  assert.match(raw, /Subject: =\?UTF-8\?B\?|Subject: Hello Bcc/);
  assert.match(Buffer.from(buildMime({ to: "a@b.c", subject: "Réunion", body: "x" }), "base64url").toString(), /Subject: =\?UTF-8\?B\?/);
});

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

test("the member sees everything an approval would send", async () => {
  const draft = { id: "d1", message: { payload: {
    mimeType: "multipart/mixed", headers: [{ name: "To", value: "bob@example.com" }, { name: "Bcc", value: "zoe@example.com" }, { name: "Subject", value: "Numbers" }],
    parts: [{ mimeType: "text/plain", body: { data: b64("The Q4 numbers") } }, { mimeType: "application/pdf", filename: "q4.pdf", body: { size: 10 } }],
  } } };
  const apis = fakeApis({ [`GET ${GMAIL}/drafts/d1`]: () => draft });
  const connectors = { gmail: { enabled: true, write: true }, calendar: { enabled: true, write: true } };
  const tools = new GoogleTools({ connect: fakeConnect({ scopes: [...READ_SCOPES, `${SCOPE}gmail.compose`, `${SCOPE}calendar.events`], connectors }), fetchFn: apis.fetchFn });
  const previewOf = async (name, args) => (await tools.call("alex", name, args)).approval.preview;

  const fromDraft = await previewOf("gmail_send", { draftId: "d1" });
  assert.equal(fromDraft.to, "bob@example.com");
  assert.equal(fromDraft.bcc, "zoe@example.com");
  assert.equal(fromDraft.subject, "Numbers");
  assert.equal(fromDraft.body, "The Q4 numbers");
  assert.equal(fromDraft.attachments, "q4.pdf");
  await assert.rejects(tools.call("alex", "gmail_send", { draftId: "gone" }), (error) => error.statusCode === 404);

  const long = `${"a".repeat(3000)} the end`;
  assert.equal((await previewOf("gmail_send", { to: "bob@example.com", body: long })).body, long);
  assert.match((await previewOf("gmail_send", { to: "bob@example.com", body: "a".repeat(30_000) })).body, /\+10000 characters not shown/);
  const event = await previewOf("calendar_create", { summary: "Lunch", start: "2026-12-24", end: "2026-12-25", description: "Door code inside", calendarId: "team@example.com" });
  assert.equal(event.description, "Door code inside");
  assert.equal(event.calendarId, "team@example.com");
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

test("calendar_create sends dates, attendees and no guest email unless asked", async () => {
  const apis = fakeApis({
    "POST https://www.googleapis.com/calendar/v3/calendars/primary/events": ({ url, options }) => {
      assert.equal(url.searchParams.get("sendUpdates"), "none");
      const body = JSON.parse(options.body);
      assert.deepEqual(body.start, { date: "2026-12-24" });
      assert.deepEqual(body.attendees, [{ email: "a@example.com" }, { email: "b@example.com" }]);
      return { id: "e1", summary: body.summary, start: body.start, end: body.end, htmlLink: "https://calendar.google.com/e1" };
    },
  });
  const tools = new GoogleTools({ connect: fakeConnect({ scopes: [...READ_SCOPES, `${SCOPE}calendar.events`], connectors: { calendar: { enabled: true, write: true } } }), fetchFn: apis.fetchFn });
  const { approval } = await tools.call("alex", "calendar_create", { summary: "Holiday", start: "2026-12-24", end: "2026-12-25", attendees: "a@example.com, b@example.com" });
  const done = await tools.decide("alex", approval.id, true);
  assert.equal(done.status, "done", done.error);
  assert.equal(done.result.created.start, "2026-12-24");
});

test("drive_read exports Docs as text and Sheets as CSV; binary files are described only", async () => {
  const DRIVE = "https://www.googleapis.com/drive/v3/files";
  const files = { d1: "application/vnd.google-apps.document", s1: "application/vnd.google-apps.spreadsheet", p1: "image/png" };
  const apis = fakeApis({
    ...Object.fromEntries(Object.entries(files).map(([id, mimeType]) => [`GET ${DRIVE}/${id}`, () => ({ id, name: id, mimeType })])),
    [`GET ${DRIVE}/d1/export`]: ({ url }) => { assert.equal(url.searchParams.get("mimeType"), "text/plain"); return "Doc text"; },
    [`GET ${DRIVE}/s1/export`]: ({ url }) => { assert.equal(url.searchParams.get("mimeType"), "text/csv"); return "a,b\n1,2"; },
  });
  const tools = new GoogleTools({ connect: fakeConnect(), fetchFn: apis.fetchFn });
  assert.equal((await tools.call("alex", "drive_read", { id: "d1" })).result.content, "Doc text");
  assert.equal((await tools.call("alex", "drive_read", { id: "s1" })).result.content, "a,b\n1,2");
  const image = (await tools.call("alex", "drive_read", { id: "p1" })).result;
  assert.equal(image.content, null);
  assert.equal(apis.calls.some((call) => call.url.searchParams.get("alt") === "media"), false);
});

test("drive_search escapes quotes in the query", async () => {
  const apis = fakeApis({ "GET https://www.googleapis.com/drive/v3/files": ({ url }) => { assert.equal(url.searchParams.get("q"), "trashed = false and (name contains 'Q4 \\'plan\\'' or fullText contains 'Q4 \\'plan\\'')"); return { files: [{ id: "f1", name: "Q4 'plan'", mimeType: "text/plain" }] }; } });
  const tools = new GoogleTools({ connect: fakeConnect(), fetchFn: apis.fetchFn });
  assert.equal((await tools.call("alex", "drive_search", { query: "Q4 'plan'" })).result.files[0].id, "f1");
});

test("drive_upload sends a multipart body after approval and never echoes the content", async () => {
  const apis = fakeApis({
    "POST https://www.googleapis.com/upload/drive/v3/files": ({ url, options }) => {
      assert.equal(url.searchParams.get("uploadType"), "multipart");
      const body = options.body.toString("utf8");
      assert.match(options.headers["content-type"], /^multipart\/related; boundary=/);
      assert.match(body, /"name":"notes\.md"/);
      assert.match(body, /# Notes/);
      return { id: "f2", name: "notes.md", mimeType: "text/markdown" };
    },
  });
  const tools = new GoogleTools({ connect: fakeConnect({ scopes: [...READ_SCOPES, `${SCOPE}drive.file`], connectors: { drive: { enabled: true, write: true } } }), fetchFn: apis.fetchFn });
  const { approval } = await tools.call("alex", "drive_upload", { name: "notes.md", content: "# Notes", mimeType: "text/markdown" });
  assert.deepEqual(approval.preview, { name: "notes.md", mimeType: "text/markdown", size: 7, folderId: undefined });
  const done = await tools.decide("alex", approval.id, true);
  assert.equal(done.result.uploaded.id, "f2");
  assert.equal(JSON.stringify(tools.list("alex")).includes("# Notes"), false);
});
