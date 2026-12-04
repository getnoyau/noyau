// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parsePaneScroll, scrollMode, wheelHex, TerminalScroller, LINES_PER_WHEEL } from "../apps/server/terminal-scroll.js";
import { TMUX_SEPARATOR } from "../apps/server/tmux-commands.js";

const hexText = (hex) => hex.map((value) => String.fromCharCode(parseInt(value, 16))).join("");

test("reads the pane state and picks the scroll mode", () => {
  const claude = parsePaneScroll("1 1 1 120 40 0\n");
  assert.deepEqual(claude, { alternate: true, mouse: true, sgr: true, width: 120, height: 40, inMode: false });
  assert.equal(scrollMode(claude), "mouse");
  assert.equal(scrollMode(parsePaneScroll("1 0 0 80 24 0")), "keys");
  assert.equal(scrollMode(parsePaneScroll("0 0 0 80 24 0")), "history");
  assert.equal(scrollMode(parsePaneScroll("1 1 1 80 24 1")), "copy");
  assert.equal(parsePaneScroll("").width, 80);
});

test("SGR wheel at the pane center, or X10 encoding without SGR", () => {
  assert.equal(hexText(wheelHex("up", { width: 120, height: 40, sgr: true }, 2)), "\x1b[<64;60;20M\x1b[<64;60;20M");
  assert.equal(hexText(wheelHex("down", { width: 80, height: 24, sgr: true })), "\x1b[<65;40;12M");
  assert.equal(hexText(wheelHex("up", { width: 80, height: 24, sgr: false })), `\x1b[M${String.fromCharCode(96, 72, 44)}`);
});

function fakeTmux(paneLine, { position = "5" } = {}) {
  const calls = [];
  return { calls, run: async (args) => { calls.push(args); if (args[0] === "display-message" && args.at(-1).startsWith("#{alternate_on}")) return { stdout: paneLine() }; if (args.includes("#{scroll_position}")) return { stdout: position }; return { stdout: "" }; } };
}

test("full-screen agent with mouse: the finger accumulates lines into wheel notches", async () => {
  const tmux = fakeTmux(() => "1 1 1 100 30 0");
  const states = [];
  const scroller = new TerminalScroller({ run: tmux.run, target: "s1", onState: (state) => states.push(state.away) });
  await scroller.scroll("up", 2);
  assert.equal(tmux.calls.filter((args) => args[0] === "send-keys").length, 0, "2 lignes < 1 cran");
  await scroller.scroll("up", 2 * LINES_PER_WHEEL);
  const sent = tmux.calls.filter((args) => args[0] === "send-keys");
  assert.equal(sent.length, 1);
  assert.equal(hexText(sent[0].slice(4)), "\x1b[<64;50;15M".repeat(2));
  assert.deepEqual(states, [true]);
  await scroller.bottom();
  assert.equal(hexText(tmux.calls.at(-1).slice(4)), "\x1b[<65;50;15M".repeat(2));
  assert.deepEqual(states, [true, false]);
});

test("text output: tmux copy-mode, left by scrolling back to the bottom or typing", async () => {
  let inMode = 0;
  const tmux = fakeTmux(() => `0 0 0 80 24 ${inMode}`, { position: "0" });
  const states = [];
  const scroller = new TerminalScroller({ run: tmux.run, target: "s2", onState: (state) => states.push(state.away) });
  await scroller.scroll("down", 3);
  assert.equal(tmux.calls.some((args) => args[0] === "copy-mode"), false, "nothing to do scrolling down outside history");
  await scroller.scroll("up", 3);
  assert.deepEqual(tmux.calls.at(-1), ["copy-mode", "-t", "s2", TMUX_SEPARATOR, "send-keys", "-X", "-N", "3", "-t", "s2", "scroll-up"]);
  assert.deepEqual(states, [true]);
  inMode = 1;
  await scroller.scroll("down", 3);
  assert.ok(tmux.calls.some((args) => args.includes("cancel")), "position 0: leaves copy-mode");
  assert.deepEqual(states, [true, false]);
  await scroller.scroll("up", 1);
  await scroller.typed();
  assert.deepEqual(tmux.calls.at(-1), ["send-keys", "-X", "-t", "s2", "cancel"]);
  assert.deepEqual(states, [true, false, true, false]);
});

test("alternate screen without mouse: Page Up by half a screen", async () => {
  const tmux = fakeTmux(() => "1 0 0 80 20 0");
  const scroller = new TerminalScroller({ run: tmux.run, target: "s3" });
  await scroller.scroll("up", 25);
  assert.deepEqual(tmux.calls.filter((args) => args[0] === "send-keys").map((args) => args[3]), ["PPage", "PPage"]);
});
