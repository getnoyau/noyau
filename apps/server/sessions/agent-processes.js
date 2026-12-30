// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What an agent started and is still running: under its CLI, or detached from it (a dev server left in the background).
import platform from "../platform/index.js";
import { HELPER_COMMAND, backgroundCommands } from "../process-priority.js";
import { ancestors, descendants, isGuiApp, processTable } from "../system-resources.js";

// A pass looks at many agents: one reading of the machine serves those checked together.
const SNAPSHOT_MS = 10_000;

export class AgentProcesses {
  /** @param {{ allPanePids: () => Promise<number[]>, now?: () => number, table?: () => Promise<Map<number, any>>, owners?: () => Promise<Map<number, string>>, underCli?: (panePid: number) => Promise<any[]>, commandOf?: (pid: number) => Promise<string> }} deps */
  constructor({ allPanePids, now = () => Date.now(), table = processTable, owners = () => platform.processesWithEnv("NOYAU_SESSION_ID"), underCli = backgroundCommands, commandOf = (pid) => platform.processCommand(pid) }) {
    this.allPanePids = allPanePids;
    this.now = now;
    this.table = table;
    this.owners = owners;
    this.underCli = underCli;
    this.commandOf = commandOf;
    /** @type {{ atMs: number, value: Promise<any> } | null} */ this.snapshot = null;
  }

  #machine() {
    if (!this.snapshot || this.now() - this.snapshot.atMs > SNAPSHOT_MS) this.snapshot = { atMs: this.now(), value: this.#read() };
    return this.snapshot.value;
  }

  async #read() {
    const [table, owners, panes] = await Promise.all([this.table(), this.owners(), this.allPanePids()]);
    if (!table.size) throw new Error("The process list could not be read.");
    // Under a pane, or above it (the tmux server): not something an agent left behind.
    const attached = descendants(table, panes);
    for (const pid of panes) for (const parent of ancestors(table, pid)) attached.add(parent);
    return { table, owners, attached };
  }

  /** @param {string} sessionId @param {any} entry @param {{ panePid?: number | null }} session */
  async hasWork(sessionId, entry, session) {
    // Asleep, its pane only runs the screen that says so.
    if (!entry.hibernatedAt && session.panePid && (await this.underCli(session.panePid)).length) return true;
    const { table, owners, attached } = await this.#machine();
    for (const [pid, owner] of owners) {
      if (owner !== sessionId || attached.has(pid) || !table.has(pid)) continue;
      const command = await this.commandOf(pid);
      // A window the agent opened for the person is not its work, and a helper of its CLI is not work at all.
      if (command && !HELPER_COMMAND.test(command) && !await isGuiApp(table, pid)) return true;
    }
    return false;
  }
}
