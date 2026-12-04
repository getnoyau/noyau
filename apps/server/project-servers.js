// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import platform from "./platform/index.js";
import { isInside } from "./platform/path-inside.js";

const exec = promisify(execFile);

export function isProjectServer(root, cwd, command) {
  if (!isInside(root, cwd)) return false;
  return /^(?:next-server\b|(?:\S*\/)?(?:node|bun|deno)\s+\S*(?:\/next\s+(?:dev|start)\b|\/vite(?:\s|$)|\/tsx\s+watch\b))/.test(command)
    || /^php\s+-S\s/.test(command);
}

export function isProjectContainer(root, container) {
  const labels = container.Config?.Labels || {};
  const cwd = labels["com.docker.compose.project.working_dir"] || "";
  const config = labels["com.docker.compose.project.config_files"] || "";
  const service = labels["com.docker.compose.service"];
  return (isInside(root, cwd) || config.split(",").some((file) => isInside(root, file)))
    && ["web", "api", "gateway", "nginx", "php", "frontend", "backend"].includes(service);
}

export async function projectServers(root) {
  root = await fs.realpath(root);
  const processes = [];
  // Command first (one pass), then current folder: on macOS, lsof only runs for the candidates.
  for (const { pid, args: command } of await platform.listCommands()) {
    if (!/^(?:next-server|php|(?:\S*\/)?(?:node|bun|deno))\b/.test(command)) continue;
    const cwd = await platform.processCwd(pid).catch(() => null);
    if (cwd && isProjectServer(root, cwd, command)) processes.push({ pid, cwd, command });
  }
  let containers = [];
  const warnings = [];
  try {
    const { stdout } = await exec("docker", ["ps", "-q"], { timeout: 5000 });
    const ids = stdout.trim().split(/\s+/).filter(Boolean);
    if (ids.length) {
      const result = await exec("docker", ["inspect", ...ids], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
      containers = JSON.parse(result.stdout).filter((item) => isProjectContainer(root, item))
        .map((item) => ({ id: item.Id, name: item.Name.replace(/^\//, "") }));
    }
  } catch (error) { warnings.push(`Docker unavailable: ${error.message.split("\n")[0]}`); }
  return { root, processes, containers, warnings };
}

export async function stopProjectServers(root) {
  const found = await projectServers(root);
  for (const item of found.processes) {
    try {
      // Recheck identity immediately before signaling to avoid stale PID matches.
      const cwd = await platform.processCwd(item.pid);
      const command = await platform.processCommand(item.pid);
      if (cwd === item.cwd && command === item.command) process.kill(item.pid, "SIGTERM");
    } catch (error) { if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error; }
  }
  if (found.containers.length) await exec("docker", ["stop", "--time", "10", ...found.containers.map((item) => item.id)], { timeout: 60000 });
  return found;
}
