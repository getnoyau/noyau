// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { logEvent } from "./observability.js";
import { listPlainFiles, truncateConfined } from "./safe-file.js";

async function missingIsEmpty(operation, fallback) {
  try { return await operation(); } catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}

// Empties a conversation file, only when it is a plain file under one of `roots`.
export async function truncateHistory(file, roots, { truncate = truncateConfined } = {}) {
  const result = await truncate(file, roots);
  if (result === "refused") logEvent("warn", "history_clear_refused", { message: "Not a plain file in the agent's own folder" });
  return result;
}

export async function purgeProviderHistories({ home = os.homedir(), io = fs } = {}) {
  let count = 0;
  const list = (dir, options) => missingIsEmpty(() => io.readdir(dir, options), []);
  const remove = async (file, options) => {
    await missingIsEmpty(() => io.rm(file, options), undefined);
    count += 1;
  };
  const claude = path.join(home, ".claude");
  const projects = path.join(claude, "projects");
  const isTranscript = (name) => /\.jsonl(?:\.gz)?$/.test(name);
  for (const file of await listPlainFiles(projects, isTranscript, { io })) await remove(file, { force: true });
  await truncateHistory(path.join(claude, "history.jsonl"), [claude]);
  const sessions = path.join(claude, "sessions");
  for (const entry of await list(sessions)) await remove(path.join(sessions, entry), { recursive: true, force: true });

  const codex = path.join(home, ".codex");
  const codexSessions = path.join(codex, "sessions");
  for (const file of await listPlainFiles(codexSessions, isTranscript, { io })) await remove(file, { force: true });
  for (const name of ["history.jsonl", "session_index.jsonl"]) await truncateHistory(path.join(codex, name), [codex]);
  for (const entry of await list(codex)) if (/^(thread_history_|logs_|memories_)/.test(entry)) await remove(path.join(codex, entry), { force: true });

  const agy = path.join(home, ".gemini", "antigravity-cli");
  for (const name of ["conversations", "brain"]) {
    const dir = path.join(agy, name);
    for (const entry of await list(dir)) await remove(path.join(dir, entry), { recursive: name === "brain", force: true });
  }
  await truncateHistory(path.join(agy, "history.jsonl"), [agy]);
  for (const name of ["conversation_summaries.db", "conversation_summaries.db-shm", "conversation_summaries.db-wal"]) await missingIsEmpty(() => io.rm(path.join(agy, name), { force: true }), undefined);
  return count;
}
