// SPDX-License-Identifier: AGPL-3.0-only
// Starts Claude Code with its account's long-lived token. Runs inside the pane, so that neither tmux nor `ps` sees the secret:
// claude-token-run.js <account folder> <command…>
import { spawn } from "node:child_process";
import path from "node:path";
import { readToken } from "./claude-long-token.js";

const TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN";
const [dir, bin, ...args] = process.argv.slice(2);
// No usable token: the command runs all the same, Claude Code then uses (or asks for) its ordinary sign-in.
const token = (await readToken(dir).catch(() => null))?.accessToken;

function run(file, argv, { env = process.env, secretArgs = null } = {}) {
  const child = spawn(file, argv, { stdio: ["inherit", "inherit", "inherit", ...(secretArgs ? ["pipe"] : [])], env });
  child.stdio[3]?.end(secretArgs);
  // The terminal sends Ctrl+C to the whole group: only the program decides what it means.
  for (const signal of ["SIGINT", "SIGQUIT"]) process.on(signal, () => {});
  for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  child.on("error", (error) => { console.error(error.message); process.exit(127); });
  child.on("exit", (code) => process.exit(code ?? 1));
}

const env = token ? { ...process.env, [TOKEN_ENV]: token } : process.env;
if (token && path.basename(bin) === "bwrap") {
  // The sandbox clears the environment: bubblewrap reads this one variable from a pipe, after --clearenv.
  const end = args.indexOf("--");
  run(bin, [...args.slice(0, end), "--args", "3", ...args.slice(end)], { secretArgs: ["--setenv", TOKEN_ENV, token, ""].join("\0") });
} else if (process.execve) process.execve("/usr/bin/env", ["env", bin, ...args], env);
else run(bin, args, { env });
