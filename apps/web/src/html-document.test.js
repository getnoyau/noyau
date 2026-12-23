// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { documentFileName, frameDocument, htmlDisplay, pickedElement, standaloneDocument } from "./html-document.js";

test("native apps run the HTML only when the binary says frames are cut off from native code", () => {
  assert.deepEqual(htmlDisplay({ native: true, framesIsolated: true, live: true }), { runs: true, canRun: true });
  assert.deepEqual(htmlDisplay({ native: true, framesIsolated: true, live: false }), { runs: false, canRun: true });
  for (const framesIsolated of [undefined, null, false, "true", 1]) assert.deepEqual(htmlDisplay({ native: true, framesIsolated, live: true }), { runs: false, canRun: false });
  assert.deepEqual(htmlDisplay({ native: false, framesIsolated: false, live: true }), { runs: true, canRun: true });
  assert.deepEqual(htmlDisplay({ native: true, live: true }), { runs: false, canRun: false });
  assert.deepEqual(htmlDisplay({ native: true, live: false }), { runs: false, canRun: false });
  assert.deepEqual(htmlDisplay({ native: false, live: true }), { runs: true, canRun: true });
  assert.deepEqual(htmlDisplay({ native: false, live: false }), { runs: false, canRun: true });
});

test("frame document: the agent script goes before the last </body>, the page is otherwise untouched", () => {
  const page = "<!doctype html><html><body><script>const a = '</body>$&';</script><p>Hi</p></body></html>";
  const html = frameDocument(page);
  assert.ok(html.startsWith("<!doctype html><html><body><script>const a = '</body>$&';</script><p>Hi</p><script>("));
  assert.ok(html.endsWith("</script></body></html>"));
});

test("frame document: a fragment gets the theme, and its content height only when inline", () => {
  assert.match(frameDocument("<p>Hi</p>", { isLight: true }), /color-scheme:light/);
  assert.match(frameDocument("<p>Hi</p>"), /height:auto!important/);
  assert.doesNotMatch(frameDocument("<p>Hi</p>", { fill: true }), /height:auto!important/);
});

test("download: a fragment becomes a full UTF-8 page, a full page stays byte for byte", () => {
  assert.match(standaloneDocument("<p>é</p>"), /^<!doctype html>.*<meta charset="utf-8">.*<p>é<\/p>/s);
  assert.doesNotMatch(standaloneDocument("<p>Hi</p>"), /postMessage/);
  const page = "<!DOCTYPE html><html><body>Hi</body></html>";
  assert.equal(standaloneDocument(page), page);
});

test("file name: page title first, then the block's label, always a safe .html name", () => {
  assert.equal(documentFileName("<title>Démo: prêt / taux</title>", "x"), "demo-pret-taux.html");
  assert.equal(documentFileName("<p>", "slider.html"), "slider.html");
  assert.equal(documentFileName("<p>", "../../"), "preview.html");
});

test("picked element: hostile values from the frame become short strings and numbers", () => {
  const picked = pickedElement({ selector: { toString: () => "x".repeat(1000) }, text: null, styles: { color: ["red"] }, width: {}, height: "12" });
  assert.equal(picked.selector.length, 300);
  assert.deepEqual({ ...picked, selector: "" }, { selector: "", text: "", styles: { color: "red" }, width: 0, height: 12 });
});
