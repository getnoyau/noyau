// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { httpErrorStatus, logHttpError } from "./http-error.js";

const capture = () => { const lines = { warn: [], error: [] }; return { lines, log: { warn: (v) => lines.warn.push(v), error: (v) => lines.error.push(v) } }; };

test("un 403 attendu se journalise en une ligne, sans pile ni paramètres d'URL", () => {
  const { lines, log } = capture();
  logHttpError(Object.assign(new Error("Lecture seule sur ce projet."), { statusCode: 403 }), { method: "POST", originalUrl: "/api/sessions?token=x" }, log);
  assert.deepEqual(lines.warn, ["[http] 403 POST /api/sessions : Lecture seule sur ce projet."]);
  assert.equal(lines.error.length, 0);
});

test("une erreur imprévue garde sa pile complète", () => {
  const { lines, log } = capture();
  const bug = new TypeError("x is undefined");
  logHttpError(bug, { method: "GET", originalUrl: "/api/x" }, log);
  logHttpError(Object.assign(new Error("panne"), { statusCode: 502 }), {}, log);
  assert.deepEqual(lines.error, [bug, lines.error[1]]);
  assert.equal(lines.warn.length, 0);
});

test("statut : explicite, sinon 404 pour « introuvable », sinon 400", () => {
  assert.equal(httpErrorStatus(Object.assign(new Error("x"), { statusCode: 409 })), 409);
  assert.equal(httpErrorStatus(new Error("Projet introuvable.")), 404);
  assert.equal(httpErrorStatus(new Error("Texte requis.")), 400);
});

test("a system error never shows the machine's paths, and known secrets are masked", async () => {
  const { publicErrorMessage } = await import("./http-error.js");
  const missing = Object.assign(new Error("ENOENT: no such file or directory, open '/home/alex/.noyau/data/access-token'"), { code: "ENOENT", syscall: "open", path: "/home/alex/.noyau/data/access-token" });
  assert.equal(publicErrorMessage(missing), "Erreur système (ENOENT).");
  assert.equal(publicErrorMessage(new Error("Projet introuvable.")), "Projet introuvable.");
  assert.equal(publicErrorMessage(new Error("échec avec la clé cle-maitre-1234567890"), { secrets: ["cle-maitre-1234567890"] }), "échec avec la clé [masqué]");
});

test("un refus déclaré par status (orthographe Express) garde son code et tient en une ligne", () => {
  const { lines, log } = capture();
  const refusal = Object.assign(new Error(`Agent introuvable pour « x ». Agents actifs : ${"« A » (claude), ".repeat(40)}`), { status: 404 });
  logHttpError(refusal, { method: "POST", originalUrl: "/api/agents/send" }, log);
  assert.equal(lines.error.length, 0);
  assert.ok(lines.warn[0].startsWith("[http] 404 POST /api/agents/send : Agent introuvable"));
  assert.ok(lines.warn[0].length < 280);
  assert.equal(httpErrorStatus(Object.assign(new Error("Lecture seule."), { status: 403 })), 403);
});

test("the request id ends every error line", () => {
  const lines = { warn: [], error: [] };
  const log = { warn: (...v) => lines.warn.push(v), error: (...v) => lines.error.push(v) };
  const bug = new TypeError("boom");
  logHttpError(bug, { id: "a1b2", method: "GET", originalUrl: "/api/x?y=1" }, log);
  logHttpError(Object.assign(new Error("Non."), { statusCode: 403 }), { id: "c3", method: "POST", originalUrl: "/api/y" }, log);
  assert.deepEqual(lines.error, [["[http] 500 GET /api/x [req a1b2]", bug]]);
  assert.deepEqual(lines.warn, [["[http] 403 POST /api/y : Non. [req c3]"]]);
});
