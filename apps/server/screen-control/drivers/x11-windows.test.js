// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { X11Windows } from "./x11-windows.js";

test("without a window manager, only the banner's own window is left out, not one that merely claims its process", async () => {
  // Window 1: the banner. 2: an ordinary window that claims the banner's process. 3: a popup of another process.
  const windows = { 1: { pid: 42, isOverride: true }, 2: { pid: 42, isOverride: false }, 3: { pid: 7, isOverride: true } };
  const x11 = new X11Windows({ setup: { root: 100 } }, { ownPid: () => 42 });
  x11.ids = async () => [];
  x11.tree = async () => ({ parent: 0, children: [1, 2, 3] });
  x11.client.request = async (_code, _data, body) => { const reply = Buffer.alloc(44); reply[26] = 2; reply[27] = windows[body.readUInt32LE(0)].isOverride ? 1 : 0; return reply; };
  x11.processOf = async (id) => windows[id].pid;
  assert.deepEqual(await x11.stack(), [3, 2]);
});
