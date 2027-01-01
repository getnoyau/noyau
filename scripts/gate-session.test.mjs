// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GateSession } from "./gate-session.mjs";
import { asHeavyRun, asProofRun } from "./machine-lock.mjs";

const hasFlock = spawnSync("flock", ["--version"]).status === 0;
const LINE = path.join(import.meta.dirname, "gate-line.mjs");
// Says what it was asked, then ends; "wait" lasts until its stdin closes, as a gate does.
const GATE = 'const { say, code = 0, wait } = JSON.parse(process.argv[2]); console.log(say); console.error(`err ${say}`); process.stdin.resume().on("end", () => { console.log("stopped"); process.exit(3); }); if (!wait) process.exit(code);';

// The real line in a folder of its own, with a small gate. idleMs: how long it waits for a request.
function machine(t, { idleMs = 10_000, wrap = (command) => command } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-gate-line-"));
  const children = [];
  t.after(() => { for (const child of children) child.kill("SIGKILL"); fs.rmSync(home, { recursive: true, force: true }); });
  const serve = `import { serveGates } from ${JSON.stringify(LINE)}; await serveGates({ idleMs: ${idleMs} });`;
  const bash = (command) => { const child = spawn("bash", ["-c", command], { cwd: home, env: { ...process.env, HOME: home }, stdio: ["pipe", "pipe", "pipe"] }); children.push(child); return child; };
  fs.writeFileSync(path.join(home, "serve.mjs"), serve);
  const session = new GateSession(() => bash(wrap(`exec ${JSON.stringify(process.execPath)} serve.mjs`)));
  t.after(() => session.end());
  let count = 0;
  const gate = async (request) => {
    const incoming = `incoming-${count += 1}`;
    for (const name of ["bin", "export"]) fs.mkdirSync(path.join(home, incoming, name), { recursive: true });
    fs.writeFileSync(path.join(home, incoming, "bin", "merge-gate.mjs"), GATE);
    const lines = [];
    const ended = await session.run({ incoming, request }, { onLine: (line) => lines.push(line) });
    return { ...ended, lines };
  };
  return { home, session, gate, children, bash };
}

const closed = (child) => new Promise((resolve) => { if (child.exitCode !== null) resolve(); else child.on("close", resolve); });

test("gates follow each other on one connection, each with its own lines, errors and exit code", async (t) => {
  const { home, gate, children, session } = machine(t);
  assert.deepEqual(await gate({ say: "one" }), { code: 0, errors: "err one", lines: ["one"] });
  assert.deepEqual(await gate({ say: "two", code: 4 }), { code: 4, errors: "err two", lines: ["two"] });
  assert.equal(children.length, 1);
  assert.deepEqual(fs.readdirSync(home).sort(), ["bin", "export", "serve.mjs"]);
  session.end();
  await closed(children[0]);
});

test("a cut connection stops the gate under way and is told; an idle one ends by itself, and the next gate opens another", async (t) => {
  const { gate, children } = machine(t, { idleMs: 300 });
  const running = gate({ say: "long", wait: true });
  await new Promise((resolve) => children[0].stdout.once("data", resolve));
  children[0].stdin.end();
  assert.deepEqual((await running).lines, ["long", "stopped"]);
  await closed(children[0]);
  await gate({ say: "again" });
  await closed(children[1]);
  assert.equal((await gate({ say: "more" })).code, 0);
  assert.equal(children.length, 3);
  const cut = gate({ say: "cut", wait: true });
  children[2].kill("SIGKILL");
  await assert.rejects(cut, /exit/);
});

test("the place is kept between two gates, and free as soon as the connection dies", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { gate, children, bash } = machine(t, { wrap: (command) => asProofRun(command, "{}") });
  await gate({ say: "first" });
  const agent = bash(asHeavyRun("echo agent ran"));
  let out = "";
  agent.stdout.on("data", (chunk) => { out += chunk; });
  await new Promise((resolve) => agent.stderr.once("data", resolve));
  await gate({ say: "second" });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(out, "", "an agent's run waits until the whole run is over");
  children[0].kill("SIGKILL");
  await closed(agent);
  assert.equal(out, "agent ran\n");
});
