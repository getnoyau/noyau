#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../server/agent-context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
let callerSessionId = process.env.NOYAU_SESSION_ID;
const args = process.argv.slice(2);
const command = (args[0] || "list").toLowerCase();

async function getClient() {
  // Jeton propre à l'agent (lié à son compte) avant la clé de la machine ; en bac à sable, le contexte vient de l'API.
  const { token, sessions } = await agentContext({ dataDir });

  const cwd = path.resolve(process.cwd());
  if (!callerSessionId) {
    const candidates = Object.entries(sessions).filter(([, s]) => {
      if (!s?.cwd) return false;
      const scwd = path.resolve(s.cwd);
      return cwd === scwd || cwd.startsWith(scwd + path.sep);
    });
    if (candidates.length > 0) {
      candidates.sort((a, b) => Date.parse(b[1].agentStateUpdatedAt || 0) - Date.parse(a[1].agentStateUpdatedAt || 0));
      callerSessionId = candidates[0][0];
    }
  }

  const profileId = callerSessionId ? sessions[callerSessionId]?.profileId || "" : "";
  const callerName = callerSessionId ? sessions[callerSessionId]?.name || null : null;

  async function api(pathname, options = {}) {
    const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}${pathname}`, {
      ...options,
      headers: {
        authorization: token ? `Bearer ${token}` : "",
        "content-type": "application/json",
        ...(profileId ? { "x-noyau-profile": profileId } : {}),
        ...(options.headers || {}),
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: erreur ${response.status}`);
    return payload;
  }

  return { api, token, sessions, profileId, callerSessionId, callerName, cwd };
}

function print(data) {
  process.stdout.write(`${typeof data === "string" ? data : JSON.stringify(data, null, 2)}\n`);
}

