// SPDX-License-Identifier: AGPL-3.0-only
// Tools and data sources are discovered by file: a feature adds tools/<group>.js and/or sources/<name>.js and touches nothing shared.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL_NAME = /^[a-z][a-z0-9_]{1,47}$/;
// Names the loop owns.
export const RESERVED = ["answer"];

const filesOf = (folder) => fs.readdirSync(path.join(HERE, folder)).filter((file) => file.endsWith(".js") && !file.endsWith(".test.js") && !file.startsWith("_")).sort();

export function checkTool(tool, where) {
  if (!tool || typeof tool !== "object") throw new Error(`${where}: a tool is an object`);
  if (!TOOL_NAME.test(tool.name || "")) throw new Error(`${where}: invalid tool name "${tool.name}" (snake_case)`);
  if (RESERVED.includes(tool.name)) throw new Error(`${where}: "${tool.name}" is reserved by the loop`);
  if (typeof tool.description !== "string" || tool.description.length < 10) throw new Error(`${where}: ${tool.name} needs a description the model can use`);
  if (!tool.args || typeof tool.args !== "object") throw new Error(`${where}: ${tool.name} needs args (name -> short type or description)`);
  if (typeof tool.run !== "function") throw new Error(`${where}: ${tool.name} needs run(args, ctx)`);
  return tool;
}

// Every tools/<group>.js exports `tools` (array) and optionally `dynamic(ctx)` (tools that depend on the person, like a plugin's declared queries).
export async function loadGroups() {
  const groups = [];
  const names = new Set();
  for (const file of filesOf("tools")) {
    const module = await import(pathToFileURL(path.join(HERE, "tools", file)).href);
    const tools = (module.tools || []).map((tool) => checkTool(tool, `tools/${file}`));
    for (const tool of tools) {
      if (names.has(tool.name)) throw new Error(`tools/${file}: duplicate tool "${tool.name}"`);
      names.add(tool.name);
    }
    groups.push({ file, tools, dynamic: typeof module.dynamic === "function" ? module.dynamic : null });
  }
  return groups;
}

// Every sources/<name>.js exports `source = { name, create(deps) -> async (filters) => rows }`: a read of the person's own data.
export async function loadSources(deps) {
  const data = {};
  for (const file of filesOf("sources")) {
    const { source } = await import(pathToFileURL(path.join(HERE, "sources", file)).href);
    if (!source || !/^[a-z][a-zA-Z0-9]{1,30}$/.test(source.name || "") || typeof source.create !== "function") throw new Error(`sources/${file}: export source = { name, create(deps) }`);
    if (data[source.name]) throw new Error(`sources/${file}: duplicate source "${source.name}"`);
    data[source.name] = source.create(deps);
  }
  return data;
}
