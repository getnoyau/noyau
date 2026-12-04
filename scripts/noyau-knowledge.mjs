#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
// Read-only access for agents to the knowledge sources (public Google Drive, Notion) installed as project modules.
// Goes through the API with the agent's own token: it sees only the modules its account reaches, sandboxed or not.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../apps/server/agent-context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.NOYAU_DATA_DIR || path.join(root, ".data");
const apiUrl = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";

const args = process.argv.slice(2);
const projectFlag = args.indexOf("--project");
const projectFilter = projectFlag >= 0 ? String(args.splice(projectFlag, 2)[1] || "").toLowerCase() : "";
const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

try {
  const { token } = await agentContext({ dataDir });
  if (!token) throw new Error("Noyau token missing (NOYAU_AGENT_TOKEN).");
  const get = async (pathname, query = {}) => {
    const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value)).toString();
    const response = await fetch(`${apiUrl}${pathname}${search ? `?${search}` : ""}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
    return payload;
  };
  const [{ modules = [] }, { projects = [] }] = await Promise.all([get("/api/modules"), get("/api/projects")]);
  const projectName = (id) => String(projects.find((project) => project.id === id)?.name || "").toLowerCase();
  const installed = modules.filter((module) => module?.knowledge?.provider
    && (!projectFilter || module.projectId?.toLowerCase() === projectFilter || projectName(module.projectId) === projectFilter));
  const byKind = (kind) => installed.filter((module) => (kind === "notion" ? module.knowledge.provider === "notion" : module.knowledge.provider !== "notion"));
  const knowledge = (module, suffix = "", query) => get(`/api/modules/${encodeURIComponent(module.id)}/knowledge${suffix}`, query);
  const label = (module) => ({ provider: module.id.split("--").pop(), module: module.id, project: module.projectId });

  const command = args[0] || "list";
  const provider = ["drive", "notion", "all"].includes(args[1]) ? args[1] : "all";
  const offset = provider === "all" && !["drive", "notion", "all"].includes(args[1]) ? 1 : 2;
  const selected = () => (provider === "all" ? installed : byKind(provider));

  if (!installed.length) throw new Error("No knowledge source installed (Google Drive or Notion module).");
  if (command === "status") {
    print(selected().map((module) => ({ ...label(module), ...module.knowledge.status })));
  } else if (command === "list") {
    const results = [];
    for (const module of selected()) results.push({ ...label(module), ...(await knowledge(module, "", { folderId: args[offset] })) });
    print(results);
  } else if (command === "search") {
    const query = args.slice(offset).join(" ").trim();
    const results = [];
    for (const module of selected()) {
      try { results.push({ ...label(module), items: (await knowledge(module, "/search", { q: query })).items }); }
      catch (error) { results.push({ ...label(module), error: error.message, items: [] }); }
    }
    print(results);
  } else if (command === "read") {
    const module = byKind(provider === "notion" ? "notion" : "drive")[0];
    if (!module) throw new Error("The requested module is not installed.");
    print(await knowledge(module, "/content", { itemId: args[offset], kind: args[offset + 1] || (provider === "notion" ? "page" : "document") }));
  } else {
    throw new Error("Usage: [--project NAME] status | list [drive|notion] | search [drive|notion|all] KEYWORDS | read drive ID TYPE | read notion ID");
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
