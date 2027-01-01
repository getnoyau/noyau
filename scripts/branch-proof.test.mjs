// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { admitBranch, branchProofFile, buildProof, CHEAP_STEPS, describeSuspects, GATE_SCRIPTS, keptResults, pinReleases, PROOF_MAX_AGE_MS, PROOF_STEPS, proofProblem, RELEASES_FILE, reuseProblem, siteReuseProblem, treeProofFile, UNIT_STEPS, unitReuseProblem, writeProof } from "./branch-proof.mjs";
import { isSiteInput, VERDICT_PREFIX } from "./merge-gate.mjs";
import { describeSteps } from "./merge-queue-batch.mjs";
import { git } from "./merge-queue-git.mjs";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const branch = "feat/x";
const tested = { main: OTHER_SHA, tree: "c".repeat(40), environment: { lock: "l", node: "v22", playwright: "1", browsers: ["chromium-1"], scripts: { "merge-gate.mjs": "1" } }, specs: ["e2e/a.spec.mjs"] };
const step = (name, over = {}) => ({ name, ok: true, failures: [], counts: { passed: 3 }, durationMs: 1, ...over });
const proofOf = ({ branches = [{ branch, sha: SHA }], at, ...verdict } = {}) => buildProof({ branches, ...tested, at, verdict: { sha: SHA, status: "pass", steps: [step("build", { counts: undefined }), step("e2e")], logDir: "/runs/1", ...verdict } });
const failure = { id: "e2e/skills-catalogue.spec.mjs:184", title: "strict sandbox" };

test("proof: a branch without one is refused, with the command to run", () => {
  assert.match(proofProblem(null, { branch, sha: SHA }), /no proof.*merge-queue\.mjs prove feat\/x/);
});

test("proof: one of another commit or of other branches is refused", () => {
  assert.match(proofProblem(proofOf({ branches: [{ branch, sha: OTHER_SHA }] }), { branch, sha: SHA }), /proof is for feat\/x@b+, not for this commit/);
  assert.match(proofProblem(proofOf(), { branch: "feat/y", sha: SHA }), /for other branches/);
});

test("proof: a red one names the failed tests, one without a passed test proves nothing, an edited one is refused", () => {
  const red = proofOf({ status: "fail", steps: [step("e2e", { ok: false, failures: [failure] })] });
  assert.match(proofProblem(red, { branch, sha: SHA }), /failed:\n- e2e\/skills-catalogue\.spec\.mjs:184 strict sandbox/);
  assert.match(proofProblem(proofOf({ steps: [step("build")] }), { branch, sha: SHA }), /no passed test/);
  assert.match(proofProblem({ ...red, status: "pass" }, { branch, sha: SHA }), /edited/);
});

test("proof: one batch proof is accepted for each of its branches", () => {
  const proof = proofOf({ branches: [{ branch, sha: SHA }, { branch: "feat/y", sha: OTHER_SHA }] });
  assert.equal(proofProblem(proof, { branch, sha: SHA }), null);
  assert.equal(proofProblem(proof, { branch: "feat/y", sha: OTHER_SHA }), null);
  assert.deepEqual(admitBranch({ branch, sha: SHA, proof, integrator: "boss" }), { override: null });
});

