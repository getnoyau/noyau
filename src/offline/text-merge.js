// SPDX-License-Identifier: AGPL-3.0-only
// Fusion à trois voies d'un texte (diff3 par lignes) : base = dernière version synchronisée commune.
// Les changements de passages distincts se combinent ; un même passage changé des deux côtés est un conflit.
// Sans dépendance au navigateur : partagé par le moteur hors ligne et testable sous Node.

const MAX_CELLS = 4_000_000;

const lines = (text) => String(text ?? "").replace(/\r\n?/g, "\n").split("\n");

// Hunks qui transforment base en other : { start, end, lines } remplace base[start:end].
function hunks(base, other) {
  let head = 0;
  while (head < base.length && head < other.length && base[head] === other[head]) head += 1;
  let tail = 0;
  while (tail < base.length - head && tail < other.length - head && base[base.length - 1 - tail] === other[other.length - 1 - tail]) tail += 1;
  const a = base.slice(head, base.length - tail);
  const b = other.slice(head, other.length - tail);
  if (!a.length && !b.length) return [];
  if (!a.length || !b.length || a.length * b.length > MAX_CELLS) return [{ start: head, end: head + a.length, lines: b }];
  // LCS par programmation dynamique sur la partie qui diffère seulement.
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0, open = null;
  const flush = () => { if (open) { out.push(open); open = null; } };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { flush(); i += 1; j += 1; continue; }
    if (!open) open = { start: head + i, end: head + i, lines: [] };
    if (j < b.length && (i >= a.length || table[i * width + j + 1] >= table[(i + 1) * width + j])) { open.lines.push(b[j]); j += 1; }
    else { i += 1; open.end = head + i; }
  }
  flush();
  return out;
}

const touches = (a, b) => (a.start < b.end && b.start < a.end) || a.start === b.start
  || ((a.start === a.end || b.start === b.end) && (a.start === b.end || b.start === a.end));

// Remplace base[start:end] par les lignes d'un côté, en rejouant les hunks de ce côté dans la plage.
function sideText(base, start, end, list) {
  const out = [];
  let at = start;
  for (const hunk of list) { out.push(...base.slice(at, hunk.start), ...hunk.lines); at = hunk.end; }
  out.push(...base.slice(at, end));
  return out;
}

const same = (a, b) => a.length === b.length && a.every((line, index) => line === b[index]);

/**
 * mergeText(base, server, mine, { prefer }) → { clean, text, conflicts: [{ base, server, mine }] }
 * prefer : "server" (défaut) ou "mine", côté retenu dans `text` pour chaque passage en conflit.
 */
export function mergeText(base, server, mine, { prefer = "server" } = {}) {
  const source = lines(base), theirs = lines(server), ours = lines(mine);
  if (String(server ?? "") === String(mine ?? "")) return { clean: true, text: String(mine ?? ""), conflicts: [] };
  const tagged = [...hunks(source, theirs).map((hunk) => ({ ...hunk, side: "server" })), ...hunks(source, ours).map((hunk) => ({ ...hunk, side: "mine" }))]
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  const conflicts = [];
  let at = 0;
  for (let index = 0; index < tagged.length;) {
    const group = [tagged[index]];
    let start = tagged[index].start, end = tagged[index].end;
    index += 1;
    while (index < tagged.length && group.some((hunk) => touches(hunk, tagged[index]))) { group.push(tagged[index]); end = Math.max(end, tagged[index].end); index += 1; }
    out.push(...source.slice(at, start));
    const serverSide = group.filter((hunk) => hunk.side === "server");
    const mineSide = group.filter((hunk) => hunk.side === "mine");
    if (!serverSide.length || !mineSide.length) out.push(...sideText(source, start, end, group));
    else {
      const left = sideText(source, start, end, serverSide);
      const right = sideText(source, start, end, mineSide);
      if (same(left, right)) out.push(...left);
      else {
        conflicts.push({ base: source.slice(start, end).join("\n"), server: left.join("\n"), mine: right.join("\n") });
        out.push(...(prefer === "mine" ? right : left));
      }
    }
    at = end;
  }
  out.push(...source.slice(at));
  return { clean: conflicts.length === 0, text: out.join("\n"), conflicts };
}

// Ensembles (étiquettes) : ajouts et retraits des deux côtés appliqués, jamais de conflit.
export function mergeSet(base = [], server = [], mine = []) {
  const before = new Set(base || []);
  const removed = new Set([...before].filter((item) => !(mine || []).includes(item) || !(server || []).includes(item)));
  const out = [];
  for (const item of [...(server || []), ...(mine || [])]) if (!removed.has(item) && !out.includes(item)) out.push(item);
  return out;
}
