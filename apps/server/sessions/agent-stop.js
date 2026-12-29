// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Stops a working agent and checks that it really stopped. One Escape is not enough: Claude goes straight on to its
// queued messages, its background subagents ignore the key, and OpenCode wants it twice.
import { paneAgentState } from "../agent-status.js";
import { publicError } from "../http-error.js";
import { stillInInput } from "../submit-confirm.js";

const POLL_MS = 250;
// An idle CLI reads Escape differently (Codex edits the previous message, Claude rewinds): leave a stop time to show.
const KEY_SPACING_MS = 1200;
const MAX_KEYS = 6;
const CHORD_GAP_MS = 400;
const MAX_SUBAGENT_STOPS = 3;
const SUBAGENT_STOP_SPACING_MS = 2500;
// A queued message, or the notice of a stopped subagent, starts a new turn within a second.
const QUIET_MS = 1200;
const DEADLINE_MS = 15_000;
// Nothing automatic restarts the work this long after a stop, unless the person writes again.
export const STOP_HOLD_MS = 15 * 60_000;
const MAX_INPUT_LINES = 200;

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const CTRL_C_HINT = /ctrl[-+]c[^\n]{0,24}(?:interrupt|stop|cancel)/i;
const ESCAPE_HINT = /\besc\b[^\n]{0,24}(?:interrupt|cancel|stop)/i;
const CTRL_C_ENGINES = new Set(["shell", "acp", "cursor", "kiro"]);
const NO_SUBAGENT = /no background agents running/i;
const CODEX_TERMINALS = /(\d+) background terminals? running/i;

const tailOf = (screen) => String(screen || "").replace(ANSI, "").split("\n").filter((line) => line.trim()).slice(-14).join("\n");

/** Key that interrupts the turn: the one the CLI names on its screen, else the engine's usual one. */
export function stopKey(assistant, screen = "") {
  if (assistant === "claude" || assistant === "claude-design" || assistant === "codex") return "Escape";
  const tail = tailOf(screen);
  if (ESCAPE_HINT.test(tail) && !CTRL_C_ENGINES.has(assistant)) return "Escape";
  if (CTRL_C_HINT.test(tail)) return "C-c";
  return CTRL_C_ENGINES.has(assistant) ? "C-c" : "Escape";
}

/** Commands Codex leaves running after an interrupted turn. */
export function codexTerminals(screen) {
  return Number(CODEX_TERMINALS.exec(tailOf(screen))?.[1] || 0);
}

/** Subagents silent since a stop that found none alive in the CLI: their transcript never got its last line. */
export function liveSubagents(subagents, metadata) {
  const stoppedAt = Date.parse(metadata?.subagentsStoppedAt || "");
  if (!Number.isFinite(stoppedAt)) return subagents;
  return subagents.map((item) => (item.running && Date.parse(item.updatedAt) <= stoppedAt ? { ...item, running: false, interrupted: true } : item));
}

export class AgentStop {
  /** @param {{ store: any, tmux: any, subagentReader: any, setAgentState: (id: string, state: string) => Promise<void>, sentText?: (id: string) => string, now?: () => number, wait?: (ms: number) => Promise<void> }} deps */
  constructor({ store, tmux, subagentReader, setAgentState, sentText = () => "", now = () => Date.now(), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
    this.store = store;
    this.tmux = tmux;
    this.subagentReader = subagentReader;
    this.setAgentState = setAgentState;
    this.sentText = sentText;
    this.now = now;
    this.wait = wait;
    /** @type {Map<string, number>} */ this.stops = new Map();
    /** Set by the server: the person wrote to this agent. @type {((id: string) => void) | undefined} */ this.onPersonWrote;
    /** @type {Map<string, Promise<{ stopped: boolean, restored?: string[], background?: number }>>} */ this.running = new Map();
  }

  /** The person asked for a stop and has written nothing since. */
  isHeld(id) {
    const at = this.stops.get(id);
    if (at === undefined) return false;
    if (this.now() - at < STOP_HOLD_MS) return true;
    this.stops.delete(id);
    return false;
  }

  /** The person stopped the agent after this time: what was being sent then must not be sent again. */
  stoppedSince(id, startedAt) { return (this.stops.get(id) ?? -Infinity) > startedAt; }

  hold(id) { this.stops.set(id, this.now()); }

  /** The person writes to the agent again. */
  release(id) {
    this.stops.delete(id);
    this.onPersonWrote?.(id);
  }

  /**
   * byPerson: also keeps automatic messages away afterwards. pending: messages the client has not seen arrive yet;
   * one the CLI puts back in its input is cleared there and returned in `restored`.
   */
  stop(id, { byPerson = false, pending = [] } = {}) {
    if (!this.store.get(id)) return Promise.reject(new Error("Noyau session not found."));
    if (byPerson) this.hold(id);
    const current = this.running.get(id);
    if (current) return current;
    const run = this.#stop(id, { byPerson, pending }).finally(() => this.running.delete(id));
    this.running.set(id, run);
    return run;
  }

  // Without the scrollback: a finished "esc to interrupt" left there would send Escape to an idle engine.
  async #screen(id) {
    this.tmux.invalidateReads(["capture-pane", "-t", id]);
    return this.tmux.captureVisible(id);
  }

