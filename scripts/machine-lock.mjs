// SPDX-License-Identifier: AGPL-3.0-only
// Who runs when on the test machine. Without it, an agent's full npm test ran in the middle of a proof and took the memory its browsers needed.
// - Heavy runs (npm test, build, install, Playwright, smoke.mjs, and any shell script, which can hide one): one at a time, first come first served.
// - Small runs, heavy ones whose every command is known to be small (smallRun): SMALL_SLOTS at a time, in the same line. They share the
//   machine's lock, which every other run takes for itself alone, those of older branches included.
// - Batch runs, heavy ones that the batch being landed waits for: before the other heavy runs, after a proof.
// - Light runs, declared by their author: beside a heavy one, LIGHT_SLOTS at a time, while enough memory is free.
// - The integrator's proofs and gates: before every waiting run, and alone.
// - Anything else (reading a file, copying screenshots) never waits.
// Every lock is a kernel one: it goes with the process that holds it, even a killed one, so no marker is ever left behind.

const SUITE = "~/.suite.lock"; // the machine itself, also taken by the automatic suites
const PROOF = "~/.suite-proof.lock"; // held by a proof from the moment it waits: nothing new starts until it ends
const TURN = "~/.suite-turn.lock"; // the first heavy run in line: the only one that competes with a proof
const BATCH = "~/.suite-batch.lock"; // held by a batch run from the moment it waits until it starts
const SMALL_SLOTS = 2;
const smallSlot = (slot) => `~/.suite-small-${slot}.lock`;
// What a small run may take. Measured: a build and one spec 2 GB, three specs and the checks 2.8 GB, of 9.9 GB.
const SMALL_MAX_WORKERS = 4;
const SMALL_MAX_SPECS = 12;
// Left in the machine before a second one starts: its own share, and what the first may still take.
const SMALL_FLOOR_MB = 5000;
// Vite's port for a run that names none: on the common 4178, two runs would test each other's code.
const SMALL_FIRST_PORT = 4600;
const LIGHT_TURN = "~/.suite-light-turn.lock";
const lightSlot = (slot) => `~/.suite-light-${slot}.lock`;
const LIGHT_SLOTS = 2;
export const LIGHT_MAX_WORKERS = 2;
const LIGHT_FLOOR_MB = 4000;
const LIGHT_MAX_SECONDS = 600;
const LIGHT_MOST_FILES_BESIDE = 48;
// An agent's heavy run, never a proof or a gate: one stuck in a test once held the machine for two and a half hours.
const HEAVY_MAX_SECONDS = 3600;
const HEAVY_PID = "~/.suite-heavy.pid"; // the last heavy run that started, over or not
// A light run takes its memory in its first seconds: the next one counts what is left after that.
const LIGHT_SPACING_SECONDS = 5;
// A proof lets the light runs under way end, this long at most.
const PROOF_DRAIN_SECONDS = 180;
const OPERATORS = "\n;&|()";
// Words that only start the command written after them.
const LAUNCHERS = new Set(["bash", "command", "do", "else", "env", "eval", "exec", "flock", "if", "ionice", "nice", "nohup", "npx", "setsid", "sg", "sh", "sudo", "then", "time", "timeout", "until", "while", "xargs", "xvfb-run", "zsh", "{", "!"]);
// Programs that only read, copy or print. A word they are given, a searched "npm test" for one, is never a command.
const READERS = new Set(["[", "awk", "base64", "cat", "cd", "cp", "cut", "date", "df", "du", "echo", "export", "file", "free", "grep", "gunzip", "gzip", "head", "jq", "ls", "mkdir", "pgrep", "printf", "ps", "pwd", "read", "readlink", "rg", "sha256sum", "sleep", "sort", "stat", "tail", "tar", "test", "tr", "true", "uniq", "uptime", "wc"]);
const LOOP_WORDS = new Set(["do", "else", "if", "then", "until", "while", "{", "!"]);
const LOOP_LINES = new Set(["done", "esac", "fi", "for", "}"]);
const SHELLS = new Set(["bash", "dash", "sh", "zsh"]);
const HEAVY_NPM = new Set(["test", "t", "ci", "install", "i"]);
const HEAVY_SCRIPTS = /^(smoke|run-tests|merge-gate)\.mjs$/;

