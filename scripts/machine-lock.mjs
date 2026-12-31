// SPDX-License-Identifier: AGPL-3.0-only
// Who runs when on the test machine. Without it, an agent's full npm test ran in the middle of a proof and took the memory its browsers needed.
// - Heavy runs (npm test, build, install, Playwright, smoke.mjs, and any shell script, which can hide one): one at a time, first come first served.
// - Light runs, declared by their author: beside a heavy one, LIGHT_SLOTS at a time, while enough memory is free.
// - The integrator's proofs and gates: before every waiting run, and alone.
// - Anything else (reading a file, copying screenshots) never waits.
// Every lock is a kernel one: it goes with the process that holds it, even a killed one, so no marker is ever left behind.

const SUITE = "~/.suite.lock"; // the machine itself, also taken by the automatic suites
const PROOF = "~/.suite-proof.lock"; // held by a proof from the moment it waits: nothing new starts until it ends
const TURN = "~/.suite-turn.lock"; // the first heavy run in line: the only one that competes with a proof
const LIGHT_TURN = "~/.suite-light-turn.lock";
const lightSlot = (slot) => `~/.suite-light-${slot}.lock`;
const LIGHT_SLOTS = 2;
export const LIGHT_MAX_WORKERS = 2;
const LIGHT_FLOOR_MB = 4000;
const LIGHT_MAX_SECONDS = 600;
// A light run takes its memory in its first seconds: the next one counts what is left after that.
const LIGHT_SPACING_SECONDS = 5;
// A proof lets the light runs under way end, this long at most.
const PROOF_DRAIN_SECONDS = 180;
const OPERATORS = "\n;&|()";
// Words that only start the command written after them.
const LAUNCHERS = new Set(["bash", "command", "do", "else", "env", "exec", "flock", "if", "ionice", "nice", "nohup", "npx", "setsid", "sg", "sh", "sudo", "then", "time", "timeout", "until", "while", "xargs", "xvfb-run", "{", "!"]);
const SHELLS = new Set(["bash", "dash", "sh", "zsh"]);
const HEAVY_NPM = new Set(["test", "t", "ci", "install", "i"]);
const HEAVY_SCRIPTS = /^(smoke|run-tests)\.mjs$/;

/** Splits a shell command into its simple commands, each a list of words without their quotes. Comments are left out. */
export function simpleCommands(script) {
  const commands = [[]];
  let word = null;
  let quote = "";
  const endWord = () => { if (word !== null) commands.at(-1).push(word); word = null; };
  for (let i = 0; i < script.length; i += 1) {
    const char = script[i];
    if (char === "\\" && quote !== "'") {
      i += 1;
      if (script[i] !== "\n") word = (word ?? "") + (script[i] ?? "");
    } else if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      word ??= "";
    } else if (char === "#" && word === null) {
      while (i + 1 < script.length && script[i + 1] !== "\n") i += 1;
    } else if (OPERATORS.includes(char)) {
      endWord();
      commands.push([]);
    } else if (/\s/.test(char)) endWord();
    else word = (word ?? "") + char;
  }
  endWord();
  return commands.filter((words) => words.length);
}

const baseName = (word) => word.slice(word.lastIndexOf("/") + 1);

// A shell given a file, or a script on its stdin, instead of a command (-c) that can be read here.
const runsScript = (name, args) => /\.(ba)?sh$/.test(name) || (SHELLS.has(name) && !args.some((arg) => /^-\w*c$/.test(arg)) && args.some((arg) => arg === "-s" || !/^[-+]/.test(arg)));

