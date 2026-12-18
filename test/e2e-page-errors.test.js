// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { isCancelledFetch } from "../e2e/helpers/page-errors.mjs";

const PAGE = "http://127.0.0.1:4391/?demo=1";
// WebKit splits the message at the URL's colon: the full text only survives in the stack.
const webkitError = (url) => ({ name: "Fetch API cannot load http", message: `${url.slice(5)} due to access control checks.`, stack: `Fetch API cannot load ${url} due to access control checks.\n    at check (use-client-updates.js:46:37)` });

test("a same-origin fetch cancelled by a navigation is WebKit noise", () => {
  assert.equal(isCancelledFetch(webkitError("http://127.0.0.1:4391/version.json"), PAGE), true);
});

test("a cross-origin access control failure and other errors still count", () => {
  assert.equal(isCancelledFetch(webkitError("https://api.example.com/data"), PAGE), false);
  assert.equal(isCancelledFetch(new TypeError("x is undefined"), PAGE), false);
  assert.equal(isCancelledFetch(webkitError("http://127.0.0.1:4391/version.json"), "about:blank"), false);
});
