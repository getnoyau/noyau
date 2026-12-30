// SPDX-License-Identifier: AGPL-3.0-only
// One approval for one short task in a system panel: the person approves a list of at most five steps, the agent then does exactly
// those, in that order, once each, within two minutes. Whatever nobody announced (another action, window, button or text) ends it.
import { httpError } from "../http-error.js";
import { parseCombo } from "./keys.js";
import { PASSWORD_ASKED } from "./deny.js";
import { isSettingsApp } from "./settings-panels.js";
import { scaledSize, toViewBox } from "./scale.js";

export const MAX_TASK_STEPS = 5;
export const TASK_MS = 2 * 60_000;
const MAX_NAME_CHARS = 120;
const MAX_TEXT_CHARS = 300;
const MAX_NOTE_CHARS = 200;
const SETTLE_MS = 500;
const SETTLE_TRIES = 6;
// What only shows or waits. A screenshot does not come through here either.
const LOOKS = new Set(["read", "windows", "wait"]);
// Keys whose effect can be checked afterwards: an arrow changes what is chosen, and no reader says what is.
const PATH_CHORDS = new Set(["Meta+Shift+g", "Control+l"]);
const KEYS = new Set(["Enter", "Escape", "Tab", ...PATH_CHORDS]);
const ROLES = { button: "[button]", field: "[field]" };
const HOW = "Give each step as \"click <name>\", \"open-files <name>\" (a click that opens a file window), \"type <text>\" or \"press <key>\".";

const ENDED = {
  action: "another action came in between",
  failed: "a step failed",
  time: "its two minutes are over",
  window: "a window nobody announced is open",
  panel: "another panel or window is shown",
  dialog: "a dialog with new buttons is shown",
  text: "the window shows a new text",
  unreadable: "the window could not be read",
  password: "a password is asked",
  power: "a choice to shut down, restart or log out is shown",
  value: "the field does not hold exactly what was to be typed",
  state: "the box is not in the state that was approved",
  noFiles: "no file window opened",
  taken: "the person took the screen",
  mode: "the mode changed",
  closed: "the screen was let go",
};

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const flat = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const refuse = (message) => httpError(`${message} No card was shown.`, 400);
const isBar = (control) => control.tag === "menuitem" && !control.inMenu;
const isButton = (control) => control.tag === "button";
const isBox = (control) => control.tag === "input" && ["checkbox", "radio"].includes(control.type);
const isField = (control) => control.tag === "input" && ["text", ""].includes(control.type || "");
const placeKey = (control) => [control.tag, control.label, control.x, control.y].join("|");
const linesOf = (page) => String(page.text || "").split("\n").map(flat).filter(Boolean);

function parseStep(line) {
  const raw = String(line ?? "").trim();
  // A line break or a tab would press a key that the card does not list.
  if (/\p{Cc}/u.test(raw)) throw refuse("A step is one line, without a tab or a line break.");
  const [, verb, value] = raw.match(/^(click|open-files|type|press)\s+(.+)$/u) || [];
  if (!verb) throw refuse(`This step is not understood: "${raw.slice(0, MAX_NAME_CHARS)}". ${HOW}`);
  if (verb === "type") {
    if (value.length > MAX_TEXT_CHARS) throw refuse(`A typed text has at most ${MAX_TEXT_CHARS} characters.`);
    return { do: "type", text: value };
  }
  if (verb === "press") {
    const { modifiers, key } = parseCombo(value);
    const chord = [...modifiers, key].join("+");
    if (!KEYS.has(chord)) throw refuse(`"${value}" cannot be a step: only ${[...KEYS].join(", ")}.`);
    return { do: "press", key: chord };
  }
  if (value.length > MAX_NAME_CHARS) throw refuse(`A name has at most ${MAX_NAME_CHARS} characters.`);
  return { do: "click", name: flat(value), ...(verb === "open-files" ? { opensFiles: true } : {}) };
}

// The one control with exactly this name, or the only one of its role without a name ("[button]", "[field]"). -> { control } | { problem }
function pick(controls, name) {
  const usable = controls.filter((control) => !isBar(control) && !control.hidden);
  const isOfRole = { [ROLES.button]: isButton, [ROLES.field]: isField }[name];
  const found = usable.filter((control) => (isOfRole ? isOfRole(control) && !flat(control.label) : flat(control.label).toLowerCase() === name.toLowerCase()));
  if (found.length === 1) return { control: found[0] };
  const what = isOfRole ? `controls ${name} without a name` : `controls named "${name}"`;
  return { problem: `${found.length || "No"} ${what} in this window: a step needs exactly one.` };
}

