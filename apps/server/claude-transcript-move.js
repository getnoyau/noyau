// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { copyConfined, listPlainFiles } from "./safe-file.js";

// Claude Code stores its threads under <config>/projects/<folder>/<id>.jsonl: copying this file
// (and its sub-agents) into another account's folder lets the same conversation resume.
// An agent can write in both folders: a copy never leaves either of them.
export async function copyClaudeTranscript(transcriptPath, targetRoot) {
  if (!transcriptPath || !targetRoot) return null;
  const marker = `${path.sep}projects${path.sep}`;
  const index = transcriptPath.lastIndexOf(marker);
  if (index < 0 || !transcriptPath.endsWith(".jsonl")) return null;
  const sourceRoot = path.resolve(transcriptPath.slice(0, index));
  const relative = transcriptPath.slice(index + 1);
  const root = path.resolve(targetRoot);
  const target = path.join(root, relative);
  if (target === path.resolve(transcriptPath)) return target;
  const source = await fs.lstat(transcriptPath).catch(() => null);
  if (!source?.isFile()) return null;
  const existing = await fs.lstat(target).catch(() => null);
  if (existing && !existing.isFile()) return null;
  const isOutdated = !existing || existing.mtimeMs < source.mtimeMs || existing.size < source.size;
  if (isOutdated && !await copyConfined(transcriptPath, sourceRoot, target, root)) return null;
  const sourceDir = transcriptPath.slice(0, -".jsonl".length);
  const isFolder = await fs.lstat(sourceDir).then((stat) => stat.isDirectory(), () => false);
  for (const file of isFolder ? await listPlainFiles(sourceDir, () => true) : []) {
    await copyConfined(file, sourceRoot, path.join(target.slice(0, -".jsonl".length), path.relative(sourceDir, file)), root);
  }
  return target;
}
