// SPDX-License-Identifier: AGPL-3.0-only
// `noyau thread …`: start, message, and wait for threads (agents) from a terminal or script.
// On the Noyau host, the master token is read from the data directory. Elsewhere, use NOYAU_URL and NOYAU_TOKEN (an API token).
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";

export const THREAD_HELP = `Usage: noyau thread <command> [options]

  start [directory|project] "prompt"  Start a thread (agent). Use "-" to read the prompt from stdin.
  send <thread> "message"             Message an existing thread by name, alias, or ID. Use "-" to read from stdin.
  show <thread>                       Show recent messages and status.
  wait <thread> [--after n]           Wait for the current turn to finish.
  list [--project p]                  List threads for the current profile.
  stop <thread>                       Stop a thread.

Options:
  --wait              Wait for a reply (start, send). Exit codes: 0 finished, 1 failed, stopped, or timed out, 2 waiting for your reply
  --json              Output one JSON value for scripts
  --timeout <s>       Maximum wait with --wait (default: 1800)
  --name <name>       Thread name (start)
  --assistant <id>    claude (default), codex, antigravity… (alias: --provider)
  --model <id>        Model
  --worktree          Separate Git worktree on a dedicated branch (start)
  --supervised        Ask permission before acting (start)
  --limit <n>         Number of messages shown by show (default: 15)

Remote access: NOYAU_URL=https://host:4242 NOYAU_TOKEN=nyk_… (create the token in Settings › API and MCP Access).
`;

const VALUE_FLAGS = new Set(["timeout", "name", "assistant", "provider", "model", "project", "after", "limit", "port", "data"]);
const BOOL_FLAGS = new Set(["wait", "json", "worktree", "supervised", "help"]);

export function parseThreadArgs(argv) {
  const options = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match || arg === "-") { options._.push(arg); continue; }
    const [, key, inline] = match;
    if (BOOL_FLAGS.has(key)) options[key] = true;
    else if (VALUE_FLAGS.has(key)) options[key === "provider" ? "assistant" : key] = inline ?? argv[(index += 1)];
    else throw new Error(`Unknown option: --${key}`);
  }
  return options;
}

// An explicit path or a project name: an existing path takes precedence.
export function targetOf(value, { cwd = process.cwd(), exists = fs.existsSync } = {}) {
  if (!value) return {};
  const looksLikePath = value === "." || value === ".." || /^(?:\.{1,2}[\\/]|[\\/]|~[\\/]|[A-Za-z]:[\\/])/.test(value);
  const resolved = path.resolve(cwd, value.replace(/^~(?=[\\/])/, os.homedir()));
  if (looksLikePath || exists(resolved)) return { cwd: resolved };
  return { project: value };
}

function readStdin(stdin) {
  return new Promise((resolve, reject) => {
    let text = "";
    stdin.setEncoding("utf8");
    stdin.on("data", (chunk) => { text += chunk; });
    stdin.on("end", () => resolve(text));
    stdin.on("error", reject);
  });
}

export function defaultConnection({ env = process.env, port = null, dataDir = null, appDir } = {}) {
  if (env.NOYAU_URL || env.NOYAU_TOKEN) {
    if (!env.NOYAU_URL || !env.NOYAU_TOKEN) throw new Error("Set NOYAU_URL and NOYAU_TOKEN together.");
    return { base: env.NOYAU_URL.replace(/\/+$/, ""), token: env.NOYAU_TOKEN, local: false };
  }
  const dir = path.resolve(dataDir || env.NOYAU_DATA_DIR || path.join(appDir, ".data"));
  let token;
  try { token = fs.readFileSync(path.join(dir, "access-token"), "utf8").trim(); } catch {
    throw new Error(`Token not found in ${dir}. On a different machine, set NOYAU_URL and NOYAU_TOKEN.`);
  }
  return { base: null, port: Number(port || env.PORT || 4242), token, local: true };
}

// Minimal HTTP client: a self-signed certificate is accepted on loopback by default.
export function createClient(connection, { insecure = process.env.NOYAU_INSECURE === "1" } = {}) {
  let base = connection.base;
  const send = (target, method, pathname, body) => new Promise((resolve, reject) => {
    const url = new URL(pathname, target);
    const client = url.protocol === "https:" ? https : http;
    const payload = body === undefined ? null : JSON.stringify(body);
    const request = client.request(url, {
      method,
      rejectUnauthorized: !(connection.local || insecure),
      headers: {
        authorization: `Bearer ${connection.token}`,
        "x-noyau-caller-name": process.env.NOYAU_SESSION_ID ? "Agent CLI" : "CLI",
        ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
      },
      timeout: 330_000,
    }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => {
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text.slice(0, 200) }; }
        if (response.statusCode >= 400) return reject(Object.assign(new Error(data.error || `Noyau: error ${response.statusCode}`), { statusCode: response.statusCode }));
        resolve(data);
      });
    });
    request.on("timeout", () => request.destroy(new Error("Noyau is not responding.")));
    request.on("error", reject);
    if (payload) request.write(payload);
    request.end();
  });
  return async (method, pathname, body) => {
    if (base) return send(base, method, pathname, body);
    // Local: use HTTPS if Noyau has a certificate, otherwise use HTTP.
    for (const scheme of ["https", "http"]) {
      try {
        const result = await send(`${scheme}://127.0.0.1:${connection.port}`, method, pathname, body);
        base = `${scheme}://127.0.0.1:${connection.port}`;
        return result;
      } catch (error) {
        if (error.statusCode || scheme === "http") throw error;
      }
    }
    return undefined;
  };
}