const third = (at, size, names) => names[Math.min(2, Math.max(0, Math.floor((at / (size || 1)) * 3)))];
function placeOf(control, box) {
  const down = third(control.y + control.height / 2 - box.y, box.height, ["top", "middle", "bottom"]);
  const across = third(control.x + control.width / 2 - box.x, box.width, ["Left", "Center", "Right"]);
  return `${down}${across}`;
}

// The steps as the card shows them: what is on the screen now is found now, so a name that is missing or not unique shows no card.
export function planSteps(lines, { controls, box }) {
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_TASK_STEPS) throw refuse(`Give 1 to ${MAX_TASK_STEPS} steps.`);
  let isInFiles = false;
  let isFieldReady = false;
  return lines.map(parseStep).map((step) => {
    if (step.do === "type" && !isFieldReady && !isInFiles) throw refuse("Click the field in the step before \"type\", so that the card says where the text goes.");
    if (step.do === "press" && PATH_CHORDS.has(step.key) && !isInFiles) throw refuse(`"${step.key}" is only for a file window: open it in a step before.`);
    if (step.do !== "click") { if (step.do === "press") isFieldReady = false; return step; }
    if (isInFiles) {
      if (step.opensFiles) throw refuse("Only one step can open a file window.");
      return { ...step, isInFiles };
    }
    const { control, problem } = pick(controls, step.name);
    if (problem) throw refuse(problem);
    if (!isButton(control) && !isField(control) && !isBox(control)) throw refuse(`"${step.name}" is not a button, a field or a box to tick: its effect cannot be checked.`);
    if (step.opensFiles && !isButton(control)) throw refuse(`"${step.name}" is not a button.`);
    if (isBox(control) && typeof control.checked !== "boolean") throw refuse(`This computer does not say whether "${step.name}" is on.`);
    isFieldReady = isField(control);
    isInFiles = Boolean(step.opensFiles);
    const isNamed = Boolean(flat(control.label));
    return {
      ...step, ...(isNamed ? { name: flat(control.label) } : { isUnnamed: true }), role: isButton(control) ? "button" : isField(control) ? "field" : "box", place: placeOf(control, box),
      ...(isBox(control) ? { turns: control.type === "radio" || !control.checked ? "on" : "off" } : {}),
    };
  });
}

// An alert has buttons and words, never a field or a drop-down; the file window of every system has one.
const isFileWindow = (controls) => controls.filter(isButton).length > 1 && controls.some((control) => control.tag === "select" || isField(control));

const buttonCounts = (controls) => {
  const counts = new Map();
  for (const control of controls.filter(isButton)) counts.set(flat(control.label), (counts.get(flat(control.label)) || 0) + 1);
  return counts;
};
// A second "Cancel" is a new button too.
const newButtons = (before, after) => [...after].filter(([name, count]) => count > (before.get(name) || 0)).map(([name]) => name || "?");

export class TaskApproval {
  constructor(session) {
    this.session = session;
    this.live = null;
    // The step being done: only this very action, never one that looks the same, is covered by the approval.
    this.action = null;
    this.isRunning = false;
    this.whyEnded = "";
    this.settleMs = SETTLE_MS;
  }

  // ---------- the card ----------

  async prepare(lines) {
    const { session } = this;
    const seen = await this.look().catch((error) => { if (error.isTaskEnd) throw refuse(`${ENDED[error.reason]}.`); throw error; });
    if (!isSettingsApp(seen.base) || seen.base.panel === null) throw refuse("Steps are only for a panel of the system settings, open in front, that this computer can identify: ask for one action instead.");
    const steps = planSteps(lines, { controls: seen.page.controls, box: toViewBox(seen.base, scaledSize(session.screen)) });
    return { steps, seen };
  }

  begin({ id, steps, seen }) {
    this.whyEnded = "";
    this.live = {
      id, steps, index: 0, untilMs: this.session.now() + TASK_MS, base: seen.base, windowIds: new Set(seen.windows.map((window) => window.id)),
      places: new Set(seen.page.controls.map(placeKey)), buttons: buttonCounts(seen.page.controls), lines: new Set(linesOf(seen.page)),
      files: null, pathBoxId: null, typed: null,
    };
  }

  end(reason, note = "") {
    const { live } = this;
    if (!live) return;
    this.live = null;
    if (reason === "done") return;
    const quoted = String(note).slice(0, MAX_NOTE_CHARS);
    this.whyEnded = `${ENDED[reason]}${quoted ? `: "${quoted}"` : ""}`;
    this.session.logStep("agent", "task-ended", { reason, approval: live.id, ...(quoted ? { note: quoted } : {}) });
  }

  // Added to the refusal of an action the approval would have covered.
  why() {
    return this.whyEnded ? ` The approval of the listed steps is over: ${this.whyEnded}. Say it in the new request.` : "";
  }

  // ---------- one step ----------

  isLive() {
    if (this.live && this.session.now() > this.live.untilMs) this.end("time");
    return Boolean(this.live);
  }

