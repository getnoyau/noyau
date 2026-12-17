// SPDX-License-Identifier: AGPL-3.0-only
// Copy of the homepage scenes (apps/site/scenes.mjs): a short tab name, a caption and the lines shown while it plays, per scene.
// A missing language falls back to English.
import { homeI18n } from "./i18n/home.mjs";

const en = {
  label: "Noyau, scene by scene", play: "Play", pause: "Pause", seek: "Position in the scene", speed: "Double speed",
  tabs: { merge: "One screen", tasks: "Tasks", flows: "Workflows", away: "Overnight", quota: "Quotas", handoff: "Handoffs", notes: "Notes", plugins: "Plugins", team: "Team", phone: "Phone" },
  caps: {
    merge: "One screen for all of them.",
    tasks: "Your tickets, done by your agents.",
    flows: "Set the goal, the steps follow.",
    away: "They keep working while you're away.",
    quota: "Out of quota? Next account.",
    handoff: "Agents hand work to each other.",
    notes: "Your Obsidian notes, both ways.",
    plugins: "Add only what you need.",
    team: "Your whole team, one Noyau.",
    phone: "From your phone.",
  },
  // Lines shown over each scene while it plays; *starred* words take the accent colour.
  says: {
    merge: ["Five terminals open.", "Noyau pulls them *together*.", "Everything on *one screen*."],
    tasks: ["Write the task.", "Get it *moving*.", "Branch, PR and tests *on the card*.", "A second model *catches the bug*."],
    flows: ["Pick *a goal*.", "Apply it *to your project*.", "The steps *run in order*.", "You keep *the last word*."],
    away: ["Describe *the work*.", "Noyau *splits it up*.", "It moves on *overnight*.", "In the morning, *the report*."],
    quota: ["Quota *reached*?", "Noyau moves *to the next account*.", "The memory *follows*.", "Your quotas, *live*."],
    handoff: ["Build *a team*.", "Agents *write to each other*.", "You see *every message*."],
    notes: ["Write in *Obsidian*.", "The note lands *in Noyau*.", "Link *your vault* once.", "It syncs *both ways*."],
    plugins: ["Need *something more*?", "Add *a plugin*.", "On *right away*."],
    team: ["Someone *signs up*.", "Choose *what they can do*.", "Approve.", "The whole team, *one Noyau*."],
    phone: ["An agent *needs your answer*.", "One tap *is enough*.", "The work *goes on*.", "Your desk *keeps up*."],
  },
};

export const SCENES_COPY = { en, ...homeI18n("scenes", en) };
