// SPDX-License-Identifier: AGPL-3.0-only
// Journal d'activité d'un agent : appels d'outils lus dans son transcript (Claude, Codex, Antigravity).
// La liste envoyée à chaque relevé reste légère ; le détail (entrée complète, sortie, diff) se charge au dépliage.
import fs from "node:fs/promises";

const OUTPUT_TAIL = 12_000;
const INPUT_MAX = 6_000;
const PREVIEW_MAX = 160;
const MAX_CALLS = 800;
const FIRST_READ_BYTES = 8 * 1024 * 1024;
const MAX_LINE_BYTES = 4 * 1024 * 1024;

// Jetons reconnaissables masqués avant d'atteindre l'interface.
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
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, "[secret masqué]");
  return out.replace(SECRET_ASSIGNMENT, (match, head, quote) => `${head}${quote}[secret masqué]${quote}`);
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

// Diff ligne à ligne (plus longue sous-suite commune), borné pour rester instantané.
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

// Patch Codex (*** Begin Patch) : un diff par fichier.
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

// Nature d'un appel : décide de l'icône et du résumé du groupe.
export function describeTool(name, input = {}) {
  const raw = String(name || "");
  const lower = raw.toLowerCase();
  const value = (...keys) => keys.map((key) => input?.[key]).find((item) => item !== undefined && item !== null && item !== "");
  if (["bash", "shell", "exec_command", "run_command", "local_shell", "container.exec"].includes(lower)) {
    const command = Array.isArray(input?.command) ? input.command.join(" ") : value("command", "cmd", "CommandLine");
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
  if (lower === "todowrite") return { kind: "todo", title: `${(input?.todos || []).length}`, detail: "" };
  if (lower === "write_stdin") return { kind: "command", title: oneLine(input?.chars ? `⌨ ${input.chars}` : "") , detail: "", stdin: true };
  if (lower.startsWith("mcp__claude-in-chrome__") || lower.startsWith("browser_")) return { kind: "browser", title: raw.replace(/^mcp__claude-in-chrome__/, ""), detail: oneLine(value("url", "action", "query") || "") };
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

// Les chaînes d'un appel `exec` de Codex sont du JavaScript : on lit leurs littéraux sans jamais l'exécuter.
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

// Un script Codex peut enchaîner plusieurs outils : chacun devient une ligne du journal.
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

// Une ligne de transcript → événements { type: "call" | "result", … }.
export function parseToolLine(line, assistant) {
  if (!line) return [];
  if (assistant === "codex" ? !/_call|function_call/.test(line) : assistant === "antigravity" ? !/tool_calls|"GENERIC"|"ERROR_MESSAGE"/.test(line) : !/tool_use|tool_result/.test(line)) return [];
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
  // Les copies de requêtes (api-request-blob…) reprennent des appels déjà lus, sans date.
  if (!["user", "assistant"].includes(entry.type) || entry.isSidechain || !Array.isArray(entry.message?.content)) return [];
  const events = [];
  for (const block of entry.message.content) {
    if (block?.type === "tool_use") events.push({ type: "call", id: block.id, name: block.name, input: block.input || {}, at });
    else if (block?.type === "tool_result") {
      const output = contentText(block.content);
      const exitCode = exitCodeOf(output);
      events.push({ type: "result", id: block.tool_use_id, output: output.replace(/^Exit code -?\d+\n?/, ""), isError: block.is_error === true, exitCode: exitCode ?? (block.is_error ? null : 0), interrupted: entry.toolUseResult?.interrupted === true, at });
    }
  }
  return events;
}

// Accumule les événements d'un transcript en appels complets, dans l'ordre d'arrivée.
export class ToolLog {
  constructor() { this.calls = new Map(); this.fifo = []; this.cells = new Map(); this.waits = new Map(); this.polls = new Map(); this.lastCommand = null; }

  add(event) {
    if (event.type === "wait") { this.waits.set(event.id, event.cell); return; }
    if (event.type === "call") {
      if (this.calls.has(event.id)) return;
      // Codex relit la sortie d'une commande longue par write_stdin vide : elle complète la commande au lieu d'ajouter une ligne.
      if (event.name === "write_stdin" && !event.input?.chars && this.lastCommand && this.calls.has(this.lastCommand)) { this.polls.set(event.id, this.lastCommand); return; }
      const described = describeTool(event.name, event.input);
      const steps = (event.extra || []).map((item) => ({ name: item.name, ...describeTool(item.name, item.input) }));
      const lower = String(event.name || "").toLowerCase();
      const diffs = lower === "apply_patch" ? patchDiffs(event.input?.patch) : claudeDiff(event.name, event.input || {});
      const call = { id: event.id, name: event.name, ...described, title: described.title || event.name, steps, input: event.source || event.input, diffs: diffs && diffs.length ? diffs : null, status: "running", exitCode: null, output: "", at: event.at, endedAt: null };
      if (lower === "apply_patch" && diffs?.length) { call.kind = "edit"; call.title = diffs.map((diff) => BASENAME(diff.path)).join(", "); call.detail = diffs.map((diff) => diff.path).join("\n"); }
      this.calls.delete(event.id);
      this.calls.set(event.id, call);
      if (event.fifo) this.fifo.push(event.id);
      if (call.kind === "command" && !described.stdin) this.lastCommand = event.id;
      if (this.calls.size > MAX_CALLS) this.calls.delete(this.calls.keys().next().value);
      return;
    }
    if (event.type === "result") {
      let id = event.id;
      if (event.fifo) id = this.fifo.shift();
      if (this.polls.has(id)) {
        const call = this.calls.get(this.polls.get(id));
        this.polls.delete(id);
        if (call && event.output) call.output = tail(`${call.output}${call.output && !call.output.endsWith("\n") ? "\n" : ""}${event.output}`, OUTPUT_TAIL);
        if (call && /Process exited with code (-?\d+)/.test(event.output)) { call.exitCode = Number(event.output.match(/Process exited with code (-?\d+)/)[1]); call.status = call.exitCode === 0 ? "ok" : "error"; call.endedAt = event.at; }
        return;
      }
      // Codex : la réponse d'un `wait` termine le script parti en arrière-plan.
      if (!this.calls.has(id) && this.waits.has(id)) { id = this.cells.get(this.waits.get(id)); if (!id || event.running) return; }
      const call = this.calls.get(id);
      if (!call) return;
      if (event.running && event.cell) this.cells.set(event.cell, id);
      call.output = tail(event.output, OUTPUT_TAIL);
      call.exitCode = call.kind === "command" ? event.exitCode ?? null : null;
      call.status = event.background ? "background" : event.running ? "running" : event.interrupted ? "interrupted" : event.isError ? "error" : "ok";
      call.endedAt = event.running ? null : event.at;
    }
  }

  list() { return [...this.calls.values()]; }
}

export function summarizeCall(call) {
  const lastLine = String(call.output || "").split("\n").map((line) => line.trim()).filter(Boolean).pop() || "";
  return {
    id: call.id, kind: call.kind, name: call.name, title: redactSecrets(clip(call.title, 240)), detail: redactSecrets(clip(call.detail, 400)),
    status: call.status, exitCode: call.exitCode, at: call.at, endedAt: call.endedAt,
    preview: redactSecrets(clip(lastLine, PREVIEW_MAX)), hasDiff: !!call.diffs?.length,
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

// Lecture incrémentale : seule la fin ajoutée depuis le dernier relevé est analysée.
export async function readToolLog(file, assistant) {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return null;
  let cached = logs.get(file);
  if (cached && (cached.ino !== stat.ino || stat.size < cached.offset || stat.size - cached.offset > 64 * 1024 * 1024)) cached = null;
  if (cached && cached.offset === stat.size) return cached.log;
  const start = cached ? cached.offset : Math.max(0, stat.size - FIRST_READ_BYTES);
  const handle = await fs.open(file, "r");
  try {
    const length = stat.size - start;
    const block = Buffer.alloc(length);
    await handle.read(block, 0, length, start);
    const end = block.lastIndexOf(10);
    const log = cached?.log || new ToolLog();
    if (end < 0) { logs.set(file, { ino: stat.ino, offset: start, log }); return log; }
    let from = 0;
    // Première lecture au milieu du fichier : la ligne coupée est ignorée.
    if (!cached && start > 0) from = block.indexOf(10) + 1;
    while (from <= end) {
      const next = block.indexOf(10, from);
      const stop = next < 0 || next > end ? end : next;
      if (stop - from > 0 && stop - from < MAX_LINE_BYTES) for (const event of parseToolLine(block.subarray(from, stop).toString("utf8"), assistant)) log.add(event);
      from = stop + 1;
    }
    logs.set(file, { ino: stat.ino, offset: start + end + 1, log });
    if (logs.size > 60) logs.delete(logs.keys().next().value);
    return log;
  } finally { await handle.close(); }
}

export function clearToolLogs() { logs.clear(); }

// Seuls les appels de la fenêtre de messages affichée partent au client.
export function toolsForWindow(calls, messages, max = 400) {
  const first = (messages || []).map((message) => (typeof message.at === "number" ? message.at : Date.parse(message.at || ""))).find((value) => Number.isFinite(value) && value > 0);
  const shown = first ? calls.filter((call) => !call.at || call.at >= first - 1000) : calls;
  return shown.slice(-max).map(summarizeCall);
}
