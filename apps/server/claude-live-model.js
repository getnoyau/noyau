// SPDX-License-Identifier: AGPL-3.0-only
const LEVELS = ["low", "medium", "high", "xhigh", "max"];
const CONFIRM_ATTEMPTS = 6;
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

// Rows read "Opus 5.5" or, since Claude Code 2.1.354, "Opus      Opus 5.6 · For complex work" (alias, then version).
// A pinned old row names the newer version in its description, so only the start of a column counts.
export function findClaudePickerRow(rows, label) {
  const isDefault = (row) => /^Default\b/i.test(row.label);
  if (!label) return rows.find(isDefault);
  const columns = (row) => row.label.split(/\s{2,}/);
  const alias = (row) => columns(row)[0].replace(/\s*✔$/, "").toLowerCase() === label.toLowerCase();
  const matching = rows.filter((row) => columns(row).some((column) => startsWithLabel(column, label)));
  return matching.find(alias) || matching.find((row) => !isDefault(row)) || matching[0];
}

// Asked when the conversation is cached for the current model. Returns the highlighted answer, or null without a dialog.
export function parseClaudeSwitchDialog(pane) {
  const text = String(pane || ""), at = text.lastIndexOf("Switch model?");
  const dialog = at < 0 ? "" : text.slice(at);
  if (!/enter to confirm/i.test(dialog) || /Set model to /i.test(dialog)) return null;
  return dialog.match(/^\s*❯\s*\d+\.\s+([^\n]+)/m)?.[1].trim() || "";
}

function confirmedModel(pane) {
  const commandAt = pane.lastIndexOf("❯ /model");
  const confirmations = commandAt < 0 ? [] : [...pane.slice(commandAt).matchAll(/Set model to ([^\n]+?) for this session only/gi)];
  return confirmations.at(-1)?.[1] || "";
}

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
    const target = findClaudePickerRow(picker.rows, label);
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
    let result = "", confirmed = "", accepted = false;
    for (let attempt = 0; attempt < CONFIRM_ATTEMPTS && !confirmed; attempt++) {
      await wait(500);
      result = await tmux.captureVisible(id);
      const answer = parseClaudeSwitchDialog(result);
      if (answer === null) confirmed = confirmedModel(result);
      else if (!accepted) {
        const wanted = answer.match(/^Yes, switch to (.+)$/i)?.[1];
        if (!wanted || (label && !startsWithLabel(wanted, label))) throw new Error("Claude asked to confirm another model: no changes applied.");
        await tmux.sendKeys(id, [{ key: "Enter" }]);
        accepted = true;
      }
    }
    if (!confirmed || (label && !startsWithLabel(confirmed, label)) || parseClaudeModelPicker(result)) throw new Error("Claude did not confirm the change. Check the terminal.");
    opened = false;
  } finally {
    const pane = opened ? await tmux.captureVisible(id).catch(() => "") : "";
    if (parseClaudeModelPicker(pane) || parseClaudeSwitchDialog(pane) !== null) await tmux.sendKeys(id, [{ key: "Escape" }]).catch(() => {});
  }
}
