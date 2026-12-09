// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the redesigned homepage blocks (hero, jobs, trust, compare teaser). A missing language falls back to English.
// Job keys map to a still (shot-<img>-<lang>.webp, with a fallback while new captures land) and a feature page.
import { homeI18n } from "./i18n/home.mjs";

export const HOME_JOBS = [
  { key: "board", img: ["shot-board", "shot-tasks"], feature: "workspace" },
  { key: "plans", img: ["shot-plans", "shot-agents"], feature: "agents" },
  { key: "review", img: ["shot-review", "shot-security"], feature: "collaboration" },
  { key: "browser", img: ["shot-browser", "shot-remote"], feature: "collaboration" },
  { key: "multichat", img: ["shot-multichat", "shot-map"], feature: "agents" },
  { key: "team", img: ["shot-team"], feature: "team" },
];

const en = {
  hero: { eyebrow: "Open source · Self-hosted · Multi-user", title: "The self-hosted workspace for your AI agents.", accent: "self-hosted workspace", lead: "Run Claude Code, Codex and 25+ AI engines on your machine — solo or as a team, from desktop to phone." },
  push: { app: "Noyau", when: "now", title: "End-to-end tests", body: "Waiting for your go-ahead." },
  platforms: { label: "Runs on", web: "Phone web app", play: "Google Play", stores: "App Store", soon: "Soon" },
  jobs: {
    kicker: "Built for the job", title: "From the first prompt", accent: "to the merged branch.",
    lead: "Developers see branches, pull requests and CI. Everyone else sees the same progress in plain words: the profile you pick at setup decides.",
    items: {
      board: ["Board", "Every card knows its branch.", "Branch, pull request, CI and review appear on the card while the agent works, and the card moves on its own."],
      plans: ["Plans", "Hand it over at night.", "Describe the job, check the parts, and Noyau runs them inside the time window you set."],
      review: ["Review", "A second model checks the work.", "Another engine reviews each change before it reaches you and sorts what to fix by severity."],
      browser: ["Mission browser", "Agents that use the web.", "The agent drives a real browser while you watch. Pin a note on the page, or take over in one click."],
      multichat: ["Multichat", "Four threads, one screen.", "Follow agents from several projects side by side, with notes, the board or your calendar in the next pane."],
      team: ["Team", "One server for the whole team.", "Accounts, SSO and sandboxes on your own hardware. Everyone gets their agents; you keep the keys."],
    },
  },
  trust: {
    kicker: "Yours to keep", title: "Nothing to take on trust.", accent: "Check it yourself.",
    items: [
      ["Self-hosted", "Noyau runs on your machine or your server. Your code, prompts and memory never pass through ours."],
      ["Open source", "AGPL-3.0. Read every line, fork it, or audit it before you install."],
      ["Signed", "Signed and notarized desktop apps, signed release tags, and an installer that refuses anything unsigned."],
      ["Free", "Every feature is free on your own hardware. Noyau Connect, remote access without a VPN, is the only paid option."],
    ],
  },
  stack: {
    kicker: "Why one workspace",
    before: "Five agents. Five terminals.", beforeLead: "Each one waits for you in its own window, and you find out an hour later.",
    after: "One screen for all of them.", afterLead: "Every agent, its engine, its quota and what it waits for, in one place. Answer from your desk or your phone.",
  },
  compareCta: "See the full comparison",
};

export const HOME_COPY = { en, ...homeI18n("home", en) };
