// SPDX-License-Identifier: AGPL-3.0-only
// An agent's activity log: tool calls read from its transcript (Claude, Codex, Antigravity).
// The list sent on each reading stays light; the detail (full input, output, diff) loads when expanded.
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { readBoundedLines } from "./bounded-lines.js";
import { startedAfterWait } from "./call-starts.js";
import { describeGoogleCall, describeGoogleCommand } from "../../packages/shared/google-connectors.js";

const OUTPUT_TAIL = 12_000;
const INPUT_MAX = 6_000;
const PREVIEW_MAX = 160;
const MAX_CALLS = 800;
const FIRST_READ_BYTES = 8 * 1024 * 1024;
const MAX_LINE_BYTES = 4 * 1024 * 1024;
const LOG_TTL_MS = 30 * 60_000;
const TAIL_SCAN_BYTES = 1024 * 1024;

// Recognisable tokens masked before they reach the interface.
const SECRET_PATTERNS = [
  /\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,})/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,})/g,
  /\b(github_pat_[A-Za-z0-9_]{20,})/g,
  /\b(xox[abprs]-[A-Za-z0-9-]{10,})/g,
  /\b(AKIA[0-9A-Z]{16})/g,
  /\b(AIza[0-9A-Za-z_-]{30,})/g,
  /\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
const SECRET_ASSIGNMENT = /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*)(["']?)([^\s"'`]{6,})\2/gi;

export function redactSecrets(text) {
  let out = String(text ?? "");
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, "[secret redacted]");
  return out.replace(SECRET_ASSIGNMENT, (match, head, quote) => `${head}${quote}[secret redacted]${quote}`);
}

const clip = (text, max) => { const value = String(text ?? ""); return value.length > max ? `${value.slice(0, max)}…` : value; };
const tail = (text, max) => { const value = String(text ?? ""); return value.length > max ? `…${value.slice(-max)}` : value; };
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const atOf = (entry) => Date.parse(entry?.timestamp || entry?.payload?.timestamp || entry?.created_at || "") || null;

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content.map((block) => {
    if (typeof block === "string") return block;
    if (block?.type === "image" || block?.type === "input_image") return "[image]";
    return block?.text ?? block?.content ?? "";
  }).filter(Boolean).join("\n");
}

// Line-by-line diff (longest common subsequence), bounded to stay instant.
export function lineDiff(before, after, path = "") {
  const a = String(before ?? "").split("\n");
  const b = String(after ?? "").split("\n");
  const lines = [];
  if (!before) for (const line of b) lines.push(`+${line}`);
  else if (a.length * b.length > 250_000) { for (const line of a) lines.push(`-${line}`); for (const line of b) lines.push(`+${line}`); }
  else {
    const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    let i = 0; let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { lines.push(` ${a[i]}`); i += 1; j += 1; }
      else if (table[i + 1][j] >= table[i][j + 1]) { lines.push(`-${a[i]}`); i += 1; }
      else { lines.push(`+${b[j]}`); j += 1; }
    }
    while (i < a.length) lines.push(`-${a[i++]}`);
    while (j < b.length) lines.push(`+${b[j++]}`);
  }
  return { path, lines: lines.slice(0, 1500), truncated: lines.length > 1500 };
}

// Codex patch (*** Begin Patch): one diff per file.
export function patchDiffs(patch) {
  const diffs = [];
  let current = null;
  for (const line of String(patch || "").split("\n")) {
    const header = line.match(/^\*\*\* (Update|Add|Delete) File: (.+)$/);
    if (header) { current = { path: header[2].trim(), action: header[1].toLowerCase(), lines: [] }; diffs.push(current); continue; }
    if (!current || /^\*\*\* (Begin|End) Patch|^\*\*\* End of File/.test(line)) continue;
    if (/^\*\*\* Move to: /.test(line)) { current.path = `${current.path} → ${line.slice(13).trim()}`; continue; }
    if (current.lines.length < 1500) current.lines.push(line);
  }
  return diffs;
}

const BASENAME = (file) => String(file || "").split("/").filter(Boolean).pop() || String(file || "");

