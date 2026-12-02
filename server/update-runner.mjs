// SPDX-License-Identifier: AGPL-3.0-only
// Mise à jour lancée depuis l'Administration : processus détaché, qui survit au redémarrage du service
// (systemd KillMode=process, launchd AbandonProcessGroup). Tout est importé au départ : la bascule des dossiers
// ne casse aucun import tardif. Usage : node update-runner.mjs <fichier de tâche JSON>.
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import platform from "./platform/index.js";
import { AdminAudit } from "./admin-audit.js";
import { update } from "./cli-maintenance.js";
import { UPDATE_STEPS, versionProbe } from "./release-update.js";

export async function runUpdateJob(job, { implementation = platform, updateImpl = update, now = () => new Date().toISOString() } = {}) {
  const statusFile = path.join(job.dataDir, "update", "status.json");
  const audit = new AdminAudit({ file: path.join(job.dataDir, "admin-audit.jsonl") });
  const status = {
    state: "running", from: job.from, to: job.release.version, tag: job.release.tag, actorId: job.actorId, pid: process.pid,
    startedAt: now(), finishedAt: null, error: null, rolledBack: false,
    steps: UPDATE_STEPS.map(([id]) => ({ id, state: "pending", detail: "" })),
  };
  let writing = Promise.resolve();
  const write = () => {
    status.updatedAt = now();
    const snapshot = JSON.stringify(status, null, 2);
    writing = writing.then(async () => {
      const temp = `${statusFile}.tmp`;
      await fs.writeFile(temp, snapshot, { mode: 0o600 });
      await fs.rename(temp, statusFile);
    }).catch(() => {});
    return writing;
  };
  const progress = (id, state, detail = "") => {
    let step = status.steps.find((entry) => entry.id === id);
    if (!step) status.steps.push(step = { id, state, detail });
    Object.assign(step, { state, detail: String(detail || "").slice(0, 400) });
    void write();
  };
  await fs.mkdir(path.dirname(statusFile), { recursive: true, mode: 0o700 });
  await write();
  try {
    const result = await updateImpl({
      appDir: job.appDir, dataDir: job.dataDir, implementation, release: job.release, log: (line) => console.log(line),
      health: versionProbe({ port: job.port, host: job.host }), progress,
      ...(job.healthTimeoutMs ? { healthTimeoutMs: job.healthTimeoutMs } : {}),
    });
    Object.assign(status, { state: "done", finishedAt: now(), backup: result.backup || null, verified: result.verified || null });
    await audit.record({ actorId: job.actorId, action: "update.done", details: { from: job.from, to: result.after } });
  } catch (error) {
    const rolledBack = Boolean(error.rolledBack);
    Object.assign(status, { state: rolledBack ? "rolled-back" : "failed", finishedAt: now(), error: String(error.message || error).slice(0, 600), rolledBack, failedStep: error.step || null });
    await audit.record({
      actorId: job.actorId, action: error.unchanged || error.code === "refused" ? "update.failed" : "update.rollback",
      details: { from: job.from, to: job.release.version, step: error.step || null, error: status.error, rolledBack },
    });
  }
  await write();
  return status;
}

if (process.argv[2] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const job = JSON.parse(await fs.readFile(process.argv[2], "utf8"));
  await fs.rm(process.argv[2], { force: true });
  const status = await runUpdateJob(job);
  process.exitCode = status.state === "done" ? 0 : 1;
}
