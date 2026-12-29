// SPDX-License-Identifier: AGPL-3.0-only
// Runs a second-model review headless: the diff goes in on stdin, the engine has no tools and no project access,
// and its reply (one JSON verdict) comes back as text. Runs in an empty scratch folder, never in the project.
import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { designEnv } from "./claude-design-tool.js";
import { withToken } from "./claude-long-token.js";

const DEFAULT_TIMEOUT_MS = 10 * 60_000;
const MAX_OUTPUT = 400_000;
// Only what each CLI needs to find its own login: never the server's tokens.
const ENGINE_ENV = ["CODEX_HOME", "GEMINI_API_KEY"];

/** Command line for one engine. `claude:<account>` runs Claude on that settings account. */
export function reviewerCommand({ engine, model = null, scratch, outputFile, binaries = {}, claudeConfigFor = () => null }) {
  const [name, account] = String(engine || "").split(":");
  if (name === "claude") {
    const args = ["-p", "--output-format", "text", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands", "--setting-sources", "project", ...(model ? ["--model", model] : [])];
    const config = account ? claudeConfigFor(account) : null;
    const [file, ...rest] = withToken([binaries.claude || "claude", ...args], config);
    return { file, args: rest, env: config ? { CLAUDE_CONFIG_DIR: config } : {}, stdin: true };
  }
  if (name === "codex") {
    const args = ["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "-C", scratch, "-o", outputFile, ...(model ? ["-m", model] : []), "-"];
    return { file: binaries.codex || "codex", args, env: {}, stdin: true, outputFile };
  }
  if (name === "antigravity") {
    return { file: binaries.antigravity || path.join(os.homedir(), ".local/bin/agy"), args: ["-p", null, "--add-dir", scratch, "--print-timeout", "600s"], env: {}, stdin: false };
  }
  throw new Error(`Unsupported review engine: ${engine}`);
}

export class TaskReviewerRunner {
  constructor({ spawn = nodeSpawn, binaries = {}, claudeConfigFor = () => null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    Object.assign(this, { spawnImpl: spawn, binaries, claudeConfigFor, timeoutMs });
  }

  async run({ engine, model = null, prompt, timeoutMs = this.timeoutMs }) {
    const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-review-"));
    const outputFile = path.join(scratch, "reply.txt");
    try {
      const command = reviewerCommand({ engine, model, scratch, outputFile, binaries: this.binaries, claudeConfigFor: this.claudeConfigFor });
      const args = command.args.map((arg) => (arg === null ? prompt : arg));
      const env = { ...designEnv(), ...Object.fromEntries(ENGINE_ENV.filter((key) => process.env[key]).map((key) => [key, process.env[key]])), ...command.env };
      const stdout = await new Promise((resolve, reject) => {
        const child = this.spawnImpl(command.file, args, { cwd: scratch, env, stdio: [command.stdin ? "pipe" : "ignore", "pipe", "pipe"] });
        let output = "", errors = "";
        child.stdout.on("data", (chunk) => { output = `${output}${chunk}`.slice(-MAX_OUTPUT); });
        child.stderr.on("data", (chunk) => { errors = `${errors}${chunk}`.slice(-4000); });
        child.on("error", reject);
        const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("Review timed out.")); }, Math.min(timeoutMs, this.timeoutMs));
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code !== 0) reject(new Error(`Reviewer exited with code ${code}: ${errors.trim().split("\n").slice(-2).join(" ") || "no output"}`));
          else resolve(output);
        });
        if (command.stdin) child.stdin.end(prompt);
      });
      const written = command.outputFile ? await fs.readFile(command.outputFile, "utf8").catch(() => "") : "";
      return written.trim() || stdout.trim();
    } finally {
      await fs.rm(scratch, { recursive: true, force: true });
    }
  }
}