  async #keys(id, ...keys) { await this.tmux.run(["send-keys", "-t", id, ...keys]); }

  async #runningSubagents(id) {
    const metadata = this.store.get(id);
    if (!metadata?.transcriptPath) return [];
    const list = await this.subagentReader.list(metadata.transcriptPath).catch(() => []);
    return liveSubagents(list, metadata).filter((item) => item.running);
  }

  // Asks twice: the first press only shows "again to stop background agents".
  async #stopSubagents(id) {
    await this.#keys(id, "C-x", "C-k");
    await this.wait(CHORD_GAP_MS);
    if (NO_SUBAGENT.test(tailOf(await this.#screen(id)))) return false;
    await this.#keys(id, "C-x", "C-k");
    return true;
  }

  async #stop(id, { byPerson, pending }) {
    const { assistant, hibernatedAt } = this.store.get(id);
    if (hibernatedAt) return { stopped: true };
    // A scrolled terminal is in tmux copy mode, which would take the key for itself.
    await this.tmux.run(["send-keys", "-X", "-t", id, "cancel"]).catch(() => {});
    if (assistant === "shell") {
      await this.#keys(id, "C-c");
      return { stopped: true };
    }
    // Under a Codex menu, Escape would only close the menu and leave the turn running behind it.
    const composer = await this.tmux.returnToComposer(id);
    if (!composer.ok && !["question", "blank"].includes(composer.kind)) throw publicError("stop_menu_open", "A menu is open in the agent's terminal. Close it there, then stop the agent.", 409);
    const deadline = this.now() + DEADLINE_MS;
    let screen = await this.#screen(id);
    let keys = 0, keyAt = 0, subagentStops = 0, subagentAt = 0, quietSince = 0, stopped = false;
    // A screen that does not say what it is doing still gets one key; a clearly idle one gets none.
    if (paneAgentState(screen) === null) { await this.#keys(id, stopKey(assistant, screen)); keys = 1; keyAt = this.now(); }
    for (;;) {
      // The person already wrote again: their new message is not to be interrupted.
      if (byPerson && !this.stops.has(id)) return { stopped: true };
      const now = this.now();
      let busy = true;
      if (paneAgentState(screen) === "working") {
        if (keys < MAX_KEYS && (!keyAt || now - keyAt >= KEY_SPACING_MS)) { await this.#keys(id, stopKey(assistant, screen)); keys += 1; keyAt = now; }
      } else if ((await this.#runningSubagents(id)).length) {
        if (subagentStops < MAX_SUBAGENT_STOPS && (!subagentAt || now - subagentAt >= SUBAGENT_STOP_SPACING_MS)) {
          subagentStops += 1;
          subagentAt = now;
          if (!await this.#stopSubagents(id)) await this.store.set(id, { ...this.store.get(id), subagentsStoppedAt: new Date(this.now()).toISOString() });
        }
      } else busy = false;
      quietSince = busy ? 0 : quietSince || now;
      if (quietSince && now - quietSince >= QUIET_MS) { stopped = true; break; }
      if (now >= deadline) break;
      await this.wait(POLL_MS);
      screen = await this.#screen(id);
    }
    if (!stopped) return { stopped: false };
    // Escape refuses an approval, but leaves some questions open (Codex's folder trust).
    if (composer.kind === "question" && (await this.tmux.returnToComposer(id)).kind === "question") throw publicError("stop_question_open", "The agent is still asking a question in its terminal. Answer it there, then stop the agent.", 409);
    await this.setAgentState(id, "available");
    const restored = await this.#clearRestored(id, pending);
    const background = assistant === "codex" ? codexTerminals(screen) : 0;
    return { stopped: true, ...(restored.length ? { restored } : {}), ...(background ? { background } : {}) };
  }

  // Stopped before its first word, the CLI puts the message back in its input: the next one would be typed after it.
  async #clearRestored(id, pending) {
    const screen = await this.#screen(id);
    const texts = [...new Set([...pending, this.sentText(id)].filter((text) => typeof text === "string" && text.trim()))];
    const restored = texts.filter((text) => stillInInput(screen, text));
    if (!restored.length) return [];
    // Ctrl+U clears one line at a time.
    const lines = Math.min(MAX_INPUT_LINES, restored.join("\n").split("\n").length * 2 + 1);
    await this.#keys(id, ...Array(lines).fill("C-u"));
    return restored;
  }

  /** Closes the commands Codex kept running after the stop. */
  async stopBackground(id) {
    if (this.store.get(id)?.assistant !== "codex") return { stopped: true };
    this.hold(id);
    await this.tmux.submit(id, "/stop", { force: true });
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const background = codexTerminals(await this.#screen(id));
      if (!background) return { stopped: true };
      await this.wait(POLL_MS);
    }
    return { stopped: true, background: codexTerminals(await this.#screen(id)) };
  }
}
