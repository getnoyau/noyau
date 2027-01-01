// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

// "tmux kill-server" without a socket ends the machine's own tmux, with every agent in it, as soon as TMUX_TMPDIR is missing:
// tmux then falls back to /tmp. Tests use killTmuxServer(env) of apps/server/test-support/killed.js.
const ROOT = path.resolve(import.meta.dirname, "..");
const FOLDERS = ["apps", "e2e", "packages", "scripts", "test"];
const CODE = /\.(c|m)?(j|t)sx?$|\.(sh|py|ps1)$/;
const SKIPPED = new Set(["node_modules", "dist", "build", "vendor"]);
// What these files hold besides: how many mentions, and the text that makes them safe, which must stay.
const KNOWN = {
  "apps/server/agent-guardrails.js": { count: 1, safe: '"Bash(tmux kill-server:*)"' },
  "apps/server/agent-guardrails.test.js": { count: 2, safe: "permissions.deny.includes" },
  "apps/server/command-guard.js": { count: 1, safe: 'if (!args.includes("kill-server")) return null;' },
  "apps/server/command-guard.test.js": { count: 7, safe: "tmux -L test kill-server" },
  "apps/server/tmux.js": { count: 1, safe: '"kill-server"].includes(args[0])' },
  "scripts/enable-agent-user.sh": { count: 1, safe: "arrête l'ancien serveur : sudo -u $NOYAU_USER tmux kill-server" },
  "test/session-reaper.test.js": { count: 2, safe: '"tmux", ["-S", socket, ...args]' },
  "test/tmux-kill-server.test.js": { safe: "const KNOWN" },
  "test/tmux-separator.test.js": { count: 1, safe: "-S '${dir}/sock'" },
};

function* codeFiles(folder) {
  for (const entry of fs.readdirSync(path.join(ROOT, folder), { withFileTypes: true })) {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory() && !SKIPPED.has(entry.name)) yield* codeFiles(file);
    else if (entry.isFile() && CODE.test(entry.name)) yield file;
  }
}

/** The lines that name kill-server without a socket (-S or -L) before it in the same statement. Comments do not count. */
function plainKills(text) {
  const lines = [];
  for (const { index } of text.matchAll(/kill-server/g)) {
    const start = text.lastIndexOf("\n", index) + 1;
    const line = text.slice(start, text.indexOf("\n", index) < 0 ? undefined : text.indexOf("\n", index));
    if (/^\s*(\/\/|\/?\*|#)/.test(line)) continue;
    const before = text.slice(Math.max(text.lastIndexOf(";", index), 0), index);
    if (!/(^|[\s"'`[])-[SL]($|[\s"'`])/.test(before)) lines.push(line.trim());
  }
  return lines;
}

test("no code stops a tmux server without naming its socket", () => {
  const found = FOLDERS.filter((folder) => fs.existsSync(path.join(ROOT, folder))).flatMap((folder) => [...codeFiles(folder)]).flatMap((file) => {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    if (!text.includes("kill-server")) return [];
    const known = KNOWN[file];
    const lines = plainKills(text);
    if (known && text.includes(known.safe) && (known.count === undefined || lines.length === known.count)) return [];
    return lines.map((line) => `${file}: ${line.slice(0, 160)}`);
  });
  assert.deepEqual(found, [], "use killTmuxServer(env) of apps/server/test-support/killed.js, or give -S or -L");
});

test("a plain kill-server is seen however it is written, one with a socket is accepted", () => {
  for (const plain of [
    'spawnSync("tmux", ["kill-server"], { env });', 'await exec("tmux", [\n  "kill-server",\n], { env });', 'await noyau.tmux("kill-server");',
    "env -u TMUX tmux kill-server", 'run(["-S", socket, "ls"]);\nrun(["kill-server"]);', "execSync(`tmux kill-server`);",
  ]) assert.equal(plainKills(plain).length, 1, plain);
  for (const safe of [
    'spawnSync("tmux", ["-S", socket, "kill-server"]);', 'execFileSync("tmux", [\n  "-L", name,\n  "kill-server",\n]);', "tmux -L test kill-server", "// a plain tmux kill-server",
  ]) assert.deepEqual(plainKills(safe), [], safe);
});
