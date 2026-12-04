// SPDX-License-Identifier: AGPL-3.0-only
// Derive a profile's incoming and outgoing shares from the global admin-shares list.
// Pure; covered without starting the server.

const folderOf = (share) => {
  const match = /^(?:todo|files):[^/]+\/(.+)$/.exec(share.key);
  return match ? match[1] : null;
};

// shares: listShares(); isActive(id) excludes inactive senders and recipients; nameOf(id) returns a display name.
export function sharesFor(shares, viewerId, { isActive = () => true, nameOf = (id) => id } = {}) {
  if (!viewerId || !isActive(viewerId)) return { withMe: [], byMe: [] };
  const withMe = [];
  const byMe = [];
  for (const share of shares) {
    if (share.ownerId === viewerId) {
      byMe.push({ kind: share.kind, key: share.key, projectId: share.projectId, folder: folderOf(share), label: share.label, mode: share.mode, excluded: share.excluded || [],
        users: share.users.map((user) => ({ ...user, name: user.id === "*" ? null : nameOf(user.id) })) });
      continue;
    }
    if (!isActive(share.ownerId)) continue;
    const grant = share.users.find((user) => user.id === viewerId) || (share.excluded?.includes(viewerId) ? null : share.users.find((user) => user.id === "*"));
    if (!grant) continue;
    withMe.push({ kind: share.kind, key: share.key, projectId: share.projectId, folder: folderOf(share), label: share.label, access: grant.access, ownerId: share.ownerId, ownerName: nameOf(share.ownerId) });
  }
  // A files-folder share adds nothing when the recipient already has access to the entire project.
  const projectsWithMe = new Set(withMe.filter((share) => share.kind === "project").map((share) => share.projectId));
  return { withMe: withMe.filter((share) => share.kind !== "files-folder" || !projectsWithMe.has(share.projectId)), byMe };
}
