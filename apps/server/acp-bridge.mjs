#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// ACP bridge: launches an ACP agent (stdio) and shows it like a CLI in Noyau's tmux terminal.
// Usage: acp-bridge.mjs --state <file> [--yolo] [--resume] [--model <id>] [--prompt <text>] -- <command> [arguments…]
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { ACP_PROTOCOL_VERSION, AcpConnection, autoPermissionOption, extractAcpElicitationChoices, isAcpLostSessionError, mergeAcpUsage } from "./acp-client.js";
import { isMainScript } from "../../scripts/main-script.mjs";

const DIM = "\x1b[2m", BOLD = "\x1b[1m", RED = "\x1b[31m", GREEN = "\x1b[32m", CYAN = "\x1b[36m", RESET = "\x1b[0m";
const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const READ_LIMIT = 2 * 1024 * 1024;

export function parseBridgeArgs(argv) {
  const options = { state: null, yolo: false, acceptEdits: false, resume: false, model: null, prompt: "", command: null, args: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") { [options.command, ...options.args] = argv.slice(index + 1); break; }
    if (arg === "--yolo") options.yolo = true;
    else if (arg === "--accept-edits") options.acceptEdits = true;
    else if (arg === "--resume") options.resume = true;
    else if (arg === "--state") options.state = argv[++index];
    else if (arg === "--model") options.model = argv[++index];
    else if (arg === "--prompt") options.prompt = argv[++index] || "";
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!options.command) throw new Error("Missing ACP agent command after --.");
  return options;
}

