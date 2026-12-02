// SPDX-License-Identifier: AGPL-3.0-only
// Fichiers partagés d'un projet : familles de fichiers, filtres, recherche, tri et préférences d'affichage.
export const KINDS = ["all", "image", "video", "document", "archive", "code", "other"];
export const SORT_KEYS = ["name", "size", "date", "type"];
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
export const PREFS_KEY = "noyau:files-view";

const EXTENSIONS = {
  image: "png jpg jpeg gif webp svg bmp ico avif heic heif tif tiff",
  video: "mp4 webm mov mkv avi m4v ogv",
  document: "pdf doc docx odt rtf txt md markdown csv tsv xls xlsx ods ppt pptx odp key pages numbers epub log",
  archive: "zip tar gz tgz bz2 xz 7z rar apk ipa aab dmg iso deb rpm jar",
  code: "js mjs cjs jsx ts tsx py sh bash zsh json html htm css scss sass less yml yaml xml sql rs go c cpp h hpp php rb toml ini conf diff patch java kt swift vue svelte lua dart",
};
const KIND_BY_EXTENSION = new Map(Object.entries(EXTENSIONS).flatMap(([kind, list]) => list.split(" ").map((ext) => [ext, kind])));
const DEFAULT_DIRECTION = { name: "asc", size: "desc", date: "desc", type: "asc" };

export function extensionOf(file) {
  const raw = file?.extension || (String(file?.name || "").includes(".") ? String(file.name).split(".").pop() : "");
  return String(raw).replace(/^\./, "").toLowerCase();
}

export function fileKind(file) {
  return KIND_BY_EXTENSION.get(extensionOf(file)) || "other";
}

export function countKinds(files) {
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (const file of files) { counts.all += 1; counts[fileKind(file)] += 1; }
  return counts;
}

// Insensible à la casse et aux accents : « resume » trouve « Résumé.pdf ».
const fold = (text) => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function filterFiles(files, { kind = "all", query = "" } = {}) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return files.filter((file) => (kind === "all" || fileKind(file) === kind) && words.every((word) => fold(file.name).includes(word)));
}

const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: "base" });
const time = (file) => Date.parse(file.updatedAt || "") || 0;

export function sortFiles(files, { key = "date", dir } = {}) {
  const direction = (dir || DEFAULT_DIRECTION[key] || "asc") === "desc" ? -1 : 1;
  const compare = {
    name: byName,
    size: (a, b) => (a.size || 0) - (b.size || 0) || byName(a, b),
    date: (a, b) => time(a) - time(b) || byName(a, b),
    type: (a, b) => KINDS.indexOf(fileKind(a)) - KINDS.indexOf(fileKind(b)) || extensionOf(a).localeCompare(extensionOf(b)) || byName(a, b),
  }[key] || byName;
  return [...files].sort((a, b) => direction * compare(a, b));
}

// Les dossiers suivent l'ordre alphabétique, inversé seulement pour un tri par nom décroissant.
export function sortFolders(folders, { key, dir } = {}) {
  const sorted = [...folders].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  return key === "name" && dir === "desc" ? sorted.reverse() : sorted;
}

export const defaultDirection = (key) => DEFAULT_DIRECTION[key] || "asc";
export const totalBytes = (files) => files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);

export function readPrefs(storage) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(PREFS_KEY) || "{}") || {}; } catch { saved = {}; }
  const key = SORT_KEYS.includes(saved.sort?.key) ? saved.sort.key : "date";
  const dir = saved.sort?.dir === "asc" || saved.sort?.dir === "desc" ? saved.sort.dir : defaultDirection(key);
  return { view: saved.view === "grid" ? "grid" : "list", sort: { key, dir } };
}

export function writePrefs(storage, patch) {
  const next = { ...readPrefs(storage), ...patch };
  try { storage?.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* stockage indisponible : réglage gardé le temps de la session */ }
  return next;
}

// Sépare ce qui peut partir de ce qui dépasse la taille maximale.
export function splitUploads(list, max = MAX_UPLOAD_BYTES) {
  const files = [...(list || [])].filter(Boolean);
  return { accepted: files.filter((file) => file.size <= max), tooBig: files.filter((file) => file.size > max) };
}

// Fichiers d'un collage : fichiers copiés, ou image d'une capture d'écran.
export function clipboardFiles(data) {
  if (!data) return [];
  const direct = [...(data.files || [])];
  if (direct.length) return direct;
  return [...(data.items || [])].filter((item) => item.kind === "file").map((item) => item.getAsFile()).filter(Boolean);
}

// Une capture collée s'appelle « image.png » : on lui donne un nom daté pour ne pas écraser la précédente.
export function pastedName(file, now = new Date()) {
  if (!/^image\.(png|jpe?g|gif|webp)$/i.test(file.name || "") && file.name) return file.name;
  const ext = (file.type?.split("/")[1] || "png").replace("jpeg", "jpg");
  const stamp = new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `capture-${stamp}.${ext}`;
}

// Fichiers listés : ceux du dossier ouvert, ou tous les dossiers quand on cherche ou filtre.
export function visibleEntries({ files, folders, openFolder, kind, query, sort }) {
  const searching = kind !== "all" || Boolean(String(query || "").trim());
  const pool = searching ? files : files.filter((file) => (file.folder || null) === (openFolder || null));
  return {
    searching,
    folders: searching || openFolder ? [] : sortFolders(folders, sort),
    files: sortFiles(filterFiles(pool, { kind, query }), sort),
  };
}