// The heavy runs one simple command starts: [{ tool: "npm" | "playwright" | "smoke" | "script", args }].
function heavyIn(words) {
  const start = words.findIndex((word) => !/^\w+=/.test(word));
  if (start < 0) return [];
  const name = baseName(words[start]);
  const args = words.slice(start + 1);
  if (name === "npm") {
    const [task, script = ""] = args.filter((arg) => !arg.startsWith("-"));
    return HEAVY_NPM.has(task) || (/^run(-script)?$/.test(task) && /^(build|test)/.test(script)) ? [{ tool: "npm", args }] : [];
  }
  if (name === "playwright") return args.includes("test") && !args.includes("--list") ? [{ tool: "playwright", args }] : [];
  if (name === "node") {
    const at = args.findIndex((arg) => HEAVY_SCRIPTS.test(baseName(arg)) || /\/playwright(\/cli\.js)?$/.test(arg));
    if (at < 0) return [];
    const script = baseName(args[at]);
    if (script === "smoke.mjs") return [{ tool: "smoke", args }];
    return script === "run-tests.mjs" ? [{ tool: "npm", args }] : heavyIn(["playwright", ...args.slice(at + 1)]);
  }
  if (runsScript(name, args)) return [{ tool: "script", args }];
  if (!LAUNCHERS.has(name)) return [];
  // A launcher's own options vary: every word after it may start the command, or be a whole script (bash -c '...').
  for (const [i, arg] of args.entries()) {
    const found = /\s/.test(arg) ? heavyRuns(arg) : heavyIn(args.slice(i));
    if (found.length) return found;
  }
  return [];
}

const heavyRuns = (script) => simpleCommands(script).flatMap(heavyIn);

/** Whether a shell command runs one that fills the machine: npm test, a build, an install, Playwright, smoke.mjs, or a script that may. */
export const isHeavy = (script) => heavyRuns(script).length > 0;

// Programs that only read, copy or print. Anything else sent by `suites-vm.mjs run` takes the lock.
const COPY_PROGRAMS = new Set(["[", "base64", "cat", "cd", "cp", "cut", "date", "df", "du", "echo", "export", "file", "free", "grep", "gunzip", "gzip", "head", "ls", "mkdir", "printf", "ps", "pwd", "readlink", "sha256sum", "sort", "stat", "tail", "tar", "test", "tr", "true", "uniq", "uptime", "wc"]);