// In the agent's folder, or anywhere in all-permissions mode.
export function allowedPath(file, cwd, yolo) {
  if (typeof file !== "string" || !path.isAbsolute(file)) throw Object.assign(new Error("Absolute path required."), { code: -32602 });
  const resolved = path.resolve(file);
  const root = path.resolve(cwd);
  if (!yolo && resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw Object.assign(new Error(`Access denied outside agent folder: ${resolved}`), { code: -32001 });
  return resolved;
}

export function sliceLines(text, line, limit) {
  if (!line && !limit) return text;
  const lines = text.split("\n");
  const start = Math.max(0, (Number(line) || 1) - 1);
  return lines.slice(start, limit ? start + Number(limit) : undefined).join("\n");
}

function contentText(content) {
  if (!content) return "";
  if (Array.isArray(content)) return content.map(contentText).join("");
  if (content.type === "text") return content.text || "";
  if (content.type === "content") return contentText(content.content);
  if (content.type === "resource_link") return `[${content.name || content.uri}]`;
  return "";
}

class Screen {
  constructor(out) { this.out = out; this.midLine = false; this.kind = null; this.status = ""; this.frame = 0; }
  clearStatus() { if (this.status) { this.out.write("\r\x1b[2K"); this.status = ""; } }
  write(text, kind = "message") {
    if (!text) return;
    this.clearStatus();
    if (this.kind && this.kind !== kind && this.midLine) { this.out.write("\n"); this.midLine = false; }
    if (this.kind !== kind && kind === "thought" && !this.midLine) this.out.write(`${DIM}✻ `);
    this.kind = kind;
    this.out.write(kind === "thought" ? `${DIM}${text}${RESET}` : text);
    this.midLine = !text.endsWith("\n");
  }
  line(text) {
    this.clearStatus();
    if (this.midLine) this.out.write("\n");
    this.out.write(`${text}\n`);
    this.midLine = false;
    this.kind = null;
  }
  drawStatus(text) {
    if (this.midLine || this.paused) return;
    this.frame = (this.frame + 1) % SPINNER.length;
    this.status = `${SPINNER[this.frame]} ${text} (ctrl-c to interrupt)`;
    this.out.write(`\r\x1b[2K${DIM}${this.status}${RESET}`);
  }
  endTurn() { this.clearStatus(); if (this.midLine) this.out.write("\n"); this.midLine = false; this.kind = null; }
}

// Raw-mode keyboard reading: input with bracketed paste, arrow-key menu, ctrl-c.
export function* keys(data) {
  let index = 0;
  while (index < data.length) {
    const char = data[index];
    if (char === "\x1b") {
      if (data.startsWith("\x1b[200~", index)) { yield { name: "paste-start" }; index += 6; continue; }
      if (data.startsWith("\x1b[201~", index)) { yield { name: "paste-end" }; index += 6; continue; }
      const next = data[index + 1];
      if (next === "[" || next === "O") {
        let end = index + 2;
        while (end < data.length && !/[@-~]/.test(data[end])) end += 1;
        const final = data[end];
        yield { name: final === "A" ? "up" : final === "B" ? "down" : "other" };
        index = end + 1;
        continue;
      }
      yield { name: "escape" }; index += 1; continue;
    }
    if (char === "\r" || char === "\n") yield { name: "enter", char };
    else if (char === "\x03") yield { name: "ctrl-c" };
    else if (char === "\x04") yield { name: "ctrl-d" };
    else if (char === "\x7f" || char === "\b") yield { name: "backspace" };
    else if (char >= " " || char === "\t") yield { name: "char", char };
    index += 1;
  }
}

class Bridge {
  constructor(options, { stdin = process.stdin, stdout = process.stdout, cwd = process.cwd() } = {}) {
    this.options = options;
    this.stdin = stdin;
    this.out = stdout;
    this.cwd = cwd;
    this.screen = new Screen(stdout);
    this.state = {};
    this.mode = "starting";
    this.input = "";
    this.pasting = false;
    this.queue = [];
    this.menu = null;
    this.lastInterrupt = 0;
  }

  async loadState() {
    if (!this.options.state) return;
    this.state = await fs.readFile(this.options.state, "utf8").then(JSON.parse, () => ({}));
  }

  // Queued writes: usage_update and the end of the turn arrive together. A write failure never stops the agent.
  saveState(patch = {}) {
    this.state = { ...this.state, ...patch };
    if (!this.options.state) return Promise.resolve();
    this.saving = (this.saving || Promise.resolve()).then(async () => {
      // Isolated agent user: Noyau reads this file through an ACL, which group bits cap; the data folder stays closed to others.
      const shared = process.env.NOYAU_AGENT_ISOLATED === "1";
      await fs.mkdir(path.dirname(this.options.state), { recursive: true, mode: shared ? 0o750 : 0o700 });
      const temp = `${this.options.state}.${process.pid}.tmp`;
      await fs.writeFile(temp, JSON.stringify(this.state), { mode: shared ? 0o640 : 0o600 });
      await fs.rename(temp, this.options.state);
    }).catch((error) => this.screen.line(`${DIM}  (state not saved: ${error.message})${RESET}`));
    return this.saving;
  }

  handlers() {
    return {
      "session/request_permission": (params) => this.permission(params),
      "session/request_elicitation": (params) => this.elicitation(params),
      "fs/read_text_file": async ({ path: file, line, limit }) => {
        const resolved = allowedPath(file, this.cwd, this.options.yolo);
        const stat = await fs.stat(resolved);
        if (stat.size > READ_LIMIT && !line && !limit) throw Object.assign(new Error("File too large: specify line and limit."), { code: -32602 });
        return { content: sliceLines(await fs.readFile(resolved, "utf8"), line, limit) };
      },
      "fs/write_text_file": async ({ path: file, content }) => {
        const resolved = allowedPath(file, this.cwd, this.options.yolo);
        await fs.mkdir(path.dirname(resolved), { recursive: true });
        await fs.writeFile(resolved, String(content ?? ""));
        this.screen.line(`${DIM}  ⎿ wrote ${path.relative(this.cwd, resolved) || resolved}${RESET}`);
        return null;
      },
    };
  }

  async permission({ toolCall = {}, options = [] }) {
    const title = toolCall.title || toolCall.kind || "action";
    const isEdit = ["edit", "write", "patch", "delete"].includes(String(toolCall.kind || "").toLowerCase());
    if (this.options.yolo || (this.options.acceptEdits && isEdit)) {
      const choice = autoPermissionOption(options);
      if (choice) { this.screen.line(`${DIM}  ⎿ allowed: ${title}${RESET}`); return { outcome: { outcome: "selected", optionId: choice.optionId } }; }
    }
    if (!options.length) return { outcome: { outcome: "cancelled" } };
    return new Promise((resolve) => {
      this.screen.endTurn();
      this.screen.paused = true;
      this.menu = { title, options, selected: 0, drawn: 0, resolve };
      this.drawMenu();
    });
  }

  async elicitation(params = {}) {
    const questions = extractAcpElicitationChoices(params);
    if (!questions?.length) return { action: "cancel" };
    const answers = {};
    for (const q of questions) {
      const choice = await new Promise((resolve) => {
        this.screen.endTurn();
        this.screen.paused = true;
        this.menu = {
          title: q.title,
          options: q.options.map((opt) => ({ optionId: opt.value, name: opt.description ? `${opt.label} — ${opt.description}` : opt.label })),
          selected: 0,
          drawn: 0,
          resolve,
        };
        this.drawMenu();
      });
      if (choice?.outcome?.outcome !== "selected") return { action: "cancel" };
      answers[q.id] = choice.outcome.optionId;
    }
    return { action: "accept", content: answers };
  }

  drawMenu() {
    const menu = this.menu;
    if (menu.drawn) this.out.write(`\x1b[${menu.drawn}A\r\x1b[J`);
    const lines = [`${BOLD}Permission requested${RESET}: ${menu.title}`, ...menu.options.map((option, index) => `${index === menu.selected ? "❯" : " "} ${index + 1}. ${option.name || option.optionId}`), `${DIM}enter to select · esc to cancel${RESET}`];
    this.out.write(`${lines.join("\n")}\n`);
    menu.drawn = lines.length;
  }

  closeMenu(outcome) {
    const menu = this.menu;
    this.menu = null;
    this.screen.paused = false;
    this.out.write(`\x1b[${menu.drawn}A\r\x1b[J`);
    const picked = outcome.optionId ? menu.options.find((option) => option.optionId === outcome.optionId) : null;
    this.screen.line(`${DIM}  ⎿ ${picked ? picked.name || picked.optionId : "cancelled"}: ${menu.title}${RESET}`);
    menu.resolve({ outcome });
  }

  onKey(key) {
    if (this.menu) {
      const menu = this.menu;
      if (key.name === "up") { menu.selected = Math.max(0, menu.selected - 1); this.drawMenu(); }
      else if (key.name === "down") { menu.selected = Math.min(menu.options.length - 1, menu.selected + 1); this.drawMenu(); }
      else if (key.name === "char" && /[1-9]/.test(key.char) && Number(key.char) <= menu.options.length) { menu.selected = Number(key.char) - 1; this.closeMenu({ outcome: "selected", optionId: menu.options[menu.selected].optionId }); }
      else if (key.name === "enter") this.closeMenu({ outcome: "selected", optionId: menu.options[menu.selected].optionId });
      else if (key.name === "escape" || key.name === "ctrl-c") this.closeMenu({ outcome: "cancelled" });
      return;
    }
    if (key.name === "paste-start") { this.pasting = true; return; }
    if (key.name === "paste-end") { this.pasting = false; return; }
    if (key.name === "ctrl-c") return this.interrupt();
    if (key.name === "escape" && this.mode === "busy") return this.interrupt();
    if (key.name === "ctrl-d" && !this.input && this.mode === "idle") return this.exit(0);
    if (key.name === "enter" && this.pasting) { this.input += "\n"; return this.echo(); }
    if (key.name === "enter") {
      const text = this.input.trim();
      this.input = "";
      if (this.mode === "idle") { this.out.write("\n"); if (text) void this.turn(text); else this.prompt(); }
      else if (this.mode === "failed") { this.out.write("\n"); void this.start(); }
      else if (text) { this.queue.push(text); this.screen.line(`${DIM}  (message mis en file : ${this.queue.length})${RESET}`); }
      return;
    }
    if (key.name === "backspace") { this.input = [...this.input].slice(0, -1).join(""); return this.echo(); }
    if (key.name === "char") { this.input += key.char; this.echo(); }
  }

  echo() {
    if (this.mode !== "idle") return;
    const last = this.input.split("\n").pop();
    const lines = this.input.split("\n").length;
    this.out.write(`\r\x1b[2K❯ ${lines > 1 ? `${DIM}[+${lines - 1} lignes]${RESET} ` : ""}${last}`);
  }

  prompt() {
    this.mode = "idle";
    const next = this.queue.shift();
    if (next) { this.out.write(`❯ ${next}\n`); void this.turn(next); return; }
    this.out.write(`\r\x1b[2K❯ ${this.input}`);
  }

  interrupt() {
    if (this.mode === "busy" && this.sessionId) {
      this.connection?.notify("session/cancel", { sessionId: this.sessionId });
      this.screen.line(`${DIM}  ⎿ interrupt requested${RESET}`);
      return;
    }
    if (this.input) { this.input = ""; this.echo(); return; }
    const now = Date.now();
    if (now - this.lastInterrupt < 1500) return this.exit(0);
    this.lastInterrupt = now;
    this.out.write(`\n${DIM}ctrl-c encore une fois pour quitter${RESET}\n`);
    if (this.mode === "idle") this.prompt();
  }

  exit(code) {
    this.child?.kill("SIGTERM");
    try { this.stdin.setRawMode?.(false); } catch { /* terminal closed */ }
    this.out.write("\n");
    process.exit(code);
  }

  footer() {
    const usage = this.state.usage || {};
    const parts = ["acp · ready"];
    if (usage.size) parts.push(`contexte ${Math.max(0, Math.round(100 - (usage.used / usage.size) * 100))} % restant`);
    if (usage.cost) parts.push(`${usage.cost.amount.toFixed(2)} ${usage.cost.currency}`);
    return `${DIM}── ${parts.join(" · ")} ──${RESET}`;
  }

  onUpdate({ sessionId, update = {} }) {
    if (sessionId && this.sessionId && sessionId !== this.sessionId) return;
    const kind = update.sessionUpdate;
    if (kind === "agent_message_chunk") this.screen.write(contentText(update.content), "message");
    else if (kind === "agent_thought_chunk") this.screen.write(contentText(update.content), "thought");
    else if (kind === "user_message_chunk") { if (this.replaying) this.screen.write(contentText(update.content), "user"); }
    else if (kind === "tool_call") this.screen.line(`${CYAN}⏺${RESET} ${update.title || update.kind || "outil"}${update.status && update.status !== "pending" ? ` ${DIM}(${update.status})${RESET}` : ""}`);
    else if (kind === "tool_call_update" && ["completed", "failed"].includes(update.status)) this.screen.line(`${DIM}  ⎿ ${update.title ? `${update.title}: ` : ""}${update.status === "completed" ? "done" : `${RED}failed${RESET}`}${RESET}`);
    else if (kind === "plan") this.screen.line((update.entries || []).map((entry) => `  ${entry.status === "completed" ? "☑" : "☐"} ${entry.content}`).join("\n") || "  (plan vide)");
    else if (kind === "current_mode_update") this.screen.line(`${DIM}  mode : ${update.currentModeId}${RESET}`);
    else if (kind === "usage_update") void this.saveState({ usage: mergeAcpUsage(this.state.usage, { update }) });
  }

  async turn(text) {
    this.mode = "busy";
    const started = Date.now();
    const timer = setInterval(() => this.screen.drawStatus(`Travail… ${Math.round((Date.now() - started) / 1000)} s`), 1000);
    this.screen.drawStatus("Travail…");
    try {
      const result = await this.connection.request("session/prompt", { sessionId: this.sessionId, prompt: [{ type: "text", text }] });
      clearInterval(timer);
      this.screen.endTurn();
      if (result?.usage) await this.saveState({ usage: mergeAcpUsage(this.state.usage, { turn: result.usage }) });
      if (result?.stopReason && result.stopReason !== "end_turn") this.screen.line(`${DIM}  (fin du tour : ${result.stopReason})${RESET}`);
    } catch (error) {
      clearInterval(timer);
      this.screen.endTurn();
      if (isAcpLostSessionError(error) && !this.recoveringSession) {
        this.recoveringSession = true;
        this.screen.line(`${DIM}  ⎿ ACP session lost — restarting agent process and retrying…${RESET}`);
        try {
          this.child?.kill("SIGTERM");
          await this.saveState({ sessionId: null });
          this.options.resume = false;
          this.options.prompt = text;
          await this.start();
          return;
        } finally {
          this.recoveringSession = false;
        }
      }
      this.screen.line(`${RED}Agent error: ${error.message}${RESET}`);
      if (this.connection.closed) return;
    }
    this.out.write(`${this.footer()}\n`);
    this.prompt();
  }

  async openSession(init) {
    const caps = init.agentCapabilities || {};
    const base = { cwd: this.cwd, mcpServers: [] };
    const previous = this.options.resume ? this.state.sessionId : null;
    if (previous && caps.loadSession) {
      this.replaying = true;
      try {
        const loaded = await this.connection.request("session/load", { ...base, sessionId: previous });
        this.screen.endTurn();
        return { sessionId: previous, ...(loaded || {}) };
      } catch (error) { this.screen.line(`${DIM}Unable to resume (${error.message}): starting new conversation.${RESET}`); }
      finally { this.replaying = false; }
    } else if (previous && caps.sessionCapabilities?.resume) {
      try { return { sessionId: previous, ...((await this.connection.request("session/resume", { ...base, sessionId: previous })) || {}) }; }
      catch (error) { this.screen.line(`${DIM}Unable to resume (${error.message}): starting new conversation.${RESET}`); }
    }
    return this.connection.request("session/new", base);
  }

  async start() {
    this.mode = "starting";
    const { command, args } = this.options;
    this.screen.line(`${DIM}Agent ACP · ${[command, ...args].join(" ")} · connexion…${RESET}`);
    const child = spawn(command, args, { cwd: this.cwd, stdio: ["pipe", "pipe", "pipe"], env: process.env });
    this.child = child;
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-4000); });
    const connection = new AcpConnection({ input: child.stdout, output: child.stdin, handlers: this.handlers() });
    this.connection = connection;
    connection.on("update", (params) => this.onUpdate(params));
    child.stdin.on("error", () => {});
    const exited = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
    child.on("error", (error) => connection.close(error));
    void exited.then(({ code, signal }) => {
      connection.close(new Error(`The agent stopped (${signal || `exit code ${code}`}).`));
      if (this.child !== child || this.exiting) return;
      if (this.menu) this.closeMenu({ outcome: "cancelled" });
      this.fail(`The ACP agent stopped (${signal || `exit code ${code}`}).${stderr.trim() ? `\n${stderr.trim().split("\n").slice(-6).join("\n")}` : ""}`);
    });
    try {
      const init = await connection.request("initialize", { protocolVersion: ACP_PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false }, clientInfo: { name: "noyau", title: "Noyau", version: "1" } });
      let session;
      try {
        session = await this.openSession(init);
      } catch (error) {
        if (error.code === -32000 && init.authMethods?.length) {
          const methods = init.authMethods.map((method) => `  · ${method.name || method.id}${method.description ? ` : ${method.description}` : ""}`).join("\n");
          throw new Error(`Sign-in required. Sign in to the agent in a terminal, then press Enter:\n${methods}`);
        }
        throw error;
      }
      this.sessionId = session.sessionId;
      const agent = init.agentInfo ? `${init.agentInfo.title || init.agentInfo.name} ${init.agentInfo.version || ""}`.trim() : command;
      await this.saveState({ sessionId: session.sessionId, agent, command: path.basename(command), protocolVersion: init.protocolVersion, startedAt: new Date().toISOString() });
      if (this.options.model) {
        const known = session.models?.availableModels?.some((model) => model.modelId === this.options.model);
        if (known) await connection.request("session/set_model", { sessionId: session.sessionId, modelId: this.options.model }).catch(() => {});
        else this.screen.line(`${DIM}Model "${this.options.model}" not offered by the agent: using default model.${RESET}`);
      }
      this.screen.line(`${GREEN}●${RESET} ${BOLD}${agent}${RESET} ${DIM}· session ${String(session.sessionId).slice(0, 8)}${this.options.yolo ? " · toutes permissions" : ""}${RESET}`);
      this.out.write(`${this.footer()}\n`);
      const first = this.options.prompt;
      this.options.prompt = "";
      if (first) { this.out.write(`❯ ${first.split("\n")[0]}${first.includes("\n") ? " …" : ""}\n`); void this.turn(first); }
      else this.prompt();
    } catch (error) {
      this.fail(error.message);
    }
  }

  fail(message) {
    this.mode = "failed";
    this.sessionId = null;
    this.screen.endTurn();
    this.screen.line(`${RED}${message}${RESET}`);
    this.screen.line(`${DIM}Press Enter to restart the agent, ctrl-c twice to quit.${RESET}`);
    this.options.resume = true;
  }

  async run() {
    await this.loadState();
    if (this.stdin.isTTY) this.stdin.setRawMode(true);
    this.stdin.setEncoding("utf8");
    this.stdin.on("data", (data) => { for (const key of keys(data)) this.onKey(key); });
    this.stdin.resume();
    process.on("SIGTERM", () => { this.exiting = true; this.exit(0); });
    process.on("unhandledRejection", (error) => this.screen.line(`${RED}ACP bridge error: ${error?.message || error}${RESET}`));
    process.on("SIGHUP", () => { this.exiting = true; this.exit(0); });
    await this.start();
  }
}

if (isMainScript(import.meta.url)) {
  let options;
  try { options = parseBridgeArgs(process.argv.slice(2)); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exit(2); }
  void new Bridge(options).run();
}

export { Bridge };