// Kind of a call: decides the icon and the group summary.
export function describeTool(name, input = {}) {
  const raw = String(name || "");
  const lower = raw.toLowerCase();
  const value = (...keys) => keys.map((key) => input?.[key]).find((item) => item !== undefined && item !== null && item !== "");
  if (["bash", "shell", "exec_command", "run_command", "local_shell", "container.exec"].includes(lower)) {
    const command = Array.isArray(input?.command) ? input.command.join(" ") : value("command", "cmd", "CommandLine");
    const google = describeGoogleCommand(command);
    if (google) return { kind: "google", title: google.title, detail: google.detail, command: String(command) };
    return { kind: "command", title: oneLine(command), detail: value("description", "toolSummary") || "", command: String(command || "") };
  }
  if (["read", "read_file", "view_file", "view_image", "notebookread"].includes(lower)) {
    const path = value("file_path", "path", "Path", "AbsolutePath");
    return { kind: "read", title: BASENAME(path), detail: path || "", path };
  }
  if (["edit", "multiedit", "edit_file", "replace_file_content", "multi_replace_file_content", "notebookedit", "apply_patch"].includes(lower)) {
    const path = value("file_path", "path", "Path", "TargetFile", "notebook_path");
    return { kind: "edit", title: BASENAME(path) || raw, detail: path || "", path };
  }
  if (["write", "write_to_file", "create_file"].includes(lower)) {
    const path = value("file_path", "path", "Path", "TargetFile");
    return { kind: "write", title: BASENAME(path), detail: path || "", path };
  }
  if (["grep", "glob", "grep_search", "find_by_name", "codebase_search", "list_dir", "ls"].includes(lower)) {
    const pattern = value("pattern", "Query", "query", "Pattern", "SearchPath", "DirectoryPath", "path");
    return { kind: "search", title: oneLine(pattern), detail: value("path", "SearchPath", "glob") || "" };
  }
  if (["webfetch", "websearch", "web__run", "read_url_content", "search_web", "web_search"].includes(lower)) {
    const query = value("url", "query", "Url", "Query") || (Array.isArray(input?.search_query) ? input.search_query.map((item) => item.q).join(" · ") : "");
    return { kind: "web", title: oneLine(query), detail: "" };
  }
  if (["agent", "task"].includes(lower)) return { kind: "agent", title: oneLine(value("description") || value("prompt")), detail: value("subagent_type") || "" };
  if (lower === "todowrite" || lower === "update_steps" || lower === "update_plan") {
    const parsed = parsePlanSteps(raw, input);
    return { kind: "todo", title: `${parsed ? parsed.length : (input?.todos || input?.steps || input?.plan || []).length}`, detail: "" };
  }
  if (lower === "write_stdin") return { kind: "command", title: oneLine(input?.chars ? `⌨ ${input.chars}` : "") , detail: "", stdin: true };
  if (lower.startsWith("mcp__claude-in-chrome__") || lower.startsWith("browser_")) return { kind: "browser", title: raw.replace(/^mcp__claude-in-chrome__/, ""), detail: oneLine(value("url", "action", "query") || "") };
  const google = lower.includes("google_") ? describeGoogleCall(raw, input) : null;
  if (google) return { kind: "google", title: google.title, detail: oneLine(google.detail) };
  if (lower.startsWith("mcp__")) return { kind: "mcp", title: raw.replace(/^mcp__/, "").replace(/__/g, " · "), detail: "" };
  return { kind: "other", title: raw, detail: "" };
}

function claudeDiff(name, input) {
  const lower = String(name || "").toLowerCase();
  if (lower === "edit") return [lineDiff(input.old_string, input.new_string, input.file_path)];
  if (lower === "multiedit") return (input.edits || []).slice(0, 20).map((edit) => lineDiff(edit.old_string, edit.new_string, input.file_path));
  if (lower === "write") return [lineDiff("", clip(input.content, 60_000), input.file_path)];
  if (lower === "edit_file" || lower === "replace_file_content") return [lineDiff(input.Target ?? input.TargetContent ?? "", input.Replacement ?? input.ReplacementContent ?? "", input.Path || input.TargetFile)];
  if (lower === "write_to_file") return [lineDiff("", clip(input.CodeContent ?? input.Content ?? "", 60_000), input.TargetFile || input.Path)];
  return null;
}

