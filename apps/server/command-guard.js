// SPDX-License-Identifier: AGPL-3.0-only
// Finds shell commands that destroy work nobody can get back: discarded git changes, forced pushes, a wiped home folder.
// The text is split into commands instead of matched as a whole, so a commit message or a document that mentions
// `git reset --hard` passes while `git -C dir reset --hard` or `sh -c "git clean -fd"` does not. Best effort, not a sandbox.
import os from "node:os";

const MAX_NESTING = 4;
const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
const SHELL_KEYWORDS = new Set(["{", "!", "if", "then", "elif", "else", "while", "until", "do"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
// Programs that run the command given after their own options, with the options that take a separate value.
const WRAPPERS = {
  sudo: ["-u", "-g", "-C", "-D", "-h", "-p"], env: ["-u", "--unset", "-C", "--chdir"], command: [], exec: ["-a"], nohup: [], setsid: [],
  time: ["-f", "-o"], nice: ["-n"], timeout: ["-k", "-s"], xargs: ["-a", "-d", "-E", "-I", "-L", "-n", "-P", "-s"],
  ionice: ["-c", "-n"], "systemd-run": ["-p", "--property", "-u", "--unit", "-E", "--setenv"],
};
const HEREDOC_START = /(?<!<)<<(-?)[ \t]*(['"]?)([\w.-]+)\2/;

// End of the substitution opened before `start`: the matching parenthesis, or the end of the text.
function closingParenthesis(text, start) {
  let depth = 1;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && (depth -= 1) === 0) return i;
  }
  return text.length;
}

/** Shell text as a list of argv. Quotes group words; operators and substitutions, quoted or not, start a new command. */
export function shellCommands(text, depth = 0) {
  const found = [];
  let argv = [];
  let word = null;
  let quote = "";
  const endWord = () => { if (word !== null) argv.push(word); word = null; };
  const endCommand = () => { endWord(); if (argv.length) found.push(argv); argv = []; };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote === '"' && (char === "`" || (char === "$" && text[i + 1] === "("))) {
      const start = char === "`" ? i + 1 : i + 2;
      const close = char === "`" ? text.indexOf("`", start) : closingParenthesis(text, start);
      const end = close < 0 ? text.length : close;
      if (depth < MAX_NESTING) found.push(...shellCommands(text.slice(start, end), depth + 1));
      i = end;
    } else if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"' && i + 1 < text.length) word += text[++i];
      else word += char;
    } else if (char === "'" || char === '"') { quote = char; word ??= ""; }
    else if (char === "\\" && text[i + 1] === "\n") i += 1;
    else if (char === "\\" && i + 1 < text.length) word = (word ?? "") + text[++i];
    else if (char === "#" && word === null) { while (i + 1 < text.length && text[i + 1] !== "\n") i += 1; }
    else if (/[;&|\n()`]/.test(char)) endCommand();
    else if (/\s/.test(char)) endWord();
    else word = (word ?? "") + char;
  }
  endCommand();
  return found;
}

// Drops what comes before the real program: shell keywords, VAR=value, wrappers with their options and durations.
function unwrap(argv) {
  let rest = argv;
  let wrapper = null;
  while (rest.length) {
    const [word] = rest;
    const name = word.split("/").pop();
    if (Object.hasOwn(WRAPPERS, name)) { wrapper = name; rest = rest.slice(1); }
    else if (wrapper === "env" && ["-S", "--split-string"].includes(word)) return ["sh", "-c", rest.slice(1).join(" ")];
    else if (wrapper && word.startsWith("-")) rest = rest.slice(WRAPPERS[wrapper].includes(word) ? 2 : 1);
    else if (/^\w+=/.test(word) || SHELL_KEYWORDS.has(word) || (wrapper === "timeout" && /^[\d.]+[smhd]?$/.test(word))) rest = rest.slice(1);
    else break;
  }
  return rest;
}

const programOf = (argv) => (unwrap(argv)[0] || "").split("/").pop();

// Heredoc bodies are data and leave the text; those their line hands to a shell are returned as scripts.
function splitHeredocs(text) {
  const kept = [];
  const scripts = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const start = HEREDOC_START.exec(lines[i]);
    if (!start) { kept.push(lines[i]); continue; }
    const [, dash, , name] = start;
    const end = lines.findIndex((line, index) => index > i && (dash ? line.trim() : line).replace(/\)+$/, "") === name);
    const header = lines[i].replace(start[0], " ");
    kept.push(header);
    // No closing word: not a heredoc (text that only looks like one), the lines below are still commands.
    if (end < 0) continue;
    if (shellCommands(header).some((argv) => SHELLS.has(programOf(argv)))) scripts.push(lines.slice(i + 1, end).join("\n"));
    i = end;
  }
  return { source: kept.join("\n"), scripts };
}

function optionTest(args) {
  const options = args.filter((arg) => arg.startsWith("-"));
  return (long, short) => options.some((arg) => arg === long || (short && /^-[a-zA-Z]+$/.test(arg) && arg.includes(short)));
}

const LOST_CHANGES = "It throws away uncommitted work, possibly another agent's. Commit your own files, edit them back, or ask the project owner.";

function gitCheckoutProblem(rest, has) {
  const split = rest.indexOf("--");
  const makesBranch = has("--orphan", "b") || has("--track", "B") || has("--detach", "t");
  const targets = rest.filter((arg) => !arg.startsWith("-"));
  const namesPaths = split === 0 || (split > 0 && split < rest.length - 1) || targets.includes(".") || (!makesBranch && targets.length > 1);
  return has("--force", "f") || namesPaths ? `git checkout of files is blocked. ${LOST_CHANGES}` : null;
}

function gitProblem(args) {
  let index = 0;
  while (args[index]?.startsWith("-")) index += GIT_OPTIONS_WITH_VALUE.has(args[index]) ? 2 : 1;
  const [name, ...rest] = args.slice(index);
  const split = rest.indexOf("--");
  const has = optionTest(split < 0 ? rest : rest.slice(0, split));
  if (name === "reset" && has("--hard")) return `git reset --hard is blocked. ${LOST_CHANGES}`;
  if (name === "clean" && !has("--dry-run", "n")) return `git clean is blocked (git clean -n lists the files). ${LOST_CHANGES}`;
  if (name === "stash" && ["drop", "clear"].includes(rest[0])) return `git stash ${rest[0]} is blocked: the stash is shared by every worktree. ${LOST_CHANGES}`;
  if (name === "restore" && (!has("--staged", "S") || has("--worktree", "W"))) return `git restore of files is blocked (git restore --staged is fine). ${LOST_CHANGES}`;
  if (name === "checkout") return gitCheckoutProblem(rest, has);
  if (name === "switch" && (has("--force", "f") || has("--discard-changes"))) return `git switch --discard-changes is blocked. ${LOST_CHANGES}`;
  if (name === "push" && (has("--force", "f") || rest.some((arg) => /^\+./.test(arg)))) return "Force-pushing is blocked: push a new commit, or use --force-with-lease on your own branch.";
  return null;
}

function rmProblem(args, home) {
  const has = optionTest(args);
  if (!has("--recursive", "r") && !has("--recursive", "R")) return null;
  const roots = new Set(["", "~", "$HOME", "${HOME}", home]);
  const isRoot = (target) => roots.has(target.replace(/\/\*?$/, "").replace(/\/+$/, ""));
  return args.some((arg) => arg && !arg.startsWith("-") && isRoot(arg)) ? "Deleting the whole disk or home folder is blocked." : null;
}

// A private socket (-L name, -S path) holds no Noyau agent: only the default server is protected.
function tmuxProblem(args) {
  if (!args.includes("kill-server")) return null;
  const option = args.findIndex((arg) => arg === "-L" || arg === "-S");
  return option >= 0 && args[option + 1] !== "default" ? null : "Stopping the tmux server would stop every agent: it is blocked.";
}

// The command line a shell or eval receives as an argument, or null.
function inlineScript(program, args) {
  if (program === "eval") return args.join(" ");
  if (!SHELLS.has(program)) return null;
  const option = args.findIndex((arg) => /^-[a-z]*c$/.test(arg));
  return option >= 0 ? args[option + 1] || null : null;
}

/** Every command a shell text runs, as { program, args }: wrappers are dropped, scripts given to a shell are read too. */
export function* commandsIn(text, depth = 0) {
  if (depth > MAX_NESTING) return;
  const { source, scripts } = splitHeredocs(String(text || ""));
  for (const argv of shellCommands(source)) {
    const args = unwrap(argv).slice(1);
    const program = programOf(argv);
    yield { program, args };
    const script = inlineScript(program, args);
    if (script) scripts.push(script);
  }
  for (const script of scripts) yield* commandsIn(script, depth + 1);
}

/** Why a shell command is refused, or null. */
export function destructiveCommand(text, { home = os.homedir() } = {}) {
  for (const { program, args } of commandsIn(text)) {
    const reason = (program === "git" && gitProblem(args)) || (program === "rm" && rmProblem(args, home)) || (program === "tmux" && tmuxProblem(args));
    if (reason) return reason;
  }
  return null;
}
