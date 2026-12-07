// SPDX-License-Identifier: AGPL-3.0-only
// Homepage scenes: the Noyau interface drawn in HTML and animated in CSS, so it stays sharp at any size and on phones.
// Each scene replays from the start when its tab is shown (site.css .sn-* rules, site.js scene player).
// The data is Noyau's own demo world (apps/web/src/demo/demo-data.js): projects Atlas, Orbit, Helix and Lumen.
import { engineBrandSvg } from "../../packages/shared/engine-brands.js";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const LOGO = '<svg aria-hidden="true" viewBox="88 88 336 336" width="18" height="18"><circle cx="256" cy="256" r="64" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></svg>';
const stroke = (d, size = 16) => `<svg aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  home: stroke('<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>'),
  chat: stroke('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>'),
  board: stroke('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>'),
  multi: stroke('<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>'),
  plans: stroke('<path d="M4 6h10M4 12h16M4 18h7"/><circle cx="18" cy="6" r="2"/><circle cx="15" cy="18" r="2"/>'),
  globe: stroke('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  moon: stroke('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', 14),
  gear: stroke('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>'),
  bell: stroke('<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/>', 15),
  check: stroke('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 12),
  read: stroke('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>', 12),
  search: stroke('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>', 12),
  edit: stroke('<path d="M4 20h4L19 9l-4-4L4 16z"/>', 12),
  term: stroke('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/>', 12),
  branch: stroke('<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 4-6 3-11 7"/>', 12),
  clip: stroke('<path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/>', 14),
  mic: stroke('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', 14),
  up: stroke('<path d="M12 19V5M5 12l7-7 7 7"/>', 14),
  down: stroke('<path d="M6 9l6 6 6-6"/>', 11),
  star: stroke('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>', 12),
  sliders: stroke('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>', 13),
  shield: stroke('<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/>', 12),
  lock: stroke('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 11),
  rec: '<svg aria-hidden="true" viewBox="0 0 12 12" width="9" height="9"><circle cx="6" cy="6" r="5" fill="currentColor"/></svg>',
  pin: stroke('<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>', 13),
  pointer: '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22"><path d="M5 3l14 8-6.2 1.6L10 19z" fill="#f4f7f5" stroke="#0a0d0c" stroke-width="1.4" stroke-linejoin="round"/></svg>',
};
const TOOL_ICON = { Read: I.read, Grep: I.search, Edit: I.edit, Write: I.edit, Bash: I.term };
// Project marks drawn like the demo's project logos: one colour and one glyph each.
const PROJECTS = {
  atlas: { name: "Atlas", c: "#b79cff", bg: "#231c3d", glyph: '<path d="M7 18 12 6l5 12M9 14h6"/>' },
  orbit: { name: "Orbit", c: "#6fb8ff", bg: "#152538", glyph: '<circle cx="12" cy="12" r="3.5"/><ellipse cx="12" cy="12" rx="8.5" ry="3.5" transform="rotate(-25 12 12)"/>' },
  helix: { name: "Helix", c: "#5ee6a0", bg: "#132a20", glyph: '<path d="M7 5c7 0 3 14 10 14M17 5c-7 0-3 14-10 14"/>' },
  lumen: { name: "Lumen", c: "#ffd166", bg: "#2e2412", glyph: '<circle cx="12" cy="12" r="3.5"/><path d="M12 4v2M12 18v2M4 12h2M18 12h2"/>' },
};
const proj = (id, size = 24) => { const p = PROJECTS[id]; return `<span class="sn-pj" style="--c:${p.c};--bg:${p.bg};--s:${size}px">${stroke(p.glyph, Math.round(size * 0.62))}</span>`; };

// Delay helper: elements animate in at --d seconds after the scene starts.
const d = (s) => ` style="--d:${s}s"`;
const mark = (engine, size = 13) => `<span class="sn-av eng-${engine}">${engineBrandSvg(engine, { size })}</span>`;
const tools = (list, start) => `<div class="sn-tools">${list.map((name, i) => `<span class="sn-tool a-in"${d(start + i * 0.4)}>${TOOL_ICON[name] || ""}${esc(name)}<i class="sn-tick">${I.check}</i></span>`).join("")}</div>`;
const swap = (a, b, at, cls = "") => `<span class="sn-swap ${cls}"><span class="a-out"${d(at)}>${a}</span><span class="a-in"${d(at)}>${b}</span></span>`;
const spin = '<i class="sn-spin" aria-hidden="true"></i>';
const ring = (pct, cls = "") => `<span class="sn-ring ${cls}" style="--p:${pct}"></span>`;

// Top bar: running agents as chips (project mark + name + state), quota rings and notifications on the right.
function top(chips, t, extra = "") {
  return `<div class="sn-top"><span class="sn-logo">${LOGO}</span><div class="sn-chips">${chips.map(([project, name, state]) => `<span class="sn-chip">${proj(project, 18)}<b>${esc(name)}</b><i class="sn-dot ${state}"></i></span>`).join("")}</div>
