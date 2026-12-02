// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { mediaType, saveBlob } from "../src/project-file-utils.js";

test("mediaType reconnaît photos et vidéos", () => {
  assert.equal(mediaType("Capture.PNG"), "image/png");
  assert.equal(mediaType("clip.mov"), "video/quicktime");
  assert.equal(mediaType("notes.pdf"), "");
});

test("saveBlob passe par le partage système pour une image sur écran tactile", async () => {
  const previous = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true });
  const shared = [];
  const nav = { canShare: () => true, share: async (data) => { shared.push(data); } };
  try {
    await saveBlob(new Blob(["x"]), "photo.jpg", { nav });
    assert.equal(shared.length, 1);
    assert.equal(shared[0].files[0].type, "image/jpeg");
    assert.equal(shared[0].files[0].name, "photo.jpg");
  } finally { globalThis.matchMedia = previous; }
});

test("saveBlob : partage annulé = rien d'autre", async () => {
  const previous = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true });
  const nav = { canShare: () => true, share: async () => { const e = new Error("x"); e.name = "AbortError"; throw e; } };
  try { await saveBlob(new Blob(["x"]), "photo.png", { nav }); } finally { globalThis.matchMedia = previous; }
});
