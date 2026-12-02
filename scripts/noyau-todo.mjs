#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { agentContext } from "../server/agent-context.js";

const execFileAsync = promisify(execFile);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const args = process.argv.slice(2);
const command = (args[0] || "list").toLowerCase();

function reference(id) {
  return `*${String(id || "").split("-").pop().slice(-4).toUpperCase()}`;
}

async function getClient() {
  // Jeton propre à l'agent (lié à son compte) avant la clé de la machine ; en bac à sable, le contexte vient de l'API.
  const { token, sessions, profiles } = await agentContext({ dataDir, profiles: true });
  const cwd = path.resolve(process.cwd());
  const exact = process.env.NOYAU_SESSION_ID && sessions[process.env.NOYAU_SESSION_ID] ? [process.env.NOYAU_SESSION_ID, sessions[process.env.NOYAU_SESSION_ID]] : null;
  const owner = exact || Object.entries(sessions)
    .filter(([, session]) => session?.cwd && (cwd === path.resolve(session.cwd) || cwd.startsWith(`${path.resolve(session.cwd)}${path.sep}`)))
    .sort((a, b) => {
      const exactA = cwd === path.resolve(a[1].cwd) ? 1 : 0;
      const exactB = cwd === path.resolve(b[1].cwd) ? 1 : 0;
      if (exactA !== exactB) return exactB - exactA;
      const lenDiff = path.resolve(b[1].cwd).length - path.resolve(a[1].cwd).length;
      if (lenDiff !== 0) return lenDiff;
      return Date.parse(b[1].agentStateUpdatedAt || 0) - Date.parse(a[1].agentStateUpdatedAt || 0);
    })[0];
  const profileId = owner?.[1]?.profileId || "";
  const projectId = owner?.[1]?.projectId || null;
  const agentName = owner?.[1]?.name || "Agent";
  const userName = profiles[profileId]?.name || "Moi";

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

  return { api, projectId, agentName, userName, cwd };
}