<span class="sn-top-r">${extra}${ring(64)}${ring(22, "ok")}<span class="sn-ico">${I.bell}</span></span></div>`;
}
const rail = (on) => `<nav class="sn-rail">${["home", "chat", "board", "plans", "multi", "globe"].map((k) => `<span class="${k === on ? "on" : ""}">${I[k]}</span>`).join("")}<span class="sn-rail-end">${I.gear}</span></nav>`;
const pills = (engine, model, effort, open = "") => `<span class="sn-pill${open}">${engineBrandSvg(engine, { size: 12 })}<span>${model}</span>${I.down}</span><span class="sn-pill">${esc(effort)}${I.down}</span>`;
const composer = (t, who, { engine = "claude", model = "Opus 5.5", effort, branch = "feat/one-tap-pay", diff = [64, 9], pill } = {}) => `<div class="sn-composer"><div class="sn-comp-top"><span>${I.branch}${esc(branch)}</span><span class="sn-diff"><b>+${diff[0]}</b> <s>−${diff[1]}</s></span></div><div class="sn-comp"><span class="sn-ph">${esc(t.message)} ${esc(who)}…</span><div class="sn-comp-row">${pill || pills(engine, model, effort || t.effort)}<span class="sn-comp-r">${ring(38, "ctx")}<span>${I.clip}</span><span>${I.mic}</span><span class="sn-send">${I.up}</span></span></div></div></div>`;
const userMsg = (t, text, at, time = "14:12") => `<div class="sn-user a-in"${d(at)}><div class="sn-meta"><time>${time}</time><b>${esc(t.you)}</b></div><p>${esc(text)}</p></div>`;
const agentHead = (name, engine, time, extra = "") => `<div class="sn-head">${mark(engine)}<b>${esc(name)}</b>${extra}<time>${time}</time></div>`;
const side = (t, rows, on = 0) => `<aside class="sn-side"><p class="sn-label">${esc(t.agentsLabel)}</p>${rows.map(([project, name, state, note], i) => `<div class="sn-agent${i === on ? " on" : ""}">${proj(project)}<span><b>${esc(name)}</b><small>${note}</small></span><i class="sn-dot ${state}"></i></div>`).join("")}</aside>`;

// Agents tab: one agent's thread, and the Overview panel beside it (plan, waiting for you, changes, recent tools).
function cockpit(t) {
  const s = t.cockpit, a = t.agents;
  const rows = [["atlas", a.checkout, "working", `${esc(t.status.working)} · 4m`], ["atlas", a.e2e, "waiting", swap(esc(t.status.waiting), esc(t.status.working), 5.4)], ["orbit", a.billing, "working", `${esc(t.status.working)} · 1m`], ["helix", a.api, "done", esc(t.status.done)], ["lumen", a.articles, "done", esc(t.status.done)]];
  const main = `<section class="sn-main"><div class="sn-feed"><p class="sn-day">${esc(t.today)}</p>
${userMsg(t, s.ask, 0.2)}
<div class="sn-msg a-in"${d(0.8)}>${agentHead(a.checkout, "claude", "14:12")}${tools(["Read", "Grep", "Edit", "Bash"], 1.2)}<p class="sn-bubble a-in"${d(3)}>${esc(s.reply)}</p></div>
<div class="sn-msg a-in"${d(6.6)}>${agentHead(a.checkout, "claude", "14:19")}<p class="sn-bubble">${esc(s.done)} <span class="sn-ok">${I.check} 48</span></p></div>
</div>${composer(t, a.checkout)}</section>`;
  const step = (text, from, to, at) => `<li class="sn-step">${swap(`<i class="st ${from}"></i>`, `<i class="st ${to}"></i>`, at, "sn-st")}<span>${esc(text)}</span></li>`;
  const panel = `<aside class="sn-aside sn-ov"><div class="sn-ov-h"><b>${esc(s.overview)}</b><span>${esc(s.history)}</span></div>
