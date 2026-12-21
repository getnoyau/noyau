// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../../i18n.js";
import { api } from "../api.js";

// A goal for the computer-control agent. Confirm also turns computer control on when it is off (the card says so).
export const proposal = {
  kind: "computer-task",
  title: (values) => (values.blocked ? tr("voice.computerBlocked") : tr("voice.computerTitle")),
  rows: (values) => [[tr("voice.computerGoal"), values.goal], ...(values.needsEnable && !values.blocked ? [[tr("voice.computerOff"), tr("voice.computerWillEnable")]] : [])],
  fields: (values) => (values.blocked ? [] : [{ key: "mode", label: tr("voice.computerMode"), options: [{ value: "supervised", label: tr("voice.computerSupervised") }, { value: "autonomous", label: tr("voice.computerAutonomous") }] }]),
  async run(values) {
    if (values.blocked) throw new Error(values.blocked);
    if (values.needsEnable) await api("/api/screen-control/enabled", { method: "PUT", body: JSON.stringify({ enabled: true }) });
    const task = await api("/api/computer/tasks", { method: "POST", body: JSON.stringify({ goal: values.goal, source: "voice", mode: values.mode }) });
    if (!task.taskId) throw new Error(task.message || tr("voice.couldNotDoThat"));
    return { label: tr("voice.computerStarted"), openAgent: task.conversationId || task.taskId };
  },
};
