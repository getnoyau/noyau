// SPDX-License-Identifier: AGPL-3.0-only
// Claude hook for a project's guardrails (written into the agent's --settings by Noyau):
//   node guardrail-hook.js pre <config>   PreToolUse: refuses secret reads, destructive commands and, with a test machine set, local test suites
//   node guardrail-hook.js stop <config>  Stop: refuses to finish while a project rule fails
// Exit code 2 blocks the action and hands stderr to the agent; any other failure lets it through.
import fs from "node:fs/promises";
import path from "node:path";
import { blockedToolCall, decodeConfig, STOP_CHECK_BUDGET_MS } from "./agent-guardrails.js";
import { checkFinishRules, finishMessage } from "./finish-check.js";

const BLOCK_EXIT_CODE = 2;

async function stdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function readState(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")) || {}; } catch { return {}; }
}

async function writeState(file, sessionId, state) {
  const all = await readState(file);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ ...all, [sessionId || "default"]: state }));
}

export async function handleHook(kind, config, event, { check = checkFinishRules } = {}) {
  if (kind === "pre") {
    const reason = blockedToolCall(event.tool_name, event.tool_input, config);
    return reason ? { exitCode: BLOCK_EXIT_CODE, message: reason } : { exitCode: 0 };
  }
  if (kind !== "stop" || !config.stateFile) return { exitCode: 0 };
  const key = event.session_id || "default";
  const state = (await readState(config.stateFile))[key] || {};
  const result = await check({ cwd: event.cwd || process.cwd(), rules: config.rules, state, budgetMs: STOP_CHECK_BUDGET_MS });
  // A read-only settings folder (isolated agent) only loses the skip-when-unchanged shortcut.
  await writeState(config.stateFile, key, result.state).catch(() => {});
  if (result.ok) return { exitCode: 0 };
  if (result.isGivingUp) return { exitCode: 0, message: `Noyau: the project's rules still fail after several tries; the agent stops anyway.\n${result.reasons.join("\n")}` };
  return { exitCode: BLOCK_EXIT_CODE, message: finishMessage(result.reasons) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  try {
    const event = JSON.parse((await stdin()) || "{}");
    const { exitCode, message } = await handleHook(process.argv[2], decodeConfig(process.argv[3]), event);
    if (message) process.stderr.write(`${message}\n`);
    // With an empty stdout Claude can take a refusal for a hook script that failed to start.
    if (message || process.argv[2] === "stop") process.stdout.write(`Noyau guardrails: ${exitCode ? "refused" : "done"}\n`);
    process.exit(exitCode);
  } catch (error) {
    process.stderr.write(`Noyau guardrail hook: ${error.message}\n`);
    process.exit(0);
  }
}