test("reuse: only the same tree, main, environment and selection, green and under 24 h old", () => {
  const now = Date.now();
  const at = new Date(now - 60_000).toISOString();
  const problem = (over = {}, proof = proofOf({ at })) => reuseProblem(proof, { ...tested, now, ...over });
  assert.equal(problem(), null);
  assert.match(problem({}, null), /no proof/);
  assert.match(problem({ tree: OTHER_SHA }), /another tree/);
  assert.match(problem({ main: SHA }), /main moved/);
  for (const change of [{ lock: "m" }, { node: "v24" }, { playwright: "2" }, { browsers: ["chromium-2"] }]) assert.match(problem({ environment: { ...tested.environment, ...change } }), /another lock file, Node/);
  assert.match(problem({ environment: { ...tested.environment, scripts: { "merge-gate.mjs": "2" } } }), /another version of the gate's scripts/);
  assert.match(problem({ specs: "all" }), /another selection/);
  assert.match(problem({ now: now + PROOF_MAX_AGE_MS }), /24 h/);
  assert.match(problem({ now: now - 120_000 }), /24 h/);
  for (const part of ["tree", "main", "environment", "specs"]) assert.notEqual(problem({ [part]: undefined }), null);
  assert.match(problem({}, { ...proofOf({ at }), at: new Date(now).toISOString() }), /edited/);
  assert.match(problem({}, proofOf({ at, status: "fail", steps: [step("e2e", { ok: false, failures: [failure] })] })), /not green/);
  assert.match(problem({}, proofOf({ at, steps: [step("site")] })), /not green/);
});

test("unit reuse: on the e2e conditions, only when the proof ran them, and for the export only when it is the same one", () => {
  const at = new Date(Date.now() - 60_000).toISOString();
  const all = [step("unit"), step("export"), step("e2e")];
  const proofWith = ({ exported = "x1", steps = all, status = "pass" } = {}) => buildProof({ branches: [{ branch, sha: SHA }], ...tested, exported, at, verdict: { sha: SHA, status, steps, logDir: "/runs/1" } });
  const problem = (name, over = {}, proof = proofWith()) => unitReuseProblem(proof, { ...tested, exported: "x1", ...over }, name);
  for (const name of UNIT_STEPS) {
    assert.equal(problem(name), null);
    assert.match(problem(name, {}, null), /no proof/);
    assert.match(problem(name, { tree: OTHER_SHA }), /another tree/);
    assert.match(problem(name, { main: SHA }), /main moved/);
    assert.match(problem(name, { environment: { ...tested.environment, node: "v24" } }), /another lock file, Node/);
    assert.match(problem(name, {}, proofWith({ steps: [step("e2e")] })), /did not run them/);
    assert.match(problem(name, {}, proofWith({ status: "fail", steps: [...all.filter((done) => done.name !== name), step(name, { ok: false })] })), /not green/);
    assert.match(problem(name, {}, proofWith({ steps: [...all.filter((done) => done.name !== name), step(name, { counts: { passed: 0 } })] })), /not green/);
  }
  assert.equal(problem("unit", { exported: "x2" }), null);
  for (const exported of ["x2", null]) assert.match(problem("export", { exported }), /public export is not the one/);
  assert.match(problem("export", { exported: null }, proofWith({ exported: null })), /public export is not the one/);
});

test("site reuse: only with a green site in the proof and the same pinned release list, on top of the e2e conditions", () => {
  const at = new Date(Date.now() - 60_000).toISOString();
  const site = [step("e2e"), step("site-build", { counts: undefined }), step("site")];
  const proofWith = ({ releases = "r1", steps = site, status = "pass" } = {}) => buildProof({ branches: [{ branch, sha: SHA }], ...tested, releases, at, verdict: { sha: SHA, status, steps, logDir: "/runs/1" } });
  const problem = (over = {}, proof = proofWith()) => siteReuseProblem(proof, { ...tested, releases: "r1", ...over });
  assert.equal(problem(), null);
  assert.match(problem({}, null), /no proof/);
  assert.match(problem({ tree: OTHER_SHA }), /another tree/);
  assert.match(problem({ main: SHA }), /main moved/);
  assert.match(problem({ specs: "all" }), /another selection/);
  assert.match(problem({ releases: "r2" }), /published releases changed/);
  assert.match(problem({ releases: null }), /cannot be read/);
  assert.match(problem({}, proofWith({ releases: null })), /not pinned/);
  assert.match(problem({ releases: null }, proofWith({ releases: null })), /not pinned/);
  assert.match(problem({}, proofWith({ steps: [step("e2e")] })), /not green/);
  assert.match(problem({}, proofWith({ steps: [step("e2e"), step("site")] })), /did not build the site/);
  assert.match(problem({}, proofWith({ steps: [...site.slice(0, 2), step("site", { counts: { passed: 0 } })] })), /not green/);
  assert.match(problem({}, proofWith({ status: "fail", steps: [...site.slice(0, 2), step("site", { ok: false, failures: [failure] })] })), /not green/);
  assert.match(problem({}, { ...proofWith(), releases: "r2" }), /edited/);
});

test("site reuse: the pinned list ignores download counts, not a new release or a new file", () => {
  const release = (over = {}, file = {}) => [{ tag_name: "v1.0.0", draft: false, prerelease: false, body: "notes", assets: [{ name: "a.exe", download_count: 1, ...file }], ...over }];
  assert.equal(pinReleases(release()), pinReleases(release({ body: "edited" }, { download_count: 2 })));
  for (const other of [release({ tag_name: "v1.0.1" }), release({ draft: true }), release({ prerelease: true }), release({}, { name: "b.exe" })]) assert.notEqual(pinReleases(other), pinReleases(release()));
  for (const bad of [null, [], { message: "rate limit" }]) assert.throws(() => pinReleases(bad), /no release list/);
});

test("proofs: tests that passed only when run again stay in the proof and in the message", () => {
  const proof = proofOf({ steps: [step("e2e", { flaky: [failure] })] });
  assert.deepEqual(proof.steps[0].flaky, [failure]);
  assert.match(describeSteps([{ ...proof.steps[0], provenAt: "2026-12-25T20:00:56.370Z" }]), /3 passed, 1 passed on rerun \(reused from the proof of 2026-12-25T20:00Z\)/);
});

test("red batch: each failed spec names the branches whose changes select it", () => {
  const steps = [step("build"), step("e2e", { ok: false, failures: [failure, { id: "e2e/other.spec.mjs:3", title: "o" }] })];
  const selections = [{ branch: "feat/x", specs: ["e2e/skills-catalogue.spec.mjs"] }, { branch: "feat/y", specs: "all" }, { branch: "feat/z", specs: [] }];
  assert.equal(describeSuspects(steps, selections), "- e2e/skills-catalogue.spec.mjs is selected by feat/x, feat/y\n- e2e/other.spec.mjs is selected by feat/y");
  assert.equal(describeSuspects(steps, [selections[2]]).split("\n")[0], "- e2e/skills-catalogue.spec.mjs is selected by none of these branches");
});

test("kept results: only a spec that passed, that nothing since can touch, in the same environment, under 24 h old", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  const result = (over = {}) => ({ passed: 2, skipped: 0, failed: 0, at: "2026-12-31T11:00:00Z", ...over });
  const proof = (sha, specResults, environment = { node: "v22" }) => ({ sha, environment, specResults });
  const keep = (proofs, affected, wanted = ["a", "b", "c"]) => Object.keys(keptResults(proofs, { environment: { node: "v22" }, wanted, affectedSince: (sha) => affected[sha], now }));
  const all = { a: result(), b: result(), c: result() };
  assert.deepEqual(keep([proof("one", all)], { one: ["b"] }), ["a", "c"]);
  assert.deepEqual(keep([proof("one", all)], { one: ["b"] }, ["b", "c", "new"]), ["c"]);
  for (const affected of ["all", null, undefined]) assert.deepEqual(keep([proof("one", all)], { one: affected }), []);
  assert.deepEqual(keep([proof("one", all, { node: "v24" })], { one: [] }), []);
  assert.deepEqual(keep([{ ...proof("one", all), specResults: undefined }], { one: [] }), []);
  assert.deepEqual(keep([proof("one", { a: result({ failed: 1 }), b: result({ passed: 0, skipped: 2 }), c: result({ at: "2026-12-30T11:00:00Z" }) })], { one: [] }), []);
  // The newest proof that ran a spec decides: its failure, or a change since, is not hidden by an older pass.
  assert.deepEqual(keep([proof("two", { a: result({ failed: 1 }) }), proof("one", all)], { two: [], one: ["c"] }), ["b"]);
  assert.deepEqual(keep([proof("two", { a: result() }), proof("one", all)], { two: ["a"], one: [] }), ["b", "c"]);
  assert.deepEqual(keptResults([proof("one", all)], { environment: null, wanted: ["a"], affectedSince: () => [], now }), {});
});

