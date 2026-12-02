// SPDX-License-Identifier: AGPL-3.0-only
// Mentions « @ » de fichiers et de modèles : classement des chemins et références insérées dans le message.
const normalize = (value) => String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase();

// Lettres de la requête dans l'ordre, éventuellement espacées (« agcv » trouve agent-conversation).
function subsequence(text, query) {
  let index = 0;
  for (const char of text) if (char === query[index]) index += 1;
  return index === query.length;
}

export function fileScore(file, query) {
  const path = normalize(file);
  const q = normalize(query).replace(/^\.\//u, "");
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (!q) return 1000 - path.split("/").length * 10 - path.length / 100;
  if (base === q) return 900;
  if (base.startsWith(q)) return 800 - base.length / 100;
  if (path.startsWith(q)) return 700 - path.length / 100;
  if (base.includes(q)) return 600 - base.length / 100;
  if (path.includes(q)) return 500 - path.length / 100;
  if (subsequence(base, q)) return 300 - base.length / 100;
  if (subsequence(path, q)) return 200 - path.length / 100;
  return -1;
}

export function rankFiles(files, query, limit = 8) {
  return files.map((file) => ({ file, score: fileScore(file, query) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score || a.file.length - b.file.length || a.file.localeCompare(b.file))
    .slice(0, limit)
    .map((item) => item.file);
}

export const fileReference = (file) => `@${file}`;
export const modelReference = (model) => `@${model.id} (modèle ${model.engineLabel})`;
