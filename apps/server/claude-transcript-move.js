// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";

// Claude Code stores its threads under <config>/projects/<folder>/<id>.jsonl: copying this file
// (and its sub-agents) into another account's folder lets the same conversation resume.
export async function copyClaudeTranscript(transcriptPath, targetRoot) {
  if (!transcriptPath || !targetRoot) return null;
  const marker = `${path.sep}projects${path.sep}`;
  const index = transcriptPath.lastIndexOf(marker);
  if (index < 0 || !transcriptPath.endsWith(".jsonl")) return null;
  const relative = transcriptPath.slice(index + 1);
  const target = path.join(path.resolve(targetRoot), relative);
  if (path.resolve(target) === path.resolve(transcriptPath)) return target;
  // lstat: an isolated agent can write this folder, and a link planted there must not be copied out as what it points at.
  const source = await fs.lstat(transcriptPath).catch(() => null);
  if (!source?.isFile()) return null;
  const existing = await fs.stat(target).catch(() => null);
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  if (!existing || existing.mtimeMs < source.mtimeMs || existing.size < source.size) await fs.copyFile(transcriptPath, target);
  const sourceDir = transcriptPath.slice(0, -".jsonl".length);
  if (await fs.stat(sourceDir).then((stat) => stat.isDirectory(), () => false)) await fs.cp(sourceDir, target.slice(0, -".jsonl".length), { recursive: true, force: true });
  return target;
}
