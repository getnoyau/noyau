// SPDX-License-Identifier: AGPL-3.0-only
// Brings a LaunchAgent up to date by its text, so that what the person wrote in it, comments included, stays as it is.
import { argumentName, isNode, isServerScript, mergePath } from "./service-install.js";

export const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const unxml = (value) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
export const withoutComments = (text) => text.replace(/<!--[\s\S]*?-->/g, (comment) => " ".repeat(comment.length));

// Where the element that starts here ends, or -1.
function elementEnd(text, start) {
  const opening = /<([a-z]+)\s*(\/?)>/y;
  opening.lastIndex = start;
  const match = opening.exec(text);
  if (!match) return -1;
  if (match[2]) return opening.lastIndex;
  let depth = 0;
  for (const tag of text.slice(start).matchAll(new RegExp(`<(/?)${match[1]}\\s*(/?)>`, "g"))) {
    if (!tag[2]) depth += tag[1] ? -1 : 1;
    if (!depth) return start + tag.index + tag[0].length;
  }
  return -1;
}

// The keys of the <dict> that starts here -> { entries: [{ name, start, end, valueStart }], end (where one more goes) }, or null.
function readDict(text, start) {
  const opening = /<dict\s*>/y;
  opening.lastIndex = start;
  if (!opening.exec(text)) return null;
  const entries = [];
  let end = opening.lastIndex;
  for (;;) {
    const key = /\s*<key>([^<]*)<\/key>\s*/y;
    key.lastIndex = end;
    const match = key.exec(text);
    if (!match) return /^\s*<\/dict\s*>/.test(text.slice(end)) ? { entries, end } : null;
    const valueStart = key.lastIndex;
    const valueEnd = elementEnd(text, valueStart);
    if (valueEnd < 0) return null;
    entries.push({ name: unxml(match[1]).trim(), start: end, valueStart, end: valueEnd });
    end = valueEnd;
  }
}

const readPlist = (text) => { const shown = withoutComments(text); return readDict(shown, shown.search(/<dict\s*\/?>/)); };
const strings = (text, { valueStart, end }) => [...withoutComments(text).slice(valueStart, end).matchAll(/<string>([^<]*)<\/string>/g)].map((match) => ({ value: unxml(match[1]), start: valueStart + match.index, end: valueStart + match.index + match[0].length }));
const valueOf = (text, entry) => text.slice(entry.valueStart, entry.end);
const compact = (value) => withoutComments(value).replace(/>\s+/g, ">").replace(/\s+</g, "<").trim();
const byName = (dict, name) => dict.entries.find((entry) => entry.name === name);
const element = (value) => `<string>${xml(value)}</string>`;

function variablesOf(text, plist) {
  const entry = plist && byName(plist, "EnvironmentVariables");
  return (entry && readDict(withoutComments(text), entry.valueStart)) || { entries: [], end: -1 };
}

export function environmentOf(text) {
  const { entries } = variablesOf(text, readPlist(text));
  return Object.fromEntries(entries.map((entry) => [entry.name, strings(text, entry)[0]?.value ?? ""]));
}

// Node, Noyau's options and its script are Noyau's; the options added are the person's, and so is any other command.
function mergeProgram(text, entry, wanted, ownOptions) {
  const items = strings(text, entry);
  const script = items.findIndex(({ value }) => isServerScript(value));
  if (!items.length || !isNode(items[0].value) || script < 1) return { edits: [], kept: ["ProgramArguments"] };
  const options = wanted.slice(1, -1);
  // A Node that does not know one of them would exit at once, and launchd would not say so.
  const outdated = items.slice(1, script).filter(({ value }) => ownOptions.includes(value) && !options.includes(value));
  const missing = options.filter((option) => !items.some(({ value }) => value === option));
  return {
    edits: [
      { ...items[0], text: [wanted[0], ...missing].map(element).join("") },
      { ...items[script], text: element(wanted.at(-1)) },
      ...outdated.map((item) => ({ ...item, text: "" })),
    ],
    kept: items.filter((item, index) => index && index !== script && !options.includes(item.value) && !outdated.includes(item)).map(({ value }) => argumentName(value)),
  };
}

/** -> { text, kept }: `fresh` is the file Noyau would write, `replaced` the variables that must go, `ownOptions` Noyau's for Node. */
export function mergePlist(text, fresh, replaced, ownOptions) {
  const current = readPlist(text);
  const wanted = readPlist(fresh);
  if (!current) throw new Error("The service file could not be read, so it was not changed. Run again with --force to replace it; a copy is kept.");
  const edits = [];
  const kept = [];
  const added = [];
  const environment = byName(current, "EnvironmentVariables");
  for (const entry of wanted.entries) {
    const mine = byName(current, entry.name);
    const value = valueOf(fresh, entry);
    if (!mine) added.push(`\n  <key>${entry.name}</key>${value}`);
    else if (entry.name === "ProgramArguments") {
      const program = mergeProgram(text, mine, strings(fresh, entry).map((item) => item.value), ownOptions);
      edits.push(...program.edits);
      kept.push(...program.kept);
    } else if (["Label", "WorkingDirectory"].includes(entry.name)) edits.push({ start: mine.valueStart, end: mine.end, text: value });
    else if (entry.name !== "EnvironmentVariables" && compact(valueOf(text, mine)) !== compact(value)) kept.push(entry.name);
  }
  kept.push(...current.entries.filter(({ name }) => !byName(wanted, name)).map(({ name }) => name));
  edits.push({ start: current.end, end: current.end, text: added.join("") });

  const variables = variablesOf(text, current);
  if (environment && variables.end < 0) edits.push({ start: environment.valueStart, end: environment.end, text: valueOf(fresh, byName(wanted, "EnvironmentVariables")) });
  else if (environment) {
    const have = environmentOf(text);
    const want = environmentOf(fresh);
    for (const entry of variables.entries) {
      const { name } = entry;
      const next = name === "PATH" ? mergePath(have.PATH, want.PATH) : name === "NOYAU_DATA_DIR" && want[name] ? want[name] : have[name];
      if (replaced.includes(name)) edits.push({ start: entry.start, end: entry.end, text: "" });
      else if (next !== have[name]) edits.push({ start: entry.valueStart, end: entry.end, text: element(next) });
      if (!replaced.includes(name) && next !== want[name]) kept.push(name);
    }
    const missing = Object.keys(want).filter((name) => !(name in have));
    edits.push({ start: variables.end, end: variables.end, text: missing.map((name) => `\n    <key>${name}</key>${element(want[name])}`).join("") });
  }
  return { text: applyEdits(text, edits), kept };
}

export function applyEdits(text, edits) {
  // Stable for two edits at one place: the last one written is the first in the text.
  return [...edits].sort((a, b) => b.start - a.start || b.end - a.end).reduce((result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end), text);
}
