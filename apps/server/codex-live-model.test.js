// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { applyCodexLiveModel } from "./codex-live-model.js";

function terminal({ sessionOnly = true, draft = false, narrow = false, models = ["GPT-6.2-Sol", "GPT-6.2-Astra"], window = Infinity } = {}) {
  let menu = "prompt";
  let index = 0;
  let model = 0;
  const keys = [];
  const rows = { model: models, effort: ["Low (default)", "High", "More reasoning…"], advanced: ["Max", "Ultra"] };
  const labels = { model: "Select Model and Effort", effort: () => `Select Reasoning Level for ${models[model]}`, advanced: "Advanced Reasoning" };
  return { keys, tmux: {
    captureVisible: async () => {
      if (menu === "prompt") return keys.includes("/model")
        ? draft ? "› Draft/model" : narrow ? "› /model  choose what model and reasoning effort\n          to use\n› /model" : "› /model  choose what model and reasoning effort to use\n› /model"
        : "› Ask Codex to do anything";
      if (menu === "done") return narrow ? `• Model changed to ${models[model].toLowerCase()} ${index ? "ultra" : "high"}\n  for this session only` : `• Model changed to ${models[model].toLowerCase()} ${index ? "ultra" : "high"} for this session only`;
      const title = labels[menu];
      return [typeof title === "function" ? title() : title,
        // A long list shows a window that follows the selection, like Codex's scrolling selector.
        ...rows[menu].map((label, row) => [row, label]).filter(([row]) => row >= Math.max(0, index - window + 1) && row < Math.max(window, index + 1)).map(([row, label]) => `${row === index ? "›" : " "} ${row + 1}. ${label}  Description`),
        menu === "model" ? "enter select · esc back" : sessionOnly ? "enter default · s session · esc back" : "enter select · esc back"].join("\n");
    },
    sendKeys: async (_id, batch) => {
      for (const { key, literal } of batch) {
        const value = key || literal;
        keys.push(value);
        if (value === "Down") index = Math.min(index + 1, rows[menu].length - 1);
        if (value === "Up") index = Math.max(index - 1, 0);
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

test("works in a narrow pane where Codex wraps its hint and confirmation", async () => {
  const { tmux, keys } = terminal({ narrow: true });
  await applyCodexLiveModel({ tmux, id: "agent", model: "gpt-6.2-astra", effort: "high", wait: async () => {} });
  assert.equal(keys.at(-1), "s");
});

test("scrolls a long selector to a model below its visible rows", async () => {
  const models = ["GPT-6.3-Astra", "GPT-6.2-Sol", "GPT-6.2-Astra", "GPT-6.1 Terra", "GPT-6-Luna", "GPT-5.6-Luna"];
  const { tmux, keys } = terminal({ models, window: 3 });
  await applyCodexLiveModel({ tmux, id: "agent", model: "gpt-5.6-luna", label: "GPT-5.6-Luna", effort: "high", wait: async () => {} });
  assert.equal(keys.filter((key) => key === "Down").length, 6);
  assert.equal(keys.at(-1), "s");
});
