// SPDX-License-Identifier: AGPL-3.0-only
// Every script that agents or users call also works through a linked folder (macOS temp folders, a linked install).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { ESLint } from "eslint";
import { RUNNER_FILES } from "../apps/runner/protocol.mjs";
import { encodeConfig } from "../apps/server/agent-guardrails.js";
import { isMainScript } from "../scripts/main-script.mjs";

const root = path.resolve(import.meta.dirname, "..");
const SCRIPT_TIMEOUT_MS = 60_000;

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-main-script-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Without the caller's Noyau variables or home: no script here can reach a real server, account or key.
function run(file, args, { cwd, input = "" }) {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NOYAU|CLAUDE|TMUX|XDG)/.test(name))), HOME: cwd };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { cwd, env, timeout: SCRIPT_TIMEOUT_MS });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, output }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const hook = (command) => JSON.stringify({ tool_name: "Bash", tool_input: { command } });
// Arguments that change nothing, and what the script must then say.
const SCRIPTS = [
  { file: "apps/server/bin/noyau.mjs", args: ["--help"], says: /Usage: noyau <command>/ },
  { file: "apps/server/guardrail-hook.js", args: ["pre", encodeConfig({ danger: true })], input: hook("rm -rf /"), status: 2, says: /Noyau guardrails: refused/ },
  { file: "apps/server/acp-bridge.mjs", status: 2, says: /Missing ACP agent command/ },
  { file: "apps/server/agent-runner.mjs", status: 1, says: /--socket, --tmux-socket and --noyau-user are required/ },
  { file: "apps/server/update-runner.mjs", args: ["missing-job.json"], status: 1, says: /ENOENT.*missing-job\.json/ },
  { file: "scripts/noyau-google.mjs", args: ["help"], says: /Usage/ },
  { file: "scripts/noyau-comments.mjs", args: ["help"], says: /Usage/ },
  { file: "scripts/noyau-social.mjs", args: ["help"], says: /Usage/ },
  { file: "scripts/noyau-playbook.mjs", args: ["help"], says: /Usage/ },
  { file: "scripts/noyau-secrets.mjs", status: 1, says: /Usage/ },
  { file: "scripts/noyau-desktop-mcp.mjs", input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n', says: /"protocolVersion"/ },
  { file: "scripts/skills-catalog.mjs", says: /Usage/ },
  { file: "scripts/hooks/git-guard.mjs", input: hook("git reset --hard"), status: 2, says: /^Refused/ },
  { file: "scripts/changelog-fragments.mjs", isInRepo: true, status: 1, says: /Usage|not a git repository/ },
  { file: "scripts/affected-specs.mjs", args: ["--base", "no-such-ref"], isInRepo: true, status: 1, says: /no-such-ref|not a git repository/ },
  { file: "scripts/check-public-hygiene.mjs", args: ["--staged"], status: null, says: /hygiene|not a git repository/i },
  { file: "scripts/check-architecture.mjs", says: /follow the dependency rules/ },
  { file: "scripts/i18n-scan.mjs", args: ["--list", "none"], says: /i18n-scan: certain/ },
  { file: "scripts/release-notes.mjs", args: ["0.0.0"], status: 1, says: /No changelog entry/ },
  { file: "scripts/sign-release-tag.mjs", says: /Usage/ },
  { file: "scripts/import-public-pr.mjs", status: 2, says: /Usage/ },
  { file: "scripts/deploy-live.mjs", args: ["--none"], status: 2, says: /Unknown option --none/ },
  { file: "scripts/pack-plugin-sdk.mjs", status: 1, says: /Usage/ },
  { file: "scripts/publish-plugin-kit.mjs", status: 1, says: /Usage/ },
];

// Together: each one is a Node process that spends its time starting.
test("scripts started through a linked folder do their work", { concurrency: 4 }, async (t) => {
  await Promise.all(SCRIPTS.map(({ file, args = [], input, status = 0, says, isInRepo }) => {
    // The public export leaves some scripts out.
    const skip = !fs.existsSync(path.join(root, file));
    return t.test(file, { skip }, async (t) => {
      const dir = tmpDir(t);
      fs.symlinkSync(root, path.join(dir, "linked"));
      const result = await run(path.join(dir, "linked", file), args, { cwd: isInRepo ? root : dir, input });
      assert.match(result.output, says);
      if (status !== null) assert.equal(result.status, status, result.output);
    });
  }));
});

test("the Android icons are drawn when the script is started through a linked folder", async (t) => {
  const dir = tmpDir(t);
  const app = path.join(dir, "app");
  const res = path.join(app, "apps/mobile/android/app/src/main/res");
  for (const density of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) fs.mkdirSync(path.join(res, `mipmap-${density}`), { recursive: true });
  // A copy, because the script writes next to itself.
  for (const file of ["scripts/android-icons.mjs", "scripts/main-script.mjs", "apps/web/public/icon.svg"]) {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(app, file));
  }
  fs.symlinkSync(path.join(root, "node_modules"), path.join(app, "node_modules"));
  fs.symlinkSync(app, path.join(dir, "linked"));
  const { status, output } = await run(path.join(dir, "linked/scripts/android-icons.mjs"), [], { cwd: dir });
  assert.equal(status, 0, output);
  assert.ok(fs.existsSync(path.join(res, "mipmap-xxxhdpi/ic_launcher_round.png")));
});

