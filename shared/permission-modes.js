// SPDX-License-Identifier: AGPL-3.0-only
// Quatre modes d'autorisation, du plus prudent au plus libre. « full » reste porté par le drapeau yolo historique.
export const PERMISSION_MODES = ["supervised", "accept-edits", "auto", "full"];

const NATIVE = {
  claude: { supervised: ["--permission-mode", "manual"], "accept-edits": ["--permission-mode", "acceptEdits"], auto: ["--permission-mode", "auto"] },
  // Lecture seule : chaque écriture comme chaque commande passe par une demande.
  codex: { supervised: ["-s", "read-only", "-a", "on-request"], "accept-edits": ["-s", "workspace-write", "-a", "on-request"], auto: ["--approve-for-me"] },
  antigravity: { supervised: [], "accept-edits": ["--mode", "accept-edits"], auto: ["--mode", "auto"] },
};
NATIVE["claude-design"] = NATIVE.claude;

export function validPermissionMode(mode) {
  return PERMISSION_MODES.includes(mode) ? mode : null;
}

// Les sessions d'avant les modes n'ont que yolo : vrai = accès complet, faux = supervisé.
export function permissionModeOf(entry = {}) {
  return validPermissionMode(entry?.permissionMode) || (entry?.yolo ? "full" : "supervised");
}

// Modes qu'un moteur sait appliquer ; les autres moteurs n'ont que supervisé et, s'ils l'acceptent, accès complet.
export function supportedPermissionModes(assistant, { yolo = true } = {}) {
  if (NATIVE[assistant]) return [...PERMISSION_MODES];
  return yolo ? ["supervised", "full"] : ["supervised"];
}

// Mode réellement appliqué : un mode inconnu du moteur retombe sur supervisé, jamais sur plus permissif.
export function effectivePermissionMode(assistant, mode, options) {
  const wanted = validPermissionMode(mode) || "supervised";
  return supportedPermissionModes(assistant, options).includes(wanted) ? wanted : "supervised";
}

// Arguments de lancement des modes autres que « full » (celui-ci passe par les drapeaux yolo existants).
export function permissionArgs(assistant, mode) {
  if (mode === "full") return [];
  return [...(NATIVE[assistant]?.[mode] || [])];
}

// Mode d'une nouvelle session : choix explicite, sinon ancien booléen yolo, sinon défaut du projet, sinon accès complet.
export function resolvePermissionMode({ permissionMode, yolo, projectDefault } = {}) {
  return validPermissionMode(permissionMode)
    || (typeof yolo === "boolean" ? (yolo ? "full" : "supervised") : null)
    || validPermissionMode(projectDefault)
    || "full";
}