// The end of a $( or of a backquote opened just before `from`, over the quotes and the substitutions inside it.
function endOfSubstitution(script, from, close) {
  let quote = "";
  for (let i = from; i < script.length; i += 1) {
    const char = script[i];
    if (char === "\\" && quote !== "'") i += 1;
    else if (quote === "'") quote = char === "'" ? "" : quote;
    else if (close === ")" && char === "$" && script[i + 1] === "(") i = endOfSubstitution(script, i + 2, ")");
    else if (char === '"') quote = quote ? "" : '"';
    else if (quote) continue;
    else if (char === close) return i;
    else if (char === "'") quote = char;
    else if (char === "(" && close === ")") i = endOfSubstitution(script, i + 1, ")");
  }
  return script.length;
}

/** Splits a shell command into its simple commands, each a list of words without their quotes; those of $(...) come as commands of their own. Comments are left out. */
export function simpleCommands(script) {
  const commands = [[]];
  const inner = [];
  let word = null;
  let quote = "";
  const endWord = () => { if (word !== null) commands.at(-1).push(word); word = null; };
  for (let i = 0; i < script.length; i += 1) {
    const char = script[i];
    const isSubstitution = quote !== "'" && (char === "`" || (char === "$" && script[i + 1] === "(" && script[i + 2] !== "("));
    if (isSubstitution) {
      const from = i + (char === "`" ? 1 : 2);
      i = endOfSubstitution(script, from, char === "`" ? "`" : ")");
      inner.push(...simpleCommands(script.slice(from, i)));
      word = `${word ?? ""}$()`;
    } else if (char === "\\" && quote !== "'") {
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
  return [...commands, ...inner].filter((words) => words.length);
}

const baseName = (word) => word.slice(word.lastIndexOf("/") + 1);

// A shell given a file, or a script on its stdin, instead of a command (-c) that can be read here.
const runsScript = (name, args) => /\.(ba)?sh$/.test(name) || (SHELLS.has(name) && !args.some((arg) => /^-\w*c$/.test(arg)) && args.some((arg) => arg === "-s" || !/^[-+]/.test(arg)));

// The heavy runs one simple command starts: [{ tool: "npm" | "playwright" | "smoke" | "script", args }].
function heavyIn(words, functions = new Set()) {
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
    if (script === "merge-gate.mjs") return [{ tool: "script", args }];
    return script === "run-tests.mjs" ? [{ tool: "npm", args }] : heavyIn(["playwright", ...args.slice(at + 1)]);
  }
  if (runsScript(name, args)) return [{ tool: "script", args }];
  if (!LAUNCHERS.has(name) && !functions.has(name)) return [];
  // A launcher's own options vary: any word after it may start the command. A text with spaces is one only after -c, or for eval and a function.
  const takesText = functions.has(name) || name === "eval";
  for (const [i, arg] of args.entries()) {
    if (READERS.has(baseName(arg))) return [];
    const isText = /\s/.test(arg);
    if (isText && !takesText && !/^-\w*c$/.test(args[i - 1] ?? "")) continue;
    const found = isText ? heavyRuns(arg) : heavyIn(args.slice(i), functions);
    if (found.length) return found;
  }
  return [];
}

// A function of the script may start what it is given: `T() { time "$@"; }; T npm ci`.
function heavyRuns(script) {
  const functions = new Set([...script.matchAll(/(?:^|[\s;&|{(])([\w-]+)\s*\(\)\s*[{(]/g)].map(([, name]) => name));
  return simpleCommands(script).flatMap((words) => heavyIn(words, functions));
}

/** Whether a shell command runs one that fills the machine: npm test, a build, an install, Playwright, smoke.mjs, or a script that may. */
export const isHeavy = (script) => heavyRuns(script).length > 0;

// Options and calls by which a reader runs another program.
const RUNS_ANOTHER = /--(to-command|checkpoint-action|use-compress-program|rsh-command|info-script|new-volume-script|compress-program|pre)\b|^-\w*[IF]$|\bsystem\s*\(|\bgetline\b|\|\s*"/;

/** Whether a shell command only reads or copies files: it never waits for the machine. */
export function isCopy(script) {
  const commands = simpleCommands(script.replace(/\d*>&\d|&>/g, " "));
  return commands.length > 0 && commands.every((words) => {
    const rest = words.slice(words.findIndex((word) => !/^\w+=/.test(word) && !LOOP_WORDS.has(word)));
    if (words.every((word) => /^\w+=/.test(word) || LOOP_WORDS.has(word)) || LOOP_LINES.has(rest[0])) return true;
    return READERS.has(rest[0]) && !(["awk", "rg", "tar"].includes(rest[0]) && rest.some((word) => RUNS_ANOTHER.test(word)));
  });
}

function workersOf(args) {
  const at = args.findIndex((arg) => /^(--workers|-j)(=|$)/.test(arg));
  return at < 0 ? null : Number(args[at].includes("=") ? args[at].split("=")[1] : args[at + 1]);
}

const UNIT_TEST_FILE = /^[\w@./~-]+\.test\.[cm]?js$/;
const isNpmTest = (words) => ["test", "t"].includes(words[0]) || (/^run(-script)?$/.test(words[0]) && words[1] === "test");

// Why these arguments of npm test or node --test are not a few named files, or null. Each file is a process: `most` at once.
function unitProblem(args, most = LIGHT_MAX_WORKERS) {
  const words = [];
  for (let i = 0; i < args.length; i += 1) {
    if (/^\d*[<>]+$/.test(args[i])) i += 1;
    else if (!/^\d*[<>]/.test(args[i])) words.push(args[i]);
  }
  const files = words.filter((word) => !word.startsWith("-"));
  if (!files.length || !files.every((file) => UNIT_TEST_FILE.test(file))) return "unit tests need their files named one by one (a.test.js), never the whole npm test";
  const limits = words.filter((word) => word.startsWith("--test-concurrency")).map((word) => Number(word.split("=")[1]));
  const isLimited = limits.length ? limits.every((limit) => limit >= 1 && limit <= most) : files.length <= most;
  return isLimited ? null : `more than ${most} unit test files need --test-concurrency=1 or --test-concurrency=${most}`;
}

// The arguments of each node --test of a command, inside a text given to a shell too.
const nodeTests = (script) => simpleCommands(script).flatMap((words) => {
  if (READERS.has(baseName(words[0]))) return [];
  const node = words.findIndex((word) => baseName(word) === "node");
  const own = node >= 0 && words.indexOf("--test", node) > 0 ? [words.slice(node + 1)] : [];
  return [...own, ...words.filter((word) => /\s/.test(word)).flatMap(nodeTests)];
});

/** Why a command declared light is not, or null. */
export function lightProblem(script) {
  const problems = nodeTests(script).map((args) => unitProblem(args)).filter(Boolean);
  if (problems.length) return problems[0];
  for (const { tool, args } of heavyRuns(script)) {
    if (tool === "script") return "what a script file runs is not known: write its commands out";
    if (tool === "npm") {
      const at = args.findIndex((arg) => baseName(arg) === "run-tests.mjs");
      const words = args.filter((arg) => !arg.startsWith("-"));
      if (at < 0 && !isNpmTest(words)) return "a build and an install are heavy";
      const problem = unitProblem(at < 0 ? args.slice(args.indexOf(words[0] === "run" || words[0] === "run-script" ? words[1] : words[0]) + 1) : args.slice(at + 1));
      if (problem) return problem;
    }
    if (tool === "playwright" && !(workersOf(args) >= 1 && workersOf(args) <= LIGHT_MAX_WORKERS)) return `Playwright needs --workers=1 or --workers=${LIGHT_MAX_WORKERS}`;
  }
  return null;
}

const SPEC_FILE = /^[\w@./~-]+\.spec\.[cm]?js(:\d+)*$/;
const PLAYWRIGHT_VALUES = /^(-c|-j|--config|--workers|--project|--reporter|--retries|--repeat-each|--timeout|--output|-g|--grep|--grep-invert|--max-failures|--trace|--global-timeout)$/;

// The spec files named by the arguments of playwright test, or null when it may run others.
function specsOf(args) {
  const words = args.slice(args.indexOf("test") + 1);
  const files = [];
  for (let i = 0; i < words.length; i += 1) {
    if (/^\d*[<>]+$/.test(words[i]) || PLAYWRIGHT_VALUES.test(words[i])) i += 1;
    else if (SPEC_FILE.test(words[i])) files.push(words[i]);
    else if (!/^(-|\d*[<>])/.test(words[i])) return null;
  }
  return files.length ? files : null;
}

function isSmallPart({ tool, args }) {
  if (tool === "smoke") return true;
  if (tool === "playwright") return workersOf(args) >= 1 && workersOf(args) <= SMALL_MAX_WORKERS && (specsOf(args)?.length ?? Infinity) <= SMALL_MAX_SPECS;
  if (tool !== "npm") return false;
  const words = args.filter((arg) => !arg.startsWith("-"));
  if (["ci", "install", "i"].includes(words[0]) || (words[0] === "run" && words[1]?.startsWith("build"))) return true;
  return isNpmTest(words) && !unitProblem(args.slice(args.indexOf(words[0] === "test" || words[0] === "t" ? words[0] : words[1]) + 1), SMALL_MAX_WORKERS);
}

// What a node script starts is not known, no more than what a shell one does. These are: they start nothing heavy, or are read as parts.
const KNOWN_NODE = /(^|\/)(smoke\.mjs|run-tests\.mjs|bundle-budget\.mjs|playwright|playwright\/cli\.js|@playwright\/test\/cli\.js)$/;
const startsUnknown = (script) => simpleCommands(script).some((words) => {
  if (READERS.has(baseName(words[0]))) return false;
  if (words.some((word) => ["xargs", "parallel"].includes(baseName(word)))) return true;
  const node = words.findIndex((word) => baseName(word) === "node");
  const file = node < 0 || words.some((word) => /^(--test|-e|-p|--eval|--print)$/.test(word)) ? null : words.slice(node + 1).find((word) => !/^(-|\d*[<>])/.test(word));
  return Boolean(file && !KNOWN_NODE.test(file)) || words.some((word) => /\s/.test(word) && startsUnknown(word));
});

/**
 * The folder and the port of a heavy command that may share the machine: { folder, port }, or null. Everything it starts must be known,
 * small, and in one folder of its own: two runs in one folder would change each other's files.
 */
export function smallRun(script) {
  const parts = heavyRuns(script);
  if (!parts.length || !parts.every(isSmallPart) || startsUnknown(script) || nodeTests(script).some((args) => unitProblem(args, SMALL_MAX_WORKERS))) return null;
  // Parts sent to the background run together, and a folder reached from another one is not known.
  if (/(^|[^&>|\\])&(?![&>\d])/.test(script) || /\bcd\s+[^\s;&|)]*\.\.|--prefix|\bpushd\b/.test(script)) return null;
  const moves = [...script.matchAll(/\bcd\s+([^\s;&|)]+)/g)].map(([, target]) => target.replace(/["']/g, ""));
  const folders = new Set(moves.filter((target) => /^(~|\$HOME|\$\{HOME\}|\/)/.test(target)).map((target) => /^(?:~|\$HOME|\$\{HOME\}|\/home\/[\w-]+)\/([\w.-]+)/.exec(target)?.[1]));
  const ports = new Set([...script.matchAll(/\bPW_PORT=(\S*)/g)].map(([, value]) => /^["']?(\d+)\b/.exec(value)?.[1]));
  if (folders.size !== 1 || folders.has(undefined) || ports.size > 1 || ports.has(undefined)) return null;
  return { folder: [...folders][0], port: [...ports][0] ?? null };
}

const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const asBash = (script, ...args) => ["exec bash -c", quoted(script), ...(args.length ? ["run", ...args.map(quoted)] : [])].join(" ");

// The end of the ssh connection changes the parent process: what waits then leaves the line, what runs is stopped.
// The command never inherits the locks (N>&-): a server it leaves behind must not keep them.
const COMMON = `said=
alive() { [ "$(ps -o ppid= -p $$ | tr -d ' ')" = "$PPID" ]; }
waits() {
  [ -z "\${1-}" ] || [ "$said" = "$1" ] || echo "test machine: $1" >&2
  said="\${1:-$said}"
  alive || exit 1
}
starts() { [ -z "$said" ] || { waits; echo "test machine: starting" >&2; }; }
inline() {
  flock "$@" &
  local pid=$!
  while kill -0 $pid 2>/dev/null; do alive || { kill $pid; exit 1; }; sleep 0.5; done
  wait $pid
}
# What a run started, whatever process group it moved to: "timeout" and Playwright's vite each make their own, out of reach of a signal to the group.
family() { ps -Ao pid=,ppid= | awk -v root="$1" '{kids[$2] = kids[$2] " " $1} END{q[n = 1] = root; for (i = 1; i <= n; i++) {print q[i]; m = split(kids[q[i]], k, " "); for (j = 1; j <= m; j++) q[++n] = k[j]}}'; }
# SIGINT first: Playwright closes its vite on that signal only. The KILL of the run's own group at the end takes a child started
# meanwhile by a process that then left; such a late child that also makes a group of its own is still missed.
stops() {
  local signal i pids=
  for signal in INT TERM KILL; do
    pids="$(for i in $1 $pids; do family $i; done | sort -u)"
    kill -$signal $pids 2>/dev/null
    for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 $pids 2>/dev/null || break 2; sleep 0.5; done
  done
  kill -KILL -- -$1 2>/dev/null
}
runs() {
  set -m
  "$@" <&0 3>&- 4>&- 5>&- 6>&- 7>&- 8>&- 9>&- &
  local pid=$! start=$SECONDS
  set +m
  while kill -0 $pid 2>/dev/null; do
    alive || { stops $pid; exit 1; }
    if [ -n "\${most-}" ] && [ $((SECONDS - start)) -ge $most ]; then
      echo "test machine: stopped after $((most / 60)) min, the longest a heavy run may hold the machine. If nothing was stuck, send it in smaller parts." >&2
      stops $pid
      exit 124
    fi
    sleep 0.5
  done
  wait $pid
}
noproof() { flock -s "$@" 6 && flock -u 6; }
# A proof that came meanwhile is already waiting for the lock: it gets it.
suite() { flock "$@" 9 && { noproof -n || { flock -u 9; false; }; }; }`;

// npm ci deletes and installs again even what is already there. Here it is skipped when the folder's last one had the same lock file,
// options and Node, and nothing changed the packages since (npm rewrites node_modules/.package-lock.json when it does; a folder
// removed or added by hand changes the list of names).
const PLAIN_OPTIONS = "--no-audit|--no-fund|--silent|-s|--include=dev|--ignore-scripts|--prefer-offline|--no-progress";
const NPM = `npm() {
  local option key stamp=node_modules/.noyau-npm-ci
  [ "\${1-}" = ci ] || { command npm "$@"; return; }
  for option in "\${@:2}"; do case "$option" in ${PLAIN_OPTIONS}) ;; *) command npm "$@"; return;; esac; done
  npm_ci_key() { { node --version; uname -m; printf '%s\\n' "$@" | grep -x -- --ignore-scripts; cat package.json package-lock.json .npmrc "$HOME/.npmrc" node_modules/.package-lock.json; ls -d node_modules/* node_modules/@*/*; } 2>/dev/null | sha256sum; }
  if [ -s node_modules/.package-lock.json ] && [ "$(npm_ci_key "$@")" = "$(cat "$stamp" 2>/dev/null)" ]; then
    echo "npm ci skipped: same lock file as in this folder's last one (delete $PWD/$stamp to force it)"
    return 0
  fi
  command npm "$@" || return
  [ ! -s node_modules/.package-lock.json ] || npm_ci_key "$@" > "$stamp"
}
export -f npm`;

const HOW_TO_SHARE = " and will run alone. Small ones share the machine: docs/test-vm.md says how to write them";

const heavyScript = (kind) => `# noyau-run ${kind}
${COMMON}
${NPM}
exec 6>>${PROOF} 7>>${kind === "batch" ? BATCH : TURN} 9>>${SUITE}
${kind === "batch" ? "" : `# A batch run that waits goes first, as a proof does.
noproof() { flock -s "$@" 6 && flock -u 6 && { exec 8>>${BATCH}; flock -s "$@" 8 && flock -u 8; }; }`}
flock -n 7 || { waits "another run holds the lock, this one waits for its turn${kind === "batch" ? "" : HOW_TO_SHARE}"; inline 7; }
if ! { noproof -n && suite -n; }; then
  waits "another run holds the lock, this one waits for its turn${kind === "batch" ? "" : HOW_TO_SHARE}"
  until noproof -w 2 && suite -w 2; do waits; done
fi
starts
exec 7>&-
echo $$ > ${HEAVY_PID}
most=\${NOYAU_HEAVY_MAX_SECONDS:-${HEAVY_MAX_SECONDS}}
runs bash -c "$1"`;

// Same line as the other heavy runs: the first in it waits for what it needs, and those behind it wait for it, so nothing small can
// pass in front of a full suite for ever. It holds the machine's lock only once it starts: a proof never waits for one that waits.
const smallScript = ({ folder, port }) => `# noyau-run small
${COMMON}
${NPM}
exec 4>>"$HOME/.suite-folder-${folder}.lock" 6>>${PROOF} 7>>${TURN} 9>>${SUITE}${port ? ` 3>>~/.suite-port-${port}.lock` : ""}
noproof() { flock -s "$@" 6 && flock -u 6 && { exec 8>>${BATCH}; flock -s "$@" 8 && flock -u 8; }; }
slot() { ${Array.from({ length: SMALL_SLOTS }, (_, i) => `{ exec 5>>${smallSlot(i + 1)}; place=${i + 1}; flock -n 5; }`).join(" || ")}; }
alone() { local i; for i in ${Array.from({ length: SMALL_SLOTS }, (_, i) => i + 1).join(" ")}; do [ $i = $place ] || flock -n ~/.suite-small-$i.lock true || return 1; done; }
enough() { awk '/^MemAvailable/{found=1; if ($2 < ${SMALL_FLOOR_MB} * 1024) low=1} END{exit found ? low : 0}' "\${NOYAU_MEMINFO:-/proc/meminfo}" 2>/dev/null; }
ready() {
  why="one of the ${SMALL_SLOTS} places for small runs"; slot || return
  why="the other run in the folder ${folder}"; flock -n 4 || return
  ${port ? `why="the other run on port ${port}"; flock -n 3 || return` : ":"}
  why="${SMALL_FLOOR_MB / 1000} GB of free memory"; alone || enough || return
  why="the run that holds the lock"; noproof -n && suite -s -n
}
flock -n 7 || { waits "another run holds the lock, this one waits for its turn"; inline 7; }
until ready; do waits "small run, waiting for $why"; sleep 0.5; done
starts
# The next one counts the memory that is left once this one has taken its own.
sleep ${LIGHT_SPACING_SECONDS} 3>&- 4>&- 5>&- 6>&- 9>&- </dev/null >/dev/null 2>&1 &
exec 7>&-
export PW_PORT="\${PW_PORT:-$((${SMALL_FIRST_PORT} + place))}"
most=\${NOYAU_HEAVY_MAX_SECONDS:-${HEAVY_MAX_SECONDS}}
runs bash -c "$1"`;

const lightScript = `# noyau-run light
${COMMON}
exec 6>>${PROOF} 7>>${LIGHT_TURN}
enough() { awk '/^MemAvailable/{found=1; if ($2 < ${LIGHT_FLOOR_MB} * 1024) low=1} END{exit found ? low : 0}' "\${NOYAU_MEMINFO:-/proc/meminfo}" 2>/dev/null; }
slot() { ${Array.from({ length: LIGHT_SLOTS }, (_, i) => `{ exec 9>>${lightSlot(i + 1)}; flock -n 9; }`).join(" || ")}; }
# The heavy run under way tests many files at once: beside a light one it left the machine 650 MB. Read in the arguments of its processes,
# its own command included, so that a Playwright still to come counts. No file and no search: every spec.
crowded() {
  local pid
  pid=$(cat ${HEAVY_PID} 2>/dev/null) && [ -n "$pid" ] || return 1
  { family "$pid"; echo --; ps -Ao pid=,args= -ww; } | awk '
    !listed { if ($1 == "--") listed = 1; else mine[$1]; next }
    $1 in mine { for (i = 2; i < NF; i++) if ($i ~ /(^|\\/)playwright$|playwright\\/cli[.]js$/ && $(i + 1) == "test") {
      count = other = 0; split("", seen)
      for (j = i + 2; j <= NF; j++) {
        word = $j
        if (word ~ /^([0-9]*[<>]|[;|&)])/) break
        if (word ~ /^(-c|-j|--config|--workers|--project|--reporter|--retries|--repeat-each|--timeout|--output)$/) j++
        else if (word ~ /^(-g|--grep|--list|--last-failed|--only-changed)/) other = 1
        else if (word ~ /[.]spec[.][a-z]+(:[0-9]+)*;?$/) { sub(/(:[0-9]+)*;?$/, "", word); if (!(word in seen)) { seen[word]; count++ } }
        else if (word !~ /^-/) other = 1
        if (word ~ /;$/) break
      }
      if (count > ${LIGHT_MOST_FILES_BESIDE} || (!count && !other)) many = 1
    } }
    END { exit !many }'
}
ready() {
  why="a proof to end"; flock -n -s 6 || return
  why="${LIGHT_FLOOR_MB / 1000} GB of free memory"; enough || return
  why="the heavy run under way to end: it tests more than ${LIGHT_MOST_FILES_BESIDE} files and needs the memory"; ! crowded || return
  why="one of the ${LIGHT_SLOTS} light places"; slot
}
flock -n 7 || { waits "light run, waiting for the light run before it to start"; inline 7; }
until ready; do
  flock -u 6
  waits "light run, waiting for $why"
  sleep 1
done
starts
sleep ${LIGHT_SPACING_SECONDS} 6>&- 9>&- </dev/null >/dev/null 2>&1 &
exec 6>&- 7>&-
runs timeout ${LIGHT_MAX_SECONDS} bash -c "$1"`;

const proofScript = `# noyau-run proof
${COMMON}
exec 6>>${PROOF} 9>>${SUITE}
inline 6
inline 9
${Array.from({ length: LIGHT_SLOTS }, (_, i) => `inline -w ${PROOF_DRAIN_SECONDS} ${lightSlot(i + 1)} true`).join("\n")}
runs bash -c "$1" gate "$2"`;

// A command written with its own flock joins the common line instead: directly on the lock it would not let a proof pass, and under
// this one it would wait for itself.
const OWN_LOCK = /\bflock\s+(?:(?:-[ox]|-w\s*\d+)\s+)*(?:~|\$HOME|\/home\/[\w-]+)\/\.suite\.lock\s+/g;

/** Runs a command as a heavy one: beside another when it is known to be small, alone otherwise. `read` is the command to judge when the script wraps it. */
export function asHeavyRun(script, read = script) {
  const small = smallRun(read.replace(OWN_LOCK, ""));
  return asBash(small ? smallScript(small) : heavyScript("heavy"), script.replace(OWN_LOCK, ""));
}

/** Runs a heavy command that the batch being landed waits for: before the other heavy runs, never beside or before a proof. */
export const asBatchRun = (script) => asBash(heavyScript("batch"), script.replace(OWN_LOCK, ""));

/** Runs a command as a light one: throws when it is not. One that only reads or copies goes at once: it needs no place and no memory. */
export function asLightRun(script) {
  if (isCopy(script)) return script;
  const problem = lightProblem(script);
  if (problem) throw new Error(`not a light run: ${problem}. Send it without --light, it then waits for the machine's lock.`);
  return asBash(lightScript, script);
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
