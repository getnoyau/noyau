// SPDX-License-Identifier: AGPL-3.0-only
// Homepage scenes: a simplified re-creation of the app in HTML and CSS (no capture, no video). Every scene shows something Noyau does;
// only the detail is reduced. Each element's resting style is the last frame, so reduced motion shows the finished scene (scenes.css).
// `--at` is the second an element appears; the builder moves these inline styles into the stylesheet (the CSP forbids them).
import { engineBrandSvg } from "../../packages/shared/engine-brands.js";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const at = (seconds) => ` style="--at:${seconds}s"`;
const CHECK = '<svg class="mk-check" viewBox="0 0 20 20" width="18" height="18"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="m4.5 10.5 3.6 3.6L15.5 6"/></svg>';
const SEND = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5a8.6 8.6 0 1 0 10.7 10.7Z"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>';
// The "a" logo the terminals are pulled into.
const LOGO = '<svg class="mk-logo" viewBox="88 88 336 336"><circle cx="256" cy="256" r="64" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></svg>';

// The same five agents in every scene. `quota`: engines whose remaining quota Noyau reads.
const AGENTS = {
  checkout: { name: "Checkout", engine: "claude", engineName: "Claude Code", quota: 68, state: "working", command: "add Apple Pay", output: "Editing checkout.tsx" },
  api: { name: "API v2", engine: "codex", engineName: "Codex", quota: 41, state: "working", command: "paginate the API", output: "Running 14 tests" },
  docs: { name: "Docs", engine: "gemini", engineName: "Gemini CLI", quota: 92, state: "done", command: "write the docs page", output: "Page ready" },
  theme: { name: "Theme", engine: "opencode", engineName: "OpenCode", state: "done", command: "fix dark mode", output: "Reading theme.css" },
  tests: { name: "Tests", engine: "copilot", engineName: "GitHub Copilot", state: "waiting", command: "test the payment", output: "Waiting for you" },
};
const avatar = (id) => `<span class="mk-av mk-av-${id}">${AGENTS[id].name[0]}</span>`;
const engine = (id, size = 18) => `<span class="mk-eng">${engineBrandSvg(id, { size })}</span>`;
const state = (t, key) => `<span class="mk-state is-${key}"><i></i>${esc(t.states[key])}</span>`;
const bar = (title = "") => `<div class="mk-bar"><i></i><i></i><i></i>${title}</div>`;
const says = (text, seconds, cls = "") => `<p class="mk-msg mk-in${cls}"${at(seconds)}>${esc(text)}</p>`;
// Three dots, shown until the reply lands `seconds` later.
const typing = (seconds) => `<p class="mk-typing"${at(seconds)}><i></i><i></i><i></i></p>`;
const agentRow = (t, id) => `<div class="mk-row">${avatar(id)}<b>${AGENTS[id].name}</b>${state(t, AGENTS[id].state)}</div>`;

// Hero window: the agents on the left, one short conversation.
export function heroWindow(t) {
  const list = ["tests", "checkout", "api", "docs", "theme"].map((id) => `<div class="mk-side-row${id === "checkout" ? " is-on" : ""}">${avatar(id)}<b>${AGENTS[id].name}</b><i class="mk-dot is-${id === "checkout" ? "done" : AGENTS[id].state}"></i></div>`).join("");
  return `<div class="mk mk-hero" aria-hidden="true"><div class="mk-win">${bar()}
<div class="mk-app"><div class="mk-side"><div class="mk-brand">${LOGO}<b>Noyau</b></div>${list}</div>
<div class="mk-talk"><div class="mk-head">${avatar("checkout")}<b>Checkout</b>${state(t, "done")}</div>
<div class="mk-thread">${says(t.chat.ask, 0.5, " is-me")}<div class="mk-turn">${typing(1.1)}${says(t.chat.did, 2.2)}</div>${says(t.chat.ship, 3.4, " is-me")}<div class="mk-turn">${typing(4)}${says(t.chat.shipped, 5.1)}</div></div>
<div class="mk-composer">${engine("claude", 20)}<span></span><em>${SEND}</em></div></div></div></div></div>`;
}

