// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the homepage scenes (apps/site/scenes.mjs): one caption per scene, and the few words said inside them.
// A missing language falls back to English.
import { homeI18n } from "./i18n/home.mjs";

const en = {
  label: "Noyau, scene by scene", play: "Play", pause: "Pause",
  caps: {
    merge: "One screen for all of them.",
    away: "They keep working while you're away.",
    quota: "Out of quota? Next account.",
    handoff: "Agents hand work to each other.",
    phone: "From your phone.",
  },
  mergeLead: "Every agent, its engine, its quota and what it waits for, in one place. Answer from your desk or your phone.",
  states: { working: "Working", waiting: "Needs you", done: "Done" },
  chat: { ask: "Add Apple Pay to checkout.", did: "Done. 48 tests pass.", ship: "Ship it.", shipped: "Pull request open, CI green." },
  plan: ["Export invoices", "Write the tests", "Review the code", "Open the pull request"],
  quota: { before: "14 tests pass. Moving on.", note: "Personal is out of quota. Moved to Team.", after: "Same thread, same memory. Carrying on.", accounts: ["Personal", "Team"] },
  handoff: { ask: "The docs page is live. Can you test it?", reply: "Both examples work." },
  phone: { ask: "Run the payment test?", allow: "Allow", deny: "Deny", reply: "Running it now." },
};

export const SCENES_COPY = { en, ...homeI18n("scenes", en) };
