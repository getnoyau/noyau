// SPDX-License-Identifier: AGPL-3.0-only
// Internal note links: ?session=, ?todo=, ?note= (relative, /? or full Noyau URL).
export function internalTarget(href) {
  const match = /^(?:[a-z]+:\/\/[^/?#]*)?\/?\?(.+)$/i.exec(String(href || ""));
  if (!match) return null;
  const query = new URLSearchParams(match[1].split("#")[0]);
  for (const kind of ["note", "session", "todo"]) if (query.get(kind)) return { kind, id: query.get(kind) };
  return null;
}

export const KIND_ICON = { note: "note", session: "chat", todo: "task" };

export const internalHref = (kind, id) => `?${kind}=${encodeURIComponent(id)}`;

// Safe label in [label](link): no brackets or formatting characters.
export const linkLabel = (value) => String(value || "").replace(/[[\]\\`*_~<>]/g, "").replace(/\s+/g, " ").trim();
