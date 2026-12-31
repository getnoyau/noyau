// SPDX-License-Identifier: AGPL-3.0-only
// The project page has an address: /?view=projects&project=<id>.
export function projectFromAddress(search) {
  const query = new URLSearchParams(search);
  return query.get("view") === "projects" ? query.get("project") || null : null;
}

// Address to keep once the page shows something else than the project it names, or null when it is still right.
export function addressWithoutClosedProject(href, { view, projectId }) {
  const url = new URL(href);
  const named = projectFromAddress(url.search);
  if (!named || (view === "projects" && named === projectId)) return null;
  for (const name of ["project", "tab", "entry"]) url.searchParams.delete(name);
  return `${url.pathname}${url.search}${url.hash}`;
}

// A project that does not exist, or is no longer shared with this profile, leaves the project list on screen.
export const knownProjectId = (projects, id) => (projects.some((project) => project.id === id) ? id : null);
