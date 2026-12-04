// SPDX-License-Identifier: AGPL-3.0-only
// Links between playbooks (a goal tracked on a project) and skills (reusable know-how): lookup and navigation.

// Where an agent would find the skill: Noyau's global skills first, then engines, accounts, the project itself.
const ORDER = { global: 0, engine: 1, account: 2, project: 3 };

export function findSkill(skillsData, name, projectId = null) {
  const scopes = (skillsData?.scopes || [])
    .filter((scope) => scope.kind in ORDER && (scope.kind !== "project" || scope.id === `project:${projectId}`))
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  for (const scope of scopes) {
    const item = (scope.skills || []).find((skill) => skill.name === name);
    if (item) return { scope: scope.id, root: item.root, name: item.name };
  }
  return null;
}

export function playbooksUsing(catalog, name) {
  return (Array.isArray(catalog) ? catalog : []).filter((card) => (card.skills || []).some((skill) => skill.name === name));
}

export const openSkill = (ref) => window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: ref.scope, skill: ref } }));
export const openPlaybook = (id) => window.dispatchEvent(new CustomEvent("noyau:open-playbook", { detail: { id } }));
