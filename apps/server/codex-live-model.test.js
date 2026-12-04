// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { applyCodexLiveModel } from "./codex-live-model.js";

function terminal({ sessionOnly = true, draft = false } = {}) {
  let menu = "prompt";
  let index = 0;
  let model = 0;
  const keys = [];
  const models = ["GPT-6.2-Sol", "GPT-6.2-Astra"];
  const rows = { model: models, effort: ["Low (default)", "High", "More reasoning…"], advanced: ["Max", "Ultra"] };
  const labels = { model: "Select Model and Effort", effort: () => `Select Reasoning Level for ${models[model]}`, advanced: "Advanced Reasoning" };
  return { keys, tmux: {
    captureVisible: async () => {
      if (menu === "prompt") return keys.includes("/model")
        ? draft ? "› Draft/model" : "› /model  choose what model and reasoning effort to use\n› /model"
        : "› Ask Codex to do anything";
      if (menu === "done") return `• Model changed to gpt-6.2-astra ${index ? "ultra" : "high"} for this session only`;
      const title = labels[menu];
      return [typeof title === "function" ? title() : title,
        ...rows[menu].map((label, row) => `${row === index ? "›" : " "} ${row + 1}. ${label}  Description`),
        menu === "model" ? "enter select · esc back" : sessionOnly ? "enter default · s session · esc back" : "enter select · esc back"].join("\n");
    },
    sendKeys: async (_id, batch) => {
      for (const { key, literal } of batch) {
        const value = key || literal;
        keys.push(value);
        if (value === "Down") index++;
        if (value === "Up") index--;
        if (value === "Enter") {
          if (menu === "model") model = index;
          menu = { prompt: "model", model: "effort", effort: "advanced" }[menu];
          index = 0;
        }
        if (value === "s") { if (menu === "effort") index = 0; menu = "done"; }
        if (value === "Escape") menu = "prompt";
      }
    },
  } };
}

for (const effort of ["high", "ultra"]) {
  test(`Codex chooses model and ${effort} for this session only`, async () => {
    const { tmux, keys } = terminal();
    await applyCodexLiveModel({ tmux, id: "agent", model: "gpt-6.2-astra", effort, wait: async () => {} });
    assert.equal(keys[0], "/model");
    assert.equal(keys.at(-1), "s");
    assert.equal(keys.filter((key) => key === "Enter").length, effort === "ultra" ? 3 : 2);
  });
}

test("does not apply settings globally on a CLI without session-only confirmation", async () => {
  const { tmux, keys } = terminal({ sessionOnly: false });
  await assert.rejects(applyCodexLiveModel({ tmux, id: "agent", model: "gpt-6.2-astra", effort: "high", wait: async () => {} }), /does not offer a session-only model change/);
  assert.equal(keys.at(-1), "Escape");
  assert.ok(!keys.includes("s"));
});

test("does not submit a terminal draft with /model appended", async () => {
  const { tmux, keys } = terminal({ draft: true });
  await assert.rejects(applyCodexLiveModel({ tmux, id: "agent", model: "gpt-6.2-astra", effort: "high", wait: async () => {} }), /standalone command/);
  assert.deepEqual(keys, ["/model"]);
});
