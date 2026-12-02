// SPDX-License-Identifier: AGPL-3.0-only
// Coffre Obsidian sur l'ordinateur (File System Access API, Chrome et Edge de bureau). Le dossier choisi est
// gardé dans IndexedDB par liaison ; le serveur planifie (server/obsidian-sync.js), le navigateur lit les
// fichiers demandés puis applique les écritures, renommages et mises en corbeille (.trash du coffre).

import { tr } from "./i18n.js";

const DB = "noyau-obsidian";
const STORE = "vaults";
const BATCH_FILES = 150;
const BATCH_BYTES = 24 * 1024 * 1024;
const MAX_ROUNDS = 400;
const MAX_ENTRIES = 20_000;

export const localVaultSupported = () => typeof window !== "undefined" && typeof window.showDirectoryPicker === "function" && window.isSecureContext !== false;

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function store(mode, work) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export const saveVaultHandle = (linkId, handle) => store("readwrite", (objects) => objects.put(handle, linkId));
export const loadVaultHandle = (linkId) => store("readonly", (objects) => objects.get(linkId)).catch(() => null);
export const forgetVaultHandle = (linkId) => store("readwrite", (objects) => objects.delete(linkId)).catch(() => {});

export async function pickVault() {
  return window.showDirectoryPicker({ id: "noyau-obsidian", mode: "readwrite" });
}

// « granted », « prompt » ou « denied » ; ask = true seulement depuis un geste de la personne.
export async function vaultPermission(handle, ask = false) {
  if (!handle?.queryPermission) return "granted";
  const options = { mode: "readwrite" };
  const state = await handle.queryPermission(options);
  if (state === "granted" || !ask) return state;
  return handle.requestPermission(options);
}

const hidden = (name) => name.startsWith(".") || name === "node_modules";

async function listVault(root) {
  const entries = [];
  const handles = new Map();
  const walk = async (dir, prefix) => {
    for await (const [name, handle] of dir.entries()) {
      if (hidden(name)) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "directory") { await walk(handle, rel); continue; }
      const file = await handle.getFile();
      entries.push({ path: rel, mtime: file.lastModified, size: file.size });
      handles.set(rel, handle);
      if (entries.length > MAX_ENTRIES) throw new Error(tr("Coffre trop volumineux."));
    }
  };
  await walk(root, "");
  return { entries, handles };
}

async function attachmentSetting(root) {
  try {
    const config = await root.getDirectoryHandle(".obsidian");
    const file = await (await config.getFileHandle("app.json")).getFile();
    const value = JSON.parse(await file.text()).attachmentFolderPath;
    return typeof value === "string" ? value : "/";
  } catch { return "/"; }
}

async function directory(root, parts, create) {
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return dir;
}

const split = (rel) => { const parts = rel.split("/"); return { dirs: parts.slice(0, -1), name: parts.at(-1) }; };

async function writeFile(root, rel, data) {
  const { dirs, name } = split(rel);
  const dir = await directory(root, dirs, true);
  const handle = await dir.getFileHandle(name, { create: true });
  // createWritable écrit dans un fichier d'échange remplacé à close() : écriture atomique.
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
  const file = await handle.getFile();
  return { path: rel, mtime: file.lastModified, size: file.size };
}

async function exists(dir, name) {
  try { await dir.getFileHandle(name); return true; } catch { return false; }
}

// Déplacement : move() si disponible, sinon copie puis suppression de l'original.
async function moveFile(root, from, toDirs, toName) {
  const source = split(from);
  const sourceDir = await directory(root, source.dirs, false);
  const handle = await sourceDir.getFileHandle(source.name);
  const targetDir = await directory(root, toDirs, true);
  if (await exists(targetDir, toName)) throw new Error(tr("Destination déjà présente dans le coffre."));
  if (typeof handle.move === "function") {
    try { await handle.move(targetDir, toName); return; } catch { /* move() partiel selon le navigateur : copie */ }
  }
  const data = await handle.getFile();
  const copy = await targetDir.getFileHandle(toName, { create: true });
  const writable = await copy.createWritable();
  await writable.write(data);
  await writable.close();
  await sourceDir.removeEntry(source.name);
}

async function trashFile(root, rel) {
  const { name } = split(rel);
  const trash = await directory(root, [".trash"], true);
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let target = name;
  for (let index = 2; await exists(trash, target); index += 1) target = `${base} ${index}${ext}`;
  try { await moveFile(root, rel, [".trash"], target); } catch (error) { if (error?.name !== "NotFoundError") throw error; }
}

