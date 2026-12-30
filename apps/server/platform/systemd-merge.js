// SPDX-License-Identifier: AGPL-3.0-only
// Brings a systemd unit up to date line by line, so that what the person wrote in it, comments included, stays as it is.
import { argumentName, isNode, isServerScript, mergePath } from "./service-install.js";

export const quote = (value) => /[\s"\\]/.test(value) ? `"${String(value).replace(/(["\\])/g, "\\$1")}"` : value;
// Quotes may also be inside a word: NAME="a value".
const WORD = /(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\[^\n]|[^\s"'\\])+/g;
const unquote = (word) => word.replace(/"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)'|\\([^\n])/g, (_all, double, single, escaped) => (double ?? single ?? `\\${escaped}`).replace(/\\([\s\S])/g, "$1"));
const wordsIn = (text) => [...text.matchAll(WORD)].map((match) => ({ value: unquote(match[0]), index: match.index, length: match[0].length }));

// Each setting with the lines it goes on to: { section, name, start, end, prefix, values }.
export function readUnit(text) {
  const settings = [];
  let section = "";
  // Where each section ends, blank lines left out.
  const ends = new Map();
  for (const line of text.matchAll(/^(?:[ \t]*[#;].*|(?:[^\n]*\\\n)*[^\n]*)(?:\n|$)/gm)) {
    const end = line.index + line[0].length;
    const header = /^\s*\[(.+)\]\s*$/.exec(line[0]);
    if (header) section = header[1];
    if (line[0].trim()) ends.set(section, end);
    const start = /^[ \t]*([A-Za-z][\w-]*)[ \t]*=[ \t]*/.exec(line[0]);
    if (!header && start) settings.push({ section, name: start[1], start: line.index, end, prefix: start[0], values: line[0].slice(start[0].length) });
  }
  return { settings, ends };
}

export function environmentLines(text) {
  return readUnit(text).settings.filter(({ section, name }) => section === "Service" && name === "Environment")
    .map((line) => ({ ...line, assignments: wordsIn(line.values).map((word) => ({ ...word, name: word.value.split("=")[0], value: word.value.slice(word.value.indexOf("=") + 1) })) }));
}

export const environmentOf = (text) => Object.fromEntries(environmentLines(text).flatMap(({ assignments }) => assignments.map(({ name, value }) => [name, value])));

export function withoutVariables(text, names) {
  let result = text;
  for (const line of environmentLines(text).reverse()) {
    const removed = line.assignments.filter(({ name }) => names.includes(name));
    if (!removed.length) continue;
    let { values } = line;
    for (const { index, length } of removed.reverse()) values = values.slice(0, index).replace(/[ \t]+$/, "") + values.slice(index + length);
    const kept = removed.length === line.assignments.length ? "" : line.prefix + values.replace(/^[ \t]+/, "");
    result = result.slice(0, line.start) + kept + result.slice(line.end);
  }
  return result;
}

function withVariable(text, name, value) {
  const line = environmentLines(text).findLast(({ assignments }) => assignments.some((assignment) => assignment.name === name));
  const { index, length } = line.assignments.findLast((assignment) => assignment.name === name);
  const at = line.start + line.prefix.length + index;
  return text.slice(0, at) + quote(`${name}=${value}`) + text.slice(at + length);
}

const isIn = (settings, { section, name }) => settings.some((setting) => setting.section === section && setting.name === name);
const withValues = (text, setting, values) => text.slice(0, setting.start) + setting.prefix + values + text.slice(setting.end);

// Node and its script are Noyau's; the options added are the person's, and so is any other command.
function mergeCommand(text, fresh) {
  const commands = readUnit(text).settings.filter(({ name }) => name === "ExecStart");
  const wanted = readUnit(fresh).settings.find(({ name }) => name === "ExecStart");
  const [command] = commands;
  const words = wordsIn(command.values);
  const script = words.findIndex(({ value }) => isServerScript(value));
  if (commands.length > 1 || !words.length || !isNode(words[0].value) || script < 1) return { text, kept: ["ExecStart"] };
  const [node, server] = wordsIn(wanted.values).map(({ index, length }) => wanted.values.slice(index, index + length));
  const values = node + command.values.slice(words[0].index + words[0].length, words[script].index) + server + command.values.slice(words[script].index + words[script].length);
  return { text: withValues(text, command, values), kept: words.filter((_word, index) => index && index !== script).map(({ value }) => argumentName(value)) };
}

/** -> { text, kept }: `fresh` is the file Noyau would write, `replaced` the variables that must go. */
export function mergeUnit(original, fresh, replaced) {
  let text = withoutVariables(original, replaced);
  const kept = [];
  const want = environmentOf(fresh);
  for (const [name, value] of Object.entries(environmentOf(text))) {
    const next = name === "PATH" ? mergePath(value, want.PATH) : name === "NOYAU_DATA_DIR" && want[name] ? want[name] : value;
    if (next !== value) text = withVariable(text, name, next);
    if (next !== want[name]) kept.push(name);
  }
  const wanted = readUnit(fresh).settings;
  const { settings } = readUnit(text);
  if (isIn(settings, { section: "Service", name: "ExecStart" })) {
    const command = mergeCommand(text, fresh);
    text = command.text;
    kept.push(...command.kept);
  }
  for (const setting of wanted.filter(({ name }) => !["Environment", "ExecStart"].includes(name))) {
    const mine = readUnit(text).settings.findLast(({ section, name }) => section === setting.section && name === setting.name);
    if (!mine || mine.values.trim() === setting.values.trim()) continue;
    if (setting.name === "WorkingDirectory") text = withValues(text, mine, setting.values);
    else kept.push(setting.name);
  }
  kept.push(...settings.filter((setting) => setting.name !== "Environment" && !isIn(wanted, setting)).map(({ name }) => name));

  const have = environmentOf(text);
  const missing = wanted.filter((setting) => setting.name === "Environment" ? wordsIn(setting.values).some(({ value }) => !(value.split("=")[0] in have)) : !isIn(settings, setting));
  for (const section of new Set(missing.map((setting) => setting.section))) {
    const lines = missing.filter((setting) => setting.section === section).map(({ prefix, values }) => `${prefix}${values.trimEnd()}\n`).join("");
    const at = readUnit(text).ends.get(section);
    const before = at === undefined ? text : text.slice(0, at);
    text = `${before}${before.endsWith("\n") ? "" : "\n"}${at === undefined ? `\n[${section}]\n` : ""}${lines}${at === undefined ? "" : text.slice(at)}`;
  }
  return { text, kept: [...new Set(kept)] };
}
