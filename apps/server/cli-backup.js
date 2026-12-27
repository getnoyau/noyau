// SPDX-License-Identifier: AGPL-3.0-only
// `noyau backup`: status, run, list and restore from a terminal, also on a machine where Noyau never ran.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BackupService } from "./backup/service.js";
import { applyRestore } from "./backup/apply.js";
import { createOutgoingHold } from "./backup/outgoing-hold.js";

export const BACKUP_HELP = `Usage: noyau backup <command>

  status                     Last backup, what failed, and what is waiting
  run                        Back up now
  list [--from <folder>]     The backups kept there
  restore [<backup>]         Restore the newest backup, or the one named
      --from <folder>        A folder holding backups made by another machine
      --repository <name>    Which machine's backups, when the folder holds several
      --project <id> | --conversation <id>   Only that
      --sign-ins             Also restore engine sign-ins
      --yes                  Do not ask for confirmation

The recovery key is asked for, or read from NOYAU_RECOVERY_KEY.`;

const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.ceil(bytes / 1e6)} MB`);

function parse(args) {
  const out = { _: [] };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (["--yes", "--sign-ins"].includes(arg)) out[arg.slice(2)] = true;
    else if (arg.startsWith("--")) out[arg.slice(2)] = args[(index += 1)];
    else out._.push(arg);
  }
  return out;
}

async function ask(question) {
  if (!process.stdin.isTTY) return "";
  const { createInterface } = await import("node:readline/promises");
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await reader.question(question);
  reader.close();
  return answer.trim();
}

async function serviceFor(dataDir) {
  const projects = await fs.readFile(path.join(dataDir, "projects.json"), "utf8").then(JSON.parse, () => ({}));
  const uploadNames = await fs.readFile(path.join(dataDir, "upload-names.json"), "utf8").then(JSON.parse, () => ({}));
  return new BackupService({
    dataDir,
    workspaceRoot: path.resolve(process.env.NOYAU_WORKSPACE_ROOT || path.join(os.homedir(), "projects")),
    projects: () => Object.entries(projects).map(([id, project]) => ({ id, name: project.name, root: project.rootPath })),
    uploadNames: () => uploadNames,
  });
}

export async function runBackupCommand({ args, dataDir, serverRunning, log = console.log }) {
  const options = parse(args);
  const [command, named] = options._;
  if (!["status", "run", "list", "restore"].includes(command)) { log(BACKUP_HELP); return command ? 1 : 0; }
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const service = await serviceFor(dataDir);
  if (command === "status") {
    const status = await service.status();
    if (!status.settings.destination) { log("Automatic backup is not set up. Set it up in Noyau: Administration, Storage and backups."); return 1; }
    log(`Destination: ${status.settings.destination}${status.available ? "" : " (not reachable)"}`);
    log(`Last complete backup: ${status.lastGoodAt || "never"}`);
    if (status.lastError) log(`Last error: ${status.lastError.message}`);
    for (const item of status.last?.failedItems || []) log(`Failed: ${item.p || item.path} (${item.reason})`);
    if (createOutgoingHold(dataDir).held()) log("Outgoing actions are paused since a restore: turn them on in the app.");
    if (status.pendingRestore) log("A restore is waiting: restart Noyau to apply it.");
    return status.stale || status.lastError ? 1 : 0;
  }
  if (command === "run") {
    const status = await service.run();
    if (status.lastError?.at === status.lastRunAt && status.lastError) { log(`Backup failed: ${status.lastError.message}`); return 1; }
    log(`Backup ${status.last.status}: ${status.last.files} files, ${size(status.last.bytes)}, ${size(status.last.written)} written.`);
    for (const item of status.last.failedItems) log(`Failed: ${item.p || item.path} (${item.reason})`);
    return status.last.status === "complete" ? 0 : 1;
  }
  let source = null;
  if (options.from) {
    const found = await service.inspect(path.resolve(options.from));
    const repository = options.repository || (found.backups.length === 1 ? found.backups[0].repository : null);
    if (!repository) { log(found.backups.length ? `Choose one with --repository: ${found.backups.map((item) => item.repository).join(", ")}` : "No Noyau backup in this folder."); return 1; }
    const encrypted = found.backups.find((item) => item.repository === repository)?.encrypted;
    const recoveryKey = encrypted ? process.env.NOYAU_RECOVERY_KEY || await ask("Recovery key: ") : "";
    source = { destination: found.destination, repository, recoveryKey };
  }
  const snapshots = await service.snapshots(source);
  if (command === "list") {
    for (const item of snapshots) log(`${item.name}  ${item.createdAt}  ${item.status}  ${item.files} files  ${size(item.bytes)}  ${item.host.name}`);
    return 0;
  }
  const snapshot = named || snapshots.find((item) => item.status === "complete")?.name || snapshots[0]?.name;
  if (!snapshot) { log("No backup to restore."); return 1; }
  const scope = options.project ? { type: "project", id: options.project } : options.conversation ? { type: "conversation", id: options.conversation } : { type: "all" };
  const request = { source, snapshot, scope, options: { signIns: Boolean(options["sign-ins"]) } };
  const seen = await service.preview(request);
  log(`Backup ${snapshot}: ${seen.added} files to add, ${seen.replaced} to replace, ${seen.unchanged} unchanged.`);
  for (const repository of seen.repositories) log(`Repository ${repository.root}: ${repository.exists ? "exists, its files are kept" : "will be created again"}`);
  if (seen.unavailable.length) log(`Not in the backup any more: ${seen.unavailable.length} files.`);
  if (!options.yes && !/^(y|yes)$/i.test(await ask("Restore? Current files are set aside, not deleted. [y/N] "))) { log("Nothing was changed."); return 1; }
  await service.restore(request);
  if (await serverRunning()) { log("The restore is ready: restart Noyau to apply it (noyau service restart)."); return 0; }
  const report = await applyRestore(dataDir);
  if (report.status === "unchanged") { log(`The restore could not finish: ${report.reason} Nothing was changed.`); return 1; }
  log(`Restored ${report.files} files.${report.setAside ? ` What was replaced is in ${report.setAside}.` : ""}`);
  for (const item of report.failed) log(`Failed: ${item.path} (${item.reason})`);
  return report.failed.length ? 1 : 0;
}
