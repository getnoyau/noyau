#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Puts each agent's displayed history back inside sessions.json, for going back to a Noyau older than the split.
// Usage, with Noyau stopped: node scripts/conversation-history.mjs restore [dataDir]
import path from "node:path";
import { inlineConversationHistory } from "../apps/server/conversation-history.js";

const [command, dir] = process.argv.slice(2);
if (command !== "restore") {
  console.error("Usage: node scripts/conversation-history.mjs restore [data folder, .data by default]");
  process.exit(2);
}
const dataDir = path.resolve(dir || process.env.NOYAU_DATA_DIR || ".data");
const restored = await inlineConversationHistory(path.join(dataDir, "sessions.json"));
console.log(`${restored} session(s): history restored into sessions.json. The conversation-history/ files are kept.`);
