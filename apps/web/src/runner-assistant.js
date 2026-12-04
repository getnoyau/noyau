// SPDX-License-Identifier: AGPL-3.0-only
// Assistant « Partager un logiciel » : Noyau propose la commande, la machine du runner décide de partager.

export const SHARE_APPS = [
  {
    app: "blender", label: "Blender", group: "app", kind: "mcp", id: "blender", port: 9876, needs: "uvx",
    command: "uvx blender-mcp",
    steps: ["In Blender, install the Blender MCP add-on, then click “Connect to MCP server” (port 9876).", "Run the command below on the runner's machine."],
    use: "Agents get the blender__… tools (scene, objects, materials, rendering).",
  },
  {
    app: "unity", label: "Unity", group: "app", kind: "mcp", id: "unity", port: 6400,
    command: "<serveur MCP Unity>",
    steps: ["Add an MCP package for Unity to your project (Window › Package Manager) and start its bridge in the editor.", "Replace <serveur MCP Unity> with the stdio command given by the package, then run the command."],
    use: "Agents get the unity__… tools of the open editor.",
  },
  { app: "ollama", label: "Ollama", group: "model", kind: "http", id: "ollama", port: 11434, steps: ["Keep Ollama running on the runner's machine.", "Run the command below."], use: "Ollama API on a local Noyau port, key in the Authorization header." },
  { app: "lmstudio", label: "LM Studio", group: "model", kind: "http", id: "lmstudio", port: 1234, steps: ["In LM Studio, start the local server (Developer tab).", "Run the command below."], use: "OpenAI-compatible API on a local Noyau port." },
  { app: "llama", label: "llama-server", group: "model", kind: "http", id: "llama", port: 8080, steps: ["Start llama-server on the runner's machine.", "Run the command below."], use: "OpenAI-compatible API on a local Noyau port." },
  { app: "comfyui", label: "ComfyUI", group: "model", kind: "http", id: "comfyui", port: 8188, steps: ["Start ComfyUI on the runner's machine.", "Run the command below."], use: "ComfyUI API on a local Noyau port." },
];

// Emplacement du runner posé par install.sh / install.ps1 sur chaque système.
export function runnerCommand(os) {
  if (os === "win32") return { shell: "powershell", prefix: 'node "$env:LOCALAPPDATA\\noyau-runner\\noyau-runner.mjs"' };
  if (os === "darwin") return { shell: "bash", prefix: 'node "$HOME/Library/Application Support/noyau-runner/bin/noyau-runner.mjs"' };
  return { shell: "bash", prefix: "node ~/.local/share/noyau-runner/noyau-runner.mjs" };
}

export function shareCommand(item, os) {
  const { prefix } = runnerCommand(os);
  if (item.kind === "mcp") return `${prefix} share mcp ${item.id} --app ${item.app} --label "${item.label}" -- ${item.command}`;
  return `${prefix} share tcp ${item.id} 127.0.0.1:${item.port} --protocol http --app ${item.app} --label "${item.label}"`;
}

// Fusion du catalogue, de ce que la machine a repéré et de ce qu'elle partage déjà ; les logiciels présents d'abord.
export function assistantItems(runner) {
  const detected = new Map((runner?.detected || []).map((item) => [item.app, item]));
  const shared = new Set((runner?.resources || []).flatMap((resource) => [resource.app, resource.id]).filter(Boolean));
  const rank = { running: 0, installed: 1, absent: 2 };
  return SHARE_APPS.map((item, order) => {
    const found = detected.get(item.app);
    const state = found?.running ? "running" : found?.installed ? "installed" : "absent";
    const missing = item.needs && !detected.get(item.needs)?.installed ? item.needs : null;
    return { ...item, state, shared: shared.has(item.app) || shared.has(item.id), missing, order };
  }).sort((a, b) => Number(a.shared) - Number(b.shared) || rank[a.state] - rank[b.state] || a.order - b.order);
}

export function runnerState(runner, now = Date.now()) {
  if (runner.online) return { tone: "online", label: "Online" };
  if (!runner.lastSeenAt) return { tone: "never", label: "Never connected" };
  return { tone: "offline", label: "Offline", since: now - runner.lastSeenAt };
}

const OS_LABELS = { linux: "Linux", darwin: "macOS", win32: "Windows" };
export const osLabel = (os) => OS_LABELS[os] || os || "";

export function resourceSummary(resource, runner) {
  if (resource.kind === "mcp-stdio") return { type: "MCP", where: runner.mcp?.[resource.id] ? "outils MCP" : null };
  return { type: resource.protocol === "http" ? "HTTP" : "TCP", where: runner.endpoints?.[resource.id] || null };
}

export function secondsLeft(expiresAt, now = Date.now()) {
  return Math.max(0, Math.round((expiresAt - now) / 1000));
}
