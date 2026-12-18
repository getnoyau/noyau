// SPDX-License-Identifier: AGPL-3.0-only
// "Share software" assistant: Noyau suggests the command, the runner machine decides to share.
import { trKey } from "./i18n.js";

const OPENAI_API = trKey("misc.openaiCompatibleApiLocalNoyau");
export const SHARE_APPS = [
  {
    app: "blender", label: "Blender", group: "app", kind: "mcp", id: "blender", port: 9876, needs: "uvx",
    command: "uvx blender-mcp",
    steps: [trKey("misc.blenderInstallBlenderMcpAdd"), trKey("misc.runCommandBelowRunnersMachine")],
    use: trKey("misc.agentsGetBlenderToolsScene"),
  },
  {
    app: "unity", label: "Unity", group: "app", kind: "mcp", id: "unity", port: 6400,
    command: "<Unity MCP server>",
    steps: [trKey("misc.addMcpPackageUnityProject"), trKey("misc.replaceServeurMcpUnityStdio")],
    use: trKey("misc.agentsGetUnityToolsOpen"),
  },
  { app: "ollama", label: "Ollama", group: "model", kind: "http", id: "ollama", port: 11434, steps: [trKey("misc.keepOllamaRunningRunnersMachine"), trKey("misc.runCommandBelow")], use: trKey("misc.ollamaApiLocalNoyauPort") },
  { app: "lmstudio", label: "LM Studio", group: "model", kind: "http", id: "lmstudio", port: 1234, steps: [trKey("misc.lmStudioStartLocalServer"), trKey("misc.runCommandBelow")], use: OPENAI_API },
  { app: "llama", label: "llama-server", group: "model", kind: "http", id: "llama", port: 8080, steps: [trKey("misc.startLlamaServerRunnersMachine"), trKey("misc.runCommandBelow")], use: OPENAI_API },
  { app: "comfyui", label: "ComfyUI", group: "model", kind: "http", id: "comfyui", port: 8188, steps: [trKey("misc.startComfyuiRunnersMachine"), trKey("misc.runCommandBelow")], use: trKey("misc.comfyuiApiLocalNoyauPort") },
];

// Runner location set by install.sh / install.ps1 on each system.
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

// Merges the catalog, what the machine detected and what it already shares; installed software first.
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
  if (runner.online) return { tone: "online", label: trKey("noyau.online") };
  if (!runner.lastSeenAt) return { tone: "never", label: trKey("admin.neverConnected") };
  return { tone: "offline", label: trKey("common.offline"), since: now - runner.lastSeenAt };
}

const OS_LABELS = { linux: "Linux", darwin: "macOS", win32: "Windows" };
export const osLabel = (os) => OS_LABELS[os] || os || "";

export function resourceSummary(resource, runner) {
  if (resource.kind === "mcp-stdio") return { type: "MCP", where: runner.mcp?.[resource.id] ? resource.id : null };
  return { type: resource.protocol === "http" ? "HTTP" : "TCP", where: runner.endpoints?.[resource.id] || null };
}

export function secondsLeft(expiresAt, now = Date.now()) {
  return Math.max(0, Math.round((expiresAt - now) / 1000));
}
