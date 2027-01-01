// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import test from "node:test";
import { parse } from "acorn";

const read = (file) => fs.readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
const source = read("apps/web/public/boot-fallback.js");

test("the recovery script parses on a Chrome 52 WebView", () => {
  parse(source, { ecmaVersion: 2016 });
});