<div class="sn-mod"><p class="sn-mod-h">${esc(s.plan)}<em>${swap("2/4", "4/4", 6.2)}</em></p><ol class="sn-steps">${step(s.steps[0], "done", "done", 0)}${step(s.steps[1], "done", "done", 0)}${step(s.steps[2], "run", "done", 3.2)}${step(s.steps[3], "todo", "done", 6.2)}</ol></div>
<div class="sn-mod sn-wait a-in"${d(1.6)}><p class="sn-mod-h">${esc(s.pending)}<em class="warn">${swap("1", "0", 5.2)}</em></p><div class="sn-wait-row">${proj("atlas", 20)}<span><b>${esc(a.e2e)}</b><small>${esc(s.question)}</small></span></div><div class="sn-wait-act">${swap(`<span class="sn-btn">${esc(s.later)}</span><span class="sn-btn primary">${esc(s.answer)}</span>`, `<span class="sn-badge ok">${esc(s.answered)}</span>`, 5.2, "sn-perm-swap")}</div><span class="sn-cursor"${d(3.4)}>${I.pointer}</span></div>
<div class="sn-mod"><p class="sn-mod-h">${esc(s.changes)}<em>3</em></p>${[["PaymentSheet.tsx", "+48", "−2", 2], ["CheckoutScreen.tsx", "+12", "−7", 2.5], ["payment.e2e.ts", "+31", "", 3]].map(([file, add, del, at]) => `<div class="sn-file a-in"${d(at)}><i></i><span>${file}</span><b>${add}</b>${del ? `<s>${del}</s>` : ""}</div>`).join("")}</div></aside>`;
  return `${top([["atlas", a.checkout, "working"], ["orbit", a.billing, "working"], ["atlas", a.e2e, "waiting"]], t)}<div class="sn-body">${rail("chat")}${side(t, rows)}${main}${panel}</div>`;
}

// Any engine: the model pill opens the menu (engine tabs, models with their context size); the thread changes engine and keeps its memory.
function models(t) {
  const s = t.models, a = t.agents;
  const engines = [["claude", "Claude"], ["codex", "Codex"], ["gemini", "Gemini"], ["opencode", "OpenCode"]];
  const list = [["GPT-5.5", "400k", 1], ["GPT-5.5 mini", "400k", 0], ["GPT-5", "272k", 0]];
  const menu = `<div class="sn-menu a-in"${d(1.2)}><div class="sn-menu-eng">${engines.map(([engine, label], i) => `<span class="${i === 0 ? "on a-out" : ""}"${i === 0 ? d(2.6) : ""}>${engineBrandSvg(engine, { size: 14 })}<b>${label}</b></span>`).join("")}<span class="sn-menu-on a-in"${d(2.6)}></span></div>
<p class="sn-menu-note a-in"${d(2.6)}>${esc(s.switchHint)}</p>
<div class="sn-menu-list">${list.map(([label, ctx, star], i) => `<span class="sn-menu-row${i === 0 ? " pick" : ""} a-in"${d(2.8 + i * 0.15)}><b>${label}</b><small>${ctx}</small>${star ? `<i class="sn-star">${I.star}</i>` : ""}${i === 0 ? `<i class="sn-tick">${I.check}</i>` : ""}</span>`).join("")}</div>
<span class="sn-menu-row sn-more"><b>${esc(s.more)}</b>${I.sliders}</span><span class="sn-cursor"${d(1.8)}>${I.pointer}</span></div>`;
  const pill = swap(pills("claude", "Opus 5.5", t.effort, " open"), pills("codex", "GPT-5.5", t.effort), 4.4, "sn-pill-swap");
  const main = `<section class="sn-main"><div class="sn-feed">
