// SPDX-License-Identifier: AGPL-3.0-only
// Replies xterm.js emits on its own to queries replayed by the display (DA1/DA2 identity, OSC 10/11 colors,
// DECRQM, cursor position, version, focus). tmux already answers them for the application: forwarding them types them as plain text.
const TERMINAL_REPLY = /\x1b\[\??[>=]?[\d;]*c|\x1b\][0-9]+;rgb:[0-9a-f/]+(?:\x07|\x1b\\)|\x1b\[\??[\d;]*\$y|\x1b\[\d+;\d+R|\x1bP[>!]\|[^\x1b]*\x1b\\|\x1b\[[IO]/gi;

export function stripTerminalReplies(data) { return String(data).replace(TERMINAL_REPLY, ""); }
