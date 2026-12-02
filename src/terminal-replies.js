// SPDX-License-Identifier: AGPL-3.0-only
// Réponses que xterm.js émet seul aux requêtes rejouées par l'affichage (identité DA1/DA2, couleurs OSC 10/11,
// DECRQM, position du curseur, version, focus). tmux y répond déjà pour l'application: les transmettre les tape en clair.
const TERMINAL_REPLY = /\x1b\[\??[>=]?[\d;]*c|\x1b\][0-9]+;rgb:[0-9a-f/]+(?:\x07|\x1b\\)|\x1b\[\??[\d;]*\$y|\x1b\[\d+;\d+R|\x1bP[>!]\|[^\x1b]*\x1b\\|\x1b\[[IO]/gi;

export function stripTerminalReplies(data) { return String(data).replace(TERMINAL_REPLY, ""); }