<div class="sn-msg">${agentHead(a.billing, "claude", "13:02")}${tools(["Read", "Edit", "Edit", "Bash"], 0.1)}<p class="sn-bubble">${esc(s.progress)}</p></div>
<div class="sn-switch a-in"${d(4.6)}>${mark("claude")}<span class="sn-arrow">→</span>${mark("codex")}<span><b>${esc(s.switched)}</b><small>${esc(s.kept)}</small></span></div>
<div class="sn-msg a-in"${d(5.8)}>${agentHead(a.billing, "codex", "13:03")}${tools(["Read", "Edit"], 6.1)}<p class="sn-bubble a-in"${d(7)}>${esc(s.resume)}</p></div>
</div>${menu}${composer(t, a.billing, { branch: "feat/annual-plans", diff: [212, 40], pill })}</section>`;
  const memory = `<aside class="sn-aside sn-carry"><p class="sn-label">${esc(s.memory)}</p>${s.notes.map((line, i) => `<div class="sn-note-row a-in"${d(4.9 + i * 0.3)}><i class="st done"></i><span>${esc(line)}</span></div>`).join("")}<p class="sn-hint">${esc(s.hint)}</p></aside>`;
  return `${top([["orbit", a.billing, "working"]], t)}<div class="sn-body">${rail("chat")}${main}${memory}</div>`;
}

// Board: git tracking on every card and the second-model review badge; the header switch shows the same board in plain words.
function board(t) {
  const s = t.board, a = t.agents;
  const tech = (dev, plain, at = 4) => swap(dev, plain, at, "sn-prof");
  const git = (branch, pr, add, del, ci, plain) => tech(`<span class="sn-card-git"><span>${I.branch}${esc(branch)}</span><span>#${pr}</span><span><b>+${add}</b> <s>−${del}</s></span>${ci}</span>`, `<span class="sn-card-git plain"><span>${esc(plain)}</span></span>`);
  const ci = (state) => `<span class="sn-ci ${state}">${state === "run" ? spin : I.check}CI</span>`;
  const review = (state, at) => `<span class="sn-review-pill ${state}"><i></i>${state === "run" ? tech(esc(s.reviewing), esc(s.checking)) : tech(esc(s.approved), esc(s.ok))}</span>`;
  const card = (project, title, agent, body, foot = "", cls = "", at = "") => `<div class="sn-card ${cls}"${at ? ` style="${at}"` : ""}><p>${esc(title)}</p>${body}<div class="sn-card-foot">${proj(project, 18)}<span>${esc(agent)}</span>${foot}</div></div>`;
  const col = (title, count, cards) => `<div class="sn-col"><p class="sn-col-h"><b>${esc(title)}</b><em>${count}</em></p>${cards}</div>`;
  const reviewCard = (cls, style) => card("atlas", s.cards[0], a.checkout, git("feat/one-tap-pay", 42, 64, 9, swap(ci("run"), ci("ok"), 2.8), s.plainReady), `<span class="sn-rev">${swap(review("run"), review("ok"), 5.6)}</span>`, cls, style);
  return `${top([["atlas", a.checkout, "working"], ["helix", a.api, "working"]], t)}<div class="sn-body">${rail("board")}<section class="sn-board">
<div class="sn-board-h"><b>${proj("atlas", 22)}Atlas</b><span class="sn-prof-sw"><span class="sn-swap"><span class="a-out on"${d(4)}>${esc(s.dev)}</span><span class="a-in"${d(4)}>${esc(s.plain)}</span></span><i class="sn-toggle a-flip"${d(4)}></i></span><span class="sn-seg"><span class="on">${esc(s.board)}</span><span>${esc(s.list)}</span><span>${esc(s.missions)}</span></span></div>
<div class="sn-cols">
${col(s.cols[0], 2, card("atlas", s.cards[1], a.a11y, `<span class="sn-card-git"><span class="sn-tag">${esc(s.tags[0])}</span></span>`) + card("lumen", s.cards[2], a.articles, `<span class="sn-card-git"><span class="sn-tag">${esc(s.tags[1])}</span></span>`))}
${col(s.cols[1], swap("2", "1", 2.4), reviewCard("a-out", "--d:2.4s") + card("helix", s.cards[3], a.api, git("feat/api-v2-paging", 57, 140, 22, ci("run"), s.plainWorking), `<span class="sn-timer">${spin}6m</span>`))}
${col(s.cols[2], swap("1", "2", 2.6), reviewCard("a-in a-out2", "--d:2.6s;--d2:7.4s") + card("orbit", s.cards[4], a.billing, git("feat/annual-plans", 39, 212, 40, ci("ok"), s.plainReady), `<span class="sn-rev">${review("ok")}</span>`))}
${col(s.cols[3], swap("1", "2", 7.6), card("atlas", s.cards[0], a.checkout, tech(`<span class="sn-card-git"><span class="sn-merged">${I.check}${esc(s.merged)} 4f2a9c1</span></span>`, `<span class="sn-card-git plain"><span class="sn-merged">${I.check}${esc(s.shipped)}</span></span>`, 0.01), "", "a-in", "--d:7.6s") + card("orbit", s.cards[5], a.billing, tech(`<span class="sn-card-git"><span class="sn-merged">${I.check}${esc(s.merged)} 9b31d0a</span></span>`, `<span class="sn-card-git plain"><span class="sn-merged">${I.check}${esc(s.shipped)}</span></span>`)))}
</div></section></div>`;
}

