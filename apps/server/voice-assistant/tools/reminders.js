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
}];