async function applyOps(root, ops) {
  const written = [];
  const errors = [];
  for (const op of ops || []) {
    try {
      if (op.type === "rename") { const target = split(op.to); await moveFile(root, op.from, target.dirs, target.name); }
      else if (op.type === "trash") await trashFile(root, op.path);
      else if (op.type === "write") {
        let data = op.text;
        if (op.fileId) {
          const response = await fetch(`/api/notes/files/${op.fileId}/${encodeURIComponent(op.name || "fichier")}`, { credentials: "same-origin" });
          if (!response.ok) throw new Error(tr("Pièce jointe introuvable dans Noyau."));
          data = await response.blob();
        }
        written.push(await writeFile(root, op.path, data));
      }
    } catch (error) {
      errors.push({ path: op.path || op.to, error: error?.message || String(error) });
    }
  }
  return { written, errors };
}

const form = (manifest, uploads = []) => {
  const body = new FormData();
  body.append("manifest", JSON.stringify(manifest));
  for (const upload of uploads) body.append("files", upload.file, upload.path);
  return body;
};

/** Passe complète : manifeste, envoi des contenus demandés par lots, opérations, confirmation. */
export async function syncLocalVault({ api, linkId, handle, onProgress = () => {} }) {
  const root = handle || await loadVaultHandle(linkId);
  if (!root) throw Object.assign(new Error(tr("Dossier du coffre à choisir à nouveau sur cet ordinateur.")), { code: "no-handle" });
  if (await vaultPermission(root) !== "granted") throw Object.assign(new Error(tr("Accès au dossier du coffre à autoriser à nouveau.")), { code: "permission" });
  onProgress({ step: "list" });
  const { entries, handles } = await listVault(root);
  const attachmentFolder = await attachmentSetting(root);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const sent = new Set();
  let uploads = [];
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const value = await api(`/api/notes-sync/obsidian/links/${linkId}/plan`, { method: "POST", body: form({ entries: [...byPath.values()], attachmentFolder }, uploads) });
    if (!value.need) {
      onProgress({ step: "write", total: value.ops?.length || 0 });
      const { written, errors } = await applyOps(root, value.ops);
      await api(`/api/notes-sync/obsidian/links/${linkId}/commit`, { method: "POST", body: form({ written, result: value.result, errors }) });
      return { ...value.result, errors: [...(value.result?.errors || []), ...errors] };
    }
    // Contenus demandés, par lots ; la taille lue fait foi si le fichier a changé depuis la liste.
    uploads = [];
    let bytes = 0;
    for (const rel of value.need) {
      const fileHandle = handles.get(rel);
      if (!fileHandle) continue;
      const file = await fileHandle.getFile();
      if (uploads.length && (uploads.length >= BATCH_FILES || bytes + file.size > BATCH_BYTES)) break;
      byPath.set(rel, { path: rel, mtime: file.lastModified, size: file.size });
      uploads.push({ path: rel, file });
      bytes += file.size;
    }
    const fresh = uploads.filter((upload) => !sent.has(`${upload.path}:${upload.file.size}:${upload.file.lastModified}`));
    if (!fresh.length) throw new Error(tr("Le coffre change pendant la synchro : réessayez dans un instant."));
    for (const upload of uploads) sent.add(`${upload.path}:${upload.file.size}:${upload.file.lastModified}`);
    onProgress({ step: "upload", done: sent.size, total: sent.size + value.need.length - uploads.length });
  }
  throw new Error(tr("Synchro interrompue : trop d'allers-retours."));
}

// Ouverture des Notes : coffres de cet ordinateur en automatique, sans fenêtre d'autorisation.
export async function autoSyncLocalVaults(api) {
  if (!localVaultSupported()) return 0;
  const status = await api("/api/notes-sync/obsidian").catch(() => null);
  let count = 0;
  for (const link of status?.links || []) {
    if (link.mode !== "browser" || !link.auto || link.running) continue;
    const handle = await loadVaultHandle(link.id);
    if (!handle || await vaultPermission(handle).catch(() => "denied") !== "granted") continue;
    try { await syncLocalVault({ api, linkId: link.id, handle }); count += 1; } catch { /* rapport visible dans la fenêtre Importer */ }
  }
  return count;
}