// Codex `exec` strings contain JavaScript; read its literals without executing it.
function jsString(source, start) {
  const quote = source[start];
  let out = ""; let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      const next = source[i + 1];
      out += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : next === "u" ? String.fromCharCode(Number.parseInt(source.slice(i + 2, i + 6), 16) || 63) : next;
      i += next === "u" ? 6 : 2; continue;
    }
    if (ch === quote) return out;
    out += ch; i += 1;
  }
  return out;
}

function jsField(source, field) {
  const match = new RegExp(`\\b${field}\\s*:\\s*(["'\`])`).exec(source);
  return match ? jsString(source, match.index + match[0].length - 1) : null;
}

// A Codex script can chain several tools: each one becomes a line of the log.
export function codexExecTools(source) {
  const text = String(source || "");
  const tools = [];
  const call = /tools\.([A-Za-z0-9_]+)\s*\(/g;
  let match;
  while ((match = call.exec(text))) {
    const name = match[1];
    const args = text.slice(match.index + match[0].length, match.index + match[0].length + 20_000);
    if (name === "exec_command") tools.push({ name, input: { cmd: jsField(args, "cmd") || "", workdir: jsField(args, "workdir") || "" } });
    else if (name === "apply_patch") {
      const begin = text.indexOf("*** Begin Patch");
      let patch = "";
      if (begin >= 0) {
        const quoteAt = Math.max(text.lastIndexOf('"', begin), text.lastIndexOf("'", begin), text.lastIndexOf("`", begin));
        patch = quoteAt >= 0 ? jsString(text, quoteAt) : text.slice(begin);
      }
      tools.push({ name, input: { patch } });
    } else if (name === "view_image") tools.push({ name, input: { path: jsField(args, "path") || "" } });
    else if (name === "write_stdin") tools.push({ name, input: { chars: jsField(args, "chars") || "" } });
    else if (name === "web__run") {
      const queries = [...args.slice(0, 4000).matchAll(/"q"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].map((item) => item[1]);
      tools.push({ name, input: { search_query: queries.map((q) => ({ q })) } });
    } else tools.push({ name, input: {} });
  }
  return tools;
}

function exitCodeOf(output) {
  const match = String(output || "").match(/(?:^|\n)\s*(?:Exit code:?|Process exited with code|Command exited with code|exit code:?)\s*(-?\d+)/i);
  return match ? Number(match[1]) : null;
}

// Claude Code's own sentence when a command goes on in the background, at once or past its time limit.
const BACKGROUND_START = /^(?:Command running in background with ID: |Command (?:did not complete within|was moved to the background)[^\n]*?\(ID: )(\w+)/;
const TASK_STATUS = { completed: "ok", failed: "error", killed: "interrupted", stopped: "interrupted" };

// The end of a background command, queued by Claude Code itself: the same words inside a message or an output do not count.
function taskEnd(entry, at) {
  const text = entry.type === "queue-operation" && typeof entry.content === "string" ? entry.content : "";
  if (!text.startsWith("<task-notification>")) return [];
  const field = (name) => text.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] || "";
  const status = TASK_STATUS[field("status")];
  const exitCode = field("summary").match(/exit code (-?\d+)/)?.[1];
  return status ? [{ type: "end", id: field("tool-use-id"), status, exitCode: exitCode === undefined ? null : Number(exitCode), at }] : [];
}

// One transcript line -> events { type: "call" | "result", … }.
export function parseToolLine(line, assistant) {
  if (!line) return [];
  if (assistant === "codex" ? !/_call|function_call/.test(line) : assistant === "antigravity" ? !/tool_calls|"GENERIC"|"ERROR_MESSAGE"/.test(line) : !/tool_use|tool_result|<task-notification>/.test(line)) return [];
  let entry;
  try { entry = JSON.parse(line); } catch { return []; }
  const at = atOf(entry);
  if (assistant === "codex") {
    const payload = entry.payload || entry;
    if (payload.type === "custom_tool_call" || payload.type === "function_call") {
      let input = payload.input;
      if (payload.type === "function_call") { try { input = JSON.parse(payload.arguments || "{}"); } catch { input = { raw: payload.arguments }; } }
      if (payload.name === "wait") return [{ type: "wait", id: payload.call_id, cell: String(input?.cell_id ?? ""), at }];
      if (payload.name === "exec" && typeof input === "string") {
        const tools = codexExecTools(input);
        return [{ type: "call", id: payload.call_id, name: tools[0]?.name || "exec", input: tools[0]?.input || {}, extra: tools.slice(1), source: input, at }];
      }
      if (payload.name === "apply_patch" && typeof input === "string") return [{ type: "call", id: payload.call_id, name: "apply_patch", input: { patch: input }, at }];
      return [{ type: "call", id: payload.call_id, name: payload.name, input: typeof input === "object" && input ? input : { raw: input }, at }];
    }
    if (payload.type === "custom_tool_call_output" || payload.type === "function_call_output") {
      let output = contentText(payload.output);
      let exitCode = null;
      if (typeof payload.output === "string" && payload.output.startsWith("{")) {
        try { const parsed = JSON.parse(payload.output); if (typeof parsed?.output === "string") { output = parsed.output; exitCode = parsed.metadata?.exit_code ?? null; } } catch { /* texte brut */ }
      }
      const head = output.slice(0, 120);
      const running = head.match(/^Script running with cell ID (\d+)/);
      const failed = /^Script failed/.test(head);
      const body = output.replace(/^Script (?:completed|failed)\s*\nWall time [^\n]*\nOutput:\n?/, "");
      return [{ type: "result", id: payload.call_id, output: body, cell: running?.[1] || null, running: !!running, isError: failed || (exitCode !== null && exitCode !== 0), exitCode: exitCode ?? exitCodeOf(body), at }];
    }
    return [];
  }
  if (assistant === "antigravity") {
    if (entry.type === "PLANNER_RESPONSE" && Array.isArray(entry.tool_calls)) {
      return entry.tool_calls.map((call, index) => ({ type: "call", id: `ag-${entry.step_index}-${index}`, name: call.name, input: call.args || {}, at, fifo: true }));
    }
    if (entry.type === "GENERIC" && entry.source === "MODEL") {
      const output = String(entry.content || "").replace(/^(?:(?:Created|Completed) At: [^\n]*\n)+/, "");
      const exitCode = exitCodeOf(output);
      return [{ type: "result", fifo: true, output: output.replace(/^Command exited with code -?\d+\.\s*\n+(?:Command output:\n)?/, ""), running: entry.status === "RUNNING", background: entry.status === "RUNNING", isError: exitCode !== null && exitCode !== 0, exitCode, at }];
    }
    if (entry.type === "ERROR_MESSAGE") return [{ type: "error", text: String(entry.error || ""), at }];
    return [];
  }
  const ends = taskEnd(entry, at);
  if (ends.length) return ends;
  // Request copies (api-request-blob…) repeat calls already read, without a date.
  if (!["user", "assistant"].includes(entry.type) || entry.isSidechain || !Array.isArray(entry.message?.content)) return [];
  const events = [];
  for (const block of entry.message.content) {
    if (block?.type === "tool_use") events.push({ type: "call", id: block.id, name: block.name, input: block.input || {}, at });
    else if (block?.type === "tool_result") {
      const output = contentText(block.content);
      const task = output.match(BACKGROUND_START)?.[1];
      if (task) { events.push({ type: "result", id: block.tool_use_id, output: "", running: true, background: true, task, at }); continue; }
      const exitCode = exitCodeOf(output);
      events.push({ type: "result", id: block.tool_use_id, output: output.replace(/^Exit code -?\d+\n?/, ""), isError: block.is_error === true, exitCode: exitCode ?? (block.is_error ? null : 0), interrupted: entry.toolUseResult?.interrupted === true, at });
    }
  }
  return events;
}

function rememberAssociation(map, key, value) {
  map.set(key, value);
  if (map.size > MAX_CALLS) map.delete(map.keys().next().value);
}

const STOP_TOOLS = new Set(["taskstop", "killshell", "killbash"]);

// Gathers a transcript's events into complete calls, in arrival order.
export class ToolLog {
  constructor() { this.calls = new Map(); this.fifo = []; this.skippedFifo = 0; this.cells = new Map(); this.waits = new Map(); this.polls = new Map(); this.lastCommand = null; }

  add(event) {
    if (event.type === "wait") { rememberAssociation(this.waits, event.id, event.cell); return; }
    if (event.type === "call") {
      if (this.calls.has(event.id)) return;
      // Codex re-reads a long command's output through an empty write_stdin: it completes the command instead of adding a line.
      if (event.name === "write_stdin" && !event.input?.chars && this.lastCommand && this.calls.has(this.lastCommand)) { rememberAssociation(this.polls, event.id, this.lastCommand); return; }
      const described = describeTool(event.name, event.input);
      const steps = (event.extra || []).map((item) => ({ name: item.name, ...describeTool(item.name, item.input) }));
      const lower = String(event.name || "").toLowerCase();
      const diffs = lower === "apply_patch" ? patchDiffs(event.input?.patch) : claudeDiff(event.name, event.input || {});
      const rawInput = event.source || event.input;
      const serializedInput = typeof rawInput === "string" ? rawInput : JSON.stringify(rawInput ?? {}, null, 2);
      const planSteps = parsePlanSteps(event.name, event.input);
      const task = parseTaskEdit(event.name, event.input);
      const call = {
        id: event.id, name: event.name, ...described,
        ...(described.command ? { command: clip(described.command, INPUT_MAX) } : {}),
        ...(planSteps ? { planSteps } : {}),
        ...(task ? { taskEdit: task } : {}),
        ...(STOP_TOOLS.has(lower) ? { stops: String(event.input?.task_id ?? event.input?.shell_id ?? "") } : {}),
        title: described.title || event.name, steps,
        input: clip(serializedInput, INPUT_MAX),
        diffs: diffs && diffs.length ? diffs : null,
        status: "running", exitCode: null, output: "", at: event.at, endedAt: null,
      };
      if (lower === "apply_patch" && diffs?.length) { call.kind = "edit"; call.title = diffs.map((diff) => BASENAME(diff.path)).join(", "); call.detail = diffs.map((diff) => diff.path).join("\n"); }
      this.calls.delete(event.id);
      this.calls.set(event.id, call);
      if (event.fifo) {
        this.fifo.push(event.id);
        if (this.fifo.length > MAX_CALLS) { this.fifo.shift(); this.skippedFifo++; }
      }
      if (call.kind === "command" && !described.stdin) this.lastCommand = event.id;
      if (this.calls.size > MAX_CALLS) this.calls.delete(this.calls.keys().next().value);
      return;
    }
    if (event.type === "end") {
      const call = this.calls.get(event.id);
      if (call?.status === "background") this.endTask(call, event.status, event.at, event.exitCode);
      return;
    }
    if (event.type === "result") {
      let id = event.id;
      if (event.fifo) {
        if (this.skippedFifo) { this.skippedFifo--; return; }
        id = this.fifo.shift();
      }
      if (this.polls.has(id)) {
        const call = this.calls.get(this.polls.get(id));
        this.polls.delete(id);
        if (call && event.output) call.output = tail(`${call.output}${call.output && !call.output.endsWith("\n") ? "\n" : ""}${event.output}`, OUTPUT_TAIL);
        if (call && /Process exited with code (-?\d+)/.test(event.output)) { call.exitCode = Number(event.output.match(/Process exited with code (-?\d+)/)[1]); call.status = call.exitCode === 0 ? "ok" : "error"; call.endedAt = event.at; }
        return;
      }
      // Codex: the reply to a `wait` ends the script started in the background.
      if (!this.calls.has(id) && this.waits.has(id)) { id = this.cells.get(this.waits.get(id)); if (!id || event.running) return; }
      const call = this.calls.get(id);
      if (!call) return;
      if (event.running && event.cell) rememberAssociation(this.cells, event.cell, id);
      call.output = tail(event.output, OUTPUT_TAIL);
      call.exitCode = call.kind === "command" ? event.exitCode ?? null : null;
      call.status = event.background ? "background" : event.running ? "running" : event.interrupted ? "interrupted" : event.isError ? "error" : "ok";
      call.endedAt = event.running ? null : event.at;
      call.hasAnswered = true;
      if (event.task) call.task = event.task;
      // Stopping a task by its number is not always followed by a notification.
      if (call.stops && call.status === "ok") {
        const stopped = this.list().find((item) => item.task === call.stops && item.status === "background");
        if (stopped) this.endTask(stopped, "interrupted", event.at);
      }
    }
  }

  endTask(call, status, at, exitCode = null) { Object.assign(call, { status, exitCode, endedAt: at }); }

  list() { return [...this.calls.values()]; }
}

export function summarizeCall(call) {
  const lastLine = String(call.output || "").split("\n").map((line) => line.trim()).filter(Boolean).pop() || "";
  const startedAt = startedAfterWait(call);
  return {
    id: call.id, kind: call.kind, name: call.name, title: redactSecrets(clip(call.title, 240)), detail: redactSecrets(clip(call.detail, 400)),
    status: call.status, exitCode: call.exitCode, at: call.at, endedAt: call.endedAt, ...(startedAt ? { startedAt } : {}),
    preview: redactSecrets(clip(lastLine, PREVIEW_MAX)), hasDiff: !!call.diffs?.length,
    ...(call.line ? { line: call.line } : {}), ...(call.isQuiet ? { isQuiet: true } : {}),
    // Ended or not: a turn does not last as long as what it left running.
    ...(call.task ? { wasBackground: true } : {}),
    ...(call.steps?.length ? { steps: call.steps.slice(0, 8).map((step) => ({ kind: step.kind, title: redactSecrets(clip(step.title, 200)) })) } : {}),
    ...(call.diffs?.length ? { changes: call.diffs.map((diff) => ({ path: diff.path, added: diff.lines.filter((line) => line.startsWith("+")).length, removed: diff.lines.filter((line) => line.startsWith("-")).length })) } : {}),
  };
}

export function callDetail(call) {
  if (!call) return null;
  const input = typeof call.input === "string" ? call.input : JSON.stringify(call.input ?? {}, null, 2);
  return {
    ...summarizeCall(call),
    command: call.command ? redactSecrets(clip(call.command, INPUT_MAX)) : undefined,
    input: redactSecrets(clip(input, INPUT_MAX)),
    output: redactSecrets(call.output || ""),
    diffs: (call.diffs || []).map((diff) => ({ ...diff, lines: diff.lines.map(redactSecrets) })),
  };
}

const logs = new Map();

function freshLog(file, now = Date.now()) {
  const entry = logs.get(file);
  if (!entry) return null;
  if (now - entry.at > LOG_TTL_MS) { logs.delete(file); return null; }
  return entry;
}

/** The calls of an agent, or none when its transcript cannot be read. */
export async function sessionToolCalls(metadata, transcriptFile) {
  const file = metadata ? await transcriptFile(metadata).catch(() => null) : null;
  const log = file ? await readToolLog(file, metadata.assistant === "claude-design" ? "claude" : metadata.assistant).catch(() => null) : null;
  return log?.list() || [];
}

function rememberLog(file, value) {
  const now = Date.now();
  for (const [key, entry] of logs) {
    if (now - entry.at <= LOG_TTL_MS) break;
    logs.delete(key);
  }
  logs.delete(file);
  logs.set(file, { ...value, at: now });
  if (logs.size > 160) logs.delete(logs.keys().next().value);
}

// Incremental read: only the end added since the last reading is parsed.
// Concurrent readers of one transcript share a single read: two parses of the same bytes would append each call twice.
const pendingLogs = new Map();

export async function readToolLog(file, assistant) {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return null;
  const hit = freshLog(file);
  if (hit && hit.ino === stat.ino && hit.offset === stat.size) { rememberLog(file, hit); return hit.log; }
  const pending = pendingLogs.get(file);
  if (pending) return pending;
  const promise = readToolLogFrom(file, assistant, stat).finally(() => pendingLogs.delete(file));
  pendingLogs.set(file, promise);
  return promise;
}

async function lastNewlineOffset(handle, minOffset, size) {
  let cursor = size;
  const buffer = Buffer.allocUnsafe(Math.min(TAIL_SCAN_BYTES, Math.max(1, size - minOffset)));
  while (cursor > minOffset) {
    const length = Math.min(buffer.length, cursor - minOffset);
    const position = cursor - length;
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (!bytesRead) break;
    const nl = buffer.subarray(0, bytesRead).lastIndexOf(10);
    if (nl >= 0) return position + nl + 1;
    cursor = position;
  }
  return -1;
}

async function firstNewlineOffset(handle, start, end) {
  let cursor = start;
  const buffer = Buffer.allocUnsafe(Math.min(TAIL_SCAN_BYTES, Math.max(1, end - start)));
  while (cursor < end) {
    const length = Math.min(buffer.length, end - cursor);
    const { bytesRead } = await handle.read(buffer, 0, length, cursor);
    if (!bytesRead) break;
    const nl = buffer.subarray(0, bytesRead).indexOf(10);
    if (nl >= 0) return cursor + nl + 1;
    cursor += bytesRead;
  }
  return end;
}

async function readToolLogFrom(file, assistant, stat) {
  let cached = freshLog(file);
  if (cached && (cached.ino !== stat.ino || stat.size < cached.offset || stat.size - cached.offset > 64 * 1024 * 1024)) cached = null;
  if (cached && cached.offset === stat.size) { rememberLog(file, cached); return cached.log; }
  const start = cached ? cached.offset : Math.max(0, stat.size - FIRST_READ_BYTES);
  const log = cached?.log || new ToolLog();
  const handle = await fs.open(file, "r");
  let from = start;
  let end = -1;
  try {
    end = await lastNewlineOffset(handle, start, stat.size);
    if (end < 0) { rememberLog(file, { ino: stat.ino, offset: start, log }); return log; }
    // When starting mid-file, skip the first partial line.
    if (!cached && start > 0) from = await firstNewlineOffset(handle, start, end);
  } finally { await handle.close(); }
  if (from < end) {
    await readBoundedLines(createReadStream(file, { start: from, end: end - 1 }), (line) => {
      for (const event of parseToolLine(line, assistant)) log.add(event);
    }, MAX_LINE_BYTES);
  }
  rememberLog(file, { ino: stat.ino, offset: end, log });
  return log;
}

export function clearToolLogs() { logs.clear(); }

// Only the calls of the displayed message window go to the client.
export function toolsForWindow(calls, messages, max = 400) {
  const first = (messages || []).map((message) => (typeof message.at === "number" ? message.at : Date.parse(message.at || ""))).find((value) => Number.isFinite(value) && value > 0);
  const shown = first ? calls.filter((call) => !call.at || call.at >= first - 1000) : calls;
  return shown.slice(-max).map(summarizeCall);
}

// Parse Antigravity update_steps, Claude TodoWrite, or Codex update_plan into a normalized checklist.
export function parsePlanSteps(name, input) {
  const lower = String(name || "").toLowerCase();
  let raw = null;
  if (lower === "update_steps") raw = input?.steps;
  else if (lower === "todowrite") raw = input?.todos;
  else if (lower === "update_plan") raw = input?.plan;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  if (!Array.isArray(raw) || !raw.length) return null;
  const steps = raw.map((item) => {
    const title = oneLine(item?.title || item?.content || item?.step || "");
    if (!title) return null;
    const rawStatus = String(item?.status || "pending").toLowerCase();
    const status = rawStatus === "completed" || rawStatus === "done" ? "done"
      : rawStatus === "in_progress" || rawStatus === "in-progress" || rawStatus === "active" ? "in_progress"
      : rawStatus === "failed" || rawStatus === "error" ? "failed"
      : rawStatus === "skipped" || rawStatus === "cancelled" ? "skipped"
      : "pending";
    return { title, status };
  }).filter(Boolean);
  return steps.length ? steps : null;
}

const STEP_STATUS = { completed: "done", in_progress: "in_progress", pending: "pending" };

// Claude Code's TaskCreate/TaskUpdate change one task per call, unlike the checklist tools that resend the whole plan.
export function parseTaskEdit(name, input) {
  const lower = String(name || "").toLowerCase();
  if (lower === "taskcreate") {
    const title = oneLine(input?.subject || "");
    return title ? { op: "create", title } : null;
  }
  if (lower !== "taskupdate" || input?.taskId == null) return null;
  const status = String(input.status || "");
  return {
    op: status === "deleted" ? "delete" : "update", id: String(input.taskId),
    ...(STEP_STATUS[status] ? { status: STEP_STATUS[status] } : {}),
    ...(input.subject ? { title: oneLine(input.subject) } : {}),
  };
}

// The checklist after each call that changes it: whole plans as sent, task edits replayed in order.
function* planSnapshots(calls) {
  const tasks = new Map();
  let created = 0;
  for (const call of calls) {
    if (call?.planSteps?.length) { yield { steps: call.planSteps, at: call.at }; continue; }
    const edit = call?.taskEdit;
    if (!edit) continue;
    if (edit.op === "create") {
      created += 1;
      // Claude Code numbers tasks itself and says so in the result ("Task #3 created"); the count is the fallback.
      const id = String(call.output || "").match(/#(\d+)/)?.[1] || String(created);
      tasks.set(id, { title: edit.title, status: "pending" });
    } else if (edit.op === "delete") tasks.delete(edit.id);
    else if (tasks.has(edit.id)) tasks.set(edit.id, { ...tasks.get(edit.id), ...(edit.status ? { status: edit.status } : {}), ...(edit.title ? { title: edit.title } : {}) });
    if (tasks.size) yield { steps: [...tasks.values()], at: call.at };
  }
}

// Return the latest active plan checklist for the current turn (or null if none).
export function latestPlanSteps(calls, messages = [], { working = false } = {}) {
  if (!Array.isArray(calls) || !calls.length) return null;
  let lastUserAt = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.direction === "in") {
      const ts = typeof messages[i].at === "number" ? messages[i].at : Date.parse(messages[i].at || "");
      if (Number.isFinite(ts) && ts > 0) { lastUserAt = ts; break; }
    }
  }
  let latest = null;
  for (const snapshot of planSnapshots(calls)) latest = snapshot;
  if (!latest) return null;
  const done = latest.steps.filter((step) => step.status === "done").length;
  // Ignore stale checklists from earlier turns unless the agent is still actively working on an incomplete plan.
  if (lastUserAt && latest.at && latest.at < lastUserAt - 5_000 && !(working && done < latest.steps.length)) return null;
  return { steps: latest.steps, done, total: latest.steps.length, at: latest.at || null };
}

// Parse a live terminal step checklist (e.g. Antigravity `1/4 steps ... └ ✓ ... ● ... ○ ...`) as a real-time fallback.
export function parsePanePlanSteps(screen) {
  if (!screen) return null;
  const lines = String(screen)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .split("\n");
  // Scan from the bottom for the most recent `N/M steps` header.
  let headerIndex = -1;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 60); i -= 1) {
    if (/\b\d+\s*\/\s*\d+\s+steps?\b/i.test(lines[i])) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex < 0) return null;
  const steps = [];
  for (let i = headerIndex + 1; i < Math.min(lines.length, headerIndex + 24); i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) break;
    if (/^[>❯›]\s*/.test(trimmed) || /^esc to cancel/i.test(trimmed)) break;
    const match = trimmed.match(/^(?:[└├│]\s*)?(✓|✔|☑|\[x\]|●|◉|▸|▶|⟳|○|◯|☐|\[\s\]|✕|✗|✘|–)\s+(.+)$/i);
    if (!match) {
      if (steps.length) break;
      continue;
    }
    const glyph = match[1].toLowerCase();
    const title = oneLine(match[2]);
    if (!title) continue;
    const status = ["✓", "✔", "☑", "[x]"].includes(glyph) ? "done"
      : ["●", "◉", "▸", "▶", "⟳"].includes(glyph) ? "in_progress"
      : ["✕", "✗", "✘"].includes(glyph) ? "failed"
      : glyph === "–" ? "skipped"
      : "pending";
    steps.push({ title, status });
  }
  if (!steps.length) return null;
  const done = steps.filter((step) => step.status === "done").length;
  return { steps, done, total: steps.length, at: null };
}
