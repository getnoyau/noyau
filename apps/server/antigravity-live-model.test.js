// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyAntigravityLiveModel } from "./antigravity-live-model.js";

const fakeTmux = (screens, settingsFile, rewrite) => {
  const sent = [];
  return { sent, sendKeys: async (id, keys) => { sent.push(...keys); if (keys.some((key) => key.key === "Enter") && rewrite) await fs.writeFile(settingsFile, rewrite); }, captureVisible: async () => screens.length > 1 ? screens.shift() : screens[0] };
};

test("switches the running agent with /model and keeps the global default", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agy-"));
  const settingsFile = path.join(dir, "settings.json");
  await fs.writeFile(settingsFile, "{\"model\":\"Gemini 3.8 Flash (Medium)\"}");
  const tmux = fakeTmux(["> /model\n  ⎿  Model set to Gemini 3.8 Flash (Medium)", "> /model\n  ⎿  Model set to Gemini 3.8 Flash (Medium)\n> /model\n  ⎿  Model set to Gemini 4 Hydrogen (High)"], settingsFile, "{\"model\":\"Gemini 4 Hydrogen (High)\"}");
  await applyAntigravityLiveModel({ tmux, id: "a", model: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen", wait: async () => {}, settingsFile });
  assert.deepEqual(tmux.sent, [{ literal: "/model gemini-4-hydrogen-high" }, { key: "Enter" }]);
  assert.equal(await fs.readFile(settingsFile, "utf8"), "{\"model\":\"Gemini 3.8 Flash (Medium)\"}");
});

test("an old confirmation on screen does not count, and a bad id is refused", async () => {
  const settingsFile = path.join(os.tmpdir(), "agy-missing", "settings.json");
  const tmux = fakeTmux(["⎿  Model set to Gemini 4 Hydrogen (High)"], settingsFile);
  await assert.rejects(applyAntigravityLiveModel({ tmux, id: "a", model: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen", wait: async () => {}, settingsFile }), /did not confirm the model change/);
  assert.deepEqual(tmux.sent.at(-1), { key: "Escape" });
  await assert.rejects(applyAntigravityLiveModel({ tmux, id: "a", model: "x; rm", wait: async () => {}, settingsFile }), /Invalid Antigravity model/);
});
