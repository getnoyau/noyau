// SPDX-License-Identifier: AGPL-3.0-only
// "X shared Y with you": who gains access between two states of the shares, and the notification text. Pure.

const KIND_LABEL = { project: "Project", "todo-folder": "Todo list", "files-folder": "Files folder", note: "Note", notebook: "Notebook" };

// People who receive a share (listShares shape: users with "*" for everyone, excluded = those who left it).
function recipientsOf(share, activeIds) {
  const excluded = new Set(share.excluded || []);
  const all = share.users.find((user) => user.id === "*");
  const list = all ? activeIds.map((id) => ({ id, access: all.access })) : share.users;
  return list.filter((user) => user.id !== share.ownerId && !excluded.has(user.id) && activeIds.includes(user.id));
}

// New access after a change; a Files folder is not announced to someone who already receives the whole project.
export function newGrants(before, after, { activeIds }) {
  const had = new Map(before.map((share) => [`${share.kind}|${share.key}`, new Set(recipientsOf(share, activeIds).map((user) => user.id))]));
  const projectReaders = new Map(after.filter((share) => share.kind === "project").map((share) => [share.projectId, new Set(recipientsOf(share, activeIds).map((user) => user.id))]));
  const out = [];
  for (const share of after) {
    const previous = had.get(`${share.kind}|${share.key}`) || new Set();
    for (const user of recipientsOf(share, activeIds)) {
      if (previous.has(user.id)) continue;
      if (share.kind === "files-folder" && projectReaders.get(share.projectId)?.has(user.id)) continue;
      out.push({ share, userId: user.id, access: user.access });
    }
  }
  return out;
}

// Same computation for a single resource (note, notebook): sharing before and after.
export function sharingAsShare(sharing, ownerId) {
  const users = sharing?.mode === "everyone" ? [{ id: "*", access: sharing.access || "write" }] : sharing?.mode === "users" ? sharing.users || [] : [];
  return { ownerId, users, excluded: sharing?.excluded || [] };
}

export function shareNotice({ share, userId, access }, ownerName, now = Date.now()) {
  const url = share.kind === "note" ? `/?view=notes&note=${encodeURIComponent(share.key)}`
    : share.kind === "notebook" ? "/?view=notes"
      : `/?view=shared&share=${encodeURIComponent(share.key)}`;
  return {
    kind: "share",
    level: "info",
    title: `${ownerName} shared “${share.label}” with you`,
    body: `${KIND_LABEL[share.kind] || "Share"} · ${access === "write" ? "can edit" : "can view"}`,
    url,
    target: { kind: share.kind, key: share.key },
    tag: `share-${share.kind}-${share.key}-${userId}-${now}`,
  };
}
