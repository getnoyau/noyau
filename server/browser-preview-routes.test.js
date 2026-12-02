// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { validateLocalPreviewUrl, injectPickerScript } from "./browser-preview-routes.js";

test("validateLocalPreviewUrl autorise localhost/127.0.0.1 uniquement", () => {
  assert.equal(validateLocalPreviewUrl("http://127.0.0.1:5173/app")?.hostname, "127.0.0.1");
  assert.equal(validateLocalPreviewUrl("http://localhost:3000")?.hostname, "localhost");
  assert.equal(validateLocalPreviewUrl("https://example.com"), null);
  assert.equal(validateLocalPreviewUrl("http://169.254.169.254/latest/meta-data"), null);
  assert.equal(validateLocalPreviewUrl("file:///etc/passwd"), null);
});

test("injectPickerScript ajoute base et script sélecteur", () => {
  const out = injectPickerScript("<html><head></head><body><h1>Salut</h1></body></html>", "http://127.0.0.1:5173/");
  assert.match(out, /<base href="http:\/\/127\.0\.0\.1:5173\/">/);
  assert.match(out, /data-noyau-picker="1"/);
  assert.match(out, /noyau-picker:select/);
});

test("le port de Noyau lui-même est refusé", () => {
  assert.equal(validateLocalPreviewUrl("https://127.0.0.1:4242/api/sessions", [4242]), null);
  assert.equal(validateLocalPreviewUrl("http://127.0.0.1:5173/", [4242])?.port, "5173");
});