// Plans: a job split into parts, run overnight inside a time window.
function plans(t) {
  const s = t.plans;
  const parts = [["done", "done", 0, 0, 18, "claude"], ["done", "done", 0, 18, 20, "codex"], ["run", "done", 3.4, 38, 22, "claude"], ["todo", "review", 5.6, 60, 18, "codex"], ["todo", "todo", 0, 78, 16, "gemini"]];
  const label = (state) => esc(s.status[state]);
  const rows = parts.map(([from, to, at, left, width, engine], i) => `<div class="sn-part"><span class="sn-part-n">${i + 1}</span>${mark(engine, 12)}<b>${esc(s.parts[i])}</b><span class="sn-part-st">${from === to ? `<em class="${to}">${label(to)}</em>` : swap(`<em class="${from}">${label(from)}</em>`, `<em class="${to}">${label(to)}</em>`, at)}</span><span class="sn-lane"><i class="${from === "todo" && to !== "todo" ? "run a-fill" : from}" style="--l:${left}%;--w:${width}%;--d:${Math.max(0, at - 1)}s"></i></span></div>`).join("");
  const hours = ["23:00", "01:00", "03:00", "05:00", "07:00"];
  return `${top([["helix", t.agents.api, "working"]], t, `<span class="sn-night">${I.moon}${esc(s.overnight)}</span>`)}<div class="sn-body">${rail("plans")}<section class="sn-plan">
<div class="sn-plan-h"><div><p class="sn-crumb">${esc(s.all)}</p><h4>${proj("helix", 22)}${esc(s.title)}</h4></div><span class="sn-badge ok">${spin}${esc(s.running)}</span></div>
<div class="sn-plan-meta"><span>${I.moon}${esc(s.window)}</span><span>${I.shield}${esc(s.autonomous)}</span><span>${engineBrandSvg("claude", { size: 12 })}${engineBrandSvg("codex", { size: 12 })}${esc(s.engines)}</span></div>
<div class="sn-hours">${hours.map((h) => `<span>${h}</span>`).join("")}<i class="sn-now"></i></div>
<div class="sn-parts">${rows}</div>
<div class="sn-pace"><p><span>${esc(s.pace)}</span><em>${esc(s.paceNote)}</em></p><div class="sn-meter ok"><i style="--to:46%" class="a-bar"${d(0.4)}></i></div></div>
<div class="sn-morning a-in"${d(7)}>${LOGO}<span><b>${esc(s.morning)}</b><small>${esc(s.morningNote)}</small></span></div>
</section></div>`;
}

