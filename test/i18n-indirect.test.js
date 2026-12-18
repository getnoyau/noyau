// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { findIndirectTexts } from "../scripts/i18n-indirect.mjs";
import { isUntranslated } from "../scripts/untranslated-words.mjs";

const CATALOG = new Set(["common.copy", "Copy key"]);
const check = (source) => findIndirectTexts(source, "view.jsx", (text) => CATALOG.has(text) || isUntranslated(text));

test("a label table mapped into tr() must hold catalog texts", () => {
  const source = `const STATES = [{ id: "idle", label: "Waiting for review" }, { id: "ok", label: "Copy key" }];
export const List = () => STATES.map((state) => <li key={state.id}>{tr(state.label)}</li>);`;
  assert.deepEqual(check(source), ['view.jsx:1: "Waiting for review" reaches tr() through a variable but is not in en.json']);
});

test("defaults, variables and conditional arguments are followed", () => {
  const source = `function Button({ label = "Send it" }) { return tr(label); }
const hint = "Press here";
const a = tr(hint);
const b = tr(open ? "common.copy" : "Close all");`;
  assert.deepEqual(check(source).map((line) => line.split(":")[1]), ["4", "1", "2"]);
});

test("names, product names and code values pass", () => {
  const source = `const ENGINES = [{ label: "Claude Code" }, { label: "Codex (~/.codex/config.toml)" }, { label: "POST" }, { label: "edit" }];
const x = ENGINES.map((engine) => tr(engine.label));`;
  assert.deepEqual(check(source), []);
});
