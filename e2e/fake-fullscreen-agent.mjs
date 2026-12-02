// SPDX-License-Identifier: AGPL-3.0-only
// Faux agent plein écran comme Claude Code : écran alternatif + suivi souris SGR, historique tenu par l'agent.
// La molette (ESC[<64/65;x;yM) et Page préc./suiv. déplacent la fenêtre ; la position est affichée en bas.
const lines = Array.from({ length: 300 }, (_, index) => `TUI ${String(index + 1).padStart(3, "0")} conversation de l'agent`);
let offset = 0;
const rows = () => Math.max(3, (process.stdout.rows || 24) - 1);
const draw = () => {
  const end = lines.length - offset;
  const view = lines.slice(Math.max(0, end - rows()), end);
  process.stdout.write(`\x1b[H\x1b[2J${view.join("\r\n")}\r\n\x1b[7mPOSITION ${offset} PRET\x1b[0m`);
};
const move = (delta) => { offset = Math.max(0, Math.min(lines.length - rows(), offset + delta)); draw(); };
process.stdout.write("\x1b[?1049h\x1b[?1000h\x1b[?1006h");
process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  for (const match of chunk.matchAll(/\x1b\[<(\d+);\d+;\d+[Mm]|\x1b\[(5|6)~/g)) {
    if (match[1] === "64") move(3);
    else if (match[1] === "65") move(-3);
    else if (match[2] === "5") move(rows());
    else if (match[2] === "6") move(-rows());
  }
});
process.stdout.on("resize", draw);
draw();