// Multichat: several threads from different projects on one screen, and a module (the board) in a cell.
function multi(t) {
  const s = t.multi, a = t.agents;
  const cells = [["atlas", a.checkout, "claude", "Opus 5.5", s.cells[0], ["Read", "Edit", "Bash"]], ["orbit", a.billing, "codex", "GPT-5.5", s.cells[1], ["Read", "Edit"]], ["lumen", a.articles, "gemini", "Gemini Pro", s.cells[2], ["Read", "Write"]]];
  const grid = cells.map(([project, name, engine, model, [ask, reply], toolList], i) => `<div class="sn-cell a-in" style="--c:${PROJECTS[project].c};--d:${0.15 + i * 0.2}s"><div class="sn-cell-h">${proj(project, 18)}<b>${esc(name)}</b><em>${PROJECTS[project].name}</em></div><div class="sn-cell-feed"><p class="sn-user-s a-in"${d(0.7 + i * 0.4)}>${esc(ask)}</p>${tools(toolList, 1.3 + i * 0.5)}${reply ? `<p class="sn-bubble a-in"${d(3 + i * 0.8)}>${esc(reply)}</p>` : `<p class="sn-typing a-in"${d(2 + i * 0.5)}><i></i><i></i><i></i></p>`}</div><div class="sn-cell-comp">${engineBrandSvg(engine, { size: 11 })}<span>${model}</span><em>${esc(t.message)}…</em></div></div>`).join("");
  const module = `<div class="sn-cell sn-cell-mod a-in" style="--c:#b8ff5e;--d:.75s"><div class="sn-cell-h">${I.board}<b>${esc(s.module)}</b><em>Helix</em></div><div class="sn-mini-board">${t.board.cols.slice(1).map((title, i) => `<div><p>${esc(title)}</p>${i === 0 ? `<span class="a-out"${d(5)}>${esc(t.board.cards[3])}</span>` : i === 1 ? `<span>${esc(s.cardA)}</span><span class="a-in"${d(5)}>${esc(t.board.cards[3])}</span>` : `<span>${esc(s.cardB)}</span>`}</div>`).join("")}</div></div>`;
  return `${top([["atlas", a.checkout, "working"], ["orbit", a.billing, "working"], ["lumen", a.articles, "working"]], t)}<div class="sn-body">${rail("multi")}<section class="sn-multi"><div class="sn-layout"><span>${esc(s.layout)}</span>${["1×2", "2×2", "2×3", "3×3"].map((l) => `<span class="${l === "2×2" ? "on" : ""}">${l}</span>`).join("")}<span class="sn-layout-add">+ ${esc(s.addModule)}</span></div><div class="sn-grid">${grid}${module}</div></section></div>`;
}

// Mission browser: the agent drives a real browser, you watch live, pin a note and can take over.
function browser(t) {
  const s = t.browser, a = t.agents;
  const log = s.steps.map((text, i) => `<li class="a-in"${d(0.6 + i * 1.5)}>${i < 3 ? `<i class="st done"></i>` : `<i class="st run"></i>`}<span>${esc(text)}</span></li>`).join("");
  const page = `<div class="sn-page"><div class="sn-page-nav"><b>${proj("lumen", 16)}Lumen</b><span></span><span></span><span></span></div>
<div class="sn-page-hero"><i class="w60"></i><i class="w40"></i><span class="sn-page-btn a-flash"${d(2.4)}></span></div>
<div class="sn-page-grid"><i></i><i></i><i></i></div>
<span class="sn-agent-cursor"${d(0.8)}>${I.pointer}<small>${esc(a.articles)}</small></span>
<span class="sn-annot a-in"${d(5.6)}>${I.pin}<span>${esc(s.note)}</span></span></div>`;
  return `${top([["lumen", a.articles, "working"]], t)}<div class="sn-body">${rail("globe")}<section class="sn-browser"><div class="sn-url"><span class="sn-live">${I.rec}${esc(s.live)}</span><span class="sn-addr">${I.lock}lumen.example/launch</span><span class="sn-who">${swap(`<b>${esc(s.drives)}</b>`, `<b class="you">${esc(s.you)}</b>`, 7.2)}</span></div>${page}</section>
<aside class="sn-aside sn-log"><p class="sn-label">${esc(s.mission)}</p><p class="sn-mission">${esc(s.goal)}</p><ol>${log}</ol><span class="sn-btn primary sn-take a-in"${d(6.6)}>${esc(s.takeOver)}</span></aside></div>`;
}

const SCENES = { cockpit, models, board, plans, multi, browser };
export const SCENE_KEYS = Object.keys(SCENES);
export const scene = (key, t) => `<div class="sn sn-${key}" aria-hidden="true">${SCENES[key](t)}</div>`;

