#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { print } from "./agent-cli.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveAgentTarget } from "../packages/shared/agent-target.js";
import { MEMORY_ACTIONS, MEMORY_HELP, memoryAction } from "./agent-memory-cli.mjs";
import { readBrowserChange, readCommentChange, readPlaybookChange, readSocialChange } from "./agent-changes-cli.mjs";
import { agentContext } from "../apps/server/agent-context.js";
import { messageText } from "../apps/server/sessions/inbox-line.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
let callerSessionId = process.env.NOYAU_SESSION_ID;
// A timer or a script run in an agent's folder is not that agent: the folder only tells its account and project.
let isCallerGuessed = false;
const args = process.argv.slice(2);
const command = (args[0] || "list").toLowerCase();
// <agent> --project <id|name>: the agent of that project. Read right after the agent only, never inside a message.
const NAMES_AN_AGENT = ["send", "msg", "message", "tell", "read", "context", "view", "get", "stop", "delete", "kill", "rm", "restart", "model", "engine", "switch", "alias", "rename", "renommer", "memory", "memoire"];
const targetProject = NAMES_AN_AGENT.includes(command) && args[2] === "--project" ? args.splice(2, 2)[1] : null;

async function getClient() {
  // Agent-specific token (tied to its account) before the machine key; in a sandbox, the context comes from the API.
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
      isCallerGuessed = true;
    }
  }

  const profileId = callerSessionId ? sessions[callerSessionId]?.profileId || "" : "";
  const callerName = callerSessionId ? sessions[callerSessionId]?.name || null : null;

  async function api(pathname, { project = targetProject, ...options } = {}) {
    const scope = project && pathname.startsWith("/api/agent-tools/agents/") ? `${pathname.includes("?") ? "&" : "?"}project=${encodeURIComponent(project)}` : "";
    const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}${pathname}${scope}`, {
      ...options,
      headers: {
        authorization: token ? `Bearer ${token}` : "",
        "content-type": "application/json",
        ...(profileId ? { "x-noyau-profile": profileId } : {}),
        ...(options.headers || {}),
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
    return payload;
  }

  return { api, token, sessions, profileId, callerSessionId, callerName, cwd };
}

// One line on stderr so the JSON on stdout stays parseable.
function printEngineFallback({ from, to, reason }, name = null) {
  process.stderr.write(`Engine fallback${name ? ` for ${name}` : ""}: ${from} -> ${to} (${reason}). Pass --engine-strict to keep ${from}.\n`);
}


try {
  const { api, token, sessions, profileId, callerSessionId, callerName, cwd } = await getClient();
  // Same rules as the server, for the commands that look the agent up in the list.
  const findAgent = (agents, target) => {
    const caller = callerSessionId ? sessions[callerSessionId] : null;
    return resolveAgentTarget(agents, target, { callerProjectId: caller ? caller.projectId || null : undefined, project: targetProject });
  };

  if (["list", "ls", "status", "agents"].includes(command)) {
    const res = await api("/api/agent-tools/agents");
    print(res.agents || []);
  } else if (command === "team" || command === "equipe") {
    // Launches several agents at once on a topic: each knows the topic, its teammates and who to report to.
    let topic = null, assistant = null, model = null, project = null, worktree = null, cwd = null, capPercent = null, planFirst = false, engineStrict = false;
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
      else if (rest[i] === "--engine-strict") engineStrict = true;
    }
    if (!topic || members.length < 2 || members.length > 8 || members.some((member) => !member.name)) throw new Error("Usage: node scripts/noyau-agent.mjs team --topic 'Topic' --agent 'Name:prompt' --agent 'Name:prompt' [--assistant claude [--engine-strict]] [--project X] [--cwd directory] [--worktree|--local] [--plan] [--budget <% of weekly limit>] (2 to 8 agents)");
    const res = await api("/api/agent-tools/team", { method: "POST", body: JSON.stringify({ topic, members, assistant, model, projectId: project, worktree, planFirst, engineStrict, cwd, capPercent, callerSessionId, callerName }) });
    const created = res.agents || [];
    for (const agent of created) if (agent.engineFallback) printEngineFallback(agent.engineFallback, agent.name);
    for (const agent of created) if (agent.launchError) { process.stderr.write(`Launch failed for ${agent.name}: ${agent.launchError.engine} did not start (${agent.launchError.message}).\n`); process.exitCode = 1; }
    print({ success: true, topic, agents: created, team: res.team || null, next: `To follow progress: node ${import.meta.filename} wait ${created.map((agent) => agent.id).join(" ")}` });
  } else if (command === "wait" || command === "attendre") {
    // Waits for the agents to finish their turn then returns their last reply: the parent gets the results at once.
    const rest = args.slice(1);
    let timeout = 1800;
    const targets = [];
    for (let i = 0; i < rest.length; i++) { if (rest[i] === "--timeout") timeout = Math.max(10, Math.min(7200, Number(rest[++i]) || 1800)); else targets.push(rest[i]); }
    if (!targets.length) throw new Error("Usage: node scripts/noyau-agent.mjs wait <agent> [agent...] [--timeout seconds]");
    const deadline = Date.now() + timeout * 1000;
    const busy = new Set(["working", "limited"]);
    let agents = [];
    const known = (await api("/api/agent-tools/agents")).agents || [];
    for (const [index, target] of targets.entries()) {
      // An agent that is gone is reported as missing below; a name that needs a choice stops here.
      try { targets[index] = findAgent(known, target).sessionId; } catch (error) { if (error.statusCode !== 404) throw error; }
    }
    while (true) {
      const list = (await api("/api/agent-tools/agents")).agents || [];
      agents = targets.map((target) => list.find((agent) => [agent.id, agent.sessionId, ...(agent.aliases || [])].includes(target)) || { id: target, status: "missing" });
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
    // null: the project decides (defaultWorktree in noyau.json or its settings).
    let worktree = null;
    let planFirst = false;
    let engineStrict = false;

    const rest = args.slice(1);
    // fork <agent> [prompt]: new agent that inherits the whole thread of the given agent.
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
      } else if (arg === "--engine-strict") {
        engineStrict = true;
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
      engineStrict,
      callerSessionId,
      callerName,
    };

    const res = await api("/api/agent-tools/agents/create", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (res.engineFallback) printEngineFallback(res.engineFallback, res.agent?.name);
    print(res);
    if (res.launchError) { process.stderr.write(`Launch failed: ${res.launchError.engine} did not start (${res.launchError.message}). The agent is kept with this error.\n`); process.exitCode = 1; }
  } else if (["assign", "attach", "set-project"].includes(command)) {
    const target = args[1];
    const project = args[2];
    if (!target || !project) throw new Error("Usage: node scripts/noyau-agent.mjs assign 'Agent name or ID' 'Project name or ID'");
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/assign-project`, {
      method: "POST",
      body: JSON.stringify({ project }),
    });
    print(res);
  } else if (["stop", "delete", "kill", "rm"].includes(command)) {
    const target = args[1];
    if (!target) throw new Error("Usage: node scripts/noyau-agent.mjs stop 'Agent name or ID'");
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/stop`, {
      method: "POST",
    });
    print(res);
  } else if (command === "restart") {
    const target = args[1];
    if (!target) throw new Error("Usage: node scripts/noyau-agent.mjs restart 'Agent name or ID'");
    print(await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/restart`, { method: "POST" }));
  } else if (command === "models") {
    const engine = args[1];
    const query = engine ? `?engine=${encodeURIComponent(engine)}` : "";
    const { engines = [] } = await api(`/api/agent-tools/models${query}`);
    for (const item of engines) {
      process.stdout.write(`${item.engine}${item.default ? ` (default: ${item.default})` : ""}\n`);
      if (!item.models.length) process.stdout.write("  (not installed or list unavailable)\n");
      for (const model of item.models) process.stdout.write(`  ${model.id}  ${model.label}${model.efforts?.length ? `  efforts: ${model.efforts.join(", ")}${model.effortInId ? " (append -<effort> to the id)" : ""}` : ""}\n`);
    }
  } else if (command === "model") {
    const [target, model] = args.slice(1);
    const usage = "Usage: node scripts/noyau-agent.mjs model 'Agent name or ID' <model id from 'models'> [--effort <level>]";
    if (!target || !model || model.startsWith("--")) throw new Error(usage);
    const index = args.indexOf("--effort");
    const effort = index > 0 ? args[index + 1] : undefined;
    const { agents = [] } = await api("/api/agent-tools/agents");
    const agent = findAgent(agents, target);
    print(await api(`/api/sessions/${encodeURIComponent(agent.sessionId || agent.id)}/engine-options`, {
      method: "POST",
      body: JSON.stringify({ model, ...(effort ? { effort } : {}) }),
    }));
  } else if (command === "engine" || command === "switch") {
    const [target, engine] = args.slice(1);
    const usage = "Usage: node scripts/noyau-agent.mjs engine 'Agent name or ID' claude|codex|antigravity [--model <id>] [--effort <level>] [--account <claudeAccountId>]";
    if (!target || !["claude", "codex", "antigravity"].includes(engine)) throw new Error(usage);
    const option = (name) => { const index = args.indexOf(`--${name}`); return index > 0 ? args[index + 1] : undefined; };
    const { agents = [] } = await api("/api/agent-tools/agents");
    const agent = findAgent(agents, target);
    // Same engine: only the model changes, in place (a switch to the engine it already runs is refused).
    if (agent.assistant === engine) {
      if (!option("model")) throw new Error(`${agent.name} already runs on ${engine}. To change its model: node scripts/noyau-agent.mjs model '${agent.name}' <id from 'models ${engine}'>`);
      print(await api(`/api/sessions/${encodeURIComponent(agent.sessionId || agent.id)}/engine-options`, {
        method: "POST",
        body: JSON.stringify({ model: option("model"), ...(option("effort") ? { effort: option("effort") } : {}) }),
      }));
    } else {
      print(await api(`/api/sessions/${encodeURIComponent(agent.sessionId || agent.id)}/migrate`, {
        method: "POST",
        body: JSON.stringify({ target: engine, model: option("model"), effort: option("effort"), claudeAccountId: option("account") }),
      }));
    }
  } else if (command === "alias") {
    const [target, alias] = args.slice(1);
    if (!target || !alias) throw new Error("Usage: node scripts/noyau-agent.mjs alias 'Stable ID or name' 'Verified former ID'");
    print(await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/aliases`, {
      method: "POST",
      body: JSON.stringify({ alias }),
    }));
  } else if (command === "rename" || command === "renommer") {
    const [target, ...words] = args.slice(1);
    const name = words.join(" ").trim();
    if (!target || !name) throw new Error("Usage: node scripts/noyau-agent.mjs rename 'Stable ID or name' 'New name'");
    print(await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/name`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }));
  } else if (command === "chrome") {
    if (!callerSessionId) throw new Error("Only Claude agents launched by Noyau can use this command.");
    const action = args.includes("--release") ? "release" : args.includes("--status") ? "status" : "acquire";
    const limitAt = args.indexOf("--timeout");
    const deadline = Date.now() + 1000 * Math.max(30, Math.min(7200, Number(limitAt > 0 ? args[limitAt + 1] : 1800) || 1800));
    let res = await api("/api/agent-tools/chrome", { method: "POST", body: JSON.stringify({ callerSessionId, action, restart: args.includes("--restart") }) });
    // --wait: stays in the queue until its turn, without touching the browser.
    while (action === "acquire" && res.waiting && args.includes("--wait") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      res = await api("/api/agent-tools/chrome", { method: "POST", body: JSON.stringify({ callerSessionId, action, restart: args.includes("--restart") }) });
    }
    if (action !== "acquire") { print(res); process.exit(0); }
    if (res.waiting) { print(`WAIT, position ${res.position}${res.holder ? ` (Chrome held by '${res.holder}')` : ""}\n${(res.next || []).map((line) => `- ${line}`).join("\n")}`); process.exit(2); }
    if (res.isReplaced || res.isUnsupported) { print(`KO · ${res.next.join("\n")}`); process.exit(1); }
    print(`${res.ok ? "OK" : "KO"}${res.connected ? " · extension connected" : ""} · account ${res.account || "unknown"} · profile ${res.profile || "none"}${res.chromeFlag === false ? " · session started without --chrome" : ""}\n${(res.next || []).map((line) => `- ${line}`).join("\n")}`);
    if (!res.ok) process.exitCode = 1;
  } else if (command === "memory" || command === "memoire") {
    const target = args[1] === "self" ? process.env.NOYAU_SESSION_ID : args[1];
    const action = args[2] || "read";
    if (!target || !["read", "note", "set", "list", "edit", "delete", "archive", "unarchive", ...MEMORY_ACTIONS].includes(action)) throw new Error("Usage: node scripts/noyau-agent.mjs memory <agent|self> [read [--full] | work | search | recall | project | note <text> | set <notes> | list | edit <id> <text> | delete <id> | archive <id> | unarchive <id>]");
    const pathname = `/api/agent-tools/agents/${encodeURIComponent(target)}/memory`;
    if (action === "read") print((await api(args.includes("--full") ? pathname : `${pathname}?view=brief`)).text);
    else if (MEMORY_ACTIONS.includes(action)) print(await memoryAction({ api, pathname, action, args: args.slice(3) }));
    else if (action === "list") {
      const notes = await api(`${pathname}/notes`);
      const metadata = (item) => ({ id: item.id, date: item.createdAt || null, size: String(item.text || "").length, inferred: Boolean(item.inferred), ...(item.archivedAt ? { archivedAt: item.archivedAt } : {}) });
      print({ revision: notes.revision, active: notes.active.map(metadata), archived: notes.archived.map(metadata) });
    } else if (["edit", "delete", "archive", "unarchive"].includes(action)) {
      const id = args[3]; const text = args.slice(4).join(" ");
      if (!id || (action === "edit" && !text.trim())) throw new Error("Missing note ID or text.");
      const notes = await api(`${pathname}/notes`);
      const state = await api(`${pathname}/notes/${encodeURIComponent(id)}`, { method: "POST", headers: process.env.NOYAU_SESSION_ID && process.env.NOYAU_SESSION_ID === callerSessionId ? { "x-noyau-caller": callerSessionId } : {}, body: JSON.stringify({ action, text, revision: notes.revision }) });
      print({ success: true, id: state.agentId, revision: state.revision });
    } else {
      const text = args.slice(3).join(" ").trim();
      if (!text && action === "note") throw new Error("Empty memory note.");
      const state = await api(pathname, { method: "PUT", headers: process.env.NOYAU_SESSION_ID && process.env.NOYAU_SESSION_ID === callerSessionId ? { "x-noyau-caller": callerSessionId } : {},
        body: JSON.stringify({ text, append: action === "note" }) });
      print({ success: true, id: state.agentId, revision: state.revision, ...(state.hint ? { hint: state.hint } : {}) });
    }
  } else if (command === "vault" || command === "coffre") {
    // No subcommand prints a value: inject writes it server-side into the .env of the agent's project.
    const action = (args[1] || "list").toLowerCase();
    const caller = callerSessionId ? { "x-noyau-caller": callerSessionId } : {};
    const option = (name) => { const index = args.indexOf(`--${name}`); return index > 0 ? args.splice(index, 2)[1] : undefined; };
    if (action === "list") print(await api("/api/vault/names", { headers: caller }));
    else if (action === "request") {
      const note = option("note");
      const [, , service, ...names] = args;
      if (!service || !names.length) throw new Error("Usage: vault request <service> <secret name> [additional names] [--note \"reason\"]");
      print(await api("/api/vault/requests", { method: "POST", headers: caller, body: JSON.stringify({ service, names, note }) }));
    } else if (action === "inject") {
      const file = option("file") || ".env";
      const [, , entry, name, key] = args;
      if (!entry || !name || !key) throw new Error("Usage: vault inject <service|id> <secret name> <VARIABLE_ENV> [--file .env.local]");
      if (!callerSessionId) throw new Error("Run vault inject from a Noyau agent in its project directory.");
      print(await api("/api/vault/inject", { method: "POST", headers: caller, body: JSON.stringify({ entry, name, key, file }) }));
    } else if (action === "set") {
      // The value never goes on the command line (ps, shell history): it comes from stdin or an environment variable.
      const fromEnv = option("from-env");
      const stdin = args.includes("--stdin");
      const [, , entry, name] = args.filter((arg) => arg !== "--stdin");
      if (!entry || !name || (!fromEnv && !stdin)) throw new Error("Usage: vault set <service|id> <secret name> (--stdin | --from-env VARIABLE)");
      let value = fromEnv ? process.env[fromEnv] : "";
      if (stdin) { const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk); value = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, ""); }
      if (!value) throw new Error(fromEnv ? `${fromEnv} is empty or not set.` : "Nothing on stdin.");
      print(await api("/api/vault/secrets", { method: "POST", headers: caller, body: JSON.stringify({ entry, name, value }) }));
    } else throw new Error("Usage: vault list | vault request <service> <name...> [--note text] | vault inject <service|id> <name> <VARIABLE> [--file .env] | vault set <service|id> <name> (--stdin | --from-env VARIABLE)");
  } else if (command === "plugins" || command === "plugin") {
    const usage = "Usage: plugins list | plugins install <id> | plugins update <id> | plugins enable <id> | plugins disable <id> | plugins connect <plugin> <service> --vault <entry> <secret> [--project <id|exact name>] [--no-wait] | plugins request <request id>";
    const action = (args[1] || "list").toLowerCase();
    if (action === "list") print(await api("/api/agent/plugins"));
    else if (["install", "update", "enable", "disable"].includes(action) && args[2]) {
      print(await api(`/api/agent/plugins/${encodeURIComponent(args[2])}/${action}`, { method: "POST", body: "{}" }));
    } else if (action === "request" && args[2]) {
      print((await api(`/api/agent/plugin-connections/${encodeURIComponent(args[2])}`)).request);
    } else if (action === "connect") {
      const noWait = args.includes("--no-wait");
      const rest = args.slice(2).filter((arg) => arg !== "--no-wait");
      const at = rest.indexOf("--vault");
      const [entry, secret] = at < 0 ? [] : rest.splice(at, 3).slice(1);
      const projectAt = rest.indexOf("--project");
      const [, project] = projectAt < 0 ? [] : rest.splice(projectAt, 2);
      const [plugin, service] = rest;
      if (!plugin || !service || !entry || !secret || (projectAt >= 0 && !project)) throw new Error(usage);
      let { request } = await api(`/api/agent/plugins/${encodeURIComponent(plugin)}/connect`, { method: "POST", body: JSON.stringify({ service, entry, secret, project }) });
      if (!noWait) {
        process.stderr.write(`Waiting for your owner to allow it on the card in this conversation (request ${request.id}).\n`);
        while (request.status === "waiting") ({ request } = await api(`/api/agent/plugin-connections/${encodeURIComponent(request.id)}?wait=50000`));
        if (request.status !== "allowed") process.exitCode = 2;
      }
      print(request);
    } else throw new Error(usage);
  } else if (command === "changes" || command === "change") {
    const usage = "Usage: changes list | changes comments --network <name> [--on|--off] [--mode <mode>] [--daily-max <n>] [--account <name>] [--own-on|--own-off] [--own-mode <mode>] [--own-daily-max <n>] [--network <name> ...] [--topics \"a, b\"] [--no-wait] | changes playbook <id> [--set <question>=<answer> ...] [--no-wait] | changes browser [--no-wait] | changes social [--add <network>:<handle> ...] [--remove <network>:<handle> ...] [--no-wait] | changes request <request id>";
    const readers = { comments: readCommentChange, playbook: readPlaybookChange, browser: readBrowserChange, social: readSocialChange };
    const action = (args[1] || "list").toLowerCase();
    if (action === "list") print(await api("/api/agent/changes"));
    else if (action === "request" && args[2]) print((await api(`/api/agent/changes/${encodeURIComponent(args[2])}`)).request);
    else if (Object.hasOwn(readers, action)) {
      const { change, isWaiting } = readers[action](args.slice(2), usage);
      let { request } = await api("/api/agent/changes", { method: "POST", body: JSON.stringify({ kind: action, change }) });
      if (isWaiting) {
        process.stderr.write(`Waiting for your owner to allow it on the card in this conversation (request ${request.id}).\n`);
        while (request.status === "waiting") ({ request } = await api(`/api/agent/changes/${encodeURIComponent(request.id)}?wait=50000`));
        if (request.status !== "allowed") process.exitCode = 2;
      }
      print(request);
    } else throw new Error(usage);
  } else if (command === "ai" || command === "ia") {
    // Shared AI jobs: Noyau picks the worker (GPU PC, local, then agy as fallback) and keeps a single task per worker.
    const action = (args[1] || "workers").toLowerCase();
    const caller = callerSessionId ? { "x-noyau-caller": callerSessionId } : {};
    const rest = args.slice(2);
    const flag = (name) => { const index = rest.indexOf(`--${name}`); if (index < 0) return false; rest.splice(index, 1); return true; };
    const option = (name) => { const index = rest.indexOf(`--${name}`); return index >= 0 ? rest.splice(index, 2)[1] : undefined; };
    const options = (name) => { const values = []; for (let value; (value = option(name)) !== undefined;) values.push(value); return values; };
    const usage = "Usage: ai run <capability> [--input f]... [--mask f] [--prompt \"...\"] [--param key=value]... [--out file|directory] [--priority high|normal|low] [--worker name] [--no-fallback] [--no-wait] | ai status <id> | ai wait <id> [--out ...] | ai jobs | ai cancel <id> | ai workers";
    const download = async (job, out) => {
      const target = path.resolve(out || ".");
      const single = job.outputs.length === 1 && /\.\w{2,5}$/.test(target) && !(await fs.stat(target).then((stat) => stat.isDirectory(), () => false));
      if (!single) await fs.mkdir(target, { recursive: true });
      const written = [];
      for (const output of job.outputs) {
        const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}/api/ai/jobs/${job.id}/outputs/${encodeURIComponent(output.name)}`, { headers: { authorization: token ? `Bearer ${token}` : "", ...(profileId ? { "x-noyau-profile": profileId } : {}), ...caller } });
        if (!response.ok) throw new Error(`Could not download ${output.name} (${response.status}).`);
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
        if (job.status === "failed" || job.status === "canceled") throw new Error(`Job ${id} ${job.status === "failed" ? `failed: ${job.error}` : "canceled"}.`);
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
      for (const pair of options("param")) { const at = pair.indexOf("="); if (at < 1) throw new Error(`--param expects key=value: ${pair}`); params[pair.slice(0, at)] = pair.slice(at + 1); }
      if (prompt) params.prompt = prompt;
      const capability = rest[0];
      if (!capability || rest.length > 1) throw new Error(usage);
      const inputs = [];
      for (const [role, files] of [["image", inputFiles], ["mask", masks]]) for (const file of files) inputs.push({ name: path.basename(file), role, base64: (await fs.readFile(file)).toString("base64") });
      const job = await api("/api/ai/jobs", { method: "POST", headers: caller, body: JSON.stringify({ capability, params, inputs, priority, worker, noFallback }) });
      if (noWait) print({ id: job.id, status: job.status, position: job.position, next: `node ${path.join(root, "scripts/noyau-agent.mjs")} ai wait ${job.id} --out <directory>` });
      else print(await wait(job.id, out));
    } else throw new Error(usage);
  } else if (["read", "context", "view", "get"].includes(command)) {
    const target = args[1];
    if (!target) throw new Error("Usage: node scripts/noyau-agent.mjs read 'Name or ID de l agent'");
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/context`);
    print(res);
  } else if (command === "inbox") {
    if (!callerSessionId || isCallerGuessed) throw new Error("inbox reads the messages of the agent that runs it: run it from a Noyau agent.");
    const box = await api("/api/agent-tools/inbox", { method: "POST", body: JSON.stringify({ callerSessionId }) });
    if (!box.messages.length) process.stdout.write("No message waiting.\n");
    for (const message of box.messages) process.stdout.write(`${messageText(message)}\n\n`);
    if (box.left) process.stdout.write(`${box.left} more message(s) waiting: run inbox again.\n`);
    // Read only once printed: a command cut before this gets them again.
    if (box.messages.length) await api("/api/agent-tools/inbox/ack", { method: "POST", body: JSON.stringify({ callerSessionId, ids: box.messages.map((message) => message.id) }) });
  } else if (["send", "msg", "message", "tell"].includes(command)) {
    const target = args[1];
    const message = args.slice(2).join(" ").trim();
    if (!target || !message) throw new Error("Usage: node scripts/noyau-agent.mjs send 'Name or ID' [--project 'Project name or ID'] 'Message'");
    // A guessed caller never signs: the script does, and names are still looked up in the project of its folder.
    const sender = !callerSessionId || isCallerGuessed ? { callerName: `a script in ${cwd}` } : { callerSessionId, callerName };
    const folderProject = isCallerGuessed && !process.env.NOYAU_AGENT_TOKEN ? sessions[callerSessionId]?.projectId : null;
    const res = await api(`/api/agent-tools/agents/${encodeURIComponent(target)}/send`, {
      method: "POST",
      project: targetProject || folderProject,
      body: JSON.stringify({ message, ...sender }),
    });
    if (res.otherProject) process.stderr.write(`Sent to another project: ${res.otherProject}\n`);
    if (res.boxed) res.note = "In the agent's inbox: it reads it from there. Do not resend it.";
    else if (res.held) res.note = "Message queued (the user is typing or a previous message is being sent). It will be delivered automatically. Do not resend it.";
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
    if (!filePath || !targetProject) throw new Error("Usage: node scripts/noyau-agent.mjs putfile <file-path> <projectId>");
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
    if (!response.ok) throw new Error(payload.error || `Error ${response.status}`);
    print(payload);
  } else {
    print(`Usage: node scripts/noyau-agent.mjs [create | assign | stop | restart | list | read | send | inbox | find | rename | alias | engine | models | model | memory | files | putfile | vault | plugins | ai]
- create [--name <name>] [--prompt <text>] [--project <id|name>] [--assistant codex|claude|antigravity [--engine-strict]] [--model <id>] [--cwd <dir>] [--yolo|--no-yolo]
  Create a Noyau agent for a project with an initial prompt (inherits the yolo/dangerous permission by default).
  Without --assistant, Noyau picks the first engine/account with quota (codex > claude > antigravity). With --assistant,
  an engine out of quota falls back to the next one with quota; add --engine-strict only when the founder named the engine.
- assign <agent> <project>   : Assign an existing agent to a project by name or ID.
- stop <agent>              : Archive the agent's conversation, then close it (it can be restored from the archived agents). Close the agents you created once their work is merged or delivered.
- restart <agent>           : Relaunch an idle agent on the same conversation (after a new sign-in, or when its CLI is stuck).
- engine <agent> <claude|codex|antigravity> [--model <id>] [--effort <level>] [--account <id>]
                            : Move the agent to another engine; it keeps its ID, memory and conversation.
- models [claude|codex|antigravity] : The real model ids per engine. Run it before any --model or model:
                            never guess or invent a model id; an unknown id is refused.
- model <agent> <model id> [--effort <level>] : Change the model of an agent on its current engine.
- list                      : List agents (stable ID, session ID, current engine, former IDs, project, and status).
- rename <agent> <new name> : Rename the agent without changing its stable ID, aliases, or memory.
- alias <agent> <formerId>   : Attach a verified former ID (owner only; duplicates are rejected).
- memory <agent|self> read  : Read what matters now in the agent's shared memory, whatever its engine; --full prints everything.
${MEMORY_HELP}
- memory <agent|self> note "Text" : Add what will still be true in a month; progress goes in work and archives itself here. Do not include secrets.
- memory <agent|self> set "Notes"  : Replace durable notes without removing the handoff or automatic notes.
- memory <agent|self> list : List IDs, dates, and sizes for active and archived notes.
- memory <agent|self> edit <id> "Text" : Edit a specific note.
- memory <agent|self> delete <id> | archive <id> | unarchive <id> : Delete, archive, or unarchive a note.
- read "Name or ID"          : Show recent messages, context, and project files.
- inbox                     : Read the messages other agents left for you (when Noyau says you have some).
- send "Name or ID" "Message": Send a message, task, or context directly to the agent.
                            Everywhere, an agent is an exact ID or an exact name. A name is looked up in your own project;
                            for another project write <agent> --project <id|name>, or give the ID. Nothing is ever guessed.
- find "keywords"          : Find agents by name, project, or keyword.
- files [projectId]         : List the project's shared files.
- putfile <file> <projId>: Upload a local file to the project's shared space.
- vault list                : List vault entries for your project (service and secret names, never values). noAddress: nothing of this entry is typed in a page before the owner fills in its URL.
- vault request <service> <name...> [--note text] : Ask the founder for a missing credential in your project's vault (they enter the value in Noyau).
- vault inject <service|id> <name> <VARIABLE> [--file .env] : Write the value to a Git-ignored .env file without displaying it. Whoever can read that file can read the value: do not open it.
- vault set <service|id> <name> (--stdin | --from-env VARIABLE) : Store a value you already hold (e.g. cv-secret get X | ... --stdin) without displaying it. Fills a missing value only; replacing one is the founder's.
- plugins list              : List installed plugins and the signed Noyau catalogue (if your owner lets agents manage plugins).
- plugins install <id> | update <id> | enable <id> | disable <id> : Manage a catalogue plugin. Other sources, new permissions and uninstalling stay with your owner.
- plugins connect <plugin> <service> --vault <entry> <secret> [--project <id|exact name>] [--no-wait]
                            : Connect a service with a value of your project's vault. Your owner allows or refuses it on a card
                              in this conversation; you only learn allowed, refused, failed or expired, never the value.
                              --project asks the plugin to keep the key for that project only; without it, the plugin's usual connection.
- plugins request <request id> : Read the outcome of a connect request again.
- changes list              : Settings of your project you can ask your owner to change, as they are now, with the modes and accounts to choose from.
- changes comments --network <name> [--on|--off] [--mode <mode>] [--daily-max <n>] [--account <name>] [--own-on|--own-off] [--own-mode <mode>] [--own-daily-max <n>] [--network <name> ...] [--topics "a, b"] [--no-wait]
                            : Ask for a change of Useful comments; the options after a --network are for that network, --own-... for the answers under your own posts.
                              Your owner reads the exact effect on a card in this conversation and allows or refuses it: never send them to the settings.
                              After a refusal, do not ask again until they write to you here.
- changes playbook <id> [--set <question>=<answer> ...] [--no-wait]
                            : Ask to start a playbook of this project, on the same kind of card. One that needs your owner's browser, or a key created with them, is only prepared: they press Start there.
- changes browser [--no-wait]
                            : Ask for a Google Chrome of this project's own, on the same kind of card. Your owner signs in to its accounts there.
- changes social [--add <network>:<handle> ...] [--remove <network>:<handle> ...] [--no-wait]
                            : Ask to follow an account in Social for this project, or to stop, on the same kind of card. Removing one deletes its saved figures for good.
- changes request <request id> : Read the outcome of a change request again.
- ai workers                : List AI workers (GPU PC, local, and agy as fallback), their status, and capabilities.
- ai run <capability> [--input img] [--mask img] [--prompt "..."] [--param key=value] [--out file|directory] [--priority high|normal|low] [--worker name] [--no-fallback] [--no-wait]
                            : Start an AI job (image.generate, image.edit, image.text-remove, image.inpaint, image.upscale, and more) and download the result.
- ai status <id> | ai wait <id> [--out ...] | ai jobs | ai cancel <id> : Monitor or manage the AI job queue.`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
