// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { MASK, maskPage, maskText, onlySecret, maskError, maskForAgent, noteShown, plainAddress, rememberSecret, setCreatesKey, shownSecrets, checkedKey } from "./secret-mask.js";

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
  for (const value of [KEY, `zrk_${"a1".repeat(20)}`, `AIza${"b2C".repeat(12)}`, `GOCSPX-${"d4E".repeat(8)}`, `EAA${"f6G".repeat(20)}`, `EAB${"f6G".repeat(20)}`, `THAA${"k9M".repeat(20)}`, `AQX${"j7-K_".repeat(20)}1`, `ghp_${"h8".repeat(18)}`]) assert.deepEqual(shownSecrets(`value ${value} end`), [value]);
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

test("for an agent that creates a key, every long random value is masked whatever is around it; for the others, only announced ones", () => {
  const consumerKey = "xK3vR9mQz7LpT2wYb8NcJd4Fh";
  const consumerSecret = "q8ZtR4mXw2KpL9vYb7NcJd3FhG6sTa1UeWo5iVnBxCzMrPkQlE";
  const text = `Consumer Key\n${consumerKey}\nConsumer Secret\nShown once. Copy it now and keep it in a safe place, because X will not show it to you again.\n${consumerSecret}\nPermissions: instagram_business_manage_insights, pages_read_engagement, w_member_social\nProject noyau-atlas-479312, see create-api-key-2026-guide`;
  const control = (label, selector, href = "") => ({ tag: "a", type: "", label, href, selector, center: { x: 1, y: 2 } });
  const page = () => ({ url: "https://console.x.com/apps/a1B2c3D4e5F6g7H8i9J0k1L2", title: "Keys", text, controls: [control("Open app", "#app-a1B2c3D4e5F6g7H8i9J0k1L2", "/apps/a1B2c3D4e5F6g7H8i9J0k1L2"), control(consumerSecret.slice(0, 40), `button:has-text("${consumerSecret}")`)] });
  setCreatesKey("creator", true);
  const session = { sessionId: "creator" };
  const read = maskPage(session, page());
  for (const secret of [consumerKey, consumerSecret.slice(0, 20)]) assert.ok(!JSON.stringify(read).includes(secret), secret);
  assert.match(read.text, /instagram_business_manage_insights, pages_read_engagement, w_member_social\nProject noyau-atlas-479312, see create-api-key-2026-guide$/);
  assert.deepEqual([read.url, read.controls[0].selector, read.controls[0].href], [page().url, page().controls[0].selector, page().controls[0].href], "what it acts on stays usable");
  assert.equal(read.controls[1].selector, "", "a selector made of a secret gives way to its position");
  for (const secret of [consumerKey, consumerSecret]) assert.equal(maskError("creator", new Error(`It shows: ${secret} | Copy`)).message, `It shows: ${MASK} | Copy`);
  assert.ok(maskForAgent("other", consumerKey) === consumerKey, "ordinary agents keep the announced rule");
  // Its other pages: an address or a link that quotes a value already seen as a secret is masked too.
  assert.equal(maskForAgent("creator", { href: `/k?v=${consumerKey}` }).href, `/k?v=${MASK}`);
  setCreatesKey("creator", false);
  assert.equal(noteShown({ sessionId: "creator" }, { text: "plain" }).text, "plain");
});

test("an app password shown in groups is saved without its spaces; a title, a label or a sentence never passes for one", () => {
  for (const space of [" ", "\u00a0", "\u202f"]) {
    const shown = ["abcd", "efgh", "ijkl", "mnop"].join(space);
    for (const isFromField of [true, false]) assert.equal(checkedKey("s-app", shown, { isFromField }), "abcdefghijklmnop");
    const seen = JSON.stringify(maskForAgent("s-app", { text: `Your password: ${shown} or abcdefghijklmnop` }));
    assert.ok(!seen.includes(shown) && !seen.includes("abcdefghijklmnop"), "both spellings stay masked");
  }
  for (const words of ["Clé API créée – API et services - Google Chrome", "Copy your mail code", "Your App Password Here", "abcd efgh ijkl", "abc def ghi jkl", "API and services page", "abcd  efgh ijkl mnop"]) {
    assert.throws(() => checkedKey("s-words", words), /not a key/, words);
  }
  assert.throws(() => checkedKey("s-shape", "abcd efgh ijkl mnop", { shape: /^abcd/ }), /not a key/, "a service's own key is never grouped");
});
