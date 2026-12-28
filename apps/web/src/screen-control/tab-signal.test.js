// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { markTab } from "./tab-signal.js";

test("the tab's title and icon show a waiting request, once, and come back", () => {
  const attributes = { href: "/favicon.svg" };
  const link = { dataset: {}, getAttribute: (name) => attributes[name], setAttribute: (name, value) => { attributes[name] = value; } };
  const page = { title: "Noyau", querySelectorAll: () => [link] };
  markTab(true, page);
  markTab(true, page);
  assert.equal(page.title, "● Noyau");
  assert.match(attributes.href, /^data:image\/svg/);
  markTab(false, page);
  assert.equal(page.title, "Noyau");
  assert.equal(attributes.href, "/favicon.svg");
});
