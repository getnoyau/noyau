// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the homepage around its scenes (hero, differentiators, trust strip). A missing language falls back to English.
import { homeI18n } from "./i18n/home.mjs";

// The three differentiators, in order: [copy key, feature page it links to, capture shown].
// Cards under computer control: [copy key, page it links to, clip of the card or null for a capture].
export const HOME_NOW = [["voice", "feature-voice", "voice"], ["playbooks", "feature-agents", "overnight"], ["plugins", "plugins", null]];
export const HOME_POINTS = [["engines", "accounts", "home-engines"], ["review", "collaboration", "home-review"], ["browser", "collaboration", "home-browser"]];

const en = {
  hero: { title: "The self-hosted workspace for your AI agents.", accent: "self-hosted workspace", lead: "Claude Code, Codex and 25+ engines, on your machine." },
  demo: "Try the demo",
  platforms: { label: "Runs on", web: "Phone web app", play: "Google Play" },
  points: { engines: "Your subscriptions, any engine.", review: "A second model checks the work.", browser: "Agents that use the web." },
  trust: ["Open source", "Self-hosted", "No telemetry"],
  // What Noyau does since the last site update: computer control first, then three cards.
  now: {
    computer: {
      title: "Your agents use your computer, like you would.",
      points: ["Any app, any system setting.", "Supervised: you approve a plan. Or autonomous.", "Touch the mouse and the screen is yours again.", "Captchas and sign-ins come to you, even on your phone."],
      note: "Off by default. Linux and macOS; not yet with the standard Windows install.",
      cta: "Computer control",
    },
    voice: { title: "Talk to Noyau.", text: "It opens pages, answers from your data and offers an agent for the rest." },
    playbooks: { title: "Work that checks itself.", text: "Playbooks verify every step and resume after a crash. Missions never stall." },
    plugins: { title: "Plugins, like Social.", text: "Accounts, a publishing calendar, an audit and trends, in one plugin." },
    soon: "Video coming soon",
  },
};

export const HOME_COPY = { en, ...homeI18n("home", en) };