try {
  const { api, token, sessions, profileId, callerSessionId, callerName } = await getClient();

  if (["list", "ls", "status", "agents"].includes(command)) {
    const res = await api("/api/agent-tools/agents");
    print(res.agents || []);
  } else if (command === "team" || command === "equipe") {
    // Lance plusieurs agents d'un coup sur un sujet: chacun connaît le sujet, ses coéquipiers et à qui rendre compte.
    let topic = null, assistant = null, model = null, project = null, worktree = null, cwd = null, capPercent = null, planFirst = false;
    const members = [];
    const rest = args.slice(1);
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--topic" || rest[i] === "--sujet") topic = rest[++i];
      else if (rest[i] === "--agent") { const value = String(rest[++i] || ""); const at = value.indexOf(":"); members.push(at > 0 ? { name: value.slice(0, at).trim(), task: value.slice(at + 1).trim() } : { name: value.trim(), task: "" }); }
      else if (rest[i] === "--assistant" || rest[i] === "-a") assistant = rest[++i];
      else if (rest[i] === "--model") model = rest[++i];
      else if (rest[i] === "--project" || rest[i] === "-p") project = rest[++i];
      else if (rest[i] === "--worktree" || rest[i] === "--isolated") worktree = true;
      else if (rest[i] === "--no-worktree" || rest[i] === "--local") worktree = false;
      else if (rest[i] === "--cwd" || rest[i] === "-d") cwd = rest[++i];
      else if (rest[i] === "--budget" || rest[i] === "--plafond") capPercent = rest[++i];
      else if (rest[i] === "--plan") planFirst = true;
    }
    if (!topic || members.length < 2 || members.length > 8 || members.some((member) => !member.name)) throw new Error("Usage: node scripts/noyau-agent.mjs team --topic 'Sujet' --agent 'Nom:consigne' --agent 'Nom:consigne' [--assistant claude] [--project X] [--cwd dossier] [--worktree|--local] [--plan] [--plafond <% de la limite hebdo>] (2 à 8 agents)");
    const res = await api("/api/agent-tools/team", { method: "POST", body: JSON.stringify({ topic, members, assistant, model, projectId: project, worktree, planFirst, cwd, capPercent, callerSessionId, callerName }) });
    const created = res.agents || [];
    print({ success: true, topic, agents: created, team: res.team || null, next: `Suivre : node ${process.argv[1]} wait ${created.map((agent) => agent.id).join(" ")}` });
  } else if (command === "wait" || command === "attendre") {
    // Attend que les agents aient fini leur tour puis rend leur dernière réponse: le parent récupère les résultats d'un coup.
    const rest = args.slice(1);
    let timeout = 1800;
    const targets = [];
    for (let i = 0; i < rest.length; i++) { if (rest[i] === "--timeout") timeout = Math.max(10, Math.min(7200, Number(rest[++i]) || 1800)); else targets.push(rest[i]); }
    if (!targets.length) throw new Error("Usage: node scripts/noyau-agent.mjs wait <agent> [agent...] [--timeout secondes]");
    const deadline = Date.now() + timeout * 1000;
    const busy = new Set(["working", "limited"]);
    let agents = [];
    while (true) {
      const list = (await api("/api/agent-tools/agents")).agents || [];
      agents = targets.map((target) => list.find((agent) => [agent.id, agent.sessionId, agent.name, ...(agent.aliases || [])].includes(target)) || { id: target, status: "missing" });
      if (!agents.some((agent) => busy.has(agent.status)) || Date.now() > deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
    const results = [];
    for (const agent of agents) {
      if (agent.status === "missing") { results.push({ agent: agent.id, status: "introuvable" }); continue; }
      const context = await api(`/api/agent-tools/agents/${encodeURIComponent(agent.sessionId)}/context`).catch(() => null);
      const last = (context?.messages || []).filter((message) => message.direction === "out" || message.role === "assistant").at(-1);
      results.push({ agent: agent.name, id: agent.id, status: agent.status, lastReply: String(last?.text || "").slice(0, 4000) || null });
    }
    print({ done: !agents.some((agent) => busy.has(agent.status)), results });
  } else if (["create", "new", "spawn", "add", "fork"].includes(command)) {
    let name = null;
    let assistant = null;
    let model = null;
    let project = null;
    let cwd = null;
    let prompt = null;
    let yolo = null;
    let projectLogo = null;
    let description = null;
    let fork = null;
    // null : le projet décide (defaultWorktree de noyau.json ou de ses réglages).
    let worktree = null;
    let planFirst = false;

    const rest = args.slice(1);
    // fork <agent> [consigne]: nouvel agent qui hérite de tout le fil de l'agent donné.
    if (command === "fork") fork = rest.shift();
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === "--name" || arg === "-n") {
        name = rest[++i];
      } else if (arg === "--assistant" || arg === "-a") {
        assistant = rest[++i];
      } else if (arg === "--model") {
        model = rest[++i];
      } else if (arg === "--project" || arg === "-p") {
        project = rest[++i];
      } else if (arg === "--cwd" || arg === "-d") {
        cwd = rest[++i];
      } else if (arg === "--prompt" || arg === "-m") {
        prompt = rest[++i];
      } else if (arg === "--worktree" || arg === "--isolated") {
        worktree = true;
      } else if (arg === "--no-worktree" || arg === "--local") {
        worktree = false;
      } else if (arg === "--plan") {
        planFirst = true;
      } else if (arg === "--fork") {
        fork = rest[++i];
      } else if (arg === "--desc" || arg === "--description") {
        description = rest[++i];
      } else if (arg === "--yolo" || arg === "--dangerous") {
        yolo = true;
      } else if (arg === "--no-yolo" || arg === "--safe") {
        yolo = false;
      } else if (arg === "--logo" || arg === "--project-logo") {
        projectLogo = true;
      } else if (arg === "--no-logo") {
        projectLogo = false;
      } else if (!arg.startsWith("-")) {
        if (!name && command !== "fork") {
          name = arg;
        } else if (!prompt) {
          prompt = arg;
        } else {
          prompt += " " + arg;
        }
      }
    }

    const payload = {
      name,
      assistant,
      model,
      projectId: project,
      projectName: project,
      cwd,
      prompt,
      yolo,
      projectLogo,
      description,
      fork,
      worktree,
      planFirst,
      callerSessionId,
      callerName,
    };

    const res = await api("/api/agent-tools/agents/create", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    print(res);
  } else if (["assign", "attach", "set-project"].includes(command)) {
    const target = args[1];
    const project = args[2];
    if (!target || !project) throw new Error("Usage: node scripts/noyau-agent.mjs assign 'Nom ou ID agent' 'Nom ou ID projet'");
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/assign-project`, {
      method: "POST",
      body: JSON.stringify({ project }),
    });
    print(res);
  } else if (["stop", "delete", "kill", "rm"].includes(command)) {
    const target = args[1];
    if (!target) throw new Error("Usage: node scripts/noyau-agent.mjs stop 'Nom ou ID agent'");
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/stop`, {
      method: "POST",
    });
    print(res);
  } else if (command === "alias") {
    const [target, alias] = args.slice(1);
    if (!target || !alias) throw new Error("Usage: node scripts/noyau-agent.mjs alias 'ID stable ou nom' 'Ancien ID vérifié'");
    print(await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/aliases`, {
      method: "POST",
      body: JSON.stringify({ alias }),
    }));
  } else if (command === "rename" || command === "renommer") {
    const [target, ...words] = args.slice(1);
    const name = words.join(" ").trim();
    if (!target || !name) throw new Error("Usage: node scripts/noyau-agent.mjs rename 'ID stable ou nom' 'Nouveau nom'");
    print(await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/name`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }));
  } else if (command === "chrome") {
    if (!callerSessionId) throw new Error("Commande réservée aux agents Claude lancés par Noyau.");
    const action = args.includes("--release") ? "release" : args.includes("--status") ? "status" : "acquire";
    const limitAt = args.indexOf("--timeout");
    const deadline = Date.now() + 1000 * Math.max(30, Math.min(7200, Number(limitAt > 0 ? args[limitAt + 1] : 1800) || 1800));
    let res = await api("/api/agent-tools/chrome", { method: "POST", body: JSON.stringify({ callerSessionId, action, restart: args.includes("--restart") }) });
    // --wait: reste dans la file jusqu'à son tour, sans toucher au navigateur.
    while (action === "acquire" && res.waiting && args.includes("--wait") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      res = await api("/api/agent-tools/chrome", { method: "POST", body: JSON.stringify({ callerSessionId, action, restart: args.includes("--restart") }) });
    }
    if (action !== "acquire") { print(res); process.exit(0); }
    if (res.waiting) { print(`ATTENDS, position ${res.position}${res.holder ? ` (Chrome tenu par « ${res.holder} »)` : ""}\n${(res.next || []).map((line) => `- ${line}`).join("\n")}`); process.exit(2); }
    print(`${res.ok ? "OK" : "KO"}${res.connected ? " · extension connectée" : ""} · compte ${res.account || "inconnu"} · profil ${res.profile || "aucun"}${res.chromeFlag === false ? " · session sans --chrome" : ""}\n${(res.next || []).map((line) => `- ${line}`).join("\n")}`);
    if (!res.ok) process.exitCode = 1;
  } else if (command === "memory" || command === "memoire") {
    const target = args[1] === "self" ? process.env.NOYAU_SESSION_ID : args[1];
    const action = args[2] || "read";
    if (!target || !["read", "note", "set", "list", "edit", "delete", "archive", "unarchive"].includes(action)) throw new Error("Usage: node scripts/noyau-agent.mjs memory <agent|self> [read | note <texte> | set <notes> | list | edit <id> <texte> | delete <id> | archive <id> | unarchive <id>]");
    const pathname = `/api/agent-tools/agents/${encodeURIComponent(target)}/memory`;
    if (action === "read") print((await api(pathname)).text);
    else if (action === "list") {
      const notes = await api(`${pathname}/notes`);
      const metadata = (item) => ({ id: item.id, date: item.createdAt || null, size: String(item.text || "").length, inferred: Boolean(item.inferred), ...(item.archivedAt ? { archivedAt: item.archivedAt } : {}) });
      print({ revision: notes.revision, active: notes.active.map(metadata), archived: notes.archived.map(metadata) });
    } else if (["edit", "delete", "archive", "unarchive"].includes(action)) {
      const id = args[3]; const text = args.slice(4).join(" ");
      if (!id || (action === "edit" && !text.trim())) throw new Error("Identifiant ou texte de note manquant.");
      const notes = await api(`${pathname}/notes`);
      const state = await api(`${pathname}/notes/${encodeURIComponent(id)}`, { method: "POST", headers: process.env.NOYAU_SESSION_ID && process.env.NOYAU_SESSION_ID === callerSessionId ? { "x-noyau-caller": callerSessionId } : {}, body: JSON.stringify({ action, text, revision: notes.revision }) });
      print({ success: true, id: state.agentId, revision: state.revision });
    } else {
      const text = args.slice(3).join(" ").trim();
      if (!text && action === "note") throw new Error("Note mémoire vide.");
      const state = await api(pathname, { method: "PUT", headers: process.env.NOYAU_SESSION_ID && process.env.NOYAU_SESSION_ID === callerSessionId ? { "x-noyau-caller": callerSessionId } : {},
        body: JSON.stringify({ text, append: action === "note" }) });
      print({ success: true, id: state.agentId, revision: state.revision });
    }
  } else if (command === "vault" || command === "coffre") {
    // Aucune sous-commande n'affiche une valeur : inject l'écrit côté serveur dans le .env du projet de l'agent.
    const action = (args[1] || "list").toLowerCase();
    const caller = callerSessionId ? { "x-noyau-caller": callerSessionId } : {};
    const option = (name) => { const index = args.indexOf(`--${name}`); return index > 0 ? args.splice(index, 2)[1] : undefined; };
    if (action === "list") print(await api("/api/vault/names", { headers: caller }));
    else if (action === "request") {
      const note = option("note");
      const [, , service, ...names] = args;
      if (!service || !names.length) throw new Error("Usage: vault request <service> <nom du secret> [autres noms] [--note \"pourquoi\"]");
      print(await api("/api/vault/requests", { method: "POST", headers: caller, body: JSON.stringify({ service, names, note }) }));
    } else if (action === "inject") {
      const file = option("file") || ".env";
      const [, , entry, name, key] = args;
      if (!entry || !name || !key) throw new Error("Usage: vault inject <service|id> <nom du secret> <VARIABLE_ENV> [--file .env.local]");
      if (!callerSessionId) throw new Error("vault inject doit être lancé depuis un agent Noyau (dossier du projet).");
      print(await api("/api/vault/inject", { method: "POST", headers: caller, body: JSON.stringify({ entry, name, key, file }) }));
    } else throw new Error("Usage: vault list | vault request <service> <nom...> [--note texte] | vault inject <service|id> <nom> <VARIABLE> [--file .env]");
  } else if (command === "ai" || command === "ia") {
    // Travaux IA partagés : Noyau choisit le worker (PC GPU, local, puis agy en secours) et garde une seule tâche par worker.
    const action = (args[1] || "workers").toLowerCase();
    const caller = callerSessionId ? { "x-noyau-caller": callerSessionId } : {};
    const rest = args.slice(2);
    const flag = (name) => { const index = rest.indexOf(`--${name}`); if (index < 0) return false; rest.splice(index, 1); return true; };
    const option = (name) => { const index = rest.indexOf(`--${name}`); return index >= 0 ? rest.splice(index, 2)[1] : undefined; };
    const options = (name) => { const values = []; for (let value; (value = option(name)) !== undefined;) values.push(value); return values; };
    const usage = "Usage: ai run <capacité> [--input f]... [--mask f] [--prompt \"...\"] [--param clé=valeur]... [--out fichier|dossier] [--priority high|normal|low] [--worker nom] [--no-fallback] [--no-wait] | ai status <id> | ai wait <id> [--out ...] | ai jobs | ai cancel <id> | ai workers";
    const download = async (job, out) => {
      const target = path.resolve(out || ".");
      const single = job.outputs.length === 1 && /\.\w{2,5}$/.test(target) && !(await fs.stat(target).then((stat) => stat.isDirectory(), () => false));
      if (!single) await fs.mkdir(target, { recursive: true });
      const written = [];
      for (const output of job.outputs) {
        const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}/api/ai/jobs/${job.id}/outputs/${encodeURIComponent(output.name)}`, { headers: { authorization: token ? `Bearer ${token}` : "", ...(profileId ? { "x-noyau-profile": profileId } : {}), ...caller } });
        if (!response.ok) throw new Error(`Téléchargement de ${output.name} impossible (${response.status}).`);
        const file = single ? target : path.join(target, `${job.id}-${output.name}`);
        await fs.writeFile(file, Buffer.from(await response.arrayBuffer()));
        written.push(file);
      }
      return written;
    };
    const wait = async (id, out) => {
      let last = "";
      for (;;) {
        const job = await api(`/api/ai/jobs/${encodeURIComponent(id)}`, { headers: caller });
        const line = job.status === "queued" ? `en file (position ${job.position}${job.waiting ? `, ${job.waiting}` : ""})` : job.status === "running" ? `en cours sur ${job.workerName}` : job.status;
        if (line !== last) { process.stderr.write(`[ai ${id}] ${line}\n`); last = line; }
        if (job.status === "done") return { id, status: "done", worker: job.workerName, files: await download(job, out), info: job.info || undefined };
        if (job.status === "failed" || job.status === "canceled") throw new Error(`Travail ${id} ${job.status === "failed" ? `en échec : ${job.error}` : "annulé"}.`);
        await new Promise((resolve) => { setTimeout(resolve, 3000); });
      }
    };
    if (action === "workers") print(await api("/api/ai/workers", { headers: caller }));
    else if (action === "jobs") print((await api("/api/ai/jobs", { headers: caller })).jobs.map((job) => ({ id: job.id, capability: job.capability, status: job.status, worker: job.workerName, agent: job.agent, createdAt: job.createdAt, error: job.error || undefined })));
    else if (action === "status") { if (!rest[0]) throw new Error(usage); print(await api(`/api/ai/jobs/${encodeURIComponent(rest[0])}`, { headers: caller })); }
    else if (action === "cancel") { if (!rest[0]) throw new Error(usage); print(await api(`/api/ai/jobs/${encodeURIComponent(rest[0])}/cancel`, { method: "POST", headers: caller })); }
    else if (action === "wait") { const out = option("out"); if (!rest[0]) throw new Error(usage); print(await wait(rest[0], out)); }
    else if (action === "run") {
      const noWait = flag("no-wait"), noFallback = flag("no-fallback");
      const out = option("out"), prompt = option("prompt"), priority = option("priority") || "normal", worker = option("worker");
      const inputFiles = options("input"), masks = options("mask"), params = {};
      for (const pair of options("param")) { const at = pair.indexOf("="); if (at < 1) throw new Error(`--param attend clé=valeur : ${pair}`); params[pair.slice(0, at)] = pair.slice(at + 1); }
      if (prompt) params.prompt = prompt;
      const capability = rest[0];
      if (!capability || rest.length > 1) throw new Error(usage);
      const inputs = [];
      for (const [role, files] of [["image", inputFiles], ["mask", masks]]) for (const file of files) inputs.push({ name: path.basename(file), role, base64: (await fs.readFile(file)).toString("base64") });
      const job = await api("/api/ai/jobs", { method: "POST", headers: caller, body: JSON.stringify({ capability, params, inputs, priority, worker, noFallback }) });
      if (noWait) print({ id: job.id, status: job.status, position: job.position, next: `node ${path.join(root, "scripts/noyau-agent.mjs")} ai wait ${job.id} --out <dossier>` });
      else print(await wait(job.id, out));
    } else throw new Error(usage);
  } else if (["read", "context", "view", "get"].includes(command)) {
    const target = args[1];
    if (!target) throw new Error("Usage: node scripts/noyau-agent.mjs read 'Nom ou ID de l agent'");
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/context`);
    print(res);
  } else if (["send", "msg", "message", "tell"].includes(command)) {
    const target = args[1];
    const message = args.slice(2).join(" ").trim();
    if (!target || !message) throw new Error("Usage: node scripts/noyau-agent.mjs send 'Nom ou ID' 'Message'");
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/send`, {
      method: "POST",
      body: JSON.stringify({ message, callerSessionId, callerName }),
    });
    if (res.held) res.note = "Message en file (saisie de l'utilisateur ou envoi précédent en cours) : il sera livré automatiquement. Ne pas renvoyer.";
    print(res);
  } else if (["find", "search"].includes(command)) {
    const query = args.slice(1).join(" ").trim().toLowerCase();
    const res = await api("/api/agent-tools/agents");
    const agents = res.agents || [];
    const matches = query ? agents.filter((a) =>
      a.name.toLowerCase().includes(query) ||
      (a.projectName && a.projectName.toLowerCase().includes(query)) ||
      a.assistant.toLowerCase().includes(query) ||
      [a.id, a.sessionId, ...(a.aliases || [])].some((id) => id?.toLowerCase().includes(query)) ||
      (a.cwd && a.cwd.toLowerCase().includes(query))
    ) : agents;
    print(matches);
  } else if (["files", "list-files"].includes(command)) {
    const targetProject = args[1] || (callerSessionId ? sessions[callerSessionId]?.projectId : null);
    if (!targetProject) throw new Error("Usage: node scripts/noyau-agent.mjs files <projectId>");
    const res = await api(`/api/projects/${encodeURIComponent(targetProject)}/files`);
    print(res.files || []);
  } else if (["putfile", "upload"].includes(command)) {
    const filePath = args[1];
    const targetProject = args[2] || (callerSessionId ? sessions[callerSessionId]?.projectId : null);
    if (!filePath || !targetProject) throw new Error("Usage: node scripts/noyau-agent.mjs putfile <chemin-fichier> <projectId>");
    const resolvedPath = path.resolve(filePath);
    const content = await fs.readFile(resolvedPath);
    const filename = path.basename(resolvedPath);
    const formData = new FormData();
    formData.append("file", new Blob([content]), filename);
    const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}/api/projects/${encodeURIComponent(targetProject)}/files`, {
      method: "POST",
      headers: {
        authorization: token ? `Bearer ${token}` : "",
        ...(profileId ? { "x-noyau-profile": profileId } : {}),
      },
      body: formData,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Erreur ${response.status}`);
    print(payload);
  } else {
    print(`Usage: node scripts/noyau-agent.mjs [create | assign | stop | list | read | send | find | rename | alias | memory | files | putfile]
- create [--name <nom>] [--prompt <texte>] [--project <id|nom>] [--assistant codex|claude|antigravity] [--model <id>] [--cwd <dir>] [--yolo|--no-yolo]
  Crée un nouvel agent sur Noyau, rattaché à un projet avec consigne initiale (reprend par défaut la permission yolo/dangerous).
- assign <agent> <projet>   : Rattache un agent existant à un projet (nom ou identifiant).
- stop <agent>              : Arrête et supprime un agent de Noyau.
- list                      : Liste les agents (id stable, sessionId technique, moteur courant, anciens IDs, projet, état).
- rename <agent> <nouveau nom> : Renomme l'agent (ID stable, alias et mémoire gardés).
- alias <agent> <ancienId>   : Rattache explicitement un ancien ID vérifié (propriétaire uniquement, collisions refusées).
- memory <agent|self> read  : Relit la mémoire commune persistante de cet agent, quel que soit le moteur.
- memory <agent|self> note "Texte" : Ajoute une décision ou un point de reprise durable, sans secret.
- memory <agent|self> set "Notes"  : Remplace les notes durables (conserve passation et points automatiques).
- memory <agent|self> list : Liste les identifiants, dates et tailles des notes actives et archivées.
- memory <agent|self> edit <id> "Texte" : Modifie une note précise.
- memory <agent|self> delete <id> | archive <id> | unarchive <id> : Supprime, archive ou réactive une note.
- read "Nom ou ID"          : Affiche les derniers échanges, le contexte récent et les fichiers du projet.
- send "Nom ou ID" "Message": Transmet un message / tâche / contexte directement à l agent.
- find "mots clés"          : Recherche un agent par nom, projet ou mot-clé.
- files [projectId]         : Liste les fichiers partagés du projet.
- putfile <fichier> <projId>: Dépose un fichier local dans l'espace partagé du projet.
- vault list                : Liste les entrées du Coffre du projet auquel tu es rattaché (services et noms des secrets, jamais les valeurs).
- vault request <service> <nom...> [--note texte] : Demande au fondateur un identifiant manquant dans le Coffre de ton projet (il saisit la valeur dans Noyau).
- vault inject <service|id> <nom> <VARIABLE> [--file .env] : Écrit la valeur dans un .env ignoré par git du projet, sans l'afficher.
- ai workers                : Liste les workers IA (PC GPU, local, agy en secours), leur état et leurs capacités.
- ai run <capacité> [--input img] [--mask img] [--prompt "..."] [--param clé=valeur] [--out fichier|dossier] [--priority high|normal|low] [--worker nom] [--no-fallback] [--no-wait]
                            : Lance un travail IA (image.generate, image.edit, image.text-remove, image.inpaint, image.upscale…) et télécharge le résultat.
- ai status <id> | ai wait <id> [--out ...] | ai jobs | ai cancel <id> : Suivi de la file de travaux IA.`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