  get approvalId() { return this.live?.id; }

  permits(action) {
    return Boolean(action) && action === this.action && this.isLive();
  }

  // Whether this request of the agent is the next step, exactly.
  isNext(action) {
    if (action === this.action || this.isRunning || !this.isLive()) return false;
    const step = this.live.steps[this.live.index];
    if (action?.type !== step.do || ![undefined, "", "system"].includes(action.intent)) return false;
    if (step.do === "type") return action.text === step.text;
    if (step.do === "press") return this.chordOf(action.key) === step.key;
    const isPlain = (action.button || "left") === "left" && (Number(action.count) || 1) === 1;
    return isPlain && action.x === undefined && flat(action.label).toLowerCase() === (step.isUnnamed ? ROLES[step.role] : step.name).toLowerCase();
  }

  chordOf(key) {
    try { const combo = parseCombo(key); return [...combo.modifiers, combo.key].join("+"); } catch { return null; }
  }

  // Called for every action of the agent, whatever the way it came.
  noteAction(action) {
    if (action !== this.action && !LOOKS.has(String(action?.type || ""))) this.end("action");
  }

  async run(options) {
    const { session, live } = this;
    const step = live.steps[live.index];
    session.assertResumed();
    this.isRunning = true;
    try {
      const outcome = await session.batch(`${step.do} ${step.name || step.text || step.key}`, () => this.runStep(live, step, options));
      if (live.index < live.steps.length || !this.live) return { ...outcome, task: this.report(live) };
      this.end("done");
      return { ...outcome, task: { approval: live.id, done: live.index, of: live.steps.length, isOver: true } };
    } catch (error) {
      if (this.live === live) this.end(error.message === PASSWORD_ASKED ? "password" : error.isTaskEnd ? error.reason : "failed", error.note);
      if (error.isTaskEnd) throw httpError(`Nothing was done.${this.why()} Look at the screen, then run confirm system again with what it shows now.`, 409);
      throw error;
    } finally {
      this.isRunning = false;
      this.action = null;
    }
  }

  report(live) {
    const isOver = this.live !== live;
    return {
      approval: live.id, done: live.index, of: live.steps.length, isOver,
      ...(isOver ? { note: `This step was done, but the approval is over: ${this.whyEnded}. Stop here: look at the screen, then run confirm system again with what it shows now.` } : {}),
    };
  }

  async runStep(live, step, options) {
    const seen = await this.look(live);
    this.judge(live, seen, null);
    // What was checked after typing can have changed since.
    if (live.typed !== null && step.do === "press" && flat(seen.field) !== live.typed) throw this.ending("value");
    const action = step.do === "type" ? { type: "type", text: step.text } : step.do === "press" ? { type: "press", key: step.key } : this.clickOf(live, step, seen);
    this.action = action;
    // Used up before it is done: a step cut in the middle is not tried again.
    live.index += 1;
    const outcome = await this.session.act("agent", action, options);
    this.action = null;
    // Done: what the screen shows from here on ends the approval, not this step.
    try {
      await this.settle(live, step);
    } catch (error) {
      if (this.live === live) this.end(error.message === PASSWORD_ASKED ? "password" : error.reason || "unreadable", error.note);
    }
    return outcome;
  }

  clickOf(live, step, { page }) {
    const isInFiles = Boolean(step.isInFiles);
    if (isInFiles !== Boolean(live.files?.isOpen) || live.pathBoxId !== null) throw this.ending("panel");
    // The panel can still be in the tree behind the file window: only what came with that window counts.
    const controls = isInFiles ? page.controls.filter((control) => !live.places.has(placeKey(control))) : page.controls;
    const { control, problem } = pick(controls, step.isUnnamed ? ROLES[step.role] : step.name);
    if (problem) throw this.ending("failed", problem);
    if (isInFiles && !isButton(control) && !isField(control)) throw this.ending("failed", `"${step.name}" is not a button or a field.`);
    if (step.turns && control.checked !== (step.turns === "off")) throw this.ending("state", step.name);
    return { type: "click", x: Math.round(control.x + control.width / 2), y: Math.round(control.y + control.height / 2) };
  }

