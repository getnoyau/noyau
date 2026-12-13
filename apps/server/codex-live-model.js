// SPDX-License-Identifier: AGPL-3.0-only
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MODEL_MENU = "Select Model and Effort";
const EFFORT_MENU = "Select Reasoning Level for ";
const ADVANCED_MENU = "Advanced Reasoning";
const efforts = new Map([
  ["none", "none"], ["minimal", "minimal"], ["low", "low"], ["medium", "medium"],
  ["high", "high"], ["extra high", "xhigh"], ["max", "max"], ["ultra", "ultra"],
]);

const normalize = (label) => String(label || "").toLowerCase().replace(/[^a-z0-9]/g, "");
// A narrow pane (an agent last watched from a phone is 50 columns) wraps Codex's hints and confirmations.
const flat = (screen) => String(screen || "").replace(/\s+/g, " ");
// Rows hidden above or below the visible window of a long selector are reached by walking toward them.
const MAX_SCROLL_STEPS = 60;

export function parseCodexModelMenu(screen) {
  const lines = String(screen || "").split("\n");
  const heading = lines.findLastIndex((line) => [MODEL_MENU, ADVANCED_MENU].includes(line.trim()) || line.trim().startsWith(EFFORT_MENU));
  if (heading < 0) return null;
  const title = lines[heading].trim();
  const model = title.startsWith(EFFORT_MENU) ? title.slice(EFFORT_MENU.length) : null;
  const kind = title === MODEL_MENU ? "model" : title === ADVANCED_MENU ? "advanced" : "effort";
  const footer = lines.findIndex((line, index) => index > heading && /^\s*enter (?:select|default) · (?:s session · )?esc back\s*$/.test(line));
  if (footer < 0) return null;
  const rows = lines.slice(heading + 1, footer).flatMap((line) => {
    const row = line.match(/^\s*(›)?\s*(\d+)\.\s+(.+?)\s*$/);
    if (!row) return [];
    const label = row[3].split(/\s{2,}/)[0];
    return [{ index: Number(row[2]), selected: Boolean(row[1]), label: label.replace(/\s+\((?:current|default|recommended)\)/gi, ""), default: /\(default\)/i.test(label) }];
  });
  const selected = rows.find((row) => row.selected);
  return selected ? { kind, model, rows, selected, sessionOnly: lines[footer].includes("s session") } : null;
}

function confirmed(screen, model, effort) {
  const changed = [...flat(screen).matchAll(/Model changed to (\S+) (\S+) for this session only/g)];
  return changed.filter((match) => normalize(match[1]) === normalize(model) && match[2] === effort).length;
}

export async function applyCodexLiveModel({ tmux, id, model, label = model, effort, wait = delay }) {
  const read = () => tmux.captureVisible(id);
  const send = (...keys) => tmux.sendKeys(id, keys.map((key) => ({ key })));
  const matchesModel = (value) => [model, label].some((candidate) => normalize(candidate) === normalize(value));
  const readMenu = async (kind) => {
    for (let attempt = 0; attempt < 8; attempt++) {
      await wait(175);
      const menu = parseCodexModelMenu(await read());
      if (menu?.kind === kind) return menu;
    }
    throw new Error("Codex did not open the expected model selector.");
  };
  const select = async (menu, predicate) => {
    let direction = "Down";
    for (let step = 0; !menu.rows.some(predicate) && step < MAX_SCROLL_STEPS; step++) {
      const from = menu.selected.index;
      await send(direction);
      menu = await readMenu(menu.kind);
      if (menu.selected.index !== from) continue;
      if (direction === "Up") break;
      direction = "Up";
    }
    const target = menu.rows.find(predicate);
    if (!target) throw new Error("The requested option is not in the Codex selector.");
    const delta = target.index - menu.selected.index;
    if (delta) await send(...Array.from({ length: Math.abs(delta) }, () => delta > 0 ? "Down" : "Up"));
    const next = await readMenu(menu.kind);
    if (next.selected.index !== target.index || !predicate(next.selected)) throw new Error("Codex did not select the requested option.");
    return next;
  };

  let ownsMenu = false;
  try {
    const before = await read();
    if (parseCodexModelMenu(before)) throw new Error("Close the open Codex selector before changing models.");
    await tmux.sendKeys(id, [{ literal: "/model" }]);
    await wait(200);
    const command = await read();
    if (!/› \/model choose what model and reasoning effort to use/.test(flat(command)) || !/^\s*› \/model[ \t]*$/m.test(command)) {
      throw new Error("Codex did not recognize /model as a standalone command. Check the terminal draft.");
    }
    await send("Enter");
    let menu = await readMenu("model");
    ownsMenu = true;
    menu = await select(menu, (row) => matchesModel(row.label));
    await send("Enter");
    menu = await readMenu("effort");
    if (!matchesModel(menu.model)) throw new Error("Codex opened the reasoning selector for another model.");
    if (["max", "ultra"].includes(effort) && !menu.rows.some((row) => efforts.get(row.label.toLowerCase()) === effort)) {
      await select(menu, (row) => /^More reasoning/i.test(row.label));
      await send("Enter");
      menu = await readMenu("advanced");
    }
    menu = await select(menu, (row) => effort ? efforts.get(row.label.toLowerCase()) === effort : row.default);
    if (!menu.sessionOnly) throw new Error("This Codex version does not offer a session-only model change.");
    const chosen = efforts.get(menu.selected.label.toLowerCase());
    if (!chosen) throw new Error("Codex did not confirm the reasoning level.");
    await tmux.sendKeys(id, [{ literal: "s" }]);
    for (let attempt = 0; attempt < 8; attempt++) {
      await wait(175);
      if (confirmed(await read(), model, chosen) > confirmed(before, model, chosen)) return;
    }
    throw new Error("Codex did not confirm the session model change. Check the terminal.");
  } finally {
    if (ownsMenu) {
      for (let attempt = 0; attempt < 3 && parseCodexModelMenu(await read().catch(() => "")); attempt++) {
        await send("Escape").catch(() => {});
        await wait(175);
      }
    }
  }
}
