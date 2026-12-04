// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { defaultConnection, parseThreadArgs, targetOf, threadMain } from "./noyau-thread.mjs";

function fakeApi(routes) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new Error(`unexpected ${method} ${path}`);
    return typeof handler === "function" ? handler(body) : handler;
  };
  return { api, calls };
}

const run = async (argv, routes, extra = {}) => {
  const out = [];
  const err = [];
  const { api, calls } = fakeApi(routes);
  const code = await threadMain(argv, { api, log: (line) => out.push(line), error: (line) => err.push(line), cwd: "/home/me/app", exists: () => false, ...extra });
  return { code, out: out.join("\n"), err: err.join("\n"), calls };
};

test("parses flags, values and the stdin dash", () => {
  const options = parseThreadArgs(["send", "w", "-", "--wait", "--timeout=60", "--provider", "codex"]);
  assert.deepEqual(options, { _: ["send", "w", "-"], wait: true, timeout: "60", assistant: "codex" });
  assert.throws(() => parseThreadArgs(["--yolo"]), { message: "Unknown option: --yolo" });
});

test("a path target becomes cwd, a bare word a project", () => {
  assert.deepEqual(targetOf(".", { cwd: "/home/me/app" }), { cwd: "/home/me/app" });
  assert.deepEqual(targetOf("../lib", { cwd: "/home/me/app" }), { cwd: "/home/me/lib" });
  assert.deepEqual(targetOf("Orbit", { cwd: "/x", exists: () => false }), { project: "Orbit" });
  assert.deepEqual(targetOf("src", { cwd: "/x", exists: () => true }), { cwd: "/x/src" });
});

test("start --wait --json prints one JSON value and exits 0 when done", async () => {
  const { code, out, calls } = await run(["start", ".", "Corrige le test", "--wait", "--json", "--worktree"], {
    "POST /api/threads": { thread: { id: "a9", name: "Claude app" }, after: 0 },
    "GET /api/threads/a9/wait?timeout=240&after=0": { thread: { id: "a9", name: "Claude app" }, status: "done", reply: "Corrigé." },
  });
  assert.equal(code, 0);
  const data = JSON.parse(out);
  assert.deepEqual([data.status, data.reply, data.exitCode], ["done", "Corrigé.", 0]);
  assert.deepEqual(calls[0].body, { prompt: "Corrige le test", cwd: "/home/me/app", name: undefined, assistant: undefined, model: undefined, worktree: true });
});

test("send reads stdin and exits 2 when the agent waits for the user", async () => {
  const { code, out, err, calls } = await run(["send", "Worker", "-", "--wait"], {
    "POST /api/threads/Worker/messages": { thread: { id: "a1", name: "Worker" }, after: 4, held: false },
    "GET /api/threads/a1/wait?timeout=240&after=4": { thread: { id: "a1", name: "Worker" }, status: "waiting", reply: "Je peux supprimer ?" },
  }, { stdin: Readable.from(["log d'erreur\n"]) });
  assert.equal(code, 2);
  assert.equal(calls[0].body.message, "log d'erreur\n");
  assert.equal(out, "Je peux supprimer ?");
  assert.match(err, /waiting for your reply/);
});

test("wait keeps polling server slices until its own deadline", async () => {
  let clock = 0;
  let polls = 0;
  const { code } = await run(["wait", "a1", "--timeout", "300"], {
    "GET /api/threads/a1/wait?timeout=240": () => { polls += 1; clock += 240_000; return { thread: { name: "W" }, status: "timeout" }; },
    "GET /api/threads/a1/wait?timeout=60": () => { polls += 1; clock += 60_000; return { thread: { name: "W" }, status: "timeout" }; },
  }, { now: () => clock });
  assert.deepEqual([code, polls], [1, 2]);
});

test("without --wait, start returns the thread and after for a later wait", async () => {
  const { code, out } = await run(["start", "Analyse", "--json"], { "POST /api/threads": { thread: { id: "a2", name: "Claude" }, after: 0 } });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out), { thread: { id: "a2", name: "Claude" }, after: 0 });
});

test("remote access needs both NOYAU_URL and NOYAU_TOKEN", () => {
  assert.throws(() => defaultConnection({ env: { NOYAU_URL: "https://h" }, appDir: "/x" }), { message: "Set NOYAU_URL and NOYAU_TOKEN together." });
  assert.deepEqual(defaultConnection({ env: { NOYAU_URL: "https://h:4242/", NOYAU_TOKEN: "nyk_x" }, appDir: "/x" }), { base: "https://h:4242", token: "nyk_x", local: false });
});
