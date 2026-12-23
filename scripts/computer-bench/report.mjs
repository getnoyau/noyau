// SPDX-License-Identifier: AGPL-3.0-only
// What one bench run is worth, and the report of all of them: no desktop needed here, so it is unit tested.
export const SCENARIOS = [
  "two windows, target in the second", "no Chrome running", "native select and custom dropdown", "multi-step sign-up form", "layout shift under the target",
  "long text into a rich composer", "vault sign-in with the approval card", "captcha hand-off", "the person takes over midway",
  // Its application is a GTK one (native-app.py).
  ...(process.platform === "linux" ? ["a native desktop app, File > New"] : []),
];
export const TARGET_RATE = 0.9;
export const RUN_TIMEOUT_MS = 150_000;
const MAX_CAUSE_CHARS = 300;
// Asks to a person that a scenario needs: none, except for the captcha.
const ASKS = { "captcha hand-off": 1 };
// What the site must receive exactly once: a second one is a double post, a double order or a double sign-in.
const ONCE = new Set(["target-email", "signup-done", "composer-text", "follow", "signin-user", "captcha-continue"]);

// Throws when the site did not receive what the scenario had to do, all of it and once.
export function checkRecorded(name, expected, { values, events }, asks) {
  for (const [key, value] of Object.entries(expected)) if (values[key] !== value) throw new Error(`${key} is ${JSON.stringify(values[key])}, expected ${JSON.stringify(value)}`);
  for (const key of Object.keys(expected)) {
    const times = events.filter(([event]) => event === key).length;
    if (ONCE.has(key) && times > 1) throw new Error(`${key} was done ${times} times`);
  }
  const wanted = ASKS[name] || 0;
  if (asks !== wanted) throw new Error(`the agent asked a person ${asks} time(s), expected ${wanted}`);
}

// One run from opening to the final check -> { ok, ms, steps, failedStep, cause, shows }. A step that never ends fails the run at that step.
export async function runScenario({ name, run, context, recorded, shows = async () => [], timeoutMs = RUN_TIMEOUT_MS }) {
  const steps = [];
  let current = "start";
  let sinceMs = Date.now();
  const startedAtMs = sinceMs;
  const step = async (label, work) => {
    current = label;
    sinceMs = Date.now();
    const result = await work();
    steps.push([label, Date.now() - sinceMs]);
    return result;
  };
  let timer;
  const late = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`not over after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs); });
  try {
    await Promise.race([late, (async () => {
      const expected = await run({ ...context, step });
      await step("final check", async () => checkRecorded(name, expected, await recorded(), context.counts.asks));
    })()]);
    return { ok: true, ms: Date.now() - startedAtMs, steps };
  } catch (error) {
    const failedStep = current;
    return { ok: false, ms: Date.now() - startedAtMs, failedStep, cause: String(error?.message || error).slice(0, MAX_CAUSE_CHARS), shows: await shows().catch(() => []), steps };
  } finally {
    clearTimeout(timer);
  }
}

export function lineOf(name, index, outcome) {
  const shows = outcome.shows?.length ? ` (the browser shows: ${outcome.shows.join(" | ")})` : "";
  return `${outcome.ok ? "ok  " : "FAIL"} ${name} #${index} ${Math.round(outcome.ms / 100) / 10}s${outcome.ok ? "" : ` at "${outcome.failedStep}": ${outcome.cause}${shows}`}`;
}

// Counted on the runs that were wanted: one that left no result is a failure, never a smaller total.
export function summarize(outcomes, { runs, scenarios = SCENARIOS }) {
  const rows = scenarios.map((scenario) => {
    const own = outcomes.filter((outcome) => outcome.scenario === scenario);
    const total = Math.max(runs, own.length);
    const passed = own.filter((outcome) => outcome.ok).length;
    const causes = new Map();
    for (const { failedStep, cause } of own.filter((outcome) => !outcome.ok)) {
      const key = `at "${failedStep}": ${cause}`;
      causes.set(key, (causes.get(key) || 0) + 1);
    }
    if (total > own.length) causes.set("no result: not run", total - own.length);
    const times = own.filter((outcome) => outcome.ok).map((outcome) => outcome.ms).sort((a, b) => a - b);
    return { scenario, passed, total, isGood: total > 0 && passed / total >= TARGET_RATE, medianMs: times.length ? times[Math.floor(times.length / 2)] : null, failures: [...causes].map(([cause, count]) => ({ cause, count })) };
  });
  return { rows, passed: rows.reduce((sum, row) => sum + row.passed, 0), total: rows.reduce((sum, row) => sum + row.total, 0), isGood: rows.length > 0 && rows.every((row) => row.isGood) };
}

export function tableOf({ rows, passed, total, isGood }) {
  const line = (row) => `${row.scenario} | ${row.passed}/${row.total}${row.isGood ? "" : " BELOW TARGET"} | ${row.medianMs === null ? "-" : `${Math.round(row.medianMs / 100) / 10}s`} | ${row.failures.map(({ cause, count }) => `${count}x ${cause}`).join(" ; ") || "-"}`;
  return ["Scenario | success | median | failures (step and cause)", ...rows.map(line), `Total ${passed}/${total}: ${isGood ? "target met" : "target missed"} (at least ${TARGET_RATE * 100}% in every scenario)`].join("\n");
}