const enc = encodeURIComponent;
export const exitCodeFor = (status) => (status === "done" || status === "idle" ? 0 : status === "waiting" ? 2 : 1);
const STATUS_TEXT = { done: "finished", idle: "nothing new", waiting: "waiting for your reply", limited: "usage limit reached", stopped: "thread stopped", timeout: "timed out" };

async function waitFor(api, thread, { after, timeoutSeconds, now = Date.now }) {
  const deadline = now() + timeoutSeconds * 1000;
  const query = Number.isInteger(after) ? `&after=${after}` : "";
  for (;;) {
    const slice = Math.max(1, Math.min(240, Math.ceil((deadline - now()) / 1000)));
    const result = await api("GET", `/api/threads/${enc(thread)}/wait?timeout=${slice}${query}`);
    if (result.status !== "timeout" || now() >= deadline) return result;
  }
}

export async function threadMain(argv, { api, log = console.log, error = console.error, stdin = process.stdin, cwd = process.cwd(), exists, now = Date.now } = {}) {
  const options = parseThreadArgs(argv);
  const [command, ...rest] = options._;
  if (!command || options.help) { log(THREAD_HELP); return command ? 0 : 1; }
  const timeoutSeconds = Math.max(5, Number(options.timeout) || 1800);
  const text = async (value) => {
    const raw = value === "-" ? await readStdin(stdin) : value;
    if (!raw || !String(raw).trim()) throw new Error("Text is empty.");
    return String(raw);
  };
  const print = (value, human) => (options.json ? log(JSON.stringify(value, null, 2)) : human());
  const finish = async (thread, after, extra = {}) => {
    if (!options.wait) {
      print({ ...extra, thread, after }, () => log(`${thread.name} (${thread.id})${extra.held ? " — message queued for delivery" : ""}`));
      return 0;
    }
    if (!options.json) error(`… ${thread.name} is working (Ctrl+C does not stop the thread)`);
    const result = await waitFor(api, thread.id, { after, timeoutSeconds, now });
    const code = exitCodeFor(result.status);
    print({ ...extra, ...result, thread: { ...thread, ...result.thread }, exitCode: code }, () => {
      if (result.reply) log(result.reply);
      if (result.status !== "done") error(`${thread.name} : ${STATUS_TEXT[result.status] || result.status}`);
    });
    return code;
  };

  switch (command) {
    case "start": {
      if (!rest.length) throw new Error("Prompt required: noyau thread start [directory|project] \"prompt\"");
      const prompt = await text(rest.at(-1));
      const target = rest.length > 1 ? targetOf(rest[0], { cwd, exists }) : {};
      const body = {
        prompt, ...target, ...(options.project ? { project: options.project } : {}),
        name: options.name, assistant: options.assistant, model: options.model, worktree: Boolean(options.worktree),
        ...(options.supervised ? { yolo: false } : {}),
      };
      const created = await api("POST", "/api/threads", body);
      return finish(created.thread, created.after ?? 0);
    }
    case "send": {
      const [thread, message] = rest;
      if (!thread || message === undefined) throw new Error("Usage: noyau thread send <thread> \"message\"");
      const sent = await api("POST", `/api/threads/${enc(thread)}/messages`, { message: await text(message) });
      return finish(sent.thread, sent.after, { held: sent.held });
    }
    case "wait": {
      if (!rest[0]) throw new Error("Usage: noyau thread wait <thread>");
      const after = options.after === undefined ? undefined : Number.parseInt(options.after, 10);
      const result = await waitFor(api, rest[0], { after, timeoutSeconds, now });
      const code = exitCodeFor(result.status);
      print({ ...result, exitCode: code }, () => { if (result.reply) log(result.reply); error(`${result.thread.name} : ${STATUS_TEXT[result.status] || result.status}`); });
      return code;
    }
    case "show": {
      if (!rest[0]) throw new Error("Usage: noyau thread show <thread>");
      const data = await api("GET", `/api/threads/${enc(rest[0])}?limit=${Number(options.limit) || 15}`);
      print(data, () => {
        const t = data.thread;
        log(`${t.name} · ${t.assistant}${t.model ? ` ${t.model}` : ""} · ${t.statusLabel || t.status}${t.project ? ` · ${t.project.name}` : ""}${t.supervised ? " · supervised" : ""}`);
        for (const message of data.messages) log(`\n${message.role === "user" ? "›" : "‹"} ${message.text}`);
      });
      return 0;
    }
    case "list": {
      const query = options.project ? `?project=${enc(options.project)}` : "";
      const { threads } = await api("GET", `/api/threads${query}`);
      print({ threads }, () => {
        if (!threads.length) log("No threads.");
        for (const t of threads) log(`${t.id.padEnd(14)} ${t.name.padEnd(28)} ${String(t.statusLabel || t.status || "").padEnd(14)} ${t.project?.name || ""}`);
      });
      return 0;
    }
    case "stop": {
      if (!rest[0]) throw new Error("Usage: noyau thread stop <thread>");
      const data = await api("POST", `/api/threads/${enc(rest[0])}/stop`, {});
      print(data, () => log(`Stopped: ${data.name || rest[0]}`));
      return 0;
    }
    default:
      log(THREAD_HELP);
      return 1;
  }
}
