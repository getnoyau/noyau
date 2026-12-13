// SPDX-License-Identifier: AGPL-3.0-only
import { pumpTerminalOutput } from "../websocket-guards.js";

const KILL_DELAY_MS = 1_000;
// RIS: the screen a hidden terminal kept is dropped right before the fresh one is drawn.
const RESET = "\x1bc";

function closePty(terminal) {
  // Kill the tmux attach client first so macOS releases the slave pty before destroying the ReadStream/kqueue.
  try { terminal.kill("SIGHUP"); } catch { /* already gone */ }
  if (typeof terminal.destroy === "function") terminal.destroy();
  const { pid } = terminal;
  if (pid) setTimeout(() => { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }, KILL_DELAY_MS).unref();
}

// The tmux client behind one terminal socket. In conversation mode the terminal is mounted but hidden: the client
// stays attached (it holds the window size) and its output is dropped instead of crossing the network to be parsed for nothing.
export class TerminalAttachment {
  constructor({ websocket, open, size, hidden = false }) {
    Object.assign(this, { websocket, open, size, hidden });
    this.terminal = null;
    this.attach();
  }

  attach() {
    const terminal = this.open(this.size);
    this.terminal = terminal;
    const pump = pumpTerminalOutput(this.websocket, terminal);
    terminal.onData((data) => { if (!this.hidden && this.terminal === terminal) pump(data); });
    terminal.onExit(({ exitCode }) => {
      if (this.terminal !== terminal) return;
      if (this.websocket.readyState === this.websocket.OPEN) this.websocket.send(JSON.stringify({ type: "exit", exitCode }));
      this.websocket.close();
    });
  }

  // A new tmux client redraws the whole screen and sets the terminal modes again, which a mere redraw would not.
  setHidden(hidden) {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    if (hidden) return;
    const previous = this.terminal;
    this.attach();
    this.websocket.send(JSON.stringify({ type: "output", data: RESET }));
    closePty(previous);
  }

  resize(cols, rows) {
    this.size = { cols, rows };
    this.terminal.resize(cols, rows);
  }

  close() {
    closePty(this.terminal);
  }
}
