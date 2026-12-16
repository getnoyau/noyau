// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the homepage scenes (apps/site/scenes.mjs): a short tab name and one caption per scene.
// A missing language falls back to English.
import { homeI18n } from "./i18n/home.mjs";

const en = {
  label: "Noyau, scene by scene", play: "Play", pause: "Pause",
  tabs: { merge: "One screen", away: "Overnight", quota: "Quotas", handoff: "Handoffs", phone: "Phone" },
  caps: {
    merge: "One screen for all of them.",
    away: "They keep working while you're away.",
    quota: "Out of quota? Next account.",
    handoff: "Agents hand work to each other.",
    phone: "From your phone.",
  },
  mergeLead: "Every agent, its engine, its quota and what it waits for, in one place. Answer from your desk or your phone.",
};

export const SCENES_COPY = { en, ...homeI18n("scenes", en) };
