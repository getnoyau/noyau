// SPDX-License-Identifier: AGPL-3.0-only
// Internal note links: ?session=, ?todo=, ?note= (relative, /? or full Noyau URL).
export function internalTarget(href) {
  const match = /^(?:[a-z]+:\/\/[^/?#]*)?\/?\?(.+)$/i.exec(String(href || ""));
  if (!match) return null;
  const query = new URLSearchParams(match[1].split("#")[0]);
  for (const kind of ["note", "session", "todo"]) if (query.get(kind)) return { kind, id: query.get(kind) };
  return null;
}

// The same link in a reply: only this Noyau's own address counts, and nothing beyond the id is read.
export function ownTarget(href, origin = location.origin) {
  let url;
  try { url = new URL(href, `${origin}/`); } catch { return null; }
  if (url.origin !== origin || url.pathname !== "/") return null;
  for (const kind of ["session", "todo", "note"]) if (url.searchParams.get(kind)) return { kind, id: url.searchParams.get(kind) };
  return null;
}

const OPEN_EVENTS = { session: "noyau:open-conversation", todo: "noyau:navigate-todo", note: "noyau:navigate-note" };

export function openOwnTarget({ kind, id }) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENTS[kind], { detail: { id } }));
}

export const KIND_ICON = { note: "note", session: "chat", todo: "task" };

export const internalHref = (kind, id) => `?${kind}=${encodeURIComponent(id)}`;

// Safe label in [label](link): no brackets or formatting characters.
export const linkLabel = (value) => String(value || "").replace(/[[\]\\`*_~<>]/g, "").replace(/\s+/g, " ").trim();