// Five terminals appear, fly together into the logo, and the logo opens onto one window.
function merge(t) {
  const order = ["checkout", "api", "docs", "theme", "tests"];
  const terms = order.map((id, i) => `<div class="mk-term mk-t${i}"${at(i * 0.18)}><div class="mk-term-bar">${engine(AGENTS[id].engine, 16)}<span>${AGENTS[id].engineName}</span></div><pre><b>›</b> ${AGENTS[id].command}\n<span>${AGENTS[id].output}</span></pre></div>`).join("");
  const rows = ["tests", "checkout", "api", "docs", "theme"].map((id, i) => {
    const agent = AGENTS[id];
    const quota = agent.quota ? `<span class="mk-quota"><i class="mk-q${agent.quota}"></i></span><small>${agent.quota} %</small>` : "";
    return `<div class="mk-row mk-in"${at(4.7 + i * 0.16)}>${avatar(id)}<b>${agent.name}</b><span class="mk-with">${engine(agent.engine)}<span>${agent.engineName}</span></span><span class="mk-left">${quota}</span>${state(t, agent.state)}</div>`;
  }).join("");
  return `<div class="mk mk-merge">${terms}${LOGO}<div class="mk-win">${bar()}<div class="mk-rows">${rows}</div></div></div>`;
}

// Overnight plan: the clock goes from 23:00 to 07:00 while the parts finish one after the other.
function away(t) {
  const hours = ["23:00", "01:30", "04:00"].map((hour, i) => `<span class="mk-hour"${at(i * 2)}>${hour}</span>`).join("");
  const rows = t.plan.map((title, i) => `<div class="mk-row"${at(0.6 + i * 1.5)}>${engine(["codex", "codex", "claude", "codex"][i], 22)}<b>${esc(title)}</b><span class="mk-run"><i></i></span><span class="mk-ok">${CHECK}</span></div>`).join("");
  return `<div class="mk mk-away"><div class="mk-win">${bar()}<div class="mk-sky"><span class="mk-moon">${MOON}</span><div class="mk-clock">${hours}<span class="mk-in"${at(6)}>07:00</span></div><span class="mk-sun">${SUN}</span><div class="mk-night"><i></i></div></div>
<div class="mk-rows">${rows}</div></div></div>`;
}

// Automatic account switch: the bar reaches 0, the agent moves to the next account and carries on in the same thread.
function quota(t) {
  const [first, second] = t.quota.accounts;
  const account = (id, name, cls, value) => `<div class="mk-acc ${cls}">${engine(id, 24)}<b>${esc(name)}</b>${value}<span class="mk-quota"><i></i></span></div>`;
  return `<div class="mk mk-switch"><div class="mk-win"><div class="mk-bar"><i></i><i></i><i></i></div><div class="mk-cols">
<div class="mk-talk"><div class="mk-head">${avatar("checkout")}<b>Checkout</b>${state(t, "working")}</div><div class="mk-thread">${says(t.quota.before, 0.3)}<p class="mk-note mk-in"${at(3.6)}>${esc(t.quota.note)}</p><div class="mk-turn">${typing(4.5)}${says(t.quota.after, 5.6)}</div></div></div>
<div class="mk-accs">${account("claude", first, "is-empty", `<small><span class="mk-hour">12 %</span><span class="mk-in"${at(3)}>0 %</span></small>`)}${account("claude", second, "is-next", "<small>84 %</small>")}${account("codex", "Codex", "is-idle", "<small>100 %</small>")}<span class="mk-rider">${avatar("checkout")}</span></div>
</div></div></div>`;
}

// Agent map: a message draws the line from Docs to Tests, the answer comes back along it.
function handoff(t) {
  const node = (id, key) => `<div class="mk-node mk-n-${id}">${avatar(id)}<b>${AGENTS[id].name}</b>${key}</div>`;
  const dot = (key) => `<i class="mk-dot is-${key}"></i>`;
  return `<div class="mk mk-map"><div class="mk-win">${bar()}<div class="mk-field">
<svg class="mk-wires" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M22 64 78 34"/><path d="M22 64 50 14M78 34 50 14M78 34 84 84M22 64 84 84"/></svg><svg class="mk-wires is-live" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M22 64 78 34"/></svg>
<i class="mk-parcel is-out"></i><i class="mk-parcel is-back"></i>
${node("docs", dot("done"))}${node("tests", dot("working"))}${node("api", dot("working"))}${node("checkout", dot("done"))}
<p class="mk-bubble is-docs mk-in"${at(0.7)}>${esc(t.handoff.ask)}</p><p class="mk-bubble is-tests mk-in"${at(4.4)}>${esc(t.handoff.reply)}</p></div></div></div>`;
}

const STATUS_ICONS = '<svg viewBox="0 0 68 12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx=".6"/><rect x="4.5" y="6" width="3" height="6" rx=".6"/><rect x="9" y="3.5" width="3" height="8.5" rx=".6"/><rect x="13.5" y="1" width="3" height="11" rx=".6"/><path d="M28.5 3.6a10 10 0 0 1 13 0l-1.5 1.6a7.8 7.8 0 0 0-10 0zM31 6.4a6.2 6.2 0 0 1 8 0l-1.5 1.6a4 4 0 0 0-5 0zM35 11.6l-2-2.1a2.9 2.9 0 0 1 4 0z"/><rect x="46.5" y=".5" width="18" height="11" rx="3.2" fill="none" stroke="currentColor" opacity=".45"/><rect x="48.5" y="2.5" width="12" height="7" rx="1.7"/><path d="M66 4.3v3.4c.8-.3 1.3-1 1.3-1.7s-.5-1.4-1.3-1.7z" opacity=".45"/></svg>';
const phoneFrame = (inner) => `<div class="mk-phone"><div class="mk-screen"><div class="mk-status"><b>9:41</b><i></i>${STATUS_ICONS}</div>${inner}</div></div>`;

