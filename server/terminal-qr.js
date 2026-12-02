// SPDX-License-Identifier: AGPL-3.0-only
// QR code en demi-blocs Unicode : se scanne depuis un terminal (installeur, `noyau qr`).
import qrcode from "qrcode-generator";

export function terminalQr(text, { margin = 2 } = {}) {
  const qr = qrcode(0, "L");
  qr.addData(String(text));
  qr.make();
  const size = qr.getModuleCount();
  const dark = (row, col) => row >= 0 && col >= 0 && row < size && col < size && qr.isDark(row, col);
  const lines = [];
  // Fond clair autour du code : la plupart des terminaux sont sombres, et un QR inversé ne se lit pas partout.
  for (let row = -margin; row < size + margin; row += 2) {
    let line = "";
    for (let col = -margin; col < size + margin; col += 1) {
      const top = dark(row, col), bottom = dark(row + 1, col);
      line += top && bottom ? " " : top ? "▄" : bottom ? "▀" : "█";
    }
    lines.push(line);
  }
  return lines.join("\n");
}
