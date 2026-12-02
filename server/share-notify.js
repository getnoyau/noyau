// SPDX-License-Identifier: AGPL-3.0-only
// « X a partagé Y avec vous » : qui gagne l'accès entre deux états des partages, et le texte de la notification. Pur.

const KIND_LABEL = { project: "Projet", "todo-folder": "Liste Todo", "files-folder": "Dossier de Fichiers", note: "Note", notebook: "Carnet" };

// Personnes qui reçoivent un partage (forme listShares : users avec "*" pour tout le monde, excluded = ceux qui l'ont quitté).
export function recipientsOf(share, activeIds) {
  const excluded = new Set(share.excluded || []);
  const all = share.users.find((user) => user.id === "*");
  const list = all ? activeIds.map((id) => ({ id, access: all.access })) : share.users;
  return list.filter((user) => user.id !== share.ownerId && !excluded.has(user.id) && activeIds.includes(user.id));
}

// Accès nouveaux après une modification ; un dossier de Fichiers n'est pas annoncé à qui reçoit déjà tout le projet.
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

// Même calcul pour une ressource isolée (note, carnet) : sharing avant et après.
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
    title: `${ownerName} a partagé « ${share.label} » avec vous`,
    body: `${KIND_LABEL[share.kind] || "Partage"} · ${access === "write" ? "modification" : "lecture"}`,
    url,
    target: { kind: share.kind, key: share.key },
    tag: `share-${share.kind}-${share.key}-${userId}-${now}`,
  };
}
