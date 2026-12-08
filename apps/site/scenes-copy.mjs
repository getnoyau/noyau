// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the homepage scene player and the pinned terminals (apps/site/scenes.mjs). A missing language falls back to English.
import { homeI18n } from "./i18n/home.mjs";

const en = {
  section: { kicker: "The product", title: "See it work.", accent: "Scene by scene.", lead: "Recorded in the app, in demo mode: your agents, their progress and the decisions that wait for you." },
  label: "Noyau, scene by scene", play: "Play", pause: "Pause",
  tabs: [["cockpit", "Agents"], ["models", "Any engine"], ["board", "Board with Git"], ["plans", "Overnight plans"], ["multi", "Multichat"], ["browser", "Mission browser"]],
  caps: {
    cockpit: ["Every agent in one place.", "The conversation in the middle, its Overview on the side."],
    models: ["Out of quota? Same thread, next engine.", "Noyau moves the agent to another account or engine, with the same memory."],
    board: ["The board tracks the code.", "Branch, PR, CI and a second-model review on each card."],
    plans: ["Describe it tonight. Read it tomorrow.", "Noyau splits the job into parts and runs them while you sleep."],
    multi: ["Four panes, any mix.", "Threads from different projects, and a module beside them."],
    browser: ["The agent drives a real browser.", "You watch live, pin a note, or take the wheel."],
  },
  terms: [
    ["claude", "~/atlas", ["› add Apple Pay to checkout", "  edited PaymentSheet.tsx +48 −2", "? allow Bash: npm run e2e  [y/n]"]],
    ["codex", "~/orbit", ["› prorate annual plans", "  14 of 22 cases passing", "  running vitest…"]],
    ["gemini", "~/lumen", ["› draft the launch article", "  section 3 of 5 written"]],
    ["opencode", "~/helix", ["› paginate API v2", "! rate limit reached, retry in 2 h"]],
    ["copilot", "~/atlas", ["› end-to-end tests", "? which card should fail?  [1/2/3]"]],
  ],
};

export const SCENES_COPY = { en, ...homeI18n("scenes", en) };