/** Whether a shell command only reads or copies files: it never waits for the machine. A command hidden in $(...), or an option of tar that runs one, is not read here. */
export function isCopy(script) {
  if (/\$\(|`|<\(|--(to-command|checkpoint-action|use-compress-program|rsh-command|info-script|new-volume-script|compress-program)|\btar\b[^|;&\n]*\s-\w*[IF]\b/.test(script)) return false;
  const commands = simpleCommands(script.replace(/\d*>&\d|&>/g, " "));
  return commands.length > 0 && commands.every((words) => COPY_PROGRAMS.has(words.find((word) => !/^\w+=/.test(word)) ?? "true"));
}

function workersOf(args) {
  const at = args.findIndex((arg) => /^(--workers|-j)(=|$)/.test(arg));
  return at < 0 ? null : Number(args[at].includes("=") ? args[at].split("=")[1] : args[at + 1]);
}

/** Why a command declared light is not, or null. */
export function lightProblem(script) {
  for (const { tool, args } of heavyRuns(script)) {
    if (tool === "script") return "what a script file runs is not known: write its commands out";
    if (tool === "npm") return "npm test, a build and an install are heavy";
    if (tool === "playwright" && !(workersOf(args) >= 1 && workersOf(args) <= LIGHT_MAX_WORKERS)) return `Playwright needs --workers=1 or --workers=${LIGHT_MAX_WORKERS}`;
  }
  return null;
}

const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const asBash = (script, ...args) => ["exec bash -c", quoted(script), ...(args.length ? ["run", ...args.map(quoted)] : [])].join(" ");

// The end of the ssh connection changes the parent process: what waits then leaves the line, what runs is stopped.
// The command never inherits the locks (N>&-): a server it leaves behind must not keep them.
const COMMON = `said=
alive() { [ "$(ps -o ppid= -p $$ | tr -d ' ')" = "$PPID" ]; }
waits() {
  [ -n "$said" ] || echo "test machine: $1" >&2
  said=1
  alive || exit 1
}
starts() { [ -z "$said" ] || { waits; echo "test machine: starting" >&2; }; }
inline() {
  flock "$@" &
  local pid=$!
  while kill -0 $pid 2>/dev/null; do alive || { kill $pid; exit 1; }; sleep 0.5; done
  wait $pid
}
runs() {
  set -m
  "$@" <&0 6>&- 7>&- 9>&- &
  local pid=$!
  set +m
  while kill -0 $pid 2>/dev/null; do
    alive || { kill -TERM -- -$pid; sleep 5; kill -KILL -- -$pid 2>/dev/null; exit 1; }
    sleep 0.5
  done
  wait $pid
}
noproof() { flock -s "$@" 6 && flock -u 6; }
# A proof that came meanwhile is already waiting for the lock: it gets it.
suite() { flock "$@" 9 && { noproof -n || { flock -u 9; false; }; }; }`;

const heavyScript = (command) => `${COMMON}
exec 6>>${PROOF} 7>>${TURN} 9>>${SUITE}
flock -n 7 || { waits "another run holds the lock, this one waits for its turn"; inline 7; }
if ! { noproof -n && suite -n; }; then
  waits "another run holds the lock, this one waits for its turn"
  until noproof -w 2 && suite -w 2; do waits; done
fi
starts
exec 7>&-
runs bash -c ${quoted(command)}`;

const lightScript = (command) => `${COMMON}
exec 6>>${PROOF} 7>>${LIGHT_TURN}
enough() { awk '/^MemAvailable/{found=1; if ($2 < ${LIGHT_FLOOR_MB} * 1024) low=1} END{exit found ? low : 0}' "\${NOYAU_MEMINFO:-/proc/meminfo}" 2>/dev/null; }
slot() { ${Array.from({ length: LIGHT_SLOTS }, (_, i) => `{ exec 9>>${lightSlot(i + 1)}; flock -n 9; }`).join(" || ")}; }
flock -n 7 || { waits "light run, waiting for a proof to end, a free place or memory"; inline 7; }
until flock -n -s 6 && enough && slot; do
  flock -u 6
  waits "light run, waiting for a proof to end, a free place or memory"
  sleep 1
done
starts
sleep ${LIGHT_SPACING_SECONDS} 6>&- 9>&- </dev/null >/dev/null 2>&1 &
exec 6>&- 7>&-
runs timeout ${LIGHT_MAX_SECONDS} bash -c ${quoted(command)}`;

const proofScript = `${COMMON}
exec 6>>${PROOF} 9>>${SUITE}
inline 6
inline 9
${Array.from({ length: LIGHT_SLOTS }, (_, i) => `inline -w ${PROOF_DRAIN_SECONDS} ${lightSlot(i + 1)} true`).join("\n")}
runs bash -c "$1" gate "$2"`;

// A command written with its own flock joins the common line instead: directly on the lock it would not let a proof pass, and under
// this one it would wait for itself.
const OWN_LOCK = /\bflock\s+(?:(?:-[ox]|-w\s*\d+)\s+)*(?:~|\$HOME|\/home\/[\w-]+)\/\.suite\.lock\s+/g;

/** Runs a command as a heavy one, whatever it is. */
export const asHeavyRun = (script) => asBash(heavyScript(script.replace(OWN_LOCK, "")));

/** Runs a command as a light one: throws when it is not. */
export function asLightRun(script) {
  const problem = lightProblem(script);
  if (problem) throw new Error(`not a light run: ${problem}. Send it without --light, it then waits for the machine's lock.`);
  return asBash(lightScript(script));
}

/** Runs a proof or a gate, with one argument: before every waiting run, and alone. */
export const asProofRun = (script, argument) => asBash(proofScript, script, argument);

/** What to send to the test machine for this command: as it is, or in the line it belongs to. Stdin and exit code go through. */
export function withMachineLock(script) {
  const own = script.replace(OWN_LOCK, "");
  // Another use of the lock (flock -n, a file descriptor) is the author's own: a second lock around it would wait for ever.
  if (own.includes(".suite.lock")) return script;
  return own !== script || isHeavy(script) ? asHeavyRun(script) : script;
}
