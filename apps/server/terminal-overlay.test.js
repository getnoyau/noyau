// SPDX-License-Identifier: AGPL-3.0-only
// Codex menus that cover the composer: recognised on screens recorded from codex-cli 0.180.0, closed before any typing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { agentStatus } from "./agent-status.js";
import { parsePanePrompt } from "./pane-prompt.js";
import { leftOpensMenu, returnToComposer, terminalOverlay } from "./terminal-overlay.js";

const screen = (name, folder = "codex-menus") => fs.readFileSync(new URL(`../../test/fixtures/tui/${folder}/${name}.txt`, import.meta.url), "utf8");
const status = (pane) => agentStatus({ assistant: "codex" }, { agentState: "working", agentStateUpdatedAt: new Date().toISOString() }, false, Date.now(), pane);

const MENUS = {
  "command-center": ["agents", "Escape"], "command-center-working": ["agents", "Escape"], "command-center-phone": ["agents", "Escape"],
  "command-center-delete": ["agents", "Escape"], "command-center-delete-phone": ["agents", "Escape"], "command-center-rename": ["agents", "Escape"],
  "command-center-help": ["agents", "Escape"], "command-center-search": ["agents", "Escape"], "command-center-empty": ["agents", null],
  resume: ["resume", "Escape"], "resume-search": ["resume", "Escape"], "resume-phone": ["resume", "Escape"],
  trust: ["trust", null], "trust-launch": ["trust", null], "trust-phone": ["trust", null],
  transcript: ["transcript", "C-t"], "transcript-browse": ["transcript", "Escape"],
  model: ["menu", "Escape"], permissions: ["menu", "Escape"], status: ["menu", "Escape"], "status-phone": ["menu", "Escape"], announcement: ["menu", null],
};
const COMPOSERS = ["composer", "composer-draft", "composer-shortcuts", "composer-commands", "composer-shell", "working", "finished-turn"];
const OLDER_COMPOSERS = ["idle", "busy", "busy-typed", "sent", "unsent", "multiline-unsent", "longpaste-unsent", "shell-unsent"];

for (const [name, [kind, back]] of Object.entries(MENUS)) test(`${name}: a menu covers the composer, the agent waits`, () => {
  const overlay = terminalOverlay(screen(name), "codex");
  assert.deepEqual([overlay?.kind, overlay?.back], [kind, back]);
  assert.equal(status(screen(name)).state, "waiting");
  // The status reads the scrollback too: the turn above the menu changes nothing.
  assert.equal(terminalOverlay(`${screen("finished-turn")}\n${screen(name)}\n\n`, "codex")?.kind, kind);
});

test("no menu on a composer, a draft, a running turn, or a reply that quotes a menu", () => {
  for (const name of COMPOSERS) assert.equal(terminalOverlay(screen(name), "codex"), null, name);
  for (const name of OLDER_COMPOSERS) assert.equal(terminalOverlay(screen(name, "codex"), "codex"), null, name);
  assert.equal(terminalOverlay(screen("approval"), "codex"), null);
  assert.equal(status(screen("working")).state, "working");
  for (const name of Object.keys(MENUS)) assert.equal(terminalOverlay(`${screen(name)}\n${screen("working")}`, "codex"), null, name);
  assert.equal(terminalOverlay(screen("command-center"), "claude"), null);
});

test("status: names the menu and says whether Noyau can close it", () => {
  assert.deepEqual(status(screen("command-center-working")), { state: "waiting", label: "Menu open in the terminal", menu: { kind: "agents", canClose: true } });
  assert.deepEqual(status(screen("command-center-empty")).menu, { kind: "agents", canClose: false });
  assert.equal(status(screen("command-center-empty")).blocked, true);
});

test("folder trust: its choices are offered in the thread", () => {
  for (const name of ["trust", "trust-launch", "trust-phone"]) {
    const prompt = parsePanePrompt(screen(name));
    assert.deepEqual(prompt?.options.map((option) => option.label), ["Trust and continue", "Back to Agent Command Center"], name);
  }
});

test("Left opens the command center on an empty composer only", () => {
  for (const name of ["composer", "working", "finished-turn"]) assert.equal(leftOpensMenu(screen(name), "codex"), true, name);
  for (const name of ["composer-draft", "composer-commands", "composer-shell", "command-center", "resume", "approval"]) assert.equal(leftOpensMenu(screen(name), "codex"), false, name);
  assert.equal(leftOpensMenu(screen("composer"), "claude"), false);
});

// Plays recorded screens: each pressed key moves to the next one after `delayReads` readings of the old one.
function player(names, { delayReads = 0 } = {}) {
  const keys = [];
  let index = 0;
  let stale = 0;
  return {
    keys,
    capture: async () => { if (stale > 0) { stale -= 1; return screen(names[index - 1]); } return screen(names[index]); },
    press: async (key) => { keys.push(key); if (index < names.length - 1) { index += 1; stale = delayReads; } },
    assistant: "codex",
    wait: async () => {},
  };
}

test("back to the composer: one key per layer, never one too many on a slow screen", async () => {
  const layers = ["resume-search", "resume", "command-center", "working"];
  const slow = player(layers, { delayReads: 8 });
  assert.deepEqual(await returnToComposer(slow), { ok: true, kind: null, closed: true });
  assert.deepEqual(slow.keys, ["Escape", "Escape", "Escape"]);
  const transcript = player(["transcript-browse", "transcript", "finished-turn"]);
  assert.equal((await returnToComposer(transcript)).ok, true);
  assert.deepEqual(transcript.keys, ["Escape", "C-t"]);
});

test("back to the composer: a key without effect is not repeated, and a screen for the person gets none", async () => {
  const frozen = player(["command-center"]);
  assert.deepEqual(await returnToComposer(frozen), { ok: false, kind: "agents", closed: false });
  assert.deepEqual(frozen.keys, ["Escape"]);
  for (const [name, kind] of [["approval", "question"], ["trust", "question"], ["command-center-empty", "agents"], ["announcement", "menu"]]) {
    const held = player([name]);
    assert.deepEqual(await returnToComposer(held), { ok: false, kind, closed: false }, name);
    assert.deepEqual(held.keys, [], name);
  }
  const redrawing = player(["composer"]);
  let blanks = 4;
  const captureDrawn = redrawing.capture;
  redrawing.capture = async () => (blanks-- > 0 ? "\n\n" : captureDrawn());
  assert.equal((await returnToComposer(redrawing)).ok, true);
  const dead = { ...player(["composer"]), capture: async () => "" };
  assert.deepEqual(await returnToComposer(dead), { ok: false, kind: "blank", closed: false });
  assert.deepEqual(dead.keys, []);
  const idle = player(["composer"]);
  assert.deepEqual(await returnToComposer(idle), { ok: true, kind: null, closed: false });
  assert.deepEqual(idle.keys, []);
});