  // What a step sets off takes a moment to show.
  async settle(live, step) {
    for (let attempt = 1; ; attempt += 1) {
      await pause(this.settleMs);
      if (this.live !== live) return;
      const seen = await this.look(live);
      const isLast = attempt >= SETTLE_TRIES;
      // The box a path opens can show before its text does: judged only once the field holds it.
      if (step.do === "type" && flat(seen.field) !== flat(step.text)) { if (isLast) throw this.ending("value"); continue; }
      this.judge(live, seen, step);
      if (step.opensFiles && !live.files) { if (isLast) throw this.ending("noFiles"); continue; }
      // The last click closes the file window: what comes after it is what the person has to hear about.
      if (step.isInFiles && live.index === live.steps.length && live.files.isOpen && !isLast) continue;
      if (step.key === "Enter" && live.pathBoxId !== null) { if (isLast) throw this.ending("window"); continue; }
      if (step.turns) {
        const { control } = pick(seen.page.controls, step.name);
        if (control?.checked !== (step.turns === "on")) { if (isLast) throw this.ending("state", step.name); continue; }
      }
      live.typed = step.do === "type" ? flat(step.text) : null;
      return;
    }
  }

  // ---------- what the screen shows ----------

  ending(reason, note = "") {
    return Object.assign(new Error(ENDED[reason]), { isTaskEnd: true, reason, note });
  }

  async look(live = null) {
    const { session } = this;
    const { page } = await session.act("agent", { type: "read", isInternal: true });
    const windows = (await session.driver.windows().catch(() => { throw this.ending("unreadable"); })).filter((window) => !window.isMinimized);
    if (await session.isPowerOffered(windows)) throw this.ending("power");
    const front = windows.find((window) => window.isActive);
    const shown = live ? windows.find((window) => window.id === live.base.id) : front;
    if (!front || !shown) throw this.ending("panel");
    if (page.isPartial || page.withoutPlaces || page.unplaced?.length || !page.controls?.length) throw this.ending("unreadable");
    if (page.controls.some((control) => control.type === "password")) throw this.ending("password");
    const field = await session.driver.fieldValue?.().catch(() => null) ?? null;
    return { page, windows, front, base: await session.withPanel(shown), field };
  }

  // Throws when something is there that the card did not announce. step: the one just done, null before a step.
  judge(live, seen, step) {
    const { page, windows, front, base } = seen;
    if (base.panel === null) throw this.ending("unreadable");
    if (base.panel !== live.base.panel || base.title !== live.base.title) throw this.ending("panel");
    const added = page.controls.filter((control) => !live.places.has(placeKey(control)));
    const opened = windows.filter((window) => !live.windowIds.has(window.id));
    const said = linesOf(page).filter((line) => !live.lines.has(line));
    if (opened.length > 1 || (opened.length && opened[0].id !== front.id)) throw this.ending("window", opened[0].title);
    const isOpening = Boolean(step?.opensFiles) && !live.files;
    if (isOpening && (opened.length || newButtons(live.buttons, buttonCounts(page.controls)).length)) {
      if (!isFileWindow(added)) throw this.ending("dialog", said.join(" "));
      live.files = { isOpen: true, id: opened[0]?.id ?? null, buttons: buttonCounts(page.controls) };
      if (opened.length) live.windowIds.add(opened[0].id);
      return;
    }
    if (opened.length) {
      // The box where a file window takes a path: opened by typing that path or by its key, and it brings no button.
      const isPath = step?.do === "type" ? /^[/~]/.test(step.text) && flat(seen.field) === flat(step.text) : PATH_CHORDS.has(step?.key);
      const isPathBox = live.files?.isOpen && live.pathBoxId === null && isPath && !newButtons(live.files.buttons, buttonCounts(page.controls)).length;
      if (!isPathBox) throw this.ending("window", said.join(" ") || opened[0].title);
      live.pathBoxId = opened[0].id;
      live.windowIds.add(opened[0].id);
      return;
    }
    if (live.pathBoxId !== null && !windows.some((window) => window.id === live.pathBoxId)) live.pathBoxId = null;
    const isInFiles = Boolean(live.files) && (live.pathBoxId !== null || (live.files.id === null ? isFileWindow(added) : front.id === live.files.id));
    if (live.files) {
      // Closed once, it stays closed.
      if (isInFiles && !live.files.isOpen) throw this.ending("window", said.join(" "));
      live.files.isOpen = isInFiles;
    }
    if (!isInFiles && front.id !== live.base.id) throw this.ending("panel", front.title);
    const buttons = newButtons(isInFiles ? live.files.buttons : live.buttons, buttonCounts(page.controls));
    if (buttons.length) throw this.ending("dialog", said.join(" ") || buttons.join(", "));
    // A file window lists files nobody announced: only what the panel itself says is a surprise.
    if (isInFiles) return;
    const surprise = said.filter((line) => !this.isExplained(live, line));
    if (surprise.length) throw this.ending("text", surprise.join(" "));
  }

  // What was typed, or the file it names, now in the panel's list.
  isExplained(live, line) {
    return live.steps.slice(0, live.index).some((step) => {
      if (step.do !== "type") return false;
      const file = step.text.replace(/\/+$/, "").split("/").at(-1);
      return [step.text, file, file.replace(/\.[^.]+$/, "")].some((known) => flat(known) === line);
    });
  }
}
