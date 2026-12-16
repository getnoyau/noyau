// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the homepage around its scenes (hero, differentiators, trust strip). A missing language falls back to English.
import { homeI18n } from "./i18n/home.mjs";

// The three differentiators, in order: [copy key, feature page it links to, capture shown].
export const HOME_POINTS = [["engines", "accounts", "home-engines"], ["review", "collaboration", "home-review"], ["browser", "collaboration", "home-browser"]];

const en = {
  hero: { title: "The self-hosted workspace for your AI agents.", accent: "self-hosted workspace", lead: "Claude Code, Codex and 25+ engines, on your machine." },
  demo: "Try the demo",
  platforms: { label: "Runs on", web: "Phone web app", play: "Google Play" },
  points: { engines: "Your subscriptions, any engine.", review: "A second model checks the work.", browser: "Agents that use the web." },
  trust: ["Open source", "Self-hosted", "No telemetry"],
};

export const HOME_COPY = { en, ...homeI18n("home", en) };