// Le commit courant sert de preuve dans le suivi: on l'ajoute au commentaire quand le dossier est un depot.
async function headCommit() {
  try {
    const { stdout } = await execFileAsync("/usr/bin/git", ["log", "-1", "--pretty=%h %s"], { timeout: 5000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function gitLine(args) {
  try {
    const { stdout } = await execFileAsync("/usr/bin/git", args, { timeout: 5000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

// Branch worth recording on the task: anything but the default branch or a detached HEAD.
async function workBranch() {
  const branch = await gitLine(["rev-parse", "--abbrev-ref", "HEAD"]);
  return branch && !["HEAD", "main", "master", "dev", "develop"].includes(branch) ? branch : null;
}

function stamp() {
  return new Date().toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function print(data) {
  process.stdout.write(`${typeof data === "string" ? data : JSON.stringify(data, null, 2)}\n`);
}

function match(todos, needle) {
  const query = String(needle || "").trim().toLowerCase().replace(/^[*#]/, "");
  if (!query) return null;
  return todos.find((todo) => todo.id.toLowerCase() === query)
    || todos.find((todo) => todo.key && todo.key.toLowerCase() === query)
    || todos.find((todo) => reference(todo.id).toLowerCase() === `*${query}`)
    || todos.find((todo) => todo.text.toLowerCase().includes(query))
    || null;
}

try {
  const { api, projectId, agentName } = await getClient();
  const view = await api("/api/todos");
  const folder = projectId ? (view.folders || []).find((item) => item.projectId === projectId) : null;
  const scoped = folder ? (view.todos || []).filter((todo) => todo.folderId === folder.id) : (view.todos || []);

  if (["list", "ls"].includes(command)) {
    print(scoped.map((todo) => ({
      ref: reference(todo.id),
      id: todo.id,
      text: todo.text,
      status: todo.status,
      priority: todo.priority || null,
      dueDate: todo.dueDate,
      comments: todo.comments?.length || 0,
      takenBy: todo.takenBy || null,
      ...(todo.key ? { key: todo.key } : {}),
      ...(todo.branch ? { branch: todo.branch } : {}),
      ...(todo.pr ? { pr: `#${todo.pr.number} ${todo.pr.state}` } : {}),
      ...(todo.sessionName ? { agent: todo.sessionName } : {}),
      ...(todo.stale ? { stale: `${todo.idleDays} j sans activité` } : {}),
    })).filter((todo) => !args.includes("--free") || (!todo.takenBy && todo.status === "todo")));
  } else if (["take", "claim", "prendre", "start"].includes(command)) {
    // Un ticket = un agent: les autres agents de l'équipe voient qu'il est pris et en choisissent un autre.
    const todo = match(scoped, args.slice(1).join(" "));
    if (!todo) throw new Error("Tâche introuvable (référence, id ou extrait de texte attendu).");
    const branch = command === "start" ? await workBranch() : null;
    const { todo: updated } = await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify({ claim: agentName, ...(branch ? { branch } : {}) }) });
    print({ taken: reference(todo.id), by: agentName, status: updated?.status || todo.status, ...(branch ? { branch } : {}), text: todo.text });
  } else if (["free", "release", "liberer"].includes(command)) {
    const todo = match(scoped, args.slice(1).join(" "));
    if (!todo) throw new Error("Tâche introuvable (référence, id ou extrait de texte attendu).");
    if (todo.takenBy && todo.takenBy !== agentName) throw new Error(`Tâche prise par « ${todo.takenBy} » : seul cet agent la libère.`);
    await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify({ takenBy: null }) });
    print({ freed: reference(todo.id), text: todo.text });
  } else if (["add", "new"].includes(command)) {
    const flags = new Set(args.slice(1).filter((arg) => ["--start", "--force"].includes(arg)));
    const text = args.slice(1).filter((arg) => !flags.has(arg)).join(" ").trim();
    if (!text) throw new Error("Usage: node scripts/noyau-todo.mjs add \"Texte de la tâche\" [--start] [--force]");
    const result = await api("/api/todos", { method: "POST", body: JSON.stringify({ text: text.slice(0, 200), folderId: folder?.id || null, projectId, author: agentName, authorKind: "agent", start: flags.has("--start"), force: flags.has("--force") }) });
    // A close open task already exists: the request was added to it as a comment.
    if (result.linked) print({ linked: reference(result.todo.id), id: result.todo.id, text: result.todo.text, status: result.todo.status, similarity: result.similarity });
    else print({ created: reference(result.todo.id), id: result.todo.id, text: result.todo.text });
  } else if (["comment", "note", "prompt", "user-comment"].includes(command)) {
    const todo = match(scoped, args[1]);
    if (!todo) throw new Error("Tâche introuvable (référence, id ou extrait de texte attendu).");
    let remaining = args.slice(2);
    let asUser = ["prompt", "user-comment"].includes(command);
    if (remaining[0] === "--user" || remaining[0] === "-u") {
      asUser = true;
      remaining = remaining.slice(1);
    }
    const rawText = remaining.join(" ").trim();
    if (!rawText) throw new Error("Usage: node scripts/noyau-todo.mjs comment <ref> \"Suivi\" [--user] | prompt <ref> \"Demande\"");
    let text = rawText;
    if (!asUser && /^(?:demande(?:\s+de\s+l'utilisateur|\s+utilisateur)?|prompt(?:\s+utilisateur)?)\s*:\s*/i.test(text)) {
      text = text.replace(/^(?:demande(?:\s+de\s+l'utilisateur|\s+utilisateur)?|prompt(?:\s+utilisateur)?)\s*:\s*/i, "").trim();
      asUser = true;
    }
    const author = asUser ? userName : agentName;
    const authorKind = asUser ? "user" : "agent";
    await api(`/api/todos/${encodeURIComponent(todo.id)}/comments`, { method: "POST", body: JSON.stringify({ text: text.slice(0, 220), author, authorKind }) });
    print({ commented: reference(todo.id), author: asUser ? userName : `IA · ${agentName}`, text: todo.text });
  } else if (["status", "move"].includes(command)) {
    const todo = match(scoped, args[1]);
    if (!todo) throw new Error("Tâche introuvable (référence, id ou extrait de texte attendu).");
    let status = String(args[2] || "").trim();
    if (!status) throw new Error("Usage: node scripts/noyau-todo.mjs status <ref> <todo|doing|review|done|zone>");
    const reviewCol = (view.columns || []).find((c) => c.id === "review" || c.kind === "review");
    const isReviewEnabled = reviewCol ? reviewCol.enabled !== false : true;
    if (status === "done" && isReviewEnabled) throw new Error("Interdit: seul l'utilisateur valide une tâche. Utiliser « review ».");
    if (status === "review" && !isReviewEnabled) {
      status = "done";
    }
    await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
    print({ moved: reference(todo.id), status, text: todo.text });
  } else if (["report", "done-review", "trace"].includes(command)) {
    const todo = match(scoped, args[1]);
    if (!todo) throw new Error("Tâche introuvable (référence, id ou extrait de texte attendu).");
    const summary = args.slice(2).join(" ").trim();
    if (!summary) throw new Error("Usage: node scripts/noyau-todo.mjs report <ref> \"Modifications effectuées\"");
    const commit = await headCommit();
    const [fullCommit, branch] = await Promise.all([gitLine(["rev-parse", "HEAD"]), workBranch()]);
    // Suivi concis: une ligne, commit court en preuve.
    const text = `${stamp()}${commit ? ` · ${commit.split(" ")[0]}` : ""} · ${summary}`.slice(0, 220);
    await api(`/api/todos/${encodeURIComponent(todo.id)}/comments`, { method: "POST", body: JSON.stringify({ text, author: agentName, authorKind: "agent" }) });
    const reviewCol = (view.columns || []).find((c) => c.id === "review" || c.kind === "review");
    const isReviewEnabled = reviewCol ? reviewCol.enabled !== false : true;
    const targetStatus = isReviewEnabled ? "review" : "done";
    // The commit is the evidence: once it reaches the default branch, Noyau closes the task by itself.
    await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify({ status: targetStatus, ...(fullCommit ? { commit: fullCommit } : {}), ...(branch ? { branch } : {}) }) });
    print({ reported: reference(todo.id), status: targetStatus, commit, ...(branch ? { branch } : {}), text: todo.text });
  } else if (["pr", "link-pr"].includes(command)) {
    const todo = match(scoped, args[1]);
    if (!todo) throw new Error("Tâche introuvable (référence, id ou extrait de texte attendu).");
    const value = String(args[2] || "").trim();
    const number = Number(value.match(/(?:pull|merge_requests)\/(\d+)/)?.[1] || value.replace(/^[#!]/, ""));
    if (!Number.isInteger(number) || number <= 0) throw new Error("Usage: node scripts/noyau-todo.mjs pr <ref> <numéro|url>");
    const url = /^https:\/\//.test(value) ? value : undefined;
    const reviewCol = (view.columns || []).find((c) => c.id === "review" || c.kind === "review");
    const isReviewEnabled = reviewCol ? reviewCol.enabled !== false : true;
    const branch = await workBranch();
    await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify({ pr: { number, url, provider: /merge_requests/.test(value) ? "gitlab" : "github" }, ...(branch ? { branch } : {}), ...(isReviewEnabled ? { status: "review" } : {}) }) });
    print({ linked: reference(todo.id), pr: number, text: todo.text });
  } else if (["find", "search"].includes(command)) {
    const todo = match(scoped, args.slice(1).join(" "));
    print(todo ? { ref: reference(todo.id), id: todo.id, ...(todo.key ? { key: todo.key } : {}), text: todo.text, status: todo.status, ...(todo.branch ? { branch: todo.branch } : {}), ...(todo.pr ? { pr: todo.pr } : {}), comments: todo.comments || [] } : null);
  } else {
    print(`Usage: node scripts/noyau-todo.mjs [list [--free] | take <ref> | start <ref> | free <ref> | add <texte> | comment <ref> <texte> | status <ref> <zone> | report <ref> <texte> | pr <ref> <n> | find <recherche>]
- list                       : Tâches du projet du dossier courant, avec leur référence courte (*XXXX) ou leur clé (NOY-12).
- take <ref> / start <ref>   : Prend la tâche : liée à ce fil, passe « En cours » (start enregistre aussi la branche).
- add "Texte" [--start]      : Crée une tâche ; si une tâche ouverte proche existe, la demande y est ajoutée (linked). --start la prend aussitôt.
- pr <ref> <numéro|url>      : Lie une PR/MR ; sa fusion terminera la tâche.
- comment <ref> "Suivi"      : Commentaire horodaté, une phrase courte (220 caractères max).
- status <ref> review        : Déplace la tâche (« done » réservé à la validation utilisateur).
- report <ref> "Modifs"      : Une ligne (date, commit, résumé bref) puis passe la tâche en « À tester ».
- find "mots clés"           : Retrouve une tâche et ses commentaires.`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
