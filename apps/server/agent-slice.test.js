// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AGENT_SLICE, AgentSlice, memoryLimitMb } from "./agent-slice.js";
import { parseServerValue } from "./server-config.js";

const SCOPE = "/app.slice/tmux-spawn-1a-2b.scope";

// In one step, as the kernel does: a reader never sees a file being written.
async function replace(file, text) {
  await fs.writeFile(`${file}.new`, text);
  await fs.rename(`${file}.new`, file);
}

async function machine(t, { cgroup = SCOPE, pids = [["41", "42"], []] } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-slice-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "41"));
  await fs.writeFile(path.join(root, "41/cgroup"), `0::${cgroup}\n`);
  await fs.mkdir(path.join(root, cgroup), { recursive: true });
  const procs = path.join(root, cgroup, "cgroup.procs");
  await fs.writeFile(procs, pids[0].join("\n"));
  const calls = [];
  let round = 0;
  // Like systemd: answers first, moves a moment later.
  const move = async () => {
    const left = pids[round += 1] || [];
    if (!left.includes("41")) await replace(path.join(root, "41/cgroup"), `0::/app.slice/${AGENT_SLICE}/noyau-agent-x.scope\n`);
    await replace(procs, left.join("\n"));
  };
  const run = async (file, args) => {
    calls.push([file, ...args].join(" "));
    if (args.includes("StartTransientUnit")) setTimeout(() => move().catch(() => {}), 15); // the folder may be gone once the test is over
    return { stdout: "" };
  };
  return { calls, options: { run, proc: root, cgroupRoot: root, log: {} } };
}

test("limits are a share of the machine or a size; anything else is refused by the setting", () => {
  assert.equal(memoryLimitMb("50%", 16_000), 8000);
  assert.equal(memoryLimitMb("8G"), 8192);
  assert.equal(memoryLimitMb("6000M"), 6000);
  assert.equal(memoryLimitMb(""), null);
  assert.equal(parseServerValue("agent-memory-limit", " 8g "), "8G");
  assert.equal(parseServerValue("agent-memory-limit", ""), "");
  for (const bad of ["8", "lots", "1G", "0%", "8G; reboot"]) assert.throws(() => parseServerValue("agent-memory-limit", bad), { code: "INVALID_SERVER_SETTING" });
});

test("a new pane moves with all its processes; the limit is set once", async (t) => {
  const { calls, options } = await machine(t, { pids: [["41", "42"], ["43"]] });
  const slice = new AgentSlice({ limit: "8G", ...options });
  assert.equal(await slice.place(41), true);
  assert.equal(calls[0], `systemctl --user set-property --runtime ${AGENT_SLICE} MemoryHigh=8192M`);
  assert.match(calls[1], /StartTransientUnit ssa\(sv\)a\(sa\(sv\)\) noyau-agent-\S+\.scope fail 3 PIDs au 2 41 42 Slice s app-noyauagents\.slice CollectMode/);
  assert.match(calls[2], /StartTransientUnit .* PIDs au 1 43 Slice s app-noyauagents\.slice/, "a process forked during the move follows");
  assert.equal(calls.length, 3, "each process moves once");
  await slice.prepare();
  assert.equal(calls.filter((call) => call.startsWith("systemctl")).length, 1, "a limit lifted by hand is not set again");
});

test("nothing moves without a limit, outside a pane's own scope, or when systemd refuses", async (t) => {
  const off = await machine(t);
  assert.equal(await new AgentSlice({ ...off.options }).place(41), false);
  const shared = await machine(t, { cgroup: "/app.slice/noyau-agents-x.scope" });
  assert.equal(await new AgentSlice({ limit: "8G", scopeWaitMs: 30, ...shared.options }).place(41), false);
  assert.deepEqual([...off.calls, ...shared.calls], []);
  const stuck = await machine(t, { pids: [["41"], ["41"], ["41"], ["41"], ["41"], ["41"]] });
  assert.equal(await new AgentSlice({ limit: "8G", scopeWaitMs: 20, ...stuck.options }).place(41), false, "processes that never leave");
  const broken = await machine(t);
  assert.equal(await new AgentSlice({ limit: "8G", ...broken.options, run: async () => { throw new Error("no bus"); } }).place(41), false);
});

test("a pane whose scope comes a moment later is still placed", async (t) => {
  const { options } = await machine(t);
  const file = path.join(options.proc, "41/cgroup");
  await fs.writeFile(file, "0::/app.slice/noyau-agents-x.scope\n");
  const placing = new AgentSlice({ limit: "8G", ...options }).place(41);
  await new Promise((resolve) => setTimeout(resolve, 40));
  await replace(file, `0::${SCOPE}\n`);
  assert.equal(await placing, true);
});

test("removing the setting lifts the limit left on running agents", async () => {
  const calls = [];
  const slice = (limit, high) => new AgentSlice({ limit, run: async (file, args) => { calls.push(args.at(-1)); return { stdout: args.includes("show") ? `${high}\n` : "" }; } });
  assert.equal(await slice("", "infinity").liftWhenUnset(), false);
  assert.equal(await slice("8G", "8589934592").liftWhenUnset(), false);
  assert.equal(await slice("", "8589934592").liftWhenUnset(), true);
  assert.equal(calls.at(-1), "MemoryHigh=infinity");
});
