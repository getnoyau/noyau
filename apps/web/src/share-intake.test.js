// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { buildShareMessage, isImageShare, normalizeShare, pendingShares, safeShareName, shareSendError, shareTargets, SHARE_MAX_FILES, SHARE_MAX_FILE_BYTES } from "./share-intake.js";

test("normalizeShare keeps files, drops bad ids and duplicates", () => {
  const share = normalizeShare({ id: "abc_1", createdAt: "2026-11-29T10:00:00Z", files: [
    { id: "f1", name: "photo.jpg", type: "image/jpeg", size: 1200 },
    { id: "f1", name: "dup.jpg" },
    { id: "../x", name: "evil" },
    { id: "f2", name: "", type: "application/pdf", size: "5" },
  ] });
  assert.equal(share.id, "abc_1");
  assert.deepEqual(share.files.map((file) => file.name), ["photo.jpg", "fichier-2.pdf"]);
  assert.equal(share.files[1].size, 5);
  assert.equal(share.createdAt, "2026-11-29T10:00:00.000Z");
});

test("normalizeShare rejects invalid ids and empty shares", () => {
  assert.equal(normalizeShare({ id: "a/b", text: "x" }), null);
  assert.equal(normalizeShare({ id: "ok" }), null);
  assert.equal(normalizeShare(null), null);
  assert.equal(normalizeShare({ id: "ok", files: [{ id: "bad id" }] }), null);
});

test("a link shared alone becomes the url, not duplicated text", () => {
  const share = normalizeShare({ id: "l", text: "  https://example.com/a?b=1 " });
  assert.equal(share.url, "https://example.com/a?b=1");
  assert.equal(share.text, "");
  const mixed = normalizeShare({ id: "m", text: "Lis ça https://example.com/x", subject: "Article" });
  assert.equal(mixed.url, "https://example.com/x");
  assert.equal(mixed.text, "Lis ça https://example.com/x");
  assert.equal(normalizeShare({ id: "j", url: "javascript:alert(1)", text: "hi" }).url, "");
});

test("the full shared text and a link at its end survive normalization", () => {
  const url = "https://example.com/article?source=mobile&view=full";
  const text = `${"x".repeat(200_001)}\n${url}`;
  const share = normalizeShare({ id: "t", text });
  assert.equal(share.text, text);
  assert.equal(share.url, url);
});

test("file count and size limits", () => {
  const files = Array.from({ length: SHARE_MAX_FILES + 3 }, (_, index) => ({ id: `f${index}`, name: `f${index}.txt`, size: 1 }));
  files[0].size = SHARE_MAX_FILE_BYTES + 1;
  const share = normalizeShare({ id: "many", files });
  assert.equal(share.files.length, SHARE_MAX_FILES);
  assert.equal(share.skipped, 3);
  assert.equal(share.files[0].tooLarge, true);
  assert.equal(share.files[1].tooLarge, false);
  assert.equal(normalizeShare({ id: "n", files: [{ id: "a", tooLarge: true, size: null }] }).files[0].tooLarge, true);
});

test("safeShareName strips paths and control characters", () => {
  assert.equal(safeShareName("../../etc/passwd"), "passwd");
  assert.equal(safeShareName("a\u0000b<c>.pdf"), "abc.pdf");
  assert.equal(safeShareName(".hidden"), "hidden");
  assert.equal(safeShareName("", "image/png", 2), "image-3.png");
  const long = safeShareName(`${"x".repeat(200)}.jpeg`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".jpeg"));
});

test("pendingShares sorts oldest first and drops invalid entries", () => {
  const list = pendingShares([{ id: "b", text: "2", createdAt: 2000 }, { id: "x/" }, { id: "a", text: "1", createdAt: 1000 }]);
  assert.deepEqual(list.map((share) => share.id), ["a", "b"]);
  assert.deepEqual(pendingShares("nope"), []);
});

test("isImageShare by type or extension", () => {
  assert.equal(isImageShare({ type: "image/heic" }), true);
  assert.equal(isImageShare({ type: "", name: "IMG.JPG" }), true);
  assert.equal(isImageShare({ type: "application/pdf", name: "a.pdf" }), false);
});

test("shareTargets keeps writable agents, recent first, searchable", () => {
  const sessions = [
    { id: "a", name: "Alpha", assistant: "claude", lastActivityAt: "2026-11-01T00:00:00Z" },
    { id: "b", name: "Beta", assistant: "codex", projectId: "p1" },
    { id: "c", name: "Shell", assistant: "shell" },
    { id: "d", name: "Read only", assistant: "claude", canDrive: false },
    { id: "e", name: "Old", assistant: "claude", archived: true },
  ];
  const projects = [{ id: "p1", name: "Noyau" }];
  assert.deepEqual(shareTargets(sessions, { projects }).map((session) => session.id), ["a", "b"]);
  assert.deepEqual(shareTargets(sessions, { projects, recent: { b: Date.now() } }).map((session) => session.id), ["b", "a"]);
  assert.deepEqual(shareTargets(sessions, { projects, query: "noy" }).map((session) => session.id), ["b"]);
  assert.deepEqual(shareTargets(sessions, { projects, query: "CODEX" }).map((session) => session.id), ["b"]);
  assert.deepEqual(shareTargets(null), []);
});

test("buildShareMessage orders note, content and attachment lines", () => {
  const share = normalizeShare({ id: "s", subject: "Facture", text: "Voir https://example.com", files: [{ id: "f", name: "a.pdf" }] });
  const text = buildShareMessage({ note: " Range ça ", share, attachments: [{ path: "/u/a.pdf" }, { path: "/u/b.png" }] });
  assert.equal(text, "Range ça\n\nFacture\n\nVoir https://example.com\n\nFichier joint : /u/a.pdf\nFichier joint : /u/b.png");
  const attached = buildShareMessage({ share, textAttached: true, attachments: [{ path: "/u/t.txt" }] });
  assert.equal(attached, "Facture\n\nhttps://example.com\n\nFichier joint : /u/t.txt");
  const link = buildShareMessage({ share: normalizeShare({ id: "l", url: "https://x.dev" }) });
  assert.equal(link, "https://x.dev");
});

test("shareSendError maps network, size and access failures", () => {
  const messages = { network: "net", forbidden: "nope", tooLarge: "big" };
  assert.equal(shareSendError({ network: true }, messages), "net");
  assert.equal(shareSendError({ status: 413 }, messages), "big");
  assert.equal(shareSendError({ status: 413, message: "Fichier trop volumineux (maximum 500 Mo)." }, messages), "Fichier trop volumineux (maximum 500 Mo).");
  assert.equal(shareSendError({ status: 400, message: "Session invalide." }, messages), "nope");
  assert.equal(shareSendError({ status: 500, message: "boom" }, messages), "boom");
});
