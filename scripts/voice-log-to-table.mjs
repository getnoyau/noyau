#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Turns the sentences marked "Not what I meant" in the voice log into rows for the table test of
// apps/server/voice-intents.test.js: [phrase, expected]. Fill in what Noyau should have done, then paste the rows in PHRASES.
//   node scripts/voice-log-to-table.mjs [path/to/utterances.jsonl] [--all]
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const all = args.includes("--all");
const file = args.find((arg) => !arg.startsWith("--")) || path.join(process.env.NOYAU_DATA_DIR || ".data", "voice", "utterances.jsonl");
if (!fs.existsSync(file)) { console.error(`No voice log at ${file}`); process.exit(1); }
const entries = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
const rows = entries.filter((entry) => all || entry.marked);
for (const entry of rows) {
  const did = [entry.result?.action, entry.result?.name || entry.result?.view || entry.result?.kind].filter(Boolean).join(":");
  console.log(`  [${JSON.stringify(entry.heard)}, null], // ${entry.at.slice(0, 16)} Noyau did "${did}"${entry.dictation ? " (while dictating)" : ""}: write the expected intent`);
}
console.error(`${rows.length} row(s) of ${entries.length} logged sentence(s).`);
