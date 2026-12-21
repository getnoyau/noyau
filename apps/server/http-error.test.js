// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { httpError, httpErrorStatus, logHttpError } from "./http-error.js";

const capture = () => { const lines = { warn: [], error: [] }; return { lines, log: { warn: (v) => lines.warn.push(v), error: (v) => lines.error.push(v) } }; };

test("an expected 403 is logged on one line, without stack or URL parameters", () => {
  const { lines, log } = capture();
  logHttpError(Object.assign(new Error("Lecture seule sur ce projet."), { statusCode: 403 }), { method: "POST", originalUrl: "/api/sessions?token=x" }, log);
  const entry = JSON.parse(lines.warn[0]);
  assert.deepEqual({ level: entry.level, status: entry.status, method: entry.method, path: entry.path, message: entry.message }, { level: "warn", status: 403, method: "POST", path: "/api/sessions", message: "Lecture seule sur ce projet." });
  assert.equal(lines.error.length, 0);
});

test("an unexpected error keeps its full stack", () => {
  const { lines, log } = capture();
  const bug = new TypeError("x is undefined");
  logHttpError(bug, { method: "GET", originalUrl: "/api/x" }, log);
  logHttpError(Object.assign(new Error("panne"), { statusCode: 502 }), {}, log);
  assert.match(JSON.parse(lines.error[0]).stack, /TypeError: x is undefined/);
  assert.equal(JSON.parse(lines.error[1]).status, 502);
  assert.equal(lines.warn.length, 0);
});

test("status: explicit, otherwise 404 for 'not found', otherwise 400", () => {
  assert.equal(httpErrorStatus(Object.assign(new Error("x"), { statusCode: 409 })), 409);
  assert.equal(httpErrorStatus(new Error("Project not found.")), 404);
  assert.equal(httpErrorStatus(new Error("Text required.")), 400);
});

test("a system error never shows the machine's paths, and known secrets are masked", async () => {
  const { publicErrorMessage } = await import("./http-error.js");
  const missing = Object.assign(new Error("ENOENT: no such file or directory, open '/home/alex/.noyau/data/access-token'"), { code: "ENOENT", syscall: "open", path: "/home/alex/.noyau/data/access-token" });
  assert.equal(publicErrorMessage(missing), "System error (ENOENT).");
  assert.equal(publicErrorMessage(new Error("Project not found.")), "Project not found.");
  assert.equal(publicErrorMessage(new Error("échec avec la clé cle-maitre-1234567890"), { secrets: ["cle-maitre-1234567890"] }), "échec avec la clé [hidden]");
});

test("a refusal declared by status (Express spelling) keeps its code and fits on one line", () => {
  const { lines, log } = capture();
  const refusal = Object.assign(new Error(`Agent introuvable pour « x ». Agents actifs : ${"« A » (claude), ".repeat(40)}`), { status: 404 });
  logHttpError(refusal, { method: "POST", originalUrl: "/api/agents/send" }, log);
  assert.equal(lines.error.length, 0);
  const entry = JSON.parse(lines.warn[0]);
  assert.match(entry.message, /^Agent introuvable/);
  assert.ok(entry.message.length <= 201);
  assert.equal(httpErrorStatus(Object.assign(new Error("Lecture seule."), { status: 403 })), 403);
});

test("the request id ends every error line", () => {
  const lines = { warn: [], error: [] };
  const log = { warn: (...v) => lines.warn.push(v), error: (...v) => lines.error.push(v) };
  const bug = new TypeError("boom");
  logHttpError(bug, { id: "a1b2", method: "GET", originalUrl: "/api/x?y=1" }, log);
  logHttpError(Object.assign(new Error("Non."), { statusCode: 403 }), { id: "c3", method: "POST", originalUrl: "/api/y" }, log);
  assert.equal(JSON.parse(lines.error[0][0]).requestId, "a1b2");
  assert.equal(JSON.parse(lines.warn[0][0]).requestId, "c3");
  assert.equal(JSON.parse(lines.warn[0][0]).stack, undefined);
});

test("structured errors remove query strings and redact credentials and home paths", () => {
  const { lines, log } = capture();
  logHttpError(new Error("Bearer abcdefghijklmnopqrstuvwxyz at /home/alice/private"), { id: "req-123", method: "GET", originalUrl: "/api/x?token=private" }, log);
  const entry = JSON.parse(lines.error[0]);
  assert.equal(entry.event, "http_error");
  assert.equal(entry.requestId, "req-123");
  assert.equal(entry.path, "/api/x");
  assert.ok(!lines.error[0].includes("abcdefghijklmnopqrstuvwxyz"));
  assert.ok(!lines.error[0].includes("/home/alice"));
});

test("httpError carries its HTTP status, 400 unless told otherwise", () => {
  assert.equal(httpErrorStatus(httpError("Name missing.")), 400);
  const refused = httpError("Not yours.", 403);
  assert.ok(refused instanceof Error);
  assert.deepEqual([refused.message, refused.statusCode], ["Not yours.", 403]);
});
