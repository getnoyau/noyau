// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { parseCodexUsage } from "../usage.js";
import { createSessionsView } from "./session-list-service.js";

const HOUR_S = 3600;
const nowS = Math.floor(Date.now() / 1000);
const WEEK_RESET_S = nowS + 72 * HOUR_S;
const iso = (seconds) => new Date(seconds * 1000).toISOString();

// What a Codex session's transcript says: its last token_count, written `agoS` seconds ago.
function reading({ agoS, weekUsed, weekReset = WEEK_RESET_S, shortUsed = 10, shortReset = nowS + HOUR_S }) {
  return parseCodexUsage(JSON.stringify({
    timestamp: iso(nowS - agoS),
    type: "event_msg",
    payload: {
      type: "token_count",
      info: { last_token_usage: { input_tokens: 10, output_tokens: 1 }, model_context_window: 1000 },
      rate_limits: {
        primary: { used_percent: shortUsed, window_minutes: 300, resets_at: shortReset },
        secondary: { used_percent: weekUsed, window_minutes: 10_080, resets_at: weekReset },
      },
    },
  }));
}

function setup(stored = null) {
  const saved = { codex: stored };
  const view = { readings: [] };
  const buildSessions = createSessionsView({
    adminDisabledEngines: () => [],
    engineUpdates: { view: () => null },
    hostQuotas: (_, codexState) => ({ codex: codexState }),
    installedAssistants: {},
    logoUrl: () => null,
    primaryProfileId: "owner",
    profileService: { resolve: () => ({ id: "owner", name: "Owner" }) },
    projects: { get: () => null },
    promptWatcher: { isWaiting: () => false },
    providerState: { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; } },
    sessionVisible: () => true,
    sessionWritable: () => true,
    store: { get: (id) => ({ threadId: id }), set: async () => {} },
    subagentReader: { list: async () => [] },
    subscriptions: { disabledKeys: () => [] },
    threadPins: { view: () => ({}) },
    tmux: { list: async () => view.readings.map((_, index) => ({ id: String(index), assistant: "codex", profileId: "owner" })), capture: async () => "" },
    usage: { get: async ({ id }) => view.readings[Number(id)] },
  });
  const windows = async (readings) => {
    view.readings = readings;
    const { quotas } = await buildSessions("owner");
    return Object.fromEntries(quotas.codex.windows.map((window) => [window.windowMinutes, window]));
  };
  return { windows };
}

test("two Codex sessions with the same reset show the most recent reading, whatever their order", async () => {
  const older = reading({ agoS: 5 * HOUR_S, weekUsed: 43 });
  const newer = reading({ agoS: 60, weekUsed: 62 });
  const { windows } = setup();
  assert.equal((await windows([older, newer]))[10_080].remainingPercent, 38);
  assert.equal((await windows([newer, older]))[10_080].remainingPercent, 38);
  assert.equal((await windows([older]))[10_080].remainingPercent, 38, "the stored reading is still the most recent");
});

test("a reset time that moves by a second between readings is the same Codex window", async () => {
  const older = reading({ agoS: 5 * HOUR_S, weekUsed: 43, weekReset: WEEK_RESET_S + 1 });
  const newer = reading({ agoS: 60, weekUsed: 62 });
  assert.equal((await setup().windows([older, newer]))[10_080].remainingPercent, 38);
});

test("a stored Codex reading without its time gives way to a session's", async () => {
  const { windows } = setup({ source: "session", windows: [{ label: "Semaine", remainingPercent: 57, resetsAt: iso(WEEK_RESET_S), windowMinutes: 10_080 }] });
  assert.equal((await windows([reading({ agoS: 60, weekUsed: 62 })]))[10_080].remainingPercent, 38);
});

test("a Codex window whose reset has passed is stored as renewed, until a session reports the next one", async () => {
  const { windows } = setup();
  const passed = reading({ agoS: 5 * HOUR_S, weekUsed: 62, shortUsed: 22, shortReset: nowS - 60 });
  const renewed = await windows([passed]);
  assert.equal(renewed[300].remainingPercent, 100);
  assert.equal(renewed[300].resetsAt, null);
  assert.equal(renewed[10_080].remainingPercent, 38);
  const next = await windows([passed, reading({ agoS: 5, weekUsed: 63, shortUsed: 4, shortReset: nowS + 5 * HOUR_S })]);
  assert.equal(next[300].remainingPercent, 96);
});
