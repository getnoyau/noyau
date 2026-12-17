// SPDX-License-Identifier: AGPL-3.0-only
// Homepage visuals: the 3D logo, real captures of the demo workspace in a window frame, and the markup of the scene player (film.js).
import { SCENE_KEYS, filmData, stillOf } from "./film-scenes.mjs";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const LIGHTS = "<i></i><i></i><i></i>";

// `pic(name)` gives the <img> of a capture in the page language. `focus` names the part of the capture scenes.css zooms on.
export const appWindow = (pic, name, focus = "") => `<div class="app-win${focus && ` is-${focus}`}"><div class="win-bar">${LIGHTS}</div><div class="win-view">${pic(name)}</div></div>`;
export const phones = (pic, ...names) => `<div class="phones">${names.map((name) => `<div class="phone-frame">${pic(name)}</div>`).join("")}</div>`;

// Logo rendered in 3D (scripts/site-logo): one still per theme, the loop is added by site.js once the page has loaded.
export const logo3d = (media, size, eager) => `<div class="logo3d" aria-hidden="true">${["dark", "light"].map((theme) => `<img class="on-${theme}" src="${media[`logo3d-${theme}.webp`]}" ${size[`logo3d-${theme}.webp`]} alt="" decoding="async"${eager ? ` data-loop="${media[`logo3d-loop-${theme}.avif`]}"` : ""}${eager && theme === "dark" ? ' fetchpriority="high"' : ' loading="lazy"'}>`).join("")}</div>`;

// Scene player: one tab per scene, a stage film.js draws on, its controls, and the caption of each scene.
// Without script or with reduced motion, the stage shows a still capture of the scene and its caption below (scenes.css).
export const scenePlayer = (t, lang, media, worker) => {
  const tabs = SCENE_KEYS.map((key, i) => `<button type="button" role="tab" id="sc-tab-${key}" aria-controls="sc-pane-${key}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ""}>${esc(t.tabs[key])}<span><i></i></span></button>`).join("");
  const stills = SCENE_KEYS.map((key, i) => `<img class="sc-still${i ? "" : " on"}" src="${stillOf(key, lang, media)}" width="2880" height="1800" alt="" loading="lazy" decoding="async">`).join("");
  const panes = SCENE_KEYS.map((key, i) => `<div class="sc-pane${i ? "" : " on"}" role="tabpanel" id="sc-pane-${key}" aria-labelledby="sc-tab-${key}"><h2>${esc(t.caps[key])}</h2></div>`).join("");
  return `<div class="showcase" data-on="${SCENE_KEYS[0]}"><div class="sc-tabs" role="tablist" aria-label="${esc(t.label)}">${tabs}</div>
<div class="sc-stage" aria-hidden="true">${stills}<canvas class="sc-canvas"></canvas><p class="sc-say"></p></div>
<div class="sc-bar"><button type="button" class="sc-pause" aria-pressed="true" aria-label="${esc(t.pause)}" data-play="${esc(t.play)}" data-pause="${esc(t.pause)}"><svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path class="i-pause" d="M4 3h3v10H4zM9 3h3v10H9z"/><path class="i-play" d="M5 3l8 5-8 5z"/></svg></button><input type="range" class="sc-seek" min="0" max="10" step="0.05" value="0" aria-label="${esc(t.seek)}"><span class="sc-time" aria-hidden="true"></span><button type="button" class="sc-speed" aria-pressed="false" aria-label="${esc(t.speed)}">x1</button></div>
<div class="sc-panes">${panes}</div>
<script type="application/json" class="sc-data">${JSON.stringify(filmData(t, lang, media, worker)).replaceAll("<", "\\u003c")}</script></div>`;
};