test("site: built and tested for what it reads, not for a version, a decision record or a document it does not publish", () => {
  const manifest = 'const en = (name) => ({ src: `docs/${name}.md` });\n[{ slug: "api", en: en("plugin-api") }]';
  for (const file of ["apps/site/home-copy.mjs", "docs/plugin-api.md", "docs/store/privacy.md", "examples/plugins/x/noyau-plugin.json", "catalog/skills/index.json", "scripts/build-site.mjs", "scripts/install.sh", "apps/web/src/plugins/catalog-model.js", "e2e/site.spec.mjs"]) assert.equal(isSiteInput(file, manifest), true, file);
  for (const file of ["apps/site/changelog.mjs", "docs/adr/0001-x.md", "docs/test-vm.md", "package.json", "apps/web/src/app/shell.jsx", "e2e/demo-tour.spec.mjs"]) assert.equal(isSiteInput(file, manifest), false, file);
});

test("proofs: old files go when a new one is written", (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-proofs-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.writeFileSync(path.join(folder, "old.json"), "{}");
  writeProof(folder, proofOf());
  assert.deepEqual(fs.readdirSync(folder).sort(), [branchProofFile(branch), "old.json", treeProofFile(tested.tree)].sort());
  fs.utimesSync(path.join(folder, "old.json"), 1, 1);
  writeProof(folder, proofOf());
  assert.deepEqual(fs.readdirSync(folder).sort(), [branchProofFile(branch), treeProofFile(tested.tree)].sort());
});

test("override: needs a reason, and an agent other than the integrator cannot use it", () => {
  const ask = (over) => admitBranch({ branch, sha: SHA, proof: null, overrideReason: "machine down", sessionId: "boss", integrator: "boss", ...over });
  assert.deepEqual(ask(), { override: "machine down" });
  assert.throws(() => ask({ overrideReason: " " }), /needs a reason/);
  assert.throws(() => ask({ sessionId: "someone" }), /integrator only/);
});

// --- The real gate script on a small repository, with a playwright that only counts its runs.

function gateRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-gate-proof-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [source, work, counter, red] = ["source", "work", "runs.txt", "red"].map((name) => path.join(root, name));
  const write = (base, file, text, mode) => { fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true }); fs.writeFileSync(path.join(base, file), text, { mode }); };
  const run = (...args) => git(source, ["-c", "user.name=Ann", "-c", "user.email=ann@example.com", ...args]);
  const commit = (message) => { run("add", "-A"); run("commit", "-qm", message); return run("rev-parse", "HEAD"); };
  fs.mkdirSync(source);
  run("init", "-q", "-b", "main");
  write(source, "package.json", JSON.stringify({ name: "x", version: "1.0.0", scripts: { build: "true" } }));
  write(source, "package-lock.json", JSON.stringify({ name: "x", version: "1.0.0", packages: {} }));
  write(source, ".gitignore", "node_modules\n");
  write(source, "scripts/affected-specs.mjs", 'console.log("e2e/a.spec.mjs");\n');
  write(source, "e2e/a.spec.mjs", "// a\n");
  const main = commit("init");
  write(source, "one.txt", "one\n"); commit("feat: one");
  write(source, "two.txt", "two\n"); commit("feat: two");
  write(source, "version.txt", "1.0.1\n");
  const batch = commit("chore: version");

  git(root, ["init", "-q", "--bare", "repo.git"]);
  const send = (sha) => run("push", "-q", path.join(root, "repo.git"), `${sha}:refs/heads/gate-${sha}`);
  send(batch);
  git(path.join(root, "repo.git"), ["worktree", "add", "-q", "--detach", work, batch]);
  const report = { suites: [{ specs: [{ file: "a.spec.mjs", line: 1, title: "a", tests: [{ status: "expected" }] }] }], stats: { expected: 1 } };
  write(work, "node_modules/.bin/playwright", `#!/usr/bin/env node\nconst fs = require("node:fs");\nif (process.argv[2] === "test") { fs.appendFileSync(${JSON.stringify(counter)}, "run\\n"); const isRed = fs.existsSync(${JSON.stringify(red)}) && (fs.readFileSync(${JSON.stringify(red)}, "utf8") !== "site" || Boolean(process.env.SITE_URL)); fs.rmSync(".data/e2e-results", { recursive: true, force: true }); if (isRed) { fs.mkdirSync(".data/e2e-results/a-main", { recursive: true }); fs.writeFileSync(".data/e2e-results/a-main/error-context.md", "page state"); } fs.writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME, isRed ? ${JSON.stringify(JSON.stringify(report).replace('"expected"}', `"unexpected","results":[{"attachments":[{"path":${JSON.stringify(path.join(work, ".data/e2e-results/a-main/error-context.md"))}}]}]}`).replace('{"expected":1}', '{"unexpected":1}'))} : ${JSON.stringify(JSON.stringify(report))}); process.exit(isRed ? 1 : 0); }\n`, 0o755);
  write(work, "node_modules/playwright-core/browsers.json", JSON.stringify({ browsers: [{ name: "chromium", revision: "1" }] }));
  write(work, "node_modules/@playwright/test/package.json", JSON.stringify({ version: "1.0.0" }));
  const browsers = path.join(root, "browsers");
  fs.mkdirSync(path.join(browsers, "chromium-1"), { recursive: true });
  const lock = { name: "x", packages: {} };
  fs.writeFileSync(path.join(root, "installed-lock.txt"), crypto.createHash("sha256").update(JSON.stringify(lock)).digest("hex"));

  // The scripts run from a copy, as on the CI machine.
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  for (const name of GATE_SCRIPTS) fs.copyFileSync(path.join(import.meta.dirname, name), path.join(bin, name));

  // stdin stays open while the gate runs: it stops when that closes.
  const gate = async (request) => {
    const child = spawn(process.execPath, [path.join(bin, "merge-gate.mjs"), JSON.stringify({ only: ["e2e"], base: main, ...request })], { env: { ...process.env, NOYAU_SUITES_PARTS: "", NOYAU_MERGE_GATE_ROOT: root, PLAYWRIGHT_BROWSERS_PATH: browsers }, stdio: ["pipe", "pipe", "pipe"] });
    let [output, errors] = ["", ""];
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { errors += chunk; });
    await once(child, "close");
    const line = output.split("\n").find((text) => text.startsWith(VERDICT_PREFIX));
    assert.ok(line, errors);
    return JSON.parse(line.slice(VERDICT_PREFIX.length));
  };
  const e2eRuns = () => (fs.existsSync(counter) ? fs.readFileSync(counter, "utf8").split("\n").length - 1 : 0);
  return { root, main, batch, run, write: (file, text) => write(source, file, text), commit, send, gate, e2eRuns, work, bin, red };
}

