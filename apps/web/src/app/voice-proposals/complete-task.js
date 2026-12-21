// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../../i18n.js";
import { api } from "../api.js";

export const proposal = {
  kind: "complete-task",
  title: () => tr("voice.markDone"),
  rows: ({ text, projectName }) => [[tr("voice.task"), text], [tr("common.project"), projectName || tr("voice.noProject")]],
  async run({ todoId, text }) {
    await api(`/api/todos/${encodeURIComponent(todoId)}`, { method: "PATCH", body: JSON.stringify({ status: "done" }) });
    return tr("voice.taskDone", text);
  },
};
