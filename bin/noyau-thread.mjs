// SPDX-License-Identifier: AGPL-3.0-only
// `noyau thread …` : lancer, relancer et attendre des fils (agents) depuis un terminal ou un script.
// Sur la machine de Noyau : jeton maître lu dans le dossier de données. Ailleurs : NOYAU_URL + NOYAU_TOKEN (jeton d'API).
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";

export const THREAD_HELP = `Usage : noyau thread <commande> [options]

  start [dossier|projet] "consigne"   Lance un fil (agent). « - » lit la consigne sur l'entrée standard.
  send <fil> "message"                Écrit dans un fil existant (nom, alias ou id). « - » lit l'entrée standard.
  show <fil>                          Derniers messages et état.
  wait <fil> [--after n]              Attend la fin du tour en cours.
  list [--project p]                  Fils du profil.
  stop <fil>                          Arrête un fil.

Options :
  --wait              Attend la réponse (start, send) ; codes de sortie : 0 terminé, 1 échec, arrêt ou délai, 2 attend une réponse de ta part
  --json              Sortie JSON (une seule valeur, pour les scripts)
  --timeout <s>       Attente maximale avec --wait (défaut 1800)
  --name <nom>        Nom du fil (start)
  --assistant <id>    claude (défaut), codex, antigravity… (alias : --provider)
  --model <id>        Modèle
  --worktree          Dossier git séparé sur une branche dédiée (start)
  --supervised        Le fil demande l'autorisation avant d'agir (start)
  --limit <n>         Messages affichés par show (défaut 15)

Accès distant : NOYAU_URL=https://hôte:4242 NOYAU_TOKEN=nyk_… (jeton créé dans Réglages › Accès API et MCP).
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
    else throw new Error(`Option inconnue : --${key}`);
  }
  return options;
}

// Dossier explicite (« . », chemin) ou nom de projet : un chemin existant gagne.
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
    if (!env.NOYAU_URL || !env.NOYAU_TOKEN) throw new Error("NOYAU_URL et NOYAU_TOKEN vont ensemble.");
    return { base: env.NOYAU_URL.replace(/\/+$/, ""), token: env.NOYAU_TOKEN, local: false };
  }
  const dir = path.resolve(dataDir || env.NOYAU_DATA_DIR || path.join(appDir, ".data"));
  let token;
  try { token = fs.readFileSync(path.join(dir, "access-token"), "utf8").trim(); } catch {
    throw new Error(`Jeton introuvable dans ${dir}. Sur une autre machine, définis NOYAU_URL et NOYAU_TOKEN.`);
  }
  return { base: null, port: Number(port || env.PORT || 4242), token, local: true };
}

// Client HTTP minimal : certificat auto-signé accepté seulement sur la boucle locale.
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
        "x-noyau-caller-name": "CLI",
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
        if (response.statusCode >= 400) return reject(Object.assign(new Error(data.error || `Noyau : erreur ${response.statusCode}`), { statusCode: response.statusCode }));
        resolve(data);
      });
    });
    request.on("timeout", () => request.destroy(new Error("Noyau ne répond pas.")));
    request.on("error", reject);
    if (payload) request.write(payload);
    request.end();
  });
  return async (method, pathname, body) => {
    if (base) return send(base, method, pathname, body);
    // Local : HTTPS si Noyau a son certificat, HTTP sinon.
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
const STATUS_TEXT = { done: "terminé", idle: "rien de nouveau", waiting: "attend ta réponse", limited: "limite d'usage atteinte", stopped: "fil arrêté", timeout: "délai dépassé" };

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
    if (!raw || !String(raw).trim()) throw new Error("Texte vide.");
    return String(raw);
  };
  const print = (value, human) => (options.json ? log(JSON.stringify(value, null, 2)) : human());
  const finish = async (thread, after, extra = {}) => {
    if (!options.wait) {
      print({ ...extra, thread, after }, () => log(`${thread.name} (${thread.id})${extra.held ? " : message en attente de livraison" : ""}`));
      return 0;
    }
    if (!options.json) error(`… ${thread.name} travaille (Ctrl+C n'arrête pas le fil)`);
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
      if (!rest.length) throw new Error("Consigne requise : noyau thread start [dossier|projet] \"consigne\"");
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
      if (!thread || message === undefined) throw new Error("Usage : noyau thread send <fil> \"message\"");
      const sent = await api("POST", `/api/threads/${enc(thread)}/messages`, { message: await text(message) });
      return finish(sent.thread, sent.after, { held: sent.held });
    }
    case "wait": {
      if (!rest[0]) throw new Error("Usage : noyau thread wait <fil>");
      const after = options.after === undefined ? undefined : Number.parseInt(options.after, 10);
      const result = await waitFor(api, rest[0], { after, timeoutSeconds, now });
      const code = exitCodeFor(result.status);
      print({ ...result, exitCode: code }, () => { if (result.reply) log(result.reply); error(`${result.thread.name} : ${STATUS_TEXT[result.status] || result.status}`); });
      return code;
    }
    case "show": {
      if (!rest[0]) throw new Error("Usage : noyau thread show <fil>");
      const data = await api("GET", `/api/threads/${enc(rest[0])}?limit=${Number(options.limit) || 15}`);
      print(data, () => {
        const t = data.thread;
        log(`${t.name} · ${t.assistant}${t.model ? ` ${t.model}` : ""} · ${t.statusLabel || t.status}${t.project ? ` · ${t.project.name}` : ""}${t.supervised ? " · supervisé" : ""}`);
        for (const message of data.messages) log(`\n${message.role === "user" ? "›" : "‹"} ${message.text}`);
      });
      return 0;
    }
    case "list": {
      const query = options.project ? `?project=${enc(options.project)}` : "";
      const { threads } = await api("GET", `/api/threads${query}`);
      print({ threads }, () => {
        if (!threads.length) log("Aucun fil.");
        for (const t of threads) log(`${t.id.padEnd(14)} ${t.name.padEnd(28)} ${String(t.statusLabel || t.status || "").padEnd(14)} ${t.project?.name || ""}`);
      });
      return 0;
    }
    case "stop": {
      if (!rest[0]) throw new Error("Usage : noyau thread stop <fil>");
      const data = await api("POST", `/api/threads/${enc(rest[0])}/stop`, {});
      print(data, () => log(`Arrêté : ${data.name || rest[0]}`));
      return 0;
    }
    default:
      log(THREAD_HELP);
      return 1;
  }
}