test("gate: a proven tree is not tested twice, any difference runs the e2e again", { skip: process.platform !== "linux" && "the gate reads /proc, like the CI machine it runs on" }, async (t) => {
  const { root, main, batch, run, write, commit, send, gate, e2eRuns, work, bin, red } = gateRoot(t);
  const branches = [{ branch: "one", sha: SHA }, { branch: "two", sha: OTHER_SHA }];
  const land = async (sha, over = {}) => {
    const before = e2eRuns();
    if (sha !== batch) send(sha);
    const verdict = await gate({ sha, canReuse: true, ...over });
    assert.equal(verdict.status, "pass");
    return { ran: e2eRuns() - before, verdict };
  };
  // Another commit with the batch's tree changed by `change`.
  const variant = (change, from = batch) => { run("checkout", "-q", "--detach", from); change(); return commit("variant"); };

  assert.match((await land(batch)).verdict.notReused, /no proof of this tree/);
  assert.equal((await gate({ sha: batch, proofBranches: branches })).status, "pass");
  assert.equal(e2eRuns(), 2);

  const same = await land(batch);
  assert.equal(same.ran, 0);
  assert.ok(same.verdict.steps.find((done) => done.name === "e2e").provenAt);
  // The same content under another commit, as a second replay makes it.
  run("checkout", "-q", "--detach", batch); run("commit", "-q", "--amend", "-m", "chore: replayed later");
  assert.equal((await land(run("rev-parse", "HEAD"))).ran, 0);

  assert.equal((await land(batch, { canReuse: false })).ran, 1);
  assert.equal((await land(variant(() => write("one.txt", "onE\n")))).ran, 1);
  assert.equal((await land(variant(() => write("version.txt", "1.0.2\n")))).ran, 1);
  assert.equal((await land(variant(() => run("rm", "-q", "two.txt")))).ran, 1);
  assert.equal((await land(variant(() => write("three.txt", "three\n")))).ran, 1);
  run("checkout", "-q", "--detach", main); run("commit", "-q", "--allow-empty", "-m", "main moved");
  const moved = run("rev-parse", "HEAD");
  send(moved);
  assert.match((await land(batch, { base: moved })).verdict.notReused, /main moved/);

  const playwright = path.join(work, "node_modules/@playwright/test/package.json");
  fs.writeFileSync(playwright, JSON.stringify({ version: "1.0.1" }));
  assert.equal((await land(batch)).ran, 1);
  fs.writeFileSync(playwright, JSON.stringify({ version: "1.0.0" }));
  assert.equal((await land(batch)).ran, 0);

  for (const name of GATE_SCRIPTS) {
    const script = path.join(bin, name);
    const source = fs.readFileSync(script, "utf8");
    fs.writeFileSync(script, `${source}\n`);
    assert.match((await land(batch)).verdict.notReused, /another version of the gate's scripts/, name);
    fs.writeFileSync(script, source);
  }
  assert.equal((await land(batch)).ran, 0);
  const full = await land(batch, { canReuse: false, fullReason: "asked by the integrator" });
  assert.deepEqual([full.ran, full.verdict.notReused], [1, "asked by the integrator"]);
  assert.equal((await land(batch, { fullReason: "asked by the integrator" })).ran, 1);

  // A full pass that fails on a proven tree cancels its proof, and keeps the files of the failed test.
  fs.writeFileSync(red, "");
  const failed = await gate({ sha: batch, fullReason: "asked by the integrator" });
  assert.equal(failed.status, "fail");
  for (const run of ["e2e", "e2e-rerun"]) assert.equal(fs.readFileSync(path.join(failed.logDir, `${run}-failures/a-main/error-context.md`), "utf8"), "page state");
  fs.rmSync(red);
  assert.match((await land(batch)).verdict.notReused, /no proof of this tree/);
  assert.equal((await gate({ sha: batch, proofBranches: branches })).status, "pass");
  assert.equal((await land(batch)).ran, 0);

  const file = path.join(root, "proofs", treeProofFile(run("rev-parse", `${batch}^{tree}`)));
  const proof = fs.readFileSync(file, "utf8");
  for (const damaged of [proof.replace('"passed":1', '"passed":2'), proof.slice(0, -9), "", "null", "{}"]) {
    assert.notEqual(damaged, proof);
    fs.writeFileSync(file, damaged);
    assert.equal((await land(batch)).ran, 1, damaged.slice(0, 20));
  }
  fs.rmSync(file); fs.mkdirSync(file);
  assert.match((await land(batch)).verdict.notReused, /cannot be read/);
});

test("gate: a late branch runs only the specs it can touch, a failed or doubtful one always runs again", { skip: process.platform !== "linux" && "the gate reads /proc, like the CI machine it runs on" }, async (t) => {
  const { root, run, write, commit, send, gate, work, red } = gateRoot(t);
  const branches = [{ branch: "one", sha: SHA }];
  // Each spec depends on the text file of its own name, with the options of the real script.
  write("scripts/affected-specs.mjs", `import { execFileSync } from "node:child_process";
const value = (name) => process.argv[process.argv.indexOf(name) + 1];
const files = execFileSync("git", ["diff", "--name-only", value("--base") + (process.argv.includes("--direct") ? ".." : "...") + value("--head")], { encoding: "utf8" }).split("\\n");
if (files.includes("shared.txt")) console.log("all"); else for (const name of ["a", "b", "c"]) if (files.includes(name + ".txt")) console.log("e2e/" + name + ".spec.mjs");
`);
  for (const name of ["a", "b", "c"]) write(`e2e/${name}.spec.mjs`, `// ${name}\n`);
  const base = commit("three specs");
  send(base);
  const ranFile = path.join(root, "ran.txt");
  fs.writeFileSync(path.join(work, "node_modules/.bin/playwright"), `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv[2] === "test") {
  const named = process.argv.filter((arg) => /^e2e\\//.test(arg)).map((arg) => arg.replace(/^e2e\\/|:\\d+$/g, ""));
  const files = named.length ? named : ["a.spec.mjs", "b.spec.mjs", "c.spec.mjs"];
  fs.appendFileSync(${JSON.stringify(ranFile)}, files.map((file) => file[0]).sort().join("") + "\\n");
  const isRed = (file) => file[0] === "b" && fs.existsSync(${JSON.stringify(red)});
  const suites = [{ specs: files.map((file) => ({ file, line: 1, title: file, tests: [{ status: isRed(file) ? "unexpected" : "expected" }] })) }];
  const unexpected = files.filter(isRed).length;
  fs.writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME, JSON.stringify({ suites, stats: { expected: files.length - unexpected, unexpected } }));
  process.exit(unexpected ? 1 : 0);
}
`, { mode: 0o755 });
  // A batch on a parent: a change per name, then the version commit.
  const batchOf = (parent, texts) => {
    run("checkout", "-q", "--detach", parent);
    for (const [name, text] of Object.entries(texts)) write(`${name}.txt`, `${text}\n`);
    commit("feat: changes");
    write("version.txt", `${crypto.randomUUID()}\n`);
    const sha = commit("chore: version");
    send(sha);
    return sha;
  };
  const gateOf = async (sha, over) => {
    fs.rmSync(ranFile, { force: true });
    const verdict = await gate({ sha, base, canKeep: true, ...over });
    return { status: verdict.status, ran: fs.existsSync(ranFile) ? fs.readFileSync(ranFile, "utf8").trim().split("\n").join(" ") : "", e2e: verdict.steps.find((step) => step.name === "e2e") };
  };
  const prove = (sha, over = {}) => gateOf(sha, { proofBranches: branches, ...over });

  const first = await prove(batchOf(base, { a: 1, b: 1 }));
  assert.deepEqual([first.status, first.ran, first.e2e.kept], ["pass", "ab", undefined]);
  // A third branch joins: the two others are as in the proof.
  const joined = batchOf(base, { a: 1, b: 1, c: 1 });
  const second = await prove(joined);
  assert.deepEqual([second.status, second.ran, second.e2e.counts.passed, second.e2e.kept.specs, second.e2e.kept.of], ["pass", "c", 3, 2, 3]);
  assert.equal((await gateOf(joined, { canReuse: true })).ran, "");
  // Asked in full, or by a caller that does not keep: everything runs.
  assert.equal((await prove(joined, { fullReason: "asked by the integrator" })).ran, "abc");
  assert.equal((await gateOf(joined, { canKeep: false })).ran, "abc");
  // A branch changes after its proof, then one leaves the batch: b is not as it was proven last.
  assert.equal((await prove(batchOf(base, { a: 1, b: 2, c: 1 }))).ran, "b");
  assert.equal((await prove(batchOf(base, { a: 1, c: 1 }))).ran, "");

  // A file that no spec reads, the bundle budget for one: the e2e of the proof holds, in a new proof and in a gate.
  const budget = batchOf(base, { a: 1, c: 1, budget: 1 });
  assert.equal((await gateOf(budget, { canReuse: true })).ran, "");
  assert.deepEqual(Object.values(await prove(budget)).slice(0, 2), ["pass", ""]);

  // Red: the spec that failed runs again even when nothing touched it since, the others do not.
  fs.writeFileSync(red, "");
  const texts = { a: 1, b: 3, c: 1 };
  const refused = await prove(batchOf(base, texts));
  assert.deepEqual([refused.status, refused.ran], ["fail", "b b"]);
  fs.rmSync(red);
  const fixed = await prove(batchOf(base, texts));
  assert.deepEqual([fixed.status, fixed.ran], ["pass", "b"]);
  // A change that reaches everything keeps nothing.
  const shared = await prove(batchOf(base, { ...texts, shared: 1 }));
  assert.deepEqual([shared.ran, shared.e2e.kept], ["abc", undefined]);
});

test("gate: a proof runs the cheap checks first, names every red one and starts no spec; a gate runs everything", { skip: process.platform !== "linux" && "the gate reads /proc, like the CI machine it runs on" }, async (t) => {
  const { root, main, run, write, commit, send, gate, e2eRuns } = gateRoot(t);
  const checks = { "scripts/i18n-check.mjs": "", "scripts/perf/bundle-budget.mjs": 'import fs from "node:fs";\nprocess.exit(fs.existsSync("over.txt") ? 1 : 0);\n' };
  const packageOf = (lint) => JSON.stringify({ name: "x", version: "1.0.0", scripts: { build: "true", lint } });
  const tree = (files) => { run("checkout", "-q", "--detach", main); for (const [file, text] of Object.entries({ ...checks, ...files })) write(file, text); const sha = commit("chore: version"); send(sha); return sha; };
  const exported = (lint) => { fs.mkdirSync(path.join(root, "export"), { recursive: true }); fs.writeFileSync(path.join(root, "export/package.json"), packageOf(lint)); };
  const prove = (sha) => gate({ sha, only: [...CHEAP_STEPS, ...PROOF_STEPS], proofBranches: [{ branch: "one", sha: SHA }], canKeep: true });
  const names = (verdict) => verdict.steps.map((step) => `${step.name}${step.ok ? "" : " red"}`);

  exported("true");
  const good = tree({ "package.json": packageOf("true") });
  const green = await prove(good);
  assert.deepEqual([green.status, names(green), e2eRuns()], ["pass", ["install", "build", "checks", "export-checks", "browsers", "e2e"], 1]);

  exported("false");
  const bad = tree({ "package.json": packageOf("false"), "over.txt": "" });
  const red = await prove(bad);
  assert.deepEqual([red.status, names(red), e2eRuns()], ["fail", ["install", "build", "checks red", "export-checks red"], 1]);
  assert.deepEqual(red.steps.slice(2).map((step) => step.failures.map(({ id }) => id)), [["scripts/perf/bundle-budget.mjs", "lint"], ["lint"]]);
  const full = await gate({ sha: bad, only: [...CHEAP_STEPS, ...PROOF_STEPS] });
  assert.deepEqual([full.status, e2eRuns()], ["fail", 2]);
});

test("gate: a proof runs the unit tests of the tree and of the export before any spec, and the gate takes them from it", { skip: process.platform !== "linux" && "the gate reads /proc, like the CI machine it runs on" }, async (t) => {
  const { root, main, run, write, commit, send, gate, e2eRuns } = gateRoot(t);
  const [runs, redUnits] = [path.join(root, "unit-runs.txt"), path.join(root, "red-units")];
  const unit = path.join(root, "unit.cjs");
  // The folder's name, "work" or "export", tells which of the two ran; "red-units" names the red one.
  fs.writeFileSync(unit, `const fs = require("node:fs"); const name = require("node:path").basename(process.cwd()); fs.appendFileSync(${JSON.stringify(runs)}, name + "\\n"); const isRed = fs.existsSync(${JSON.stringify(redUnits)}) && fs.readFileSync(${JSON.stringify(redUnits)}, "utf8").includes(name); console.log(isRed ? "not ok 1 - stop keys\\n# pass 4\\n# fail 1" : "# pass 5\\n# fail 0"); process.exit(isRed ? 1 : 0);\n`);
  const packageText = JSON.stringify({ name: "x", version: "1.0.0", scripts: { build: "true", lint: "true", test: `node ${unit}` } });
  const exported = (text) => { fs.mkdirSync(path.join(root, "export"), { recursive: true }); fs.writeFileSync(path.join(root, "export/package.json"), packageText); fs.writeFileSync(path.join(root, "export/text.txt"), text); };
  run("checkout", "-q", "--detach", main); write("package.json", packageText);
  const sha = commit("chore: version"); send(sha);
  exported("one");
  const only = [...UNIT_STEPS, ...PROOF_STEPS];
  const prove = (over = {}) => gate({ sha, only, proofBranches: [{ branch: "one", sha: SHA }], ...over });
  const land = (over = {}) => gate({ sha, only, canReuse: true, ...over });
  const names = (verdict) => verdict.steps.map((done) => `${done.name}${done.ok ? "" : " red"}${done.provenAt ? " proven" : ""}`).slice(2);
  const ranUnits = () => { const text = fs.existsSync(runs) ? fs.readFileSync(runs, "utf8").trim().split("\n") : []; fs.rmSync(runs, { force: true }); return text; };

  // Red: both are named, no spec starts, and the proof is refused.
  for (const [red, expected] of [["work", ["unit red", "export"]], ["export", ["unit", "export red"]], ["work export", ["unit red", "export red"]]]) {
    fs.writeFileSync(redUnits, red);
    const stopped = await prove();
    assert.deepEqual([stopped.status, names(stopped), e2eRuns()], ["fail", expected, 0], red);
    ranUnits();
  }
  const file = path.join(root, "proofs", treeProofFile(run("rev-parse", `${sha}^{tree}`)));
  assert.match(proofProblem(JSON.parse(fs.readFileSync(file, "utf8")), { branch: "one", sha: SHA }), /failed:\n- stop keys/);
  fs.rmSync(redUnits);

  assert.deepEqual(names(await prove()), ["unit", "export", "browsers", "e2e"]);
  assert.deepEqual([ranUnits(), e2eRuns()], [["work", "export"], 1]);
  const same = await land();
  assert.deepEqual([same.status, names(same), ranUnits(), e2eRuns()], ["pass", ["unit proven", "export proven", "browsers", "e2e proven"], [], 1]);
  assert.equal(same.steps.find((done) => done.name === "unit").counts.passed, 5);

  exported("two");
  assert.deepEqual([names(await land()), ranUnits()], [["unit proven", "export", "browsers", "e2e proven"], ["export"]]);
  exported("one");
  assert.deepEqual([names(await land({ canReuse: false })), ranUnits()], [["unit", "export", "browsers", "e2e"], ["work", "export"]]);

  // A proof made without them: the gate runs them, and still takes the e2e.
  await prove({ only: PROOF_STEPS });
  assert.deepEqual([names(await land()), ranUnits()], [["unit", "export", "browsers", "e2e proven"], ["work", "export"]]);

  // Unit tests that fail on a proven tree cancel its proof. A gate still runs every step.
  await prove(); ranUnits();
  fs.writeFileSync(redUnits, "work");
  const failed = await land({ fullReason: "asked by the integrator" });
  assert.deepEqual([failed.status, names(failed)], ["fail", ["unit red", "export", "browsers", "e2e"]]);
  assert.equal(fs.existsSync(file), false);
});

test("gate: a proven site is not built and tested twice, a new release or any doubt does it again", { skip: process.platform !== "linux" && "the gate reads /proc, like the CI machine it runs on" }, async (t) => {
  const { root, batch, run, write, commit, send, gate, e2eRuns, work, bin, red } = gateRoot(t);
  let answer = [{ tag_name: "v1.0.0", assets: [{ name: "a.exe", download_count: 1 }] }];

  const builds = path.join(root, "site-builds.txt");
  const serve = (portArgument) => `require("node:http").createServer((_request, response) => response.end("ok")).listen(Number(process.argv[${portArgument}]), "127.0.0.1");\n`;
  run("checkout", "-q", "--detach", batch);
  write("package.json", JSON.stringify({ name: "x", version: "1.0.0", scripts: { build: "true", "build:site": `node -e 'fs.appendFileSync(${JSON.stringify(builds)}, (process.env.NOYAU_RELEASES_FILE ? fs.readFileSync(process.env.NOYAU_RELEASES_FILE, "utf8") : "unpinned") + "\\n")'` } }));
  write("scripts/affected-specs.mjs", 'console.log("e2e/a.spec.mjs\\ne2e/site.spec.mjs");\n');
  write("scripts/suites-runner.mjs", `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n${serve(4)}`);
  write("e2e/site.spec.mjs", "// site\n");
  const sha = commit("chore: version");
  send(sha);
  fs.mkdirSync(path.join(work, "node_modules/vite/bin"), { recursive: true });
  fs.writeFileSync(path.join(work, "node_modules/vite/bin/vite.js"), serve(5));

  const siteBuilds = () => (fs.existsSync(builds) ? fs.readFileSync(builds, "utf8").trim().split("\n") : []);
  const pass = async (over) => {
    const [specsBefore, buildsBefore] = [e2eRuns(), siteBuilds().length];
    // The list the queue sends beside the scripts, or none.
    fs.rmSync(path.join(bin, RELEASES_FILE), { force: true });
    if (answer) fs.writeFileSync(path.join(bin, RELEASES_FILE), JSON.stringify(answer));
    const verdict = await gate({ sha, only: PROOF_STEPS, ...over });
    return { verdict, passes: e2eRuns() - specsBefore, built: siteBuilds().length - buildsBefore };
  };
  const prove = () => pass({ proofBranches: [{ branch: "one", sha: SHA }] });
  const land = (over = {}) => pass({ canReuse: true, ...over });
  const stepOf = (verdict, name) => verdict.steps.find((done) => done.name === name);

  const proven = await prove();
  assert.deepEqual([proven.verdict.status, proven.passes, proven.built], ["pass", 2, 1]);
  assert.equal(siteBuilds()[0], pinReleases(answer), "the site is built with the pinned list");

  answer[0].assets[0].download_count = 2;
  const same = await land();
  assert.deepEqual([same.verdict.status, same.passes, same.built, same.verdict.siteNotReused], ["pass", 0, 0, undefined]);
  for (const name of ["site-build", "site"]) assert.ok(stepOf(same.verdict, name).provenAt, name);

  const published = answer;
  answer = [{ tag_name: "v1.0.1", assets: [{ name: "b.exe" }] }, ...published];
  const newer = await land();
  assert.deepEqual([newer.passes, newer.built], [1, 1], "the site only: the e2e does not read the releases");
  assert.match(newer.verdict.siteNotReused, /published releases changed/);

  answer = null;
  const unread = await land();
  assert.deepEqual([unread.passes, unread.built, siteBuilds().at(-1)], [1, 1, "unpinned"]);
  assert.match(unread.verdict.siteNotReused, /cannot be read/);
  await prove();
  answer = published;
  assert.match((await land()).verdict.siteNotReused, /not pinned/);

  await prove();
  const full = await land({ fullReason: "asked by the integrator" });
  assert.deepEqual([full.passes, full.built, full.verdict.siteNotReused], [2, 1, "asked by the integrator"]);

  // A site pass that fails on a proven tree cancels its proof.
  fs.writeFileSync(red, "site");
  const failed = await land({ fullReason: "asked by the integrator" });
  assert.deepEqual([failed.verdict.status, stepOf(failed.verdict, "e2e").ok, stepOf(failed.verdict, "site").ok], ["fail", true, false]);
  assert.equal(fs.existsSync(path.join(root, "proofs", treeProofFile(run("rev-parse", `${sha}^{tree}`)))), false);
  // A red proof is never reused.
  await prove();
  fs.rmSync(red);
  const after = await land();
  assert.deepEqual([after.verdict.status, after.passes, after.built], ["pass", 2, 1]);
  assert.match(after.verdict.siteNotReused, /not green/);
});

test("gate: started through a linked folder, it runs, or says why it does not", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-gate-link-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "work/.git"), { recursive: true });
  fs.symlinkSync(import.meta.dirname, path.join(root, "bin"));
  // A folder that is not a repository: the gate reaches Git and reports its refusal.
  const { status, stderr } = spawnSync(process.execPath, [path.join(root, "bin/merge-gate.mjs"), JSON.stringify({ sha: SHA, base: SHA })], { env: { ...process.env, NOYAU_SUITES_PARTS: "", NOYAU_MERGE_GATE_ROOT: root }, stdio: ["pipe", "pipe", "pipe"], encoding: "utf8" });
  assert.notEqual(status, 0);
  assert.match(stderr, process.platform === "linux" ? /git checkout/ : /runs on Linux only/);
});

