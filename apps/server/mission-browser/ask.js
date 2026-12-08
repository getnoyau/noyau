// SPDX-License-Identifier: AGPL-3.0-only
// What an agent asks the user to do in a browser (captcha, sign-in, SMS code), shared by the mission browser and a
// Chrome tab lent from Noyau for Chrome. The agent long-polls the outcome; the user answers by handing the browser back.
import crypto from "node:crypto";

const MAX_ASK_WAIT_MS = 60_000;
const MAX_ASK_OUTCOMES = 20;
export const MAX_NOTE_CHARS = 2000;

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export class BrowserAsks {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.current = null;
    this.waiters = new Set();
    this.outcomes = new Map();
  }

  // A new ask replaces the one still waiting.
  request(reason) {
    const text = String(reason || "").trim().slice(0, MAX_NOTE_CHARS);
    if (!text) throw httpError("Say what the user should do in the browser.");
    this.settle("replaced");
    this.current = { id: `ask-${this.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`, reason: text, atMs: this.now() };
    return this.current;
  }

  settle(status, details = {}) {
    const ask = this.current;
    if (!ask) return null;
    this.current = null;
    const outcome = { id: ask.id, status, ...details };
    this.outcomes.set(ask.id, outcome);
    if (this.outcomes.size > MAX_ASK_OUTCOMES) this.outcomes.delete(this.outcomes.keys().next().value);
    for (const resolve of this.waiters) resolve(outcome);
    this.waiters.clear();
    return outcome;
  }

  // Long poll: the CLI calls again on "pending" so no proxy holds one request for minutes.
  wait(id, waitMs = MAX_ASK_WAIT_MS) {
    if (this.outcomes.has(id)) return Promise.resolve(this.outcomes.get(id));
    if (this.current?.id !== id) return Promise.resolve({ id, status: "unknown" });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(finish);
        resolve({ id, status: "pending" });
      }, Math.max(0, Math.min(MAX_ASK_WAIT_MS, Number(waitMs) || MAX_ASK_WAIT_MS)));
      const finish = (outcome) => {
        clearTimeout(timer);
        resolve(outcome.id === id ? outcome : { id, status: "unknown" });
      };
      this.waiters.add(finish);
    });
  }

  assertWaiting(id) {
    if (this.current?.id !== id) throw httpError("No such question is waiting.", 404);
  }
}
