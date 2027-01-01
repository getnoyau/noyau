// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { parse } from "acorn";

const read = (file) => fs.readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
const source = read("apps/web/public/boot-fallback.js");
const ANDROID = (version) => `Mozilla/5.0 (Linux; Android 7.0; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${version}.0.0.0 Mobile Safari/537.36`;
const IPHONE = (version) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${version}_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148`;

function panel(userAgent, { controller = null, failedTag = "" } = {}) {
  const element = (tagName) => ({ tagName, style: {}, children: [], textContent: "", appendChild(child) { this.children.push(child); } });
  const host = element("SPAN");
  const status = element("SMALL");
  host.querySelector = () => status;
  host.parentNode = element("DIV");
  let onError; let render;
  vm.runInNewContext(source, {
    window: { addEventListener: (type, listener) => { onError = listener; } },
    document: { querySelector: () => host, createElement: (name) => element(name.toUpperCase()) },
    navigator: { userAgent, serviceWorker: { controller } },
    location: { search: "" }, history: {}, URLSearchParams,
    setTimeout: (callback) => { render = callback; },
  });
  if (failedTag) onError({ target: { tagName: failedTag } });
  render();
  const [note, actions] = host.children;
  return { note: note.textContent, buttons: actions.children.map((button) => button.textContent) };
}

test("the recovery script parses on a Chrome 52 WebView", () => {
  parse(source, { ecmaVersion: 2016 });
});

test("an old engine is named, with its update and no cache reset", () => {
  assert.deepEqual(panel(ANDROID(52), { failedTag: "SCRIPT" }), { note: "This browser engine is too old to run Noyau. Update Android System WebView or Chrome in the Play Store.", buttons: ["Try again"] });
  assert.match(panel(IPHONE(15)).note, /Update iOS to version 16/);
});

test("the cache is blamed only when it can be at fault", () => {
  for (const agent of [ANDROID(113), IPHONE(17)]) assert.deepEqual(panel(agent), { note: "Noyau did not start.", buttons: ["Try again"] });
  for (const options of [{ controller: {} }, { failedTag: "SCRIPT" }]) assert.deepEqual(panel(ANDROID(113), options), { note: "Noyau did not load. Its cached files may be damaged.", buttons: ["Try again", "Reset the app"] });
});

test("the Android app asks for the engine the build targets", () => {
  const target = Number(/"chrome(\d+)"/.exec(read("vite.config.js"))[1]);
  assert.equal(JSON.parse(read("capacitor.config.json")).android.minWebViewVersion, target);
  assert.match(source, new RegExp(`>= ${target}\\)`));
});
