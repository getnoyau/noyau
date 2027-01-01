// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";

const TOP_CONSUMERS = 3;
const NAMES = {
  firefox: "Firefox", "firefox-bin": "Firefox", chrome: "Chrome", chromium: "Chromium", "chromium-browser": "Chromium",
  code: "VS Code", node: "Node.js", claude: "Claude Code", codex: "Codex", postgres: "PostgreSQL", "soffice.bin": "LibreOffice",
};
const VIRTUAL_MACHINE = /^(com\.apple\.Virtualization\.VirtualMachine|qemu-system-.*|VirtualBoxVM|VBoxHeadless|vmware-vmx|prl_vm_app)$/;
// An interpreter, or a program filed under its version number, says less than the name the process gave itself.
const UNTELLING_FILE = /^(node|bun|deno|python[\d.]*|ruby|perl|java|v?\d[\d.]*)$/i;
// Files a virtual machine keeps open, or its command line: the folder or the option that carries its name.
const VM_FILE_NAMES = [/\/([^/]+)\.(?:utm|pvm|vmwarevm)(?:\/|$)/, /\/\.tart\/vms\/([^/]+)\//, /\/([^/]+)\/vz-efi$/];
const VM_COMMAND_NAMES = [/\s-name\s+(?:guest=)?([^\s,]+)/, /\s--comment\s+(\S+)/, /\/([^/]+)\.vmx(?:\s|$)/];

const firstMatch = (patterns, text) => patterns.map((pattern) => pattern.exec(text)?.[1]).find(Boolean) || null;

function programName({ name, file }) {
  const base = file ? path.basename(file) : name;
  return UNTELLING_FILE.test(base) && !/MainThread/.test(name) ? name : base;
}

export const isVirtualMachine = (proc) => VIRTUAL_MACHINE.test(programName(proc));

export function vmName({ files = [], command = "" }) {
  return files.map((file) => firstMatch(VM_FILE_NAMES, file)).find(Boolean) || firstMatch(VM_COMMAND_NAMES, command);
}

/** The application a process belongs to: on a Mac the outermost .app that holds it, elsewhere its program. */
export function applicationName(proc) {
  const bundle = proc.file?.match(/\/([^/]+)\.app\//)?.[1];
  if (bundle) return bundle;
  const program = programName(proc);
  if (program.startsWith("com.apple.WebKit.")) return "WebKit";
  return NAMES[program] || program;
}

function consumerOf(proc, noyauPids) {
  if (isVirtualMachine(proc)) return { kind: "vm", name: null, pid: proc.pid };
  // A browser an agent opened stays that browser; what else it runs is the agent's.
  if (proc.agentId && !/\.app\//.test(proc.file || "")) return { kind: "agents", name: null };
  if (noyauPids.has(proc.pid)) return { kind: "noyau", name: null };
  return { kind: "app", name: applicationName(proc) };
}

/**
 * The largest users of memory, one line per application instead of one per process.
 * processes: [{ pid, name, file?, rssMb, agentId? }]; noyauPids: the server and what it started.
 * kind: vm (its own line each) | agents | noyau | app. The agents always have their line, the last one when others use more.
 */
export function memoryConsumers(processes, { noyauPids = new Set(), limit = TOP_CONSUMERS } = {}) {
  const groups = new Map();
  for (const proc of processes) {
    const { kind, name, pid } = consumerOf(proc, noyauPids);
    const key = `${kind}:${pid ?? name ?? ""}`;
    const group = groups.get(key) || { id: key, kind, name, ...(pid ? { pid } : {}), rssMb: 0, processes: 0 };
    group.rssMb += proc.rssMb;
    group.processes += 1;
    groups.set(key, group);
  }
  const all = [...groups.values()].filter((group) => group.rssMb > 0).sort((left, right) => right.rssMb - left.rssMb);
  const agents = all.findIndex((group) => group.kind === "agents");
  return agents < limit ? all.slice(0, limit) : [...all.slice(0, limit - 1), all[agents]];
}
