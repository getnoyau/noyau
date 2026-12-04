// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function missingIsEmpty(operation, fallback) {
  try { return await operation(); } catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}

export async function truncateHistory(file, { io = fs } = {}) {
  return missingIsEmpty(() => io.truncate(file, 0), undefined);
}

export async function purgeProviderHistories({ home = os.homedir(), io = fs } = {}) {
  let count = 0;
  const list = (dir, options) => missingIsEmpty(() => io.readdir(dir, options), []);
  const remove = async (file, options) => {
    await missingIsEmpty(() => io.rm(file, options), undefined);
    count += 1;
  };
  const clear = (file) => missingIsEmpty(() => io.truncate(file, 0), undefined);
  const claude = path.join(home, ".claude");
  const projects = path.join(claude, "projects");
  for (const entry of await list(projects, { recursive: true })) if (/\.jsonl(?:\.gz)?$/.test(entry)) await remove(path.join(projects, entry), { force: true });
  await clear(path.join(claude, "history.jsonl"));
  const sessions = path.join(claude, "sessions");
  for (const entry of await list(sessions)) await remove(path.join(sessions, entry), { recursive: true, force: true });

  const codex = path.join(home, ".codex");
  const codexSessions = path.join(codex, "sessions");
  for (const entry of await list(codexSessions, { recursive: true })) if (/\.jsonl(?:\.gz)?$/.test(entry)) await remove(path.join(codexSessions, entry), { force: true });
  for (const name of ["history.jsonl", "session_index.jsonl"]) await clear(path.join(codex, name));
  for (const entry of await list(codex)) if (/^(thread_history_|logs_|memories_)/.test(entry)) await remove(path.join(codex, entry), { force: true });

  const agy = path.join(home, ".gemini", "antigravity-cli");
  for (const name of ["conversations", "brain"]) {
    const dir = path.join(agy, name);
    for (const entry of await list(dir)) await remove(path.join(dir, entry), { recursive: name === "brain", force: true });
  }
  await clear(path.join(agy, "history.jsonl"));
  for (const name of ["conversation_summaries.db", "conversation_summaries.db-shm", "conversation_summaries.db-wal"]) await missingIsEmpty(() => io.rm(path.join(agy, name), { force: true }), undefined);
  return count;
}
