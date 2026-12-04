// SPDX-License-Identifier: AGPL-3.0-only
const LEVELS = ["low", "medium", "high", "xhigh", "max"];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Only act on the actual Claude picker, never on arbitrary terminal text.
export function parseClaudeModelPicker(pane) {
  const text = String(pane || "");
  if (!text.includes("Select model") || !text.includes("s to use this session only")) return null;
  const pickerText = text.slice(text.lastIndexOf("Select model"));
  const rows = [...pickerText.matchAll(/^\s*(❯| )\s*(\d+)\.\s+([^\n]+)/gm)].map((match) => ({ selected: match[1] === "❯", index: Number(match[2]), label: match[3].trim() }));
  const selected = rows.find((row) => row.selected);
  const effort = pickerText.match(/\b(low|medium|high|xhigh|max) effort\b/i)?.[1]?.toLowerCase();
  return selected && effort ? { rows, selected, effort } : null;
}

// The selector shows "Fable 5.2" for claude-fable-5-2 and "Opus 5.5" for the opus alias.
export function claudePickerLabel(model) {
  const full = String(model || "").toLowerCase().match(/^claude-([a-z]+)-(\d+)-(\d+)$/);
  const family = full ? full[1] : String(model || "").toLowerCase();
  if (!/^[a-z]+$/.test(family)) return null;
  const name = family.charAt(0).toUpperCase() + family.slice(1);
  return full ? `${name} ${Number(full[2])}.${Number(full[3])}` : name;
}

const startsWithLabel = (text, label) => new RegExp(`^${label.replace(/[.]/g, "\\.")}(?![\\d.])`, "i").test(String(text || "").trim());

export async function applyClaudeLiveModel({ tmux, id, model, effort, wait = delay }) {
  let opened = false;
  try {
    await tmux.sendKeys(id, [{ literal: "/model" }, { key: "Enter" }]);
    await wait(900);
    let picker = parseClaudeModelPicker(await tmux.captureVisible(id));
    if (!picker) throw new Error("The Claude model picker is unavailable: no changes applied.");
    opened = true;
    const label = model ? claudePickerLabel(model) : null;
    if (model && !label) throw new Error("Invalid Claude model: no changes applied.");
    const target = picker.rows.find((row) => label ? startsWithLabel(row.label, label) : /^Default\b/i.test(row.label));
    if (!target) throw new Error("The model is not listed in the Claude picker: no changes applied.");
    const delta = target.index - picker.selected.index;
    if (delta) await tmux.sendKeys(id, Array.from({ length: Math.abs(delta) }, () => ({ key: delta > 0 ? "Down" : "Up" })));
    picker = parseClaudeModelPicker(await tmux.captureVisible(id));
    if (!picker || picker.selected.index !== target.index) throw new Error("Claude did not confirm the selection.");
    if (effort) {
      let attempts = 0;
      while (picker.effort !== effort && attempts++ < LEVELS.length) {
        const from = LEVELS.indexOf(picker.effort), to = LEVELS.indexOf(effort);
        if (from < 0 || to < 0) throw new Error("The Claude effort setting is unavailable.");
        await tmux.sendKeys(id, [{ key: to > from ? "Right" : "Left" }]);
        const next = parseClaudeModelPicker(await tmux.captureVisible(id));
        if (!next || next.selected.index !== target.index || next.effort === picker.effort) throw new Error("This Claude model does not support effort selection.");
        picker = next;
      }
      if (picker.effort !== effort) throw new Error("Claude did not confirm the effort setting.");
    }
    await tmux.sendKeys(id, [{ literal: "s" }]);
    await wait(500);
    const result = await tmux.captureVisible(id);
    const commandAt = result.lastIndexOf("❯ /model");
    const confirmations = commandAt < 0 ? [] : [...result.slice(commandAt).matchAll(/Set model to ([^\n]+?) for this session only/gi)];
    const confirmed = confirmations.at(-1)?.[1] || "";
    if (!confirmed || (label && !startsWithLabel(confirmed, label)) || parseClaudeModelPicker(result)) throw new Error("Claude did not confirm the change. Check the terminal.");
    opened = false;
  } finally {
    if (opened && parseClaudeModelPicker(await tmux.captureVisible(id).catch(() => ""))) await tmux.sendKeys(id, [{ key: "Escape" }]).catch(() => {});
  }
}
