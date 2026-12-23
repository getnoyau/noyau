// SPDX-License-Identifier: AGPL-3.0-only
// The whole bench, three runs at a time on a fresh desktop (the accessibility registry loses Chrome after about five killed
// processes in one session). Each result is written at once: started again with the same --out, only the missing runs are done.
// Usage: node run-chunks.mjs --runner <run-bench.sh> --out <folder> [--runs 10] [--only name] [--lock file] [--pause seconds] [--stop-file file]
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { RUN_TIMEOUT_MS, SCENARIOS, lineOf, summarize, tableOf } from "./report.mjs";

const CHUNK_RUNS = 3;
const START_TIMEOUT_MS = 180_000;
// Taking a desktop down properly takes a few seconds; killed before the end, it would stay on the machine.
const KILL_AFTER_MS = 40_000;
const LOCKED = /bench-lock-held (\d+)/;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function readRuns(file) {
  if (!fs.existsSync(file)) return [];
  // The last line can be cut by a power loss.
  return fs.readFileSync(file, "utf8").split("\n").flatMap((line) => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });
}

function appendRun(file, run) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  fs.appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}${JSON.stringify(run)}\n`);
}

// The runner has a process group of its own under flock: stopping it leaves flock alive, which keeps the lock until the cleanup is over.
// -> why it stopped, "" when it ended by itself without an error. The time others hold the lock does not count.
function runChunk({ runner, args, env, lock, timeoutMs }) {
  const command = lock ? ["flock", "-o", lock, "setsid", "--wait", "sh", "-c", 'echo "bench-lock-held $$"; exec "$@"', "sh", runner, ...args] : [runner, ...args];
  return new Promise((resolve) => {
    const child = spawn(command[0], command.slice(1), { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let group = lock ? null : child.pid;
    let head = "";
    let last = "";
    let isLate = false;
    let timer = null;
    let killer = null;
    const signal = (name) => { try { process.kill(-group, name); } catch { /* gone */ } };
    const startClock = () => { timer ??= setTimeout(() => { isLate = true; signal("SIGTERM"); killer = setTimeout(() => signal("SIGKILL"), KILL_AFTER_MS); }, timeoutMs); };
    if (!lock) startClock();
    child.stdout.on("data", (data) => {
      if (group) return;
      head += data;
      const held = LOCKED.exec(head);
      if (held) { group = Number(held[1]); startClock(); }
    });
    child.stderr.on("data", (data) => { last = String(data).trim().split("\n").at(-1) || last; });
    let isSettled = false;
    const settle = (reason) => { if (isSettled) return; isSettled = true; clearTimeout(timer); clearTimeout(killer); resolve(reason); };
    child.on("error", (error) => settle(error.message));
    // "exit", not "close": a browser left behind keeps the pipes open.
    child.on("exit", (code, name) => {
      child.stdout.destroy();
      child.stderr.destroy();
      settle(isLate ? `stopped after ${Math.round(timeoutMs / 1000)} s` : code === 0 ? "" : `ended with ${name || `code ${code}`}${last ? `: ${last.slice(0, 200)}` : ""}`);
    });
  });
}

export async function runAll({ runner, out, runs = 10, scenarios = SCENARIOS, lock = "", pauseMs = 0, stopFile = "", version = "", chunkTimeoutMs = null, print = console.log }) {
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, "runs.jsonl");
  const other = readRuns(file).find((run) => run.version !== version);
  if (other) throw new Error(`${out} holds results of another version (${other.version || "unknown"}, now ${version || "unknown"}): give another --out.`);
  const isStopped = () => Boolean(stopFile) && fs.existsSync(stopFile);
  const own = (scenario) => readRuns(file).filter((run) => run.scenario === scenario);
  for (const scenario of scenarios) {
    while (own(scenario).length < runs && !isStopped()) {
      const before = own(scenario).length;
      const chunk = Math.min(CHUNK_RUNS, runs - before);
      const reason = await runChunk({
        runner, args: ["--runs", String(chunk), "--only", scenario], lock, timeoutMs: chunkTimeoutMs ?? START_TIMEOUT_MS + chunk * RUN_TIMEOUT_MS,
        env: { ...process.env, BENCH_RUNS_FILE: file, BENCH_VERSION: version, BENCH_OUT: out },
      });
      const done = own(scenario).slice(before);
      done.forEach((run, index) => print(lineOf(scenario, before + index + 1, run)));
      for (let missing = done.length; missing < chunk; missing += 1) {
        const lost = { scenario, version, ok: false, ms: 0, failedStep: "before the end of the run", cause: `the bench left no result: ${reason || "it ended early"}`, steps: [] };
        appendRun(file, lost);
        print(lineOf(scenario, before + missing + 1, lost));
      }
      if (pauseMs) await pause(pauseMs);
    }
  }
  const summary = summarize(readRuns(file), { runs, scenarios });
  fs.writeFileSync(path.join(out, "report.json"), JSON.stringify({ version, runs, ...summary }, null, 1));
  if (isStopped()) print("Stopped on request.");
  print(`\n${version ? `Version ${version}\n` : ""}${tableOf(summary)}`);
  return summary;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = process.argv.slice(2);
  const flag = (name) => { const index = args.indexOf(name); return index < 0 ? "" : args[index + 1] || ""; };
  const only = flag("--only");
  const here = path.dirname(process.argv[1]);
  // A copy without its Git history says its version itself.
  const version = process.env.BENCH_VERSION || (() => { try { return execFileSync("git", ["-C", here, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } })();
  const scenarios = SCENARIOS.filter((name) => name.includes(only));
  if (!scenarios.length || !flag("--out")) { console.error(scenarios.length ? "Give --out <folder>: the results are kept there." : `No scenario is named "${only}".`); process.exit(2); }
  const { isGood } = await runAll({
    runner: path.resolve(flag("--runner") || path.join(here, "run-bench.sh")), out: path.resolve(flag("--out")), runs: Number(flag("--runs")) || 10, scenarios,
    lock: flag("--lock"), pauseMs: (Number(flag("--pause")) || 0) * 1000, stopFile: flag("--stop-file"), version,
  });
  process.exitCode = isGood ? 0 : 1;
}
