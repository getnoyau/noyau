// SPDX-License-Identifier: AGPL-3.0-only
// Groupes de la liste des Réglages sur téléphone, dans l'ordre d'apparition des sections ; sans groupe → groupe sans titre.
export function groupSections(sections = []) {
  const groups = [];
  const byName = new Map();
  for (const section of sections) {
    if (!section?.id) continue;
    const name = section.group || "";
    if (!byName.has(name)) { const group = { name, sections: [] }; byName.set(name, group); groups.push(group); }
    byName.get(name).sections.push(section);
  }
  return groups;
}