// Popovers layered over the product shots (hero and scene player): model menu, quota rings, second-model review.
export function floatModels(t) {
  const f = t.float;
  const rows = [["claude", "Opus 5.5", "1M", 1], ["codex", "GPT-5.5", "400k", 0], ["gemini", "Gemini Pro", "1M", 0], ["opencode", "Qwen Code", "256k", 0]];
  return `<div class="fl fl-models" aria-hidden="true"><p class="fl-h">${esc(f.engines)}</p>${rows.map(([engine, model, ctx, on]) => `<span class="fl-row${on ? " on" : ""}">${engineBrandSvg(engine, { size: 14 })}<b>${model}</b><small>${ctx}</small>${on ? `<i>${I.check}</i>` : ""}</span>`).join("")}</div>`;
}
export function floatQuota(t) {
  const f = t.float;
  const rows = [["claude", "Claude", 64, ""], ["codex", "Codex", 22, "ok"], ["gemini", "Gemini", 8, "ok"]];
  return `<div class="fl fl-quota" aria-hidden="true"><p class="fl-h">${esc(f.quota)}<em>${esc(f.session)}</em></p>${rows.map(([engine, name, pct, cls]) => `<span class="fl-q">${engineBrandSvg(engine, { size: 13 })}<b>${name}</b><span class="fl-bar ${cls}"><i style="width:${pct}%"></i></span><small>${pct}%</small></span>`).join("")}<p class="fl-foot">${esc(f.resets)}</p></div>`;
}
export function floatReview(t) {
  const f = t.float;
  return `<div class="fl fl-review" aria-hidden="true"><span class="fl-rv-ico">${I.shield}</span><span><b>${esc(f.review)}</b><small>${engineBrandSvg("codex", { size: 11 })}${esc(f.reviewer)}</small></span><span class="sn-badge ok">${I.check}${esc(f.verdict)}</span></div>`;
}

// Pinned "too many windows" moment: one bare terminal per agent, each in its own corner of the screen.
export function terminals(t) {
  return `<div class="stk-terms" aria-hidden="true">${t.terms.map(([engine, dir, lines], i) => `<div class="stk-term stk-t${i}"><div class="stk-term-bar"><i></i><i></i><i></i><span>${engineBrandSvg(engine, { size: 11 })}${esc(dir)}</span></div><pre>${lines.map((line) => `<span class="${line.startsWith("?") ? "t-ask" : line.startsWith("!") ? "t-err" : line.startsWith("›") ? "t-cmd" : ""}">${esc(line)}</span>`).join("\n")}</pre></div>`).join("")}</div>`;
}
// Home screen that gathers the same agents: one tile each with engine, state and progress, quotas on the side.
export function homeScene(t) {
  const h = t.homeScreen, a = t.agents;
  const tiles = [["atlas", a.checkout, "claude", "waiting", h.notes[0]], ["orbit", a.billing, "codex", "working", h.notes[1]], ["helix", a.api, "opencode", "working", h.notes[2]], ["lumen", a.articles, "gemini", "done", h.notes[3]], ["atlas", a.e2e, "copilot", "waiting", h.notes[4]]];
  const tile = ([project, name, engine, state, note]) => `<div class="sn-tile ${state}"><div class="sn-tile-h">${proj(project, 22)}<b>${esc(name)}</b><i class="sn-dot ${state}"></i></div><p>${esc(note)}</p><div class="sn-tile-f">${engineBrandSvg(engine, { size: 12 })}<span>${esc(t.status[state])}</span></div></div>`;
  const quotas = [["claude", "Claude", 64, ""], ["codex", "Codex", 22, "ok"], ["gemini", "Gemini", 8, "ok"], ["copilot", "Copilot", 41, ""]];
  return `<div class="sn sn-home" aria-hidden="true">${top([["atlas", a.checkout, "waiting"], ["orbit", a.billing, "working"], ["helix", a.api, "working"], ["atlas", a.e2e, "waiting"]], t)}<div class="sn-body">${rail("home")}<section class="sn-dash"><div class="sn-dash-h"><b>${esc(h.title)}</b><span class="sn-badge warn">${esc(h.waiting)}</span></div><div class="sn-tiles">${tiles.map(tile).join("")}</div></section>
<aside class="sn-aside sn-quotas"><p class="sn-label">${esc(t.float.quota)}</p>${quotas.map(([engine, name, pct, cls]) => `<div class="fl-q">${engineBrandSvg(engine, { size: 13 })}<b>${name}</b><span class="fl-bar ${cls}"><i style="width:${pct}%"></i></span><small>${pct}%</small></div>`).join("")}<p class="sn-hint">${esc(t.float.resets)}</p></aside></div></div>`;
}

