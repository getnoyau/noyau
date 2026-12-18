// SPDX-License-Identifier: AGPL-3.0-only
// Antigravity recent versions keep some conversations only in conversation_summaries.db (FTS chunks),
// without brain/<id>/.system_generated/logs/transcript_full.jsonl. Node 20 has no sqlite: python3 reads it.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { stripMemoryPreamble } from "./transcript-events.js";

const SCRIPT = `
import json, sqlite3, sys
db, cid = sys.argv[1], sys.argv[2]
c = sqlite3.connect("file:" + db + "?mode=ro", uri=True)
rows = c.execute("select chunk_index, user_step_byte_offsets, agent_step_byte_offsets, user_body, agent_body from conversations_fts where conversation_id=? order by chunk_index", (cid,)).fetchall()
out = []
for idx, uo, ao, ub, ab in rows:
    dec = lambda v: v.decode() if isinstance(v, (bytes, bytearray)) else (v or "[]")
    out.append({"chunk": idx, "userOffsets": json.loads(dec(uo)), "agentOffsets": json.loads(dec(ao)), "user": ub or "", "agent": ab or ""})
print(json.dumps(out))
`;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cache = new Map();

// Offsets are [step, byteOffset] into the UTF-8 body: each slice is the text of one step.
export function splitSteps(body, offsets, role) {
  const bytes = Buffer.from(String(body || ""), "utf8");
  const steps = [];
  for (let i = 0; i < offsets.length; i += 1) {
    const [step, start] = offsets[i];
    const end = i + 1 < offsets.length ? offsets[i + 1][1] : bytes.length;
    const text = bytes.subarray(start, end).toString("utf8").trim();
    if (text) steps.push({ step, role, text });
  }
  return steps;
}

// The last agent text before the next user step is the answer; earlier ones are progress notes.
export function ftsEntries(chunks, userText = (text) => text) {
  const steps = chunks.flatMap((chunk) => [...splitSteps(chunk.user, chunk.userOffsets, "user"), ...splitSteps(chunk.agent, chunk.agentOffsets, "assistant")])
    .sort((a, b) => a.step - b.step);
  const entries = [];
  for (let i = 0; i < steps.length; i += 1) {
    const item = steps[i];
    if (item.role === "user") {
      // The memory preamble injected at launch is not a founder message.
      const text = userText(stripMemoryPreamble(item.text));
      if (text) entries.push({ role: "user", text });
      continue;
    }
    const next = steps.slice(i + 1).find((other) => other.role === "assistant" || other.role === "user");
    entries.push({ role: "assistant", text: item.text, final: !next || next.role === "user" });
  }
  return entries;
}

/**
 * @param {string} conversationId
 * @param {{ root?: string, userText?: (text: string) => string }} [options]
 */
export async function readAntigravityFts(conversationId, { root = path.join(os.homedir(), ".gemini", "antigravity-cli"), userText } = {}) {
  if (!ID.test(String(conversationId || ""))) return null;
  const db = path.join(root, "conversation_summaries.db");
  const stat = await fs.stat(db).catch(() => null);
  if (!stat) return null;
  const key = `${conversationId}|${stat.mtimeMs}`;
  if (cache.get(conversationId)?.key === key) return cache.get(conversationId).entries;
  const stdout = await new Promise((resolve, reject) => {
    execFile("python3", ["-I", "-c", SCRIPT, db, conversationId], { timeout: 5000, maxBuffer: 32 * 1024 * 1024 }, (error, out) => (error ? reject(error) : resolve(out)));
  }).catch(() => "");
  let chunks = [];
  try { chunks = JSON.parse(stdout || "[]"); } catch { return null; }
  if (!chunks.length) return null;
  const entries = ftsEntries(chunks, userText);
  // Steps carry no time: prompts take theirs from history.jsonl (same order), answers follow their prompt.
  const history = (await fs.readFile(path.join(root, "history.jsonl"), "utf8").catch(() => ""))
    .split("\n").filter((line) => line.includes(conversationId))
    .map((line) => { try { return Number(JSON.parse(line).timestamp) || 0; } catch { return 0; } }).filter(Boolean);
  const users = entries.filter((entry) => entry.role === "user");
  const offset = users.length - history.length;
  users.forEach((entry, index) => { entry.at = history[index - offset] || 0; });
  let last = 0;
  for (const entry of entries) {
    if (entry.role === "user" && entry.at) last = entry.at;
    else entry.at = last ? last + 1 : 0;
  }
  // Last answer without a known prompt time: the database write time keeps it last.
  for (const entry of entries) if (!entry.at) entry.at = stat.mtimeMs;
  cache.set(conversationId, { key, entries });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return entries;
}
