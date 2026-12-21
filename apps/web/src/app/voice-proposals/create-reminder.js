// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../../i18n.js";
import { api } from "../api.js";
import { dueText } from "../voice-due.js";

// "Remind me tomorrow at 9 to call the bank": day and time are the host's, the card shows them and Confirm creates it.
export const proposal = {
  kind: "create-reminder",
  title: () => tr("voice.createReminder"),
  rows: ({ title, date, time }) => [[tr("voice.reminder"), title], [tr("voice.when"), `${dueText(date)}, ${time}`]],
  async run({ title, date, time }) {
    await api("/api/reminders", { method: "POST", body: JSON.stringify({ title, at: new Date(`${date}T${time}:00`).toISOString() }) });
    return tr("voice.reminderCreated", title);
  },
};
