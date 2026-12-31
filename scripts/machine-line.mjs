// SPDX-License-Identifier: AGPL-3.0-only
// `suites.mjs line`: what runs and what waits on the test machine, and since when. suites.mjs sends this file to the machine, where it only
// reads /proc: it takes no lock and never waits. Nothing is imported from the project for that reason.
import fs from "node:fs";
import os from "node:os";

const OLD_LOCK = /^(~|\$HOME|\/home\/[\w-]+)\/\.suite\.lock$/;
const TICKS_PER_SECOND = 100;
const MAX_WHAT = 110;
// How the lock's scripts start: with their mark, or as the copies of suites.mjs from before it sent them.
const LOCK_SCRIPT = /^(?:# noyau-run (\w+)|said=\n|exec \d>>~\/\.suite\.lock)/;

// The kind of a run and its command, from the arguments of its bash. Before the mark, the command was the quoted end of the script.
function readScript([, , script, , ...args]) {
  const kind = LOCK_SCRIPT.exec(script)[1] || (args.length ? "proof" : /timeout \d+ bash -c '/.test(script.slice(0, script.indexOf("bash -c '") + 9)) ? "light" : "heavy");
  if (args.length) return { kind, inner: args[0], command: args.join(" ") };
  const inner = script.slice(script.indexOf("bash -c '") + 9).replace(/'\s*$/, "").replaceAll("'\\''", "'");
  return { kind, inner, command: inner };
}

/** The runs of the line, in order of arrival: { kind, isRunning, waitedSeconds, runningSeconds, folder, what }. processes: [{ pid, ppid, group, argv, seconds }], seconds since their start. */
export function readLine(processes) {
  const childrenOf = new Map();
  for (const process of processes) childrenOf.set(process.ppid, [...(childrenOf.get(process.ppid) || []), process]);
  const byPid = new Map(processes.map((process) => [process.pid, process]));
  const isWrapper = ({ argv }) => argv[0]?.endsWith("bash") && argv[1] === "-c" && LOCK_SCRIPT.test(argv[2] || "");
  const isOldLock = ({ argv }) => argv[0]?.endsWith("flock") && argv.some((arg) => OLD_LOCK.test(arg));
  const runs = [];
  for (const run of processes) {
    let command;
    let kind;
    let started;
    if (isWrapper(run)) {
      // The shell forks for its own loops: only the first one counts.
      const parent = byPid.get(run.ppid);
      if (parent && parent.argv[2] === run.argv[2]) continue;
      let inner;
      ({ kind, inner, command } = readScript(run.argv));
      started = (childrenOf.get(run.pid) || []).flatMap((child) => [child, ...(childrenOf.get(child.pid) || [])])
        // A run started is the head of a process group of its own; its text is gone once it starts with "exec".
        .find(({ pid, ppid, group, argv }) => (group === pid && ppid === run.pid) || argv[argv.indexOf("-c") + 1] === inner);
    } else if (isOldLock(run)) {
      kind = "heavy";
      command = run.argv.slice(run.argv.findIndex((arg) => OLD_LOCK.test(arg)) + 1).join(" ");
      started = childrenOf.get(run.pid)?.[0];
    } else continue;
    runs.push({ kind, isRunning: Boolean(started), waitedSeconds: run.seconds - (started?.seconds ?? 0), runningSeconds: started?.seconds ?? null, ...describe(command) });
  }
  const age = (run) => run.waitedSeconds + (run.runningSeconds ?? 0);
  return runs.sort((a, b) => b.isRunning - a.isRunning || age(b) - age(a));
}

// The folder a command works in, and the heavy parts of it.
export function describe(command) {
  const folder = /\bcd\s+["']?(?:~|\$HOME|\/home\/[\w-]+)?\/?([\w./-]+)/.exec(command)?.[1] ?? "";
  const parts = [...command.matchAll(/\bnpm (?:ci|install|test|run [\w:-]+)|\bplaywright test\b[^|;&\n]*|\bsmoke\.mjs\b|\b(?:ba)?sh \S+\.sh\b|\bnode --test\b|"sha":"\w{8}/g)].map(([part]) => {
    if (part.startsWith('"sha"')) return `proof or gate of ${part.slice(7)}`;
    if (!part.startsWith("playwright")) return part;
    const specs = part.match(/e2e\/[\w-]+(?=\.spec)/g) || [];
    return ["playwright", specs[0]?.slice(4), specs.length > 1 && `and ${specs.length - 1} more`, /--workers[= ](\d+)/.exec(part)?.[1].replace(/^/, "x")].filter(Boolean).join(" ");
  });
  const what = [...new Set(parts)].join(", ") || command.replace(/\s+/g, " ").trim();
  return { folder, what: what.length > MAX_WHAT ? `${what.slice(0, MAX_WHAT - 1)}…` : what };
}

const minutes = (seconds) => (seconds < 60 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`);

/** The text shown: a line for the machine, then one per run. */
export function formatLine(runs, { idlePercent, freeMb }) {
  const waiting = runs.filter((run) => !run.isRunning).length;
  const head = `${runs.length - waiting} running, ${waiting} waiting · processor ${idlePercent} % idle · ${freeMb} MB free`;
  return [head, ...runs.map((run) => `${run.isRunning ? "runs " : "waits"} ${run.kind.padEnd(5)} ${(run.isRunning ? `${minutes(run.runningSeconds)} (waited ${minutes(run.waitedSeconds)})` : minutes(run.waitedSeconds)).padEnd(24)} ${run.folder.padEnd(26)} ${run.what}`.trimEnd())].join("\n");
}

function readProcesses() {
  const uptime = Number(fs.readFileSync("/proc/uptime", "utf8").split(" ")[0]);
  return fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((name) => {
    try {
      const fields = fs.readFileSync(`/proc/${name}/stat`, "utf8").replace(/^.*\) /s, "").split(" ");
      return [{ pid: Number(name), ppid: Number(fields[1]), group: Number(fields[2]), seconds: uptime - Number(fields[19]) / TICKS_PER_SECOND, argv: fs.readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").slice(0, -1) }];
    } catch { return []; /* ended meanwhile */ }
  });
}

/** Prints the line of the machine it runs on. */
export async function printLine() {
  const cpu = () => os.cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + Object.values(times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });
  const before = cpu();
  const runs = readLine(readProcesses());
  await new Promise((resolve) => setTimeout(resolve, 300));
  const after = cpu();
  const freeMb = Math.round(Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync("/proc/meminfo", "utf8"))[1]) / 1024);
  console.log(formatLine(runs, { idlePercent: Math.round((100 * (after.idle - before.idle)) / Math.max(1, after.all - before.all)), freeMb }));
}
