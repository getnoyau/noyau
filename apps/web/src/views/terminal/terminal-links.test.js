// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { findTerminalUrls } from "./terminal-links.js";

test("a URL wrapped by the CLI over full rows is rejoined", () => {
  const rows = ["Your browser should open. If not:", "", "https://accounts.google.com/o/oau", "th2/auth?client_id=12&state=AbC_d", "eF", "", "If you aren't redirected, paste"];
  const [link] = findTerminalUrls(rows, 33);
  assert.equal(link.url, "https://accounts.google.com/o/oauth2/auth?client_id=12&state=AbC_deF");
  assert.deepEqual(link.start, { x: 0, y: 2 });
  assert.deepEqual(link.end, { x: 1, y: 4 });
});

test("a short URL in a sentence stops at its end", () => {
  const [link] = findTerminalUrls(["see https://example.com/page. Then continue", "next line"], 80);
  assert.equal(link.url, "https://example.com/page");
});
