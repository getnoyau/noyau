// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import {
  formatFileBytes,
  getFileIcon,
  getFileCategory,
  getMimeType,
  attachFileDeliveries,
  detectProjectFiles,
  mergeFiles,
  parseCsvRows
} from "../apps/web/src/project-file-utils.js";

test("formatFileBytes formats bytes properly in French", () => {
  assert.equal(formatFileBytes(0), "0 o");
  assert.equal(formatFileBytes(500), "500 o");
  assert.equal(formatFileBytes(1024), "1.0 Ko");
  assert.equal(formatFileBytes(1024 * 1024 * 2.5), "2.5 Mo");
});

test("getFileIcon and getFileCategory categorize extensions correctly", () => {
  assert.equal(getFileIcon(".png"), "🖼️");
  assert.equal(getFileCategory(".png"), "image");
  assert.equal(getMimeType(".png"), "image/png");

  assert.equal(getFileIcon(".pdf"), "📕");
  assert.equal(getFileCategory(".pdf"), "pdf");
  assert.equal(getMimeType(".pdf"), "application/pdf");

  assert.equal(getFileIcon(".mp4"), "🎬");
  assert.equal(getFileCategory(".mp4"), "video");

  assert.equal(getFileIcon(".mp3"), "🎵");
  assert.equal(getFileCategory(".mp3"), "audio");

  assert.equal(getFileIcon(".csv"), "📊");
  assert.equal(getFileCategory(".csv"), "csv");

  assert.equal(getFileIcon(".zip"), "📦");
  assert.equal(getFileCategory(".apk"), "other");
});

test("detectProjectFiles finds files mentioned in agent messages", () => {
  const files = [
    { name: "carte-liste-mobile.png", size: 383140 },
    { name: "noyau-0.155.0-ios-developpement.ipa", size: 16906449 },
    { name: "rapport.pdf", size: 54000 }
  ];

  const msg1 = "J'ai déposé le fichier carte-liste-mobile.png dans les fichiers partagés.";
  const detected1 = detectProjectFiles(msg1, files);
  assert.equal(detected1.length, 1);
  assert.equal(detected1[0].name, "carte-liste-mobile.png");

  const msg2 = "Voici les livrables : `carte-liste-mobile.png` et `noyau-0.155.0-ios-developpement.ipa`.";
  const detected2 = detectProjectFiles(msg2, files);
  assert.equal(detected2.length, 2);

  const msg3 = "Aucun fichier déposé ici.";
  const detected3 = detectProjectFiles(msg3, files);
  assert.equal(detected3.length, 0);
});

test("parseCsvRows parses simple and quoted CSV content", () => {
  const csv = "Nom,Prenom,Age\nDupont,Jean,30\n\"Martin, Jr.\",Claire,25";
  const parsed = parseCsvRows(csv);
  assert.deepEqual(parsed.headers, ["Nom", "Prenom", "Age"]);
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows[1], ["Martin, Jr.", "Claire", "25"]);
});

test("attachFileDeliveries links each deposit to the reply that follows it", () => {
  const messages = [{ direction: "in", at: 100, stableId: "a" }, { direction: "out", at: 200, stableId: "b" }, { direction: "out", at: 400, stableId: "c" }];
  const deliveries = [{ projectId: "p", name: "old.pdf", at: 50 }, { projectId: "p", name: "mid.pdf", at: 300 }, { projectId: "p", name: "late.pdf", at: 500 }];
  const live = { projectId: "p", name: "mid.pdf", size: 9 };
  const attached = attachFileDeliveries(messages, deliveries, [live]);
  // late.pdf waits for the reply that follows: attaching it to an older reply showed it in the wrong place.
  assert.deepEqual([...attached.keys()], ["c"]);
  assert.deepEqual(attached.get("c").map((file) => file.name), ["mid.pdf"]);
  assert.equal(attached.get("c")[0], live);
  assert.deepEqual(mergeFiles([{ name: "mid.pdf" }], attached.get("c")).map((file) => file.name), ["mid.pdf"]);
});

test("attachFileDeliveries matches a same-second deposit when the engine truncates message timestamps to whole seconds", () => {
  const messages = [
    { direction: "in", at: "2026-12-04T13:30:52Z", stableId: "in-1" },
    { direction: "out", at: "2026-12-04T13:31:03Z", stableId: "out-1" },
  ];
  const deliveries = [{ projectId: "p", name: "pack.zip", at: "2026-12-04T13:31:03.686Z" }];
  const attached = attachFileDeliveries(messages, deliveries);
  assert.deepEqual(attached.get("out-1")?.map((file) => file.name), ["pack.zip"]);
});

test("attachFileDeliveries puts a relayed file on the reply the server chose, once", () => {
  const messages = [
    { direction: "in", at: 100, stableId: "a" },
    { direction: "out", at: 200, stableId: "b", text: "Working on it" },
    { direction: "out", at: 400, stableId: "c", text: "Here is clip.mp4" },
  ];
  const own = { projectId: "p", name: "clip.mp4", at: 300 };
  const relayed = { projectId: "q", name: "clip.mp4", at: 150, replyAt: 400 };
  assert.deepEqual([...attachFileDeliveries(messages, [relayed])], [["c", [relayed]]]);
  assert.deepEqual(attachFileDeliveries(messages, [own, relayed]).get("c"), [own]);
  // The reply is not on the loaded page.
  assert.equal(attachFileDeliveries(messages, [{ ...relayed, replyAt: 50 }]).size, 0);
});
