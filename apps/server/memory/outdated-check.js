// SPDX-License-Identifier: AGPL-3.0-only
// Every 6 h, without a model and without asking anyone: the facts and the instruction files of each project at work are compared
// with its repository. An outdated fact is marked for the agents who read it; one that nobody vouched for after two weeks of work
// goes to the archive. The outdated lines of AGENTS.md or CLAUDE.md are sent to an agent of the project, which corrects them.
import fs from "node:fs/promises";
import path from "node:path";
import { folderAccess } from "../platform/protected-folders.js";
import { doubtText } from "./project-facts.js";
import { outdatedMentions } from "./text-evidence.js";

const FILES = ["AGENTS.md", "CLAUDE.md"];
const DAY_MS = 86_400_000;
const RENOTIFY_MS = 14 * DAY_MS;
const FIRST_RUN_MS = 15 * 60_000;
const INTERVAL_MS = 6 * 60 * 60_000;
const MAX_LINES_SENT = 20;
const LINE_SHOWN = 160;

async function instructionLines(root) {
  const lines = [];
  for (const name of FILES) {
    const file = path.join(root, name);
    // CLAUDE.md is often a link to AGENTS.md: read once.
    if (!(await fs.lstat(file).catch(() => null))?.isFile()) continue;
    const text = await fs.readFile(file, "utf8").catch(() => "");
    text.split("\n").forEach((line, index) => { if (line.trim()) lines.push({ where: `${name}:${index + 1}`, text: line.trim() }); });
  }
  return lines;
}

const correctionRequest = (found) => [
  "Instruction file maintenance (automatic Noyau check; do it once your current work is finished):",
  ...found.slice(0, MAX_LINES_SENT).map(({ where, text, reasons }) => `- ${where}: ${reasons.map(doubtText).join("; ")}. Line: ${text.slice(0, LINE_SHOWN)}`),
  "Check each line against the repository and correct only what is out of date, as an ordinary change under the project's own rules. Never remove or weaken a safety rule (secrets, permissions, deployment, publishing): correct the name it cites.",
].join("\n");

export class OutdatedCheck {
  /** sent: when each folder was last written to, { get, set }. workedAt(session): when the agent last worked, null when unknown. */
  constructor({ facts, folderOf, workedAt, list, send, sent, now = () => Date.now() }) {
    Object.assign(this, { facts, folderOf, workedAt, list, send, sent, now });
  }

  // Projects where an agent worked in the last day, asleep since or not, each with the last one that did. tmux's own date is not
  // used: it says when a terminal was opened.
  async projectsAtWork() {
    const found = new Map();
    for (const session of await this.list()) {
      if (!session.projectId || session.assistant === "shell") continue;
      const at = Date.parse(this.workedAt(session) || "");
      if (!(this.now() - at < DAY_MS)) continue;
      const known = found.get(session.projectId);
      if (!known || at > known.at) found.set(session.projectId, { at, session });
    }
    return found;
  }

  async checkProject(projectId, session) {
    const root = this.folderOf(projectId);
    if (!root || folderAccess.isHeld(root)) return;
    const facts = await this.facts.all(projectId);
    const lines = await instructionLines(root);
    if (!facts.length && !lines.length) return;
    const mentions = await outdatedMentions(root, [...facts, ...lines].map((item) => item.text));
    if (!mentions) return;
    await this.facts.review(projectId, new Map(facts.map((fact, index) => [fact.id, mentions[index]])));
    const outdated = lines.map((line, index) => ({ ...line, reasons: mentions[facts.length + index] })).filter((line) => line.reasons.length);
    const sent = this.sent.get() || {};
    if (!outdated.length || this.now() - (sent[root] || 0) < RENOTIFY_MS) return;
    await this.send(session, correctionRequest(outdated));
    await this.sent.set({ ...sent, [root]: this.now() });
  }

  async run() {
    for (const [projectId, { session }] of await this.projectsAtWork()) {
      await this.checkProject(projectId, session).catch((error) => console.warn(`[memory-check] ${projectId}: ${error.message}`));
    }
  }

  start() {
    const run = () => void this.run().catch((error) => console.warn(`[memory-check] ${error.message}`));
    const first = setTimeout(run, FIRST_RUN_MS);
    const timer = setInterval(run, INTERVAL_MS);
    first.unref();
    timer.unref();
    return { stop() { clearTimeout(first); clearInterval(timer); } };
  }
}
