// SPDX-License-Identifier: AGPL-3.0-only
// The test machine's lock (~/.suite.lock) for commands sent by hand: a heavy one waits for its turn, a light one never does.
// Without it, an agent's full npm test ran in the middle of a proof and took the memory its browsers needed.

const LOCK = "~/.suite.lock";
const OPERATORS = "\n;&|()";
// Words that only start the command written after them.
const LAUNCHERS = new Set(["bash", "command", "do", "else", "env", "exec", "flock", "if", "ionice", "nice", "nohup", "npx", "setsid", "sg", "sh", "sudo", "then", "time", "timeout", "until", "while", "xargs", "xvfb-run", "{", "!"]);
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

function isHeavyCommand(words) {
  const start = words.findIndex((word) => !/^\w+=/.test(word));
  if (start < 0) return false;
  const name = baseName(words[start]);
  const args = words.slice(start + 1);
  if (name === "npm") {
    const [task, script = ""] = args.filter((arg) => !arg.startsWith("-"));
    return HEAVY_NPM.has(task) || (/^run(-script)?$/.test(task) && /^(build|test)/.test(script));
  }
  if (name === "playwright") return args.includes("test") && !args.includes("--list");
  if (name === "node") return args.some((arg, i) => HEAVY_SCRIPTS.test(baseName(arg)) || (/\/playwright(\/cli\.js)?$/.test(arg) && isHeavyCommand(["playwright", ...args.slice(i + 1)])));
  // A launcher's own options vary: every word after it may start the command, or be a whole script (bash -c '...').
  return LAUNCHERS.has(name) && args.some((arg, i) => (/\s/.test(arg) ? isHeavy(arg) : isHeavyCommand(args.slice(i))));
}

/** Whether a shell command runs one that fills the machine: npm test, a build, an install, Playwright or smoke.mjs. */
export const isHeavy = (script) => simpleCommands(script).some(isHeavyCommand);

/** Whether a shell command takes the machine's lock by itself: a second one around it would wait for ever. */
export const takesLock = (script) => /\bflock\b/.test(script) && script.includes(".suite.lock");

const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

// The command does not inherit the lock (9>&-): a server it leaves behind must not keep it. A wait can outlive its ssh
// connection, whose end changes the parent process: the command must not start then, nobody would read its result.
const UNDER_LOCK = `exec 9>>${LOCK}
if ! flock -n 9; then
  echo "test machine: another run holds the lock, this one waits for its turn" >&2
  flock 9
  [ "$(ps -o ppid= -p $$ | tr -d ' ')" = "$PPID" ] || exit 1
  echo "test machine: lock taken, starting" >&2
fi
bash -c COMMAND 9>&-`;

/** What to send to the test machine for this command: as it is when light, else under the lock. Stdin and exit code go through. */
export function withMachineLock(script) {
  if (takesLock(script) || !isHeavy(script)) return script;
  return `exec bash -c ${quoted(UNDER_LOCK.replace("COMMAND", () => quoted(script)))}`;
}
