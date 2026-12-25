// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { MASK, maskPage, maskText, onlySecret, plainAddress, rememberSecret, shownSecrets } from "./secret-mask.js";

const KEY = `sk_${"0123456789abcdef".repeat(4)}`;
const control = (label, selector = "#a") => ({ tag: "input", type: "text", label, href: "", selector, center: { x: 1, y: 2 } });

test("keys are masked wherever read would print them", () => {
  const page = maskPage({}, { url: `https://a.test/?key=${KEY}`, title: `Key ${KEY}`, text: `Your key\n${KEY}\nCopy it now`, controls: [control(KEY, `button:has-text("${KEY}")`), control(KEY.slice(0, 60)), control("Copy", "#copy")] });
  assert.doesNotMatch(JSON.stringify(page), /0123456789abcdef/);
  assert.match(page.text, /Your key\n\[secret hidden: use save-secret\]\nCopy it now/);
  assert.equal(page.controls[0].selector, "", "a selector made of the key is replaced by its position");
  assert.deepEqual(page.controls[2], control("Copy", "#copy"));
});

test("the prefixes of the services and announced random values are recognised, ordinary text is not", () => {
  for (const value of [KEY, `zrk_${"a1".repeat(20)}`, `AIza${"b2C".repeat(12)}`, `GOCSPX-${"d4E".repeat(8)}`, `EAA${"f6G".repeat(20)}`, `AQX${"j7-K_".repeat(20)}1`, `ghp_${"h8".repeat(18)}`]) assert.deepEqual(shownSecrets(`value ${value} end`), [value]);
  assert.deepEqual(shownSecrets("App secret\n9f8e7d6c5b4a39281706f5e4d3c2b1a0\nReset"), ["9f8e7d6c5b4a39281706f5e4d3c2b1a0"]);
  for (const text of ["commit 9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c", "API key: create one in the dashboard first", "Read about tokens at https://docs.a.test/api-keys/create-api-key-2026-guide", "secret my-long-hyphenated-page-slug-2026"]) assert.equal(maskText(text), text);
});

test("a value saved from this browser stays masked in it, whatever its shape", () => {
  const session = {};
  rememberSecret(session, "plain words as a key");
  assert.equal(maskPage(session, { title: "", text: "it is plain words as a key here", controls: [] }).text, `it is ${MASK} here`);
  assert.equal(maskPage({}, { title: "", text: "plain words as a key", controls: [] }).text, "plain words as a key");
});

test("onlySecret gives the one key shown, and refuses to guess", () => {
  assert.equal(onlySecret({ text: `Key: ${KEY}`, controls: [control(KEY)] }), KEY);
  assert.throws(() => onlySecret({ text: `${KEY} ${KEY.replace("sk_0", "sk_f")}`, controls: [] }), (error) => error.statusCode === 409 && !error.message.includes("sk_"));
  assert.throws(() => onlySecret({ text: "nothing", controls: [] }), /--selector/);
});

test("an address that carries a token is masked, and a vault entry keeps none", () => {
  const token = `EAA${"a1B2c3D4e5".repeat(8)}`;
  const address = `https://developers.facebook.com/tools/debug/accesstoken/?access_token=${token}&version=v27.0`;
  assert.ok(!maskText(address).includes(token.slice(0, 20)));
  assert.doesNotMatch(maskText("https://site.test/cb?client_secret=abcd1234efgh5678ijkl9012"), /abcd1234/);
  assert.equal(plainAddress(address), "https://developers.facebook.com/tools/debug/accesstoken/");
  assert.equal(plainAddress(""), "");
});

test("among several keys, the one of the wanted shape is taken", () => {
  const bearer = `AAAA${"b".repeat(70)}1`;
  const page = { text: `API key secret\nabcdefghij1234567890KLMNO\nBearer token\n${bearer}`, controls: [] };
  assert.equal(onlySecret(page, /^AAAA/), bearer);
  assert.throws(() => onlySecret(page), /several keys/);
});