// Bento mini scenes: a scene cropped to its point, or a small panel of its own (review findings, team accounts).
function review(t) {
  const r = t.review, a = t.agents;
  return `${top([["atlas", a.checkout, "working"]], t)}<div class="sn-body">${rail("board")}<section class="sn-review"><div class="sn-review-h">${mark("codex")}<span><b>${esc(r.title)}</b><small>feat/one-tap-pay · #42</small></span><span class="sn-badge warn a-in"${d(2.2)}>${esc(r.verdict)}</span></div>
${r.findings.map(([level, text], i) => `<div class="sn-finding a-in lv-${i}"${d(0.5 + i * 0.5)}><em>${esc(level)}</em><span>${esc(text)}</span></div>`).join("")}</section></div>`;
}
function team(t) {
  const r = t.team;
  const people = [["MB", "#b79cff", 0, 3], ["TK", "#6fb8ff", 1, 2], ["IN", "#5ee6a0", 1, 4], ["SR", "#ffd166", 2, 1]];
  return `${top([], t)}<div class="sn-body">${rail("gear")}<section class="sn-team"><div class="sn-review-h"><span><b>${esc(r.title)}</b><small>${esc(r.sso)}</small></span></div>
${people.map(([initials, color, role, agents], i) => `<div class="sn-member a-in"${d(0.3 + i * 0.35)}><span class="sn-ava" style="--c:${color}">${initials}</span><span><b>${esc(r.names[i])}</b><small>${esc(r.roles[role])}</small></span><span class="sn-member-n">${agents} ${esc(r.agents)}</span><span class="sn-badge ok">${I.lock}${esc(r.sandbox)}</span></div>`).join("")}</section></div>`;
}
const MINIS = { board, plans, review, browser, multichat: multi, team };
export const miniScene = (key, t) => `<div class="sn sn-mini sn-${key === "multichat" ? "multi" : key}" aria-hidden="true">${MINIS[key](t)}</div>`;

// Phone scene for the mobile section: push notification, a question answered in one tap, and the result.
export function phoneScene(t, cls = "") {
  const s = t.phone, a = t.agents;
  return `<div class="sn sn-phone${cls ? ` ${cls}` : ""}" aria-hidden="true"><div class="sn-status"><b>14:32</b><span class="sn-island"></span><span class="sn-bars"><i></i><i></i><i></i><i></i></span></div>
<div class="sn-notif a-in"${d(0.6)}><span class="sn-logo">${LOGO}</span><span><b>${esc(a.checkout)}</b><small>${esc(s.notif)}</small></span><time>${esc(s.now)}</time></div>
<div class="sn-top"><span class="sn-logo">${LOGO}</span><div class="sn-chips"><span class="sn-chip">${proj("atlas", 16)}<b>${esc(a.checkout)}</b><i class="sn-dot waiting"></i></span></div></div>
<div class="sn-feed"><p class="sn-day">${esc(t.today)}</p>
${userMsg(t, s.ask, 0, "14:10")}
<div class="sn-msg">${agentHead(a.checkout, "claude", "14:12")}${tools(["Read", "Grep", "Edit"], 0)}<p class="sn-bubble">${esc(s.review)}</p></div>
<div class="sn-msg a-in"${d(1.2)}>${agentHead(a.checkout, "claude", "14:32", `<span class="sn-badge warn">${esc(s.permission)}</span>`)}<div class="sn-perm"><p>${esc(s.request)}</p><span class="sn-tool-name">Bash</span><pre>git merge --ff-only feat/one-tap-pay</pre><div class="sn-perm-act">${swap(`<span class="sn-btn">${esc(s.deny)}</span><span class="sn-btn primary">${esc(s.allow)}</span>`, `<span class="sn-badge ok">${esc(s.allowed)}</span>`, 3.6, "sn-perm-swap")}</div><span class="sn-tap"${d(3.1)}></span></div></div>
<div class="sn-msg a-in"${d(4.6)}>${agentHead(a.checkout, "claude", "14:33")}<p class="sn-bubble">${esc(s.merged)} <code>4f2a9c1</code> <span class="sn-ok">${I.check} 48</span></p></div>
</div><div class="sn-composer"><div class="sn-comp"><span class="sn-ph">${esc(t.message)} ${esc(a.checkout)}…</span><div class="sn-comp-row"><span class="sn-pill">${engineBrandSvg("claude", { size: 12 })}Opus 5.5</span><span class="sn-comp-r">${ring(38, "ctx")}<span>${I.mic}</span><span class="sn-send">${I.up}</span></span></div></div></div></div>`;
}
