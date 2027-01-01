// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { applicationName, isVirtualMachine, memoryConsumers, vmName } from "./memory-consumers.js";

const VM = "/System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine";

test("an application is one line, whatever its number of processes", () => {
  const firefox = Array.from({ length: 24 }, (_, index) => ({
    pid: 100 + index, name: index ? "plugin-container" : "firefox", rssMb: 400,
    file: index ? "/Applications/Firefox.app/Contents/MacOS/plugin-container.app/Contents/MacOS/plugin-container" : "/Applications/Firefox.app/Contents/MacOS/firefox",
  }));
  const [first, second] = memoryConsumers([...firefox, { pid: 1, name: "mds", rssMb: 90 }]);
  assert.deepEqual(first, { id: "app:Firefox", kind: "app", name: "Firefox", rssMb: 9600, processes: 24 });
  assert.equal(second.name, "mds");
});

test("on Linux the program's file groups processes that renamed themselves", () => {
  const file = "/usr/lib/firefox/firefox";
  const list = memoryConsumers([{ pid: 1, name: "firefox", file, rssMb: 10 }, { pid: 2, name: "Isolated Web Co", file, rssMb: 20 }]);
  assert.deepEqual(list.map((entry) => [entry.name, entry.rssMb]), [["Firefox", 30]]);
  assert.equal(applicationName({ name: "claude", file: "/srv/alex/.local/share/claude/versions/2.1.3" }), "Claude Code");
  assert.equal(applicationName({ name: "next-server (v1", file: "/usr/bin/node" }), "next-server (v1");
  assert.equal(applicationName({ name: "MainThread", file: "/usr/bin/node" }), "Node.js");
  assert.equal(applicationName({ name: "postgres" }), "PostgreSQL");
});

test("each virtual machine is its own line, agents and Noyau one line each", () => {
  const list = memoryConsumers([
    { pid: 1, name: "com.apple.Virtualization.VirtualMachine", file: VM, rssMb: 900 },
    { pid: 2, name: "com.apple.Virtualization.VirtualMachine", file: VM, rssMb: 800 },
    { pid: 3, name: "claude", rssMb: 300, agentId: "a" }, { pid: 4, name: "node", rssMb: 200, agentId: "b" },
    { pid: 5, name: "node", rssMb: 100 }, { pid: 6, name: "llama-server", rssMb: 150 },
    { pid: 7, name: "Google Chrome", file: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", rssMb: 50, agentId: "a" },
  ], { noyauPids: new Set([5, 6]), limit: 9 });
  assert.deepEqual(list.map(({ kind, name, pid, rssMb, processes }) => [kind, name, pid, rssMb, processes]), [
    ["vm", null, 1, 900, 1], ["vm", null, 2, 800, 1], ["agents", null, undefined, 500, 2], ["noyau", null, undefined, 250, 2], ["app", "Google Chrome", undefined, 50, 1],
  ]);
});

test("the agents keep their line when three programs use more, and take none when there are none", () => {
  const programs = [900, 800, 700, 600].map((rssMb, index) => ({ pid: index + 1, name: `program-${index}`, rssMb }));
  const agent = { pid: 9, name: "claude", rssMb: 300, agentId: "a" };
  const lines = (processes, options) => memoryConsumers(processes, options).map(({ kind, rssMb }) => [kind, rssMb]);
  assert.deepEqual(lines([agent, ...programs]), [["app", 900], ["app", 800], ["agents", 300]]);
  assert.deepEqual(lines([{ ...agent, rssMb: 850 }, ...programs]), [["app", 900], ["agents", 850], ["app", 800]]);
  assert.deepEqual(lines(programs), [["app", 900], ["app", 800], ["app", 700]]);
  assert.deepEqual(lines([agent, ...programs], { limit: 9 }).length, 5);
});

test("a virtual machine is named by its folder or its command line", () => {
  assert.equal(vmName({ files: ["/dev/null", "/srv/alex/.lima/tests/vz-efi"] }), "tests");
  assert.equal(vmName({ files: ["/srv/alex/Documents/Windows 11.utm/Data/disk.qcow2"] }), "Windows 11");
  assert.equal(vmName({ command: "/usr/bin/qemu-system-x86_64 -name guest=debian,debug-threads=on -m 4096" }), "debian");
  assert.equal(vmName({ command: "/usr/lib/virtualbox/VirtualBoxVM --comment win11 --startvm 1234" }), "win11");
  assert.equal(vmName({ files: ["/dev/null"] }), null);
  assert.equal(isVirtualMachine({ name: "qemu-system-x86", file: "/usr/bin/qemu-system-x86_64" }), true);
  assert.equal(isVirtualMachine({ name: "qemu-img" }), false);
});
