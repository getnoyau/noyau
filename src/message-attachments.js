// SPDX-License-Identifier: AGPL-3.0-only
// Pièces jointes d'un message envoyé : lignes « Fichier joint : /chemin » et chemins d'upload bruts, affichés en pastilles.
const LABELED = /^(?:Fichier joint|Attached file|Archivo adjunto|Angehängte Datei|Image jointe|Attached image)\s*:\s*(\/\S+)\s*$/i;
const UPLOAD_PATH = /(?:^|\s)(\/\S*\/\.data\/uploads\/[^\s/]+)(?=\s|$)/g;

// Nom lisible : retire le préfixe « <session>-<horodatage>-<hex>- » ajouté par le serveur.
export function attachmentName(filePath) {
  const base = String(filePath || "").split("/").pop() || "";
  const match = /^noyau-[a-z]+-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+-[0-9a-f]{6}(?:-(.+))?(\.[A-Za-z0-9]{1,10})$/.exec(base);
  if (!match) return base;
  return match[1] ? `${match[1]}${match[2]}` : `fichier${match[2]}`;
}

export function isImagePath(filePath) {
  return /\.(png|jpe?g|gif|webp|avif|heic)$/i.test(String(filePath || ""));
}

export function splitAttachments(text) {
  const files = [];
  const add = (file) => { if (!files.includes(file)) files.push(file); };
  const lines = String(text || "").split("\n").filter((line) => {
    const match = LABELED.exec(line.trim());
    if (match) { add(match[1]); return false; }
    return true;
  });
  const body = lines.join("\n").replace(UPLOAD_PATH, (whole, file) => { add(file); return whole.startsWith(" ") || whole.startsWith("\t") ? whole[0] : ""; });
  return { text: files.length ? body.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() : String(text || ""), files };
}

// A file this profile attached can be previewed like a project file; others' uploads stay plain chips.
// Without profileId (file still in the composer, so just uploaded from here) no owner check: it may sit in the agent owner's folder.
export function uploadPreview(filePath, profileId) {
  const match = /\/\.data\/uploads\/profiles\/([\w-]+)\/(\w[\w.-]{0,200})$/.exec(String(filePath || ""));
  if (!match || (profileId !== undefined && match[1] !== String(profileId).replace(/[^\w-]/g, "_"))) return null;
  const extension = /\.[A-Za-z0-9]{1,10}$/.exec(match[2])?.[0].toLowerCase() || "";
  return { name: attachmentName(filePath), extension, src: `/api/uploads/files/${encodeURIComponent(match[2])}` };
}
