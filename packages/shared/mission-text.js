// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
export const missionParts = (text) => String(text || "").split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);

export function toggleMission(text, mission, max = 4000) {
  const parts = missionParts(text);
  const joined = (parts.includes(mission) ? parts.filter((part) => part !== mission) : [...parts, mission]).join("\n\n");
  return joined.length > max ? null : joined;
}
