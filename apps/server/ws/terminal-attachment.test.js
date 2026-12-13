// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { TerminalAttachment } from "./terminal-attachment.js";

function setup({ hidden }) {
  const ptys = [];
  const sent = [];
  const websocket = { OPEN: 1, readyState: 1, bufferedAmount: 0, closed: false, send: (raw) => sent.push(JSON.parse(raw)), close() { this.closed = true; } };
  const open = (size) => {
    const pty = { size, killed: false, onData: (fn) => { pty.emit = fn; }, onExit: (fn) => { pty.exit = fn; }, resize: (cols, rows) => { pty.size = { cols, rows }; }, kill: () => { pty.killed = true; } };
    ptys.push(pty);
    return pty;
  };
  return { ptys, sent, websocket, attachment: new TerminalAttachment({ websocket, open, size: { cols: 80, rows: 24 }, hidden }) };
}

test("a visible terminal sends its output and closes the socket when tmux ends", () => {
  const { ptys, sent, websocket } = setup({ hidden: false });
  ptys[0].emit("hello");
  assert.deepEqual(sent, [{ type: "output", data: "hello" }]);
  ptys[0].exit({ exitCode: 0 });
  assert.deepEqual(sent.at(-1), { type: "exit", exitCode: 0 });
  assert.equal(websocket.closed, true);
});

test("a hidden terminal stays attached in silence, then is redrawn from scratch at its current size", () => {
  const { ptys, sent, websocket, attachment } = setup({ hidden: true });
  ptys[0].emit("spinner");
  assert.deepEqual(sent, []);
  attachment.resize(120, 40);
  attachment.setHidden(false);
  assert.equal(ptys.length, 2);
  assert.deepEqual(ptys[1].size, { cols: 120, rows: 40 });
  assert.equal(ptys[0].killed, true);
  ptys[0].emit("late");
  ptys[0].exit({ exitCode: 0 });
  assert.equal(websocket.closed, false, "the replaced client ends without closing the socket");
  ptys[1].emit("screen");
  assert.deepEqual(sent, [{ type: "output", data: "\x1bc" }, { type: "output", data: "screen" }]);
  attachment.setHidden(true);
  ptys[1].emit("more");
  assert.equal(sent.length, 2);
  attachment.setHidden(false);
  attachment.setHidden(false);
  assert.equal(ptys.length, 3);
});
