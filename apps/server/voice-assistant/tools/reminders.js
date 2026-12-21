// SPDX-License-Identifier: AGPL-3.0-only
import { LIST_LIMIT, clip, dayOf, isoDate } from "../_helpers.js";

export const tools = [{
  name: "reminders_list",
  description: "The person's reminders, optional from/to as YYYY-MM-DD (inclusive).",
  args: { from: "YYYY-MM-DD", to: "YYYY-MM-DD" },
  async run(args, ctx) {
    const from = dayOf(args.from);
    const to = dayOf(args.to);
    const all = await ctx.data.reminders?.() || [];
    const rows = all.map((reminder) => ({ title: clip(reminder.title || reminder.label, 120), at: new Date(reminder.at), repeat: reminder.repeat || "none" })).filter((reminder) => {
      const day = isoDate(reminder.at);
      return (!from || day >= from) && (!to || day <= to);
    });
    return { result: { count: rows.length, reminders: rows.slice(0, LIST_LIMIT).map((reminder) => ({ title: reminder.title, at: reminder.at.toISOString(), repeat: reminder.repeat })) } };
  },
}, {
  name: "reminder_create",
  description: "Propose a reminder on a confirmation card. Nothing is created before the person confirms. Needs the day and the time.",
  args: { title: "what to be reminded of", date: "YYYY-MM-DD", time: "HH:MM, 24 hours" },
  async run(args, ctx) {
    const title = clip(args.title, 200).trim();
    const day = dayOf(args.date);
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(args.time || "")) ? args.time : null;
    if (!title || !day || !time) return { result: { error: "reminder_create needs a title, a date (YYYY-MM-DD) and a time (HH:MM)" } };
    if (new Date(`${day}T${time}:00`) < ctx.now) return { result: { error: "that time has already passed" } };
    return { result: { summary: `Remind: ${title} on ${day} at ${time}` }, propose: { kind: "create-reminder", values: { title, date: day, time } } };
  },
}];
