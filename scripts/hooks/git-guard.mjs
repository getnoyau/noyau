#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Claude Code PreToolUse hook (.claude/settings.json, Bash): refuses git commands that throw away uncommitted work.
// Catches the forms the deny rules miss, because those match the start of the text: `git -C dir clean`, `env X=1 git clean`, `sh -c "..."`.
// Best effort on the command text, not a sandbox: scripts, aliases and "$(...)" inside double quotes are not read.
// Force pushes are refused by apps/server/agent-guardrails.js. Exit 2 = refused, stderr goes back to the agent.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);
const SHELL_KEYWORDS = new Set(["{", "!", "if", "then", "elif", "else", "while", "until", "do"]);
// Programs that run the command given after their own options, with the options that take a separate value.
const WRAPPERS = {
  sudo: ["-u", "-g", "-C", "-D", "-h", "-p"], env: ["-u", "--unset", "-C", "--chdir"], command: [], exec: ["-a"], nohup: [], setsid: [],
  time: ["-f", "-o"], nice: ["-n"], timeout: ["-k", "-s"], xargs: ["-a", "-d", "-E", "-I", "-L", "-n", "-P", "-s"],
};
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const MAX_DEPTH = 3;

// Shell text -> list of argv. Heredoc bodies are data, quotes group words, operators and substitutions start a new command.
export function commands(text) {
  const source = text.replace(/(<<-?\s*(['"]?)([\w.-]+)\2[^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\3(?=\n|\)|$)/g, "$1");
  const found = [];
  let argv = [], word = null, quote = "";
  const endWord = () => { if (word !== null) argv.push(word); word = null; };
  const endCommand = () => { endWord(); if (argv.length) found.push(argv); argv = []; };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"' && i + 1 < source.length) word += source[++i];
      else word += char;
    } else if (char === "'" || char === '"') { quote = char; word ??= ""; }
    else if (char === "\\" && source[i + 1] === "\n") i += 1;
    else if (char === "\\" && i + 1 < source.length) word = (word ?? "") + source[++i];
    else if (char === "#" && word === null) { while (i + 1 < source.length && source[i + 1] !== "\n") i += 1; }
    else if (/[;&|\n()`]/.test(char)) endCommand();
    else if (/\s/.test(char)) endWord();
    else word = (word ?? "") + char;
  }
  endCommand();
  return found;
}

function gitProblem(args) {
  let index = 0;
  while (args[index]?.startsWith("-")) index += GIT_OPTIONS_WITH_VALUE.has(args[index]) ? 2 : 1;
  const [name, ...rest] = args.slice(index);
  const split = rest.indexOf("--");
  const options = (split < 0 ? rest : rest.slice(0, split)).filter((arg) => arg.startsWith("-"));
  const has = (long, short) => options.some((arg) => arg === long || (short && /^-[a-zA-Z]+$/.test(arg) && arg.includes(short)));
  if (name === "reset" && has("--hard")) return "git reset --hard";
  if (name === "clean" && !has("--dry-run", "n")) return "git clean";
  if (name === "stash" && ["drop", "clear"].includes(rest[0])) return `git stash ${rest[0]}`;
  if (name === "restore" && (!has("--staged", "S") || has("--worktree", "W"))) return "git restore on the working tree";
  if (name === "checkout" && (has("--force", "f") || rest.includes(".") || (split >= 0 && split < rest.length - 1))) return "git checkout of paths";
  if (name === "switch" && (has("--force", "f") || has("--discard-changes"))) return "git switch --discard-changes";
  return null;
}

/** Drops what comes before the real program: shell keywords, VAR=value, wrappers with their options and durations. */
function unwrap(argv) {
  let rest = argv, wrapper = null;
  while (rest.length) {
    const [word] = rest, name = word.split("/").pop();
    if (Object.hasOwn(WRAPPERS, name)) { wrapper = name; rest = rest.slice(1); }
    else if (wrapper === "env" && ["-S", "--split-string"].includes(word)) return ["sh", "-c", rest.slice(1).join(" ")];
    else if (wrapper && word.startsWith("-")) rest = rest.slice(WRAPPERS[wrapper].includes(word) ? 2 : 1);
    else if (/^\w+=/.test(word) || SHELL_KEYWORDS.has(word) || (wrapper === "timeout" && /^[\d.]+[smhd]?$/.test(word))) rest = rest.slice(1);
    else break;
  }
  return rest;
}

/** Name of the first destructive git command in a shell text, or null. */
export function gitGuardProblem(text, depth = 0) {
  for (const argv of commands(text)) {
    const [word = "", ...args] = unwrap(argv);
    const program = word.split("/").pop();
    let found = null;
    if (program === "git") found = gitProblem(args);
    else if (depth < MAX_DEPTH && program === "eval") found = gitGuardProblem(args.join(" "), depth + 1);
    else if (depth < MAX_DEPTH && SHELLS.has(program)) {
      const at = args.findIndex((arg) => /^-[a-z]*c$/.test(arg));
      if (at >= 0 && args[at + 1]) found = gitGuardProblem(args[at + 1], depth + 1);
    }
    if (found) return found;
  }
  return null;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, "utf8")); } catch { /* no input: nothing to check */ }
  const found = gitGuardProblem(String(input.tool_input?.command || ""));
  if (found) {
    process.stderr.write(`Refused: ${found}. It can destroy uncommitted work for good. Commit your own paths, compare with git show, unstage with git reset <file>, or ask the founder.\n`);
    process.exitCode = 2;
  }
}
