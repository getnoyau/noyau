// SPDX-License-Identifier: AGPL-3.0-only
// Homepage visuals: the 3D logo, real captures of the demo workspace in a window frame, and the scene player that alternates them.
// Each element's resting style is the last frame, so reduced motion shows the finished scene (scenes.css).
// `--at` is the second an element appears; the builder moves these inline styles into the stylesheet (the CSP forbids them).
import { engineBrandSvg } from "../../packages/shared/engine-brands.js";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const LIGHTS = "<i></i><i></i><i></i>";

// `pic(name)` gives the <img> of a capture in the page language. `focus` names the part of the capture scenes.css zooms on.
export const appWindow = (pic, name, focus = "") => `<div class="app-win${focus && ` is-${focus}`}"><div class="win-bar">${LIGHTS}</div><div class="win-view">${pic(name)}</div></div>`;
export const phones = (pic, ...names) => `<div class="phones">${names.map((name) => `<div class="phone-frame">${pic(name)}</div>`).join("")}</div>`;

// Logo rendered in 3D (scripts/site-logo): one still per theme, the loop is added by site.js once the page has loaded.
export const logo3d = (media, size, eager) => `<div class="logo3d" aria-hidden="true"${eager ? ` data-dark="${media["logo3d-dark.mp4"]}" data-light="${media["logo3d-light.mp4"]}"` : ""}>${["dark", "light"].map((theme) => `<img class="on-${theme}" src="${media[`logo3d-${theme}.webp`]}" ${size[`logo3d-${theme}.webp`]} alt="" decoding="async"${eager && theme === "dark" ? ' fetchpriority="high"' : ' loading="lazy"'}>`).join("")}</div>`;

// What each command-line tool prints: [engine, folder, command name, screen]. Their interface is in English in every language.
const TERMINALS = [
  ["gemini", "lumen", "gemini", `<b class="t-gemini">Gemini CLI</b>\n\n<i>Tips for getting started:</i>\n<i>1. Ask questions, edit files, or run commands.</i>\n<i>2. /help for more information.</i>\n\n<b class="t-box">&gt; Proofread the March newsletter</b>\n<em class="is-green">✓</em> ReadFile  newsletter/march.md\n<em class="is-green">✓</em> Edit  newsletter/march.md\n\n<em class="is-blue">⠏</em> Checking the links <i>(esc to cancel, 41s)</i>`],
  ["copilot", "infra", "copilot", `<b>GitHub Copilot CLI</b>\n<i>Describe a task to get started.</i>\n\n<b class="t-box">❯ Fix the flaky billing test</b>\n<em class="is-green">●</em> Read test/billing.test.js\n<em class="is-green">●</em> Run npm test -- billing\n  <i>└ 1 failed, 31 passed</i>\n\n<em class="is-violet">◐</em> Thinking <i>(Esc to cancel)</i>`],
  ["opencode", "orbit", "opencode", `<b>opencode</b>  <i>orbit:main</i>\n\n<b class="t-box">Export invoices as PDF</b>\n<i>→ Read</i> src/invoices/export.js\n<i>← Edit</i> src/invoices/pdf.js\n<i>$</i> npm test -- invoices\n  <i>22 passed</i>\n\n<em class="is-orange">■</em> Build <i>· 1m 33s</i>`],
  ["codex", "helix", "codex", `<b class="t-box">&gt;_ <b>OpenAI Codex</b>\n\n<i>model:</i>     high   <i>/model to change</i>\n<i>directory:</i> ~/helix</b>\n<b class="t-box">› Add cursor pagination to /v2/events</b>\n• <b>Explored</b>\n  <i>└ Read events.js, cursor.js</i>\n• <b>Ran</b> npm test -- events\n  <i>└ 14 passed</i>\n\n<i>◦</i> Working <i>(2m 08s • esc to interrupt)</i>`],
  ["claude", "atlas", "claude", `<b class="t-box is-claude"><em class="is-orange">✻</em> Welcome to <b>Claude Code</b>!\n\n  <i>/help for help, /status for your current setup</i>\n  <i>cwd: /home/alex/atlas</i></b>\n<b class="t-box">&gt; Add Apple Pay to checkout</b>\n<em class="is-green">●</em> Read(src/ui/checkout.jsx)\n  <i>⎿  Read 182 lines</i>\n<em class="is-green">●</em> Bash(npm test)\n  <i>⎿  48 passed</i>\n\n<em class="is-orange">✻ Pondering… (1m 12s · esc to interrupt)</em>`],
];
const terminal = ([engine, folder, command, screen], i) => `<div class="term term-${engine}" style="--at:${(i * 0.16).toFixed(2)}s"><div class="win-bar">${LIGHTS}<span>${engineBrandSvg(engine, { size: 15 })}~/${folder} — ${command}</span></div><pre>${screen}</pre></div>`;

// Scenes in playing order: [key, seconds on screen, drawing].
const SCENES = [
  ["merge", 11, (pic) => TERMINALS.map(terminal).join("") + appWindow(pic, "hero-home", "home")],
  ["away", 9, (pic) => appWindow(pic, "shot-plans", "plans")],
  ["quota", 9, (pic) => appWindow(pic, "shot-quota", "quota")],
  ["handoff", 9, (pic) => appWindow(pic, "hero-talk", "map")],
  ["phone", 8, (pic) => phones(pic, "hero-talk-m", "hero-home-m", "shot-phone")],
];
export const scenePlayer = (t, pic) => {
  const tabs = SCENES.map(([key, seconds], i) => `<button type="button" role="tab" id="sc-tab-${key}" aria-controls="sc-pane-${key}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ""} style="--sc-d:${seconds}s">${esc(t.tabs[key])}<span><i></i></span></button>`).join("");
  const panes = SCENES.map(([key, , draw], i) => `<div class="sc-pane${i ? "" : " on"}" role="tabpanel" id="sc-pane-${key}" aria-labelledby="sc-tab-${key}"><div class="sc-stage sc-${key}" aria-hidden="true">${draw(pic)}</div><div class="sc-cap"><h2>${esc(t.caps[key])}</h2>${key === "merge" ? `<p>${esc(t.mergeLead)}</p>` : ""}</div></div>`).join("\n");
  return `<div class="showcase" data-on="${SCENES[0][0]}"><div class="sc-ctl"><div class="sc-tabs" role="tablist" aria-label="${esc(t.label)}">${tabs}</div><button type="button" class="sc-pause" aria-pressed="true" aria-label="${esc(t.pause)}" data-play="${esc(t.play)}" data-pause="${esc(t.pause)}"><svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path class="i-pause" d="M4 3h3v10H4zM9 3h3v10H9z"/><path class="i-play" d="M5 3l8 5-8 5z"/></svg></button></div>
<div class="sc-panes">${panes}</div></div>`;
};