// The real command, on a local origin, with an ssh that reads the proofs from a local folder.
function queue(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-branch-proof-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [origin, bin, state, proofs] = ["origin.git", "bin", "state", "home/noyau-merge-queue/proofs"].map((name) => path.join(root, name));
  for (const folder of [bin, proofs]) fs.mkdirSync(folder, { recursive: true });
  const repo = path.join(root, "repo");
  const source = path.resolve(import.meta.dirname, "..");
  for (const folder of ["scripts", "apps/server"]) fs.mkdirSync(path.join(repo, folder), { recursive: true });
  for (const file of ["branch-proof", "merge-queue", "merge-queue-batch", "merge-queue-git", "merge-gate", "suites-queue", "suites-tmp", "main-script", "machine-lock", "changelog-fragments"]) fs.copyFileSync(path.join(source, `scripts/${file}.mjs`), path.join(repo, `scripts/${file}.mjs`));
  fs.symlinkSync(path.join(source, "apps/server/check-lock.js"), path.join(repo, "apps/server/check-lock.js"));
  fs.writeFileSync(path.join(bin, "ssh"), `#!/bin/sh\nfor last; do :; done\nHOME='${path.join(root, "home")}' exec sh -c "$last"\n`, { mode: 0o755 });
  const config = path.join(root, "suites.json");
  fs.writeFileSync(config, JSON.stringify({ host: "ci.example.com", name: "ci", sshKey: "/none", integrator: "boss" }));
  spawnSync("git", ["init", "-q", "--bare", origin]);
  const run = (...args) => git(repo, ["-c", "user.name=Ann", "-c", "user.email=ann@example.com", ...args]);
  run("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
  run("add", "a.txt"); run("commit", "-qm", "init"); run("remote", "add", "origin", origin); run("push", "-q", "origin", "HEAD:refs/heads/feat/x");
  const sha = run("rev-parse", "HEAD");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, NOYAU_SUITES_CONFIG: config, NOYAU_MERGE_QUEUE_STATE: state, NOYAU_SESSION_ID: "boss" };
  const add = (...args) => spawnSync(process.execPath, [path.join(repo, "scripts/merge-queue.mjs"), "add", branch, "--agent", "author", ...args], { cwd: repo, env, encoding: "utf8" });
  const prove = (proof) => fs.writeFileSync(path.join(proofs, branchProofFile(branch)), JSON.stringify(proof));
  const queued = () => (fs.existsSync(path.join(state, "queue")) ? fs.readdirSync(path.join(state, "queue")).length : 0);
  const history = () => fs.readFileSync(path.join(state, "history.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { sha, add, prove, queued, history };
}

test("add: refused without a proof or with the proof of an older commit, accepted with the right one", (t) => {
  const { sha, add, prove, queued } = queue(t);
  const without = add();
  assert.deepEqual([without.status, queued()], [1, 0]);
  assert.match(without.stderr, /no proof that its affected specs passed/);
  prove(proofOf());
  const stale = add();
  assert.deepEqual([stale.status, queued()], [1, 0]);
  assert.match(stale.stderr, /not for this commit/);
  prove(proofOf({ branches: [{ branch, sha }] }));
  const proven = add();
  assert.deepEqual([proven.status, queued()], [0, 1], proven.stderr);
});

test("add: the integrator's override queues the branch and stays in the history", (t) => {
  const { sha, add, queued, history } = queue(t);
  const forced = add("--without-proof", "CI machine down");
  assert.deepEqual([forced.status, queued()], [0, 1], forced.stderr);
  assert.match(forced.stdout, /WITHOUT PROOF: CI machine down/);
  const [entry] = history();
  assert.deepEqual([entry.status, entry.sha, entry.reason, entry.by], ["unproven", sha, "CI machine down", "boss"]);
});