// Phone: the notification opens the conversation, where one tap answers the agent (a notification itself only opens the app).
function phone(t) {
  const lock = `<div class="mk-lock"><span class="mk-time">9:41</span><div class="mk-push mk-in"${at(0.7)}><span>${LOGO}</span><div><b>Tests</b><p>${esc(t.phone.ask)}</p></div></div><i class="mk-tap"${at(2.2)}></i></div>`;
  const app = `<div class="mk-open"><div class="mk-head">${avatar("tests")}<b>Tests</b>${state(t, "working")}</div><div class="mk-thread">${says(t.phone.ask, 3)}<div class="mk-ask"><span>${esc(t.phone.deny)}</span><span class="is-yes">${esc(t.phone.allow)}<i class="mk-tap"${at(4.4)}></i></span></div><div class="mk-turn">${typing(5)}${says(t.phone.reply, 6)}</div></div></div>`;
  return `<div class="mk mk-pocket">${phoneFrame(lock + app)}</div>`;
}

// Phone section: the same agents, as the app lists them on a phone.
export const phoneAgents = (t) => `<div class="mk mk-pocket" aria-hidden="true">${phoneFrame(`<div class="mk-list"><div class="mk-brand">${LOGO}<b>Noyau</b></div>${["tests", "checkout", "api", "docs", "theme"].map((id) => agentRow(t, id)).join("")}</div>`)}</div>`;

// Differentiators, one picture each: engine marks, a review comment by a second engine, a browser the agent drives.
const lines = (...kinds) => kinds.map((kind) => `<i class="mk-line is-${kind}"></i>`).join("");
export const POINT_ART = {
  engines: () => `<div class="mk mk-art mk-marks">${["claude", "codex", "gemini", "opencode", "cursor", "copilot", "antigravity", "kiro"].map((id) => engine(id, 30)).join("")}</div>`,
  review: () => `<div class="mk mk-art mk-review"><div class="mk-code">${lines("long", "add", "add-short", "del", "long")}</div><div class="mk-remark">${engine("codex", 22)}<div>${lines("text", "text-short")}</div>${CHECK}</div></div>`,
  browser: () => `<div class="mk mk-art mk-web"><div class="mk-win">${bar('<span class="mk-url"></span>')}<div class="mk-page">${lines("title", "text", "text-short")}<span class="mk-pay"></span></div></div><svg class="mk-cursor" viewBox="0 0 24 24" width="30" height="30"><path d="M5 3l14 7.5-6 1.7-2.6 6z"/></svg></div>`,
};

// Scenes in playing order: [key, seconds on screen, drawing].
export const SCENES = [["merge", 11, merge], ["away", 10, away], ["quota", 9.5, quota], ["handoff", 9, handoff], ["phone", 10, phone]];
export const scenePlayer = (t) => {
  const tabs = SCENES.map(([key, seconds], i) => `<button type="button" role="tab" id="sc-tab-${key}" aria-controls="sc-pane-${key}" aria-selected="${!i}" aria-label="${esc(t.caps[key])}"${i ? ' tabindex="-1"' : ""} style="--sc-d:${seconds}s"><span><i></i></span></button>`).join("");
  const panes = SCENES.map(([key, , draw], i) => `<div class="sc-pane${i ? "" : " on"}" role="tabpanel" id="sc-pane-${key}" aria-labelledby="sc-tab-${key}"><div class="sc-cap"><h2>${esc(t.caps[key])}</h2>${key === "merge" ? `<p>${esc(t.mergeLead)}</p>` : ""}</div><div class="sc-stage" aria-hidden="true">${draw(t)}</div></div>`).join("\n");
  return `<div class="showcase" data-on="${SCENES[0][0]}"><div class="sc-panes">${panes}</div>
<div class="sc-ctl"><div class="sc-tabs" role="tablist" aria-label="${esc(t.label)}">${tabs}</div><button type="button" class="sc-pause" aria-pressed="true" aria-label="${esc(t.pause)}" data-play="${esc(t.play)}" data-pause="${esc(t.pause)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><path class="i-play" fill="currentColor" d="M8 5v14l11-7z"/><path class="i-pause" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button></div></div>`;
};
