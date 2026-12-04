// SPDX-License-Identifier: AGPL-3.0-only
// Références de tâches (*7B40) dans les messages : deviennent des liens ?todo=7B40 quand la tâche existe.
export function todoRef(id) {
  return `*${String(id || "").split("-").pop().slice(-4).toUpperCase()}`;
}

const REF = /(^|[^\w*])\*([0-9A-Fa-f]{4})(?!\w)/g;
const SKIP = new Set(["link", "linkReference", "inlineCode", "code", "math", "inlineMath", "html"]);

export function todoRefUrl(ref) {
  return `?todo=${String(ref).replace(/^\*/, "").toUpperCase()}`;
}

// Lien produit par remarkTodoRefs : renvoie la référence *XXXX, sinon null.
export function todoRefFromHref(href) {
  const match = /^\?todo=\*?([0-9A-Fa-f]{4})$/.exec(String(href || ""));
  return match ? `*${match[1].toUpperCase()}` : null;
}

function link(ref) {
  return { type: "link", url: todoRefUrl(ref), data: { todoRef: true }, children: [{ type: "text", value: ref }] };
}

function splitText(value, known) {
  const parts = [];
  let last = 0;
  for (const match of value.matchAll(REF)) {
    const ref = `*${match[2].toUpperCase()}`;
    if (!known.has(ref)) continue;
    const start = match.index + match[1].length;
    if (start > last) parts.push({ type: "text", value: value.slice(last, start) });
    parts.push(link(ref));
    last = start + ref.length;
  }
  if (!parts.length) return null;
  if (last < value.length) parts.push({ type: "text", value: value.slice(last) });
  return parts;
}

function walk(node, known) {
  if (!node.children || SKIP.has(node.type)) return;
  const next = [];
  for (const child of node.children) {
    // « *96E3* » est lu comme de l'italique : on y retrouve la référence.
    const only = child.type === "emphasis" && child.children?.length === 1 && child.children[0].type === "text" ? child.children[0].value : null;
    if (only && /^[0-9A-Fa-f]{4}$/.test(only) && known.has(`*${only.toUpperCase()}`)) {
      next.push(link(`*${only.toUpperCase()}`));
      continue;
    }
    if (child.type === "text") {
      const parts = splitText(child.value, known);
      if (parts) { next.push(...parts); continue; }
    }
    walk(child, known);
    next.push(child);
  }
  node.children = next;
}

export function remarkTodoRefs(options = {}) {
  const known = options.known instanceof Set ? options.known : new Set();
  return (tree) => { if (known.size) walk(tree, known); };
}
