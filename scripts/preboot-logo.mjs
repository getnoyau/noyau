#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Écrit dans index.html le logo animé du pré-démarrage (sans JS) à partir de la boucle de src/noyau-souffle.js.
// node scripts/preboot-logo.mjs : met à jour ; --check : échoue si index.html n'est plus à jour.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FADE_IN, loopSpec, souffleMarkSvg } from "../src/noyau-souffle.js";

const INDEX = fileURLToPath(new URL("../index.html", import.meta.url));
const SCOPE = ".preboot svg";
const STYLE = /<style id="ny-preboot-logo">[\s\S]*?<\/style>/;
const MARK = /<svg data-preboot-logo[\s\S]*?<\/svg>/;

const STEP = "Démarrage…";
// L'étape du pré-démarrage, traduite sans JS : theme-boot.js pose data-boot-lang sur la racine.
function stepCss() {
  return ["en", "es", "de"].map((lang) => {
    const text = JSON.parse(readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), "utf8"))[STEP];
    return `:root[data-boot-lang="${lang}"] .preboot small:not(.preboot-note){font-size:0;line-height:0}:root[data-boot-lang="${lang}"] .preboot small:not(.preboot-note)::after{content:${JSON.stringify(text)};display:block;font-size:11px;line-height:14px}`;
  }).join("");
}

const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

// Décalages implicites répartis comme le fait la Web Animations API.
function offsets(frames) {
  const out = frames.map((f, i) => f.offset ?? (i === 0 ? 0 : i === frames.length - 1 ? 1 : null));
  for (let i = 1; i < out.length; i++) {
    if (out[i] != null) continue;
    let j = i; while (out[j] == null) j++;
    for (let k = i; k < j; k++) out[k] = out[i - 1] + (out[j] - out[i - 1]) * (k - i + 1) / (j - i + 1);
  }
  return out;
}

function keyframesCss(frames) {
  const at = offsets(frames);
  return frames.map((f, i) => {
    const decl = Object.entries(f).filter(([k]) => k !== "offset" && k !== "easing").map(([k, v]) => `${kebab(k)}:${v}`);
    if (f.easing) decl.push(`animation-timing-function:${f.easing}`);
    return `${+(at[i] * 100).toFixed(3)}%{${decl.join(";")}}`;
  }).join("");
}

function motionCss(spec, names) {
  const bySel = new Map();
  for (const l of spec) {
    const body = keyframesCss(l.keyframes);
    if (!names.has(body)) names.set(body, `nyp${names.size}`);
    const list = bySel.get(l.sel) || [];
    list.push(`${names.get(body)} ${l.duration}ms linear ${l.delay}ms infinite both`);
    bySel.set(l.sel, list);
  }
  return [...bySel].map(([sel, list]) => `${SCOPE} ${sel}{animation:${list.join(",")}}`).join("");
}

export function prebootLogo() {
  const names = new Map();
  const motion = motionCss(loopSpec({ detail: true }), names);
  const reduced = motionCss(loopSpec({ reducedMotion: true }), names);
  const fade = keyframesCss(FADE_IN.keyframes);
  names.set(fade, "nyp-in");
  const keyframes = [...names].map(([body, name]) => `@keyframes ${name}{${body}}`).join("");
  // Mouvement réduit : tout s'arrête (même spécificité, règle plus loin), sauf le cœur qui pulse.
  const still = [SCOPE, ...new Set(loopSpec({ detail: true }).map((l) => `${SCOPE} ${l.sel}`))].join(",");
  const style = `<style id="ny-preboot-logo">${keyframes}${SCOPE}{animation:nyp-in ${FADE_IN.duration}ms ${FADE_IN.easing} both}${motion}`
    + `@media (prefers-reduced-motion:reduce){${still}{animation:none}${reduced}}${stepCss()}</style>`;
  const mark = souffleMarkSvg({ detail: true }).replace("<svg ", "<svg data-preboot-logo ");
  return { style, mark };
}

function apply(html) {
  const { style, mark } = prebootLogo();
  if (!STYLE.test(html) || !MARK.test(html)) throw new Error("index.html : repères du logo de pré-démarrage introuvables");
  return html.replace(STYLE, () => style).replace(MARK, () => mark);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = readFileSync(INDEX, "utf8");
  const next = apply(html);
  if (process.argv.includes("--check")) {
    if (next !== html) { console.error("index.html : logo de pré-démarrage à régénérer (node scripts/preboot-logo.mjs)"); process.exit(1); }
  } else if (next !== html) writeFileSync(INDEX, next);
}

export { apply };
