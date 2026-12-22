// SPDX-License-Identifier: AGPL-3.0-only
// Playwright gives a time limit to clicks and navigations only: evaluate, keyboard, mouse, CDP and close wait for ever on a
// frozen browser. This view of a Playwright object puts a deadline on every call that returns a promise.
import { DeadlineError, withDeadline } from "../deadline.js";

const CALL_LIMIT_MS = 12_000;
const LONG_CALL_LIMIT_MS = 35_000;
const CLOSE_LIMIT_MS = 3000;
// type: one round trip per character. goto and its kin: Playwright's own navigation limit (30 s) answers first.
const LIMITS_MS = { goto: LONG_CALL_LIMIT_MS, reload: LONG_CALL_LIMIT_MS, goBack: LONG_CALL_LIMIT_MS, goForward: LONG_CALL_LIMIT_MS, type: LONG_CALL_LIMIT_MS, close: CLOSE_LIMIT_MS, storageState: CLOSE_LIMIT_MS };
const NESTED = new Set(["keyboard", "mouse", "locator", "first"]);

/** limitMs replaces every limit (tests). onTimeout is called each time a call ran out of time. */
export function bounded(target, { limitMs, onTimeout = () => {} } = {}) {
  const wrap = (value) => bounded(value, { limitMs, onTimeout });
  return new Proxy(target, {
    get(_target, name) {
      const value = Reflect.get(target, name, target);
      if (typeof value !== "function") return NESTED.has(name) && value ? wrap(value) : value;
      return (...args) => {
        const result = value.apply(target, args);
        if (typeof result?.then !== "function") return NESTED.has(name) ? wrap(result) : result;
        return withDeadline(result, limitMs || LIMITS_MS[name] || CALL_LIMIT_MS, "The browser does not answer. Open the page again.").catch((error) => {
          if (error instanceof DeadlineError) onTimeout();
          throw error;
        });
      };
    },
  });
}
