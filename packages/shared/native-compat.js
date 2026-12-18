// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Store apps bundle their interface, so an installed app and the user's server drift apart: each side states the oldest
// version of the other it still works with. Raise MIN_NATIVE_APP only when a server change breaks older store apps
// (removed or renamed API), and MIN_SERVER when the app needs an API that older servers lack.
import { compareVersions, parseVersion } from "./plugin-manifest.js";

export const MIN_NATIVE_APP = "0.267.0";
const MIN_SERVER = "0.267.0";

const older = (version, minimum) => Boolean(parseVersion(version) && parseVersion(minimum)) && compareVersions(version, minimum) < 0;

// "app-outdated": the server refuses this app; "server-outdated": the app needs a newer server; "ok" otherwise.
export function nativeCompat({ appVersion, serverVersion, serverMinApp, minServer = MIN_SERVER }) {
  if (older(appVersion, serverMinApp)) return "app-outdated";
  if (older(serverVersion, minServer)) return "server-outdated";
  return "ok";
}

const DAY = 24 * 60 * 60 * 1000;
export const RATING_RULES = { minDays: 3, minActiveDays: 4, snoozeDays: 60, maxPrompts: 3 };

const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

// One entry per calendar day the app was used while connected: a habit, not a single curious launch.
export function noteActiveDay(state, now) {
  const today = dayOf(now);
  const days = Array.isArray(state?.days) ? state.days : [];
  return { ...state, firstSeen: state?.firstSeen || now, days: days.includes(today) ? days : [...days, today].slice(-30) };
}

export function ratingDue(state, now, rules = RATING_RULES) {
  if (!state?.firstSeen || state.done) return false;
  if ((state.prompts || 0) >= rules.maxPrompts) return false;
  if (now - state.firstSeen < rules.minDays * DAY) return false;
  if ((state.days?.length || 0) < rules.minActiveDays) return false;
  return !state.lastPrompt || now - state.lastPrompt >= rules.snoozeDays * DAY;
}

// "rate" and "never" end the prompts for good; "later" waits for the next snooze window.
export function ratingAnswered(state, answer, now) {
  const next = { ...state, lastPrompt: now, prompts: (state?.prompts || 0) + 1 };
  return answer === "later" ? next : { ...next, done: answer };
}
