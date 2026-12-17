// SPDX-License-Identifier: AGPL-3.0-only
// Flaky e2e quarantine (e2e/quarantine.json), read by playwright.config.mjs.
// A quarantined test still runs, in its own "quarantine" project with retries; every other test runs in "main" without.
// A flake is a bug: each entry names an owner and an issue, and leaves the file once fixed (see flaky-triage skill).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const QUARANTINE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "quarantine.json");
const REQUIRED_FIELDS = ["id", "title", "date", "owner", "reason", "issue"];
const ID_PATTERN = /^e2e\/[\w./-]+\.spec\.mjs:\d+$/;

export function readQuarantine(file = QUARANTINE_FILE) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const tests = data.tests || [];
  if (!Array.isArray(tests)) throw new Error(`${file}: "tests" must be a list`);
  for (const [index, entry] of tests.entries()) {
    const missing = REQUIRED_FIELDS.filter((field) => typeof entry?.[field] !== "string" || !entry[field].trim());
    if (missing.length) throw new Error(`${file}: entry ${index} lacks ${missing.join(", ")}`);
    if (!ID_PATTERN.test(entry.id)) throw new Error(`${file}: entry ${index} id "${entry.id}" is not e2e/<file>.spec.mjs:<line>`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) throw new Error(`${file}: entry ${index} date "${entry.date}" is not YYYY-MM-DD`);
  }
  const retries = data.retries ?? 2;
  if (!Number.isInteger(retries) || retries < 0) throw new Error(`${file}: "retries" must be a whole number`);
  return { retries, tests };
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Playwright matches grep against "<project> <file relative to e2e/> <describe titles> <title> <tags>".
export function quarantinePattern(tests) {
  if (!tests.length) return null;
  const alternatives = tests.map(({ id, title }) => `${escape(id.replace(/^e2e\//, "").replace(/:\d+$/, ""))} (?:.* )?${escape(title)}(?: @|$)`);
  return new RegExp(`(?:^| )(?:${alternatives.join("|")})`);
}

// --browser cannot be combined with config projects: then the quarantine stays off (PW_BROWSER keeps it on).
export function quarantineProjects({ retries, tests }, { browserName, browserFlag = false } = {}) {
  const pattern = quarantinePattern(tests);
  if (!pattern || browserFlag) return undefined;
  const use = browserName ? { browserName } : {};
  return [{ name: "main", use, grepInvert: pattern }, { name: "quarantine", use, grep: pattern, retries }];
}
