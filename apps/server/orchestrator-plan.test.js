// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { blockedParts, dependencyOrder, heuristicSplit, normalizeParts, parseModelPlan, partPrompt, readyParts, suggestEngine } from "./orchestrator-plan.js";

const part = (id, dependsOn = [], state = "pending") => ({ id, title: id, scope: id, dependsOn, state });

test("dependencyOrder keeps the declared order and puts dependencies first", () => {
  const parts = [part("pc", ["pb"]), part("pa"), part("pb", ["pa"]), part("pd")];
  assert.deepEqual(dependencyOrder(parts).map((item) => item.id), ["pa", "pb", "pc", "pd"]);
});

test("dependencyOrder refuses a loop and names its parts", () => {
  assert.throws(() => dependencyOrder([part("pa", ["pc"]), part("pb", ["pa"]), part("pc", ["pb"]), part("pd")]), (error) => error.code === "plan-cycle" && error.parts.join() === "pa,pb,pc");
});

test("readyParts waits for every dependency to be done; a failed one blocks its dependents", () => {
  const parts = [part("pa", [], "done"), part("pb", ["pa"]), part("pc", ["pa", "pb"]), part("pd", [], "failed"), part("pe", ["pd"]), part("pf", ["pe"])];
  assert.deepEqual(readyParts(parts).map((item) => item.id), ["pb"]);
  assert.deepEqual([...blockedParts(parts)], ["pe", "pf"]);
});

test("normalizeParts drops unknown and self dependencies, fills titles from scope, caps parts", () => {
  const parts = normalizeParts([
    { id: "pa", scope: "Add the login page. Then wire it.", dependsOn: ["pa", "nope"] },
    { id: "pb", title: "  Tests  ", scope: "", dependsOn: ["pa"] },
  ]);
  assert.equal(parts[0].title, "Add the login page");
  assert.deepEqual(parts[0].dependsOn, []);
  assert.deepEqual(parts[1], { id: "pb", title: "Tests", scope: "Tests", dependsOn: ["pa"], engine: null, model: null });
  assert.equal(normalizeParts(Array.from({ length: 30 }, (_, index) => ({ title: `T${index}` }))).length, 12);
  assert.throws(() => normalizeParts([]), /at least one part/);
  assert.throws(() => normalizeParts([{ title: "", scope: "" }]), /title or a scope/);
});

test("heuristicSplit reads bullets, and order words chain a part to the previous one", () => {
  const bullets = heuristicSplit("Night work:\n- Fix the flaky upload test\n- Then update the changelog\n- Translate the settings page");
  assert.deepEqual(bullets.map((item) => item.title), ["Fix the flaky upload test", "Update the changelog", "Translate the settings page"]);
  assert.deepEqual(bullets[1].dependsOn, [bullets[0].id]);
  assert.deepEqual(bullets[2].dependsOn, []);
  const spoken = heuristicSplit("ajoute un export CSV des factures puis écris les tests et ensuite mets à jour la doc");
  assert.equal(spoken.length, 3);
  assert.deepEqual(spoken[2].dependsOn, [spoken[1].id]);
  assert.deepEqual(heuristicSplit("   "), []);
});

test("parseModelPlan maps 1-based dependency numbers to part ids and rejects junk", () => {
  const parts = parseModelPlan('Sure! {"parts":[{"title":"Schema","scope":"Add the table"},{"title":"API","scope":"Expose it","dependsOn":[1]}]}');
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[1].dependsOn, [parts[0].id]);
  assert.equal(parseModelPlan("no json here"), null);
  assert.equal(parseModelPlan('{"parts":[]}'), null);
  assert.equal(parseModelPlan('{"parts":[{"title":"A","dependsOn":[2]},{"title":"B","dependsOn":[1]}]}'), null);
});

test("suggestEngine sends heavy parts to a coding engine and skips engines without quota", () => {
  const engines = [{ id: "antigravity", available: true, remainingPercent: 90 }, { id: "claude", available: true, remainingPercent: 40, heavyModel: "opus" }, { id: "codex", available: false, remainingPercent: 2 }];
  assert.deepEqual(suggestEngine({ title: "Refactor the auth module", scope: "" }, engines), { engine: "claude", model: "opus" });
  assert.deepEqual(suggestEngine({ title: "Fix a typo", scope: "" }, engines), { engine: "antigravity", model: null });
  assert.equal(suggestEngine({ title: "x", scope: "" }, [{ id: "codex", available: false }]), null);
});

test("partPrompt gives the job, the finished dependencies and the previous failure", () => {
  const plan = { title: "Invoices", request: "CSV export of invoices", parts: [{ ...part("pa", [], "done"), title: "Schema", branch: "feat/schema" }, { ...part("pb", ["pa"]), title: "Export", scope: "Write the CSV route", error: "tests failed" }] };
  const prompt = partPrompt(plan, plan.parts[1]);
  assert.match(prompt, /Part 2 of 2 of the plan "Invoices"/);
  assert.match(prompt, /"Schema" \(branch feat\/schema\)/);
  assert.match(prompt, /previous attempt failed: tests failed/);
  assert.match(prompt, /Write the CSV route/);
  assert.match(prompt, /move its board task to review\. Never set it to done/);
});
