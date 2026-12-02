import test from "node:test";
import assert from "node:assert/strict";
import { clipboardFiles, countKinds, fileKind, filterFiles, pastedName, readPrefs, sortFiles, sortFolders, splitUploads, totalBytes, visibleEntries, writePrefs } from "./files-logic.js";

const files = [
  { name: "Résumé final.pdf", size: 3000, updatedAt: "2026-11-20T10:00:00Z", extension: ".pdf" },
  { name: "capture 10.png", size: 500, updatedAt: "2026-11-25T10:00:00Z", extension: ".png", folder: "Maquettes" },
  { name: "capture 2.png", size: 900, updatedAt: "2026-11-21T10:00:00Z", extension: ".png" },
  { name: "build.zip", size: 90000, updatedAt: "2026-11-22T10:00:00Z" },
  { name: "demo.MOV", size: 40000, updatedAt: "2026-11-23T10:00:00Z" },
  { name: "app.tsx", size: 120, updatedAt: "2026-11-24T10:00:00Z", extension: ".tsx" },
  { name: "LICENSE", size: 10, updatedAt: "2026-11-19T10:00:00Z" },
];

test("chaque fichier tombe dans une famille, extension prise du nom au besoin", () => {
  assert.deepEqual(files.map(fileKind), ["document", "image", "image", "archive", "video", "code", "other"]);
  assert.deepEqual(countKinds(files), { all: 7, image: 2, video: 1, document: 1, archive: 1, code: 1, other: 1 });
  assert.equal(totalBytes(files), 134530);
});

test("recherche insensible aux accents et à la casse, combinée au filtre", () => {
  assert.deepEqual(filterFiles(files, { query: "resume" }).map((f) => f.name), ["Résumé final.pdf"]);
  assert.deepEqual(filterFiles(files, { query: "CAPTURE 1" }).map((f) => f.name), ["capture 10.png"]);
  assert.deepEqual(filterFiles(files, { kind: "image", query: "2" }).map((f) => f.name), ["capture 2.png"]);
  assert.equal(filterFiles(files, { kind: "video", query: "zzz" }).length, 0);
});

test("tri par nom (ordre naturel), taille, date et type, dans les deux sens", () => {
  const names = (list) => list.map((f) => f.name);
  assert.deepEqual(names(sortFiles(files, { key: "name", dir: "asc" })).slice(0, 3), ["app.tsx", "build.zip", "capture 2.png"]);
  assert.equal(sortFiles(files, { key: "size", dir: "desc" })[0].name, "build.zip");
  assert.equal(sortFiles(files, { key: "size", dir: "asc" })[0].name, "LICENSE");
  assert.equal(sortFiles(files, { key: "date" })[0].name, "capture 10.png");
  assert.deepEqual(names(sortFiles(files, { key: "type", dir: "asc" })), ["capture 2.png", "capture 10.png", "demo.MOV", "Résumé final.pdf", "build.zip", "app.tsx", "LICENSE"]);
  assert.deepEqual(sortFolders(["b", "A", "c"], { key: "name", dir: "desc" }), ["c", "b", "A"]);
  assert.deepEqual(sortFolders(["b", "A"], { key: "size", dir: "desc" }), ["A", "b"]);
});

test("préférences de vue et de tri mémorisées, valeurs inconnues ignorées", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.deepEqual(readPrefs(storage), { view: "list", sort: { key: "date", dir: "desc" } });
  writePrefs(storage, { view: "grid" });
  writePrefs(storage, { sort: { key: "name", dir: "asc" } });
  assert.deepEqual(readPrefs(storage), { view: "grid", sort: { key: "name", dir: "asc" } });
  store.set("noyau:files-view", JSON.stringify({ view: "mosaic", sort: { key: "colour" } }));
  assert.deepEqual(readPrefs(storage), { view: "list", sort: { key: "date", dir: "desc" } });
  store.set("noyau:files-view", "{cassé");
  assert.equal(readPrefs(storage).view, "list");
});

test("envoi : les fichiers trop lourds sont écartés avec leur nom", () => {
  const { accepted, tooBig } = splitUploads([{ name: "a", size: 10 }, { name: "b", size: 600 }, null], 500);
  assert.deepEqual(accepted.map((f) => f.name), ["a"]);
  assert.deepEqual(tooBig.map((f) => f.name), ["b"]);
});

test("collage : fichiers copiés ou capture d'écran, capture renommée avec la date", () => {
  const shot = { name: "image.png", type: "image/png" };
  assert.deepEqual(clipboardFiles({ files: [], items: [{ kind: "string" }, { kind: "file", getAsFile: () => shot }] }), [shot]);
  assert.deepEqual(clipboardFiles({ files: [], items: [{ kind: "string" }] }), []);
  assert.equal(pastedName(shot, "2026-11-27T09:30:05Z"), "capture-2026-11-27-09-30-05.png");
  assert.equal(pastedName({ name: "rapport.pdf", type: "application/pdf" }), "rapport.pdf");
});

test("liste visible : dossier ouvert, ou tout le projet quand on cherche ou filtre", () => {
  const sort = { key: "name", dir: "asc" };
  const root = visibleEntries({ files, folders: ["Maquettes"], openFolder: null, kind: "all", query: "", sort });
  assert.equal(root.searching, false);
  assert.deepEqual(root.folders, ["Maquettes"]);
  assert.ok(!root.files.some((f) => f.folder));
  assert.deepEqual(visibleEntries({ files, folders: ["Maquettes"], openFolder: "Maquettes", kind: "all", query: "", sort }).files.map((f) => f.name), ["capture 10.png"]);
  const found = visibleEntries({ files, folders: ["Maquettes"], openFolder: null, kind: "image", query: "", sort });
  assert.equal(found.searching, true);
  assert.deepEqual(found.folders, []);
  assert.deepEqual(found.files.map((f) => f.name), ["capture 2.png", "capture 10.png"]);
});
