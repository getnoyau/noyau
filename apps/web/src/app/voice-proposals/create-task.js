// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../../i18n.js";
import { api } from "../api.js";
import { dueText } from "../voice-due.js";

// A voice proposal kind (README: apps/server/voice-assistant/README.md): the card's title and rows, and what Confirm does.
export const proposal = {
  kind: "create-task",
  title: () => tr("voice.createTask"),
  rows: ({ text, projectName, dueDate }) => [[tr("voice.task"), text], [tr("common.project"), projectName || tr("voice.noProject")], [tr("voice.due"), dueDate ? dueText(dueDate) : tr("voice.noDue")]],
  async run({ text, projectId, dueDate, projectName }) {
    await api("/api/todos", { method: "POST", body: JSON.stringify({ text, projectId: projectId || undefined, dueDate: dueDate || undefined, priority: "medium" }) });
    return tr("voice.taskCreated", text, projectName || tr("voice.noProject"));
  },
};
