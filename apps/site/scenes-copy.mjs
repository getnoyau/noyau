// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the homepage scenes (apps/site/scenes.mjs). A missing language falls back to English.
// Agent names and tasks come from Noyau's demo world (apps/web/src/demo/demo-data.js).
import { homeI18n } from "./i18n/home.mjs";

const en = {
  section: { kicker: "The product", title: "See it work.", accent: "Scene by scene.", lead: "This is the real interface, drawn live: your agents, their progress and the decisions that wait for you." },
  label: "Noyau, scene by scene", play: "Play", pause: "Pause",
  tabs: [["cockpit", "Cockpit"], ["models", "Any engine"], ["board", "Board with Git"], ["plans", "Overnight plans"], ["multi", "Multichat"], ["browser", "Mission browser"]],
  caps: {
    cockpit: ["Every agent, one cockpit.", "The thread in the middle, its plan and changes on the side."],
    models: ["Switch engine mid-thread.", "Pick another model or engine; the thread keeps its memory."],
    board: ["The board tracks the code.", "Branch, PR, CI and a second-model review on each card."],
    plans: ["Describe it tonight. Read it tomorrow.", "Noyau splits the job into parts and runs them while you sleep."],
    multi: ["Four panes, any mix.", "Threads from different projects, and a module beside them."],
    browser: ["The agent drives a real browser.", "You watch live, pin a note, or take the wheel."],
  },
  you: "you", today: "Today", message: "Message", effort: "high", agentsLabel: "Agents",
  status: { working: "working", waiting: "waiting for you", done: "done" },
  agents: { checkout: "One-tap checkout", e2e: "End-to-end tests", a11y: "Accessibility", billing: "Stripe billing", api: "Public API v2", articles: "Launch articles" },
  cockpit: { ask: "Add Apple Pay and Google Pay to checkout. Keep cards as the fallback.", reply: "One PaymentSheet for all three methods, native button per platform. Writing the tests now.", done: "Done and tested on iPhone and Pixel, dark mode included.", overview: "Overview", history: "History", plan: "Plan", steps: ["Read the checkout flow", "Add a shared PaymentSheet", "Wire Apple Pay and Google Pay", "Run the end-to-end tests"], pending: "Waiting for you", question: "Should late cancellations refund the service fee?", later: "Later", answer: "Answer", answered: "answered", changes: "Changes" },
  models: { progress: "Annual plans are in. Prorated credit notes: 14 of 22 cases covered.", switchHint: "Same thread, same memory: the next engine picks up where the last one stopped.", more: "More options", switched: "Now on Codex", kept: "Memory and context carried over", resume: "Picking up at case 15: refunds after a plan change, then the invoices.", memory: "Carried over", notes: ["Plan and open questions", "Files touched on this branch", "Project lessons and conventions"], hint: "Every engine reads the same thread and the same project memory." },
  board: { board: "Board", list: "List", missions: "Missions", dev: "Developer", plain: "Plain words", cols: ["To do", "In progress", "To review", "Done"], tags: ["a11y", "content"], cards: ["Apple Pay and Google Pay", "Screen reader pass", "Launch article draft", "Paginate API v2", "Annual plans", "PDF invoices"], reviewing: "Reviewing", approved: "Approved", checking: "Being checked", ok: "Looks good", merged: "merged", shipped: "Shipped", plainWorking: "Changes in progress", plainReady: "Changes ready · checks passed" },
  plans: { overnight: "Overnight", all: "All plans", title: "Public API v2, end to end", running: "Running", window: "23:00 → 07:00", autonomous: "Runs without asking", engines: "Claude and Codex", parts: ["Cursor pagination", "Rate-limit headers", "OpenAPI reference", "SDK examples", "Changelog entry"], status: { done: "Done", run: "In progress", review: "In review", todo: "Waiting" }, pace: "Tonight's window", paceNote: "3 of 5 parts done", morning: "Your morning summary is ready", morningNote: "4 parts done, 1 to review" },
  multi: { layout: "Layout", addModule: "Module", module: "Board", cardA: "OpenAPI reference", cardB: "Rate limits", cells: [["Make the pay button match dark mode", "Native buttons now follow the system theme on both platforms."], ["Draft the refund email", "Draft ready, with the prorated amount and the next billing date."], ["Turn the release notes into a post", ""]] },
  browser: { live: "Live", drives: "The agent drives", you: "You drive", mission: "Mission", goal: "Check the launch page on mobile and fix what breaks.", steps: ["Opened the launch page at 390 px", "Clicked “Start free trial”", "Found the button under the fold", "Moving it above the pricing table"], note: "Keep the button green", takeOver: "Take over" },
  float: { engines: "Engine", quota: "Quotas", session: "5 h window", resets: "Claude resets in 1 h 40", review: "Second-model review", reviewer: "Codex · GPT-5.5", verdict: "Approved" },
  terms: [
    ["claude", "~/atlas", ["› add Apple Pay to checkout", "  edited PaymentSheet.tsx +48 −2", "? allow Bash: npm run e2e  [y/n]"]],
    ["codex", "~/orbit", ["› prorate annual plans", "  14 of 22 cases passing", "  running vitest…"]],
    ["gemini", "~/lumen", ["› draft the launch article", "  section 3 of 5 written"]],
    ["opencode", "~/helix", ["› paginate API v2", "! rate limit reached, retry in 2 h"]],
    ["copilot", "~/atlas", ["› end-to-end tests", "? which card should fail?  [1/2/3]"]],
  ],
  homeScreen: { title: "Active agents", waiting: "2 waiting for you", notes: ["Asks to run the end-to-end tests", "14 of 22 cases covered", "Moved to Claude after a rate limit", "Article ready for review", "Asks which card should fail"] },
  review: { title: "Review by Codex", verdict: "2 to fix", findings: [["High", "The refund ignores the coupon amount"], ["Medium", "No test for a declined card"], ["Low", "The pay button label is not translated"]] },
  team: { title: "Accounts", sso: "SSO · OIDC", names: ["Maya", "Tom", "Inès", "Sam"], roles: ["Admin", "Member", "Guest"], agents: "agents", sandbox: "Sandbox" },
  phone: { notif: "needs your OK: git merge", now: "now", ask: "Merge one-tap checkout once the review passes.", review: "The review passed on Codex. I'll ask before merging.", permission: "permission", request: "The agent asks to run:", allow: "Allow", deny: "Deny", allowed: "allowed", merged: "Merged as" },
};

export const SCENES_COPY = { en, ...homeI18n("scenes", en) };