test("the merge driver keeps our version when Git starts it through a linked folder", { skip: !fs.existsSync(path.join(root, "scripts/merge-queue-git.mjs")) }, async (t) => {
  const dir = tmpDir(t);
  fs.symlinkSync(root, path.join(dir, "linked"));
  for (const [name, version] of [["base", "1.0.0"], ["ours", "1.2.0"], ["theirs", "1.1.0"]]) fs.writeFileSync(path.join(dir, `${name}.json`), `${JSON.stringify({ name: "x", version }, null, 2)}\n`);
  const { status, output } = await run(path.join(dir, "linked/scripts/merge-queue-git.mjs"), ["merge-version", "base.json", "ours.json", "theirs.json"], { cwd: dir });
  assert.equal(status, 0, output);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "ours.json"), "utf8")).version, "1.2.0");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "theirs.json"), "utf8")).version, "1.2.0", "the driver ran");
});

test("the runner starts through a linked folder, and only when it is started", async (t) => {
  const dir = tmpDir(t);
  // The three files alone, as on a machine that installed the runner.
  fs.mkdirSync(path.join(dir, "installed"));
  for (const name of RUNNER_FILES) fs.copyFileSync(path.join(root, "apps/runner", name), path.join(dir, "installed", name));
  fs.symlinkSync(path.join(dir, "installed"), path.join(dir, "linked"));
  for (const folder of ["installed", "linked"]) {
    const { status, output } = await run(path.join(dir, folder, "noyau-runner.mjs"), ["list"], { cwd: dir });
    // Without a pairing it says so whatever the command, and changes nothing.
    assert.match(output, /not linked yet/, folder);
    assert.equal(status, 1, output);
  }
  const importer = path.join(dir, "importer.mjs");
  fs.writeFileSync(importer, 'await import("./linked/noyau-runner.mjs");\nprocess.argv[1] = "/no/such/file";\nawait import("./linked/noyau-runner.mjs?again");\nconsole.log("imported");\n');
  assert.deepEqual(await run(importer, ["list"], { cwd: dir }), { status: 0, output: "imported\n" });
});

test("isMainScript: started directly or through a link, not imported, not a word that is no file", (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, "a folder é.mjs");
  fs.writeFileSync(file, "");
  fs.writeFileSync(path.join(dir, "other.mjs"), "");
  fs.symlinkSync(file, path.join(dir, "link.mjs"));
  const url = pathToFileURL(file).href;
  assert.equal(isMainScript(url, file), true);
  assert.equal(isMainScript(url, path.join(dir, "link.mjs")), true);
  assert.equal(isMainScript(url, path.join(dir, "other.mjs")), false);
  assert.equal(isMainScript(url, "word"), false);
  assert.equal(isMainScript(url, ""), false);
});

test("lint refuses a new script that compares its own path itself", async () => {
  const eslint = new ESLint({ cwd: root });
  const problems = async (code) => (await eslint.lintText(code, { filePath: "scripts/new-script.mjs" }))[0].messages.filter(({ ruleId }) => ruleId === "no-restricted-syntax").length;
  for (const code of [
    'import { fileURLToPath } from "node:url";\nif (process.argv[1] === fileURLToPath(import.meta.url)) console.log(1);\n',
    "if (import.meta.url === `file://${process.argv[1]}`) console.log(1);\n",
    "const [, script] = process.argv;\nif (script === import.meta.filename) console.log(1);\n",
    "if (import.meta.main) console.log(1);\n",
  ]) assert.equal(await problems(code), 1, code);
  assert.equal(await problems('import { isMainScript } from "./main-script.mjs";\nconst [, , name] = process.argv;\nif (isMainScript(import.meta.url)) console.log(name, process.argv[2]);\n'), 0);
});
