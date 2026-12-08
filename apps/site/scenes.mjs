// SPDX-License-Identifier: AGPL-3.0-only
// Pinned "too many windows" moment of the homepage: plain terminals, illustrative, before the real Noyau home screen.
import { engineBrandSvg } from "../../packages/shared/engine-brands.js";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const lineClass = (line) => (line.startsWith("?") ? "t-ask" : line.startsWith("!") ? "t-err" : line.startsWith("›") ? "t-cmd" : "");

// One bare terminal per agent, each in its own corner of the screen.
export function terminals(t) {
  return `<div class="stk-terms" aria-hidden="true">${t.terms.map(([engine, dir, lines], i) => `<div class="stk-term stk-t${i}"><div class="stk-term-bar"><i></i><i></i><i></i><span>${engineBrandSvg(engine, { size: 11 })}${esc(dir)}</span></div><pre>${lines.map((line) => `<span class="${lineClass(line)}">${esc(line)}</span>`).join("\n")}</pre></div>`).join("")}</div>`;
}
