// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");

// A button that writes to the clipboard by hand and swallows the refusal does nothing over plain HTTP.
test("no screen swallows a refused copy", () => {
  const silent = /clipboard\??\.writeText\([\s\S]{0,200}?(catch\s*(\([^)]*\))?\s*\{\s*(\/\*[^*]*\*\/\s*)?\}|\(\)\s*=>\s*\{\s*\})/;
  const files = readdirSync(root, { recursive: true }).filter((name) => /\.jsx?$/.test(name) && !name.endsWith(".test.js") && name !== "copy-text.js" && !name.startsWith("demo"));
  assert.deepEqual(files.filter((name) => silent.test(readFileSync(path.join(root, name), "utf8"))), []);
});
