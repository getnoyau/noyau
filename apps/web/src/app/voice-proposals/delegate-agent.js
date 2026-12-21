// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../../i18n.js";
import { api } from "../api.js";
import { DELEGATE_ENGINES, DELEGATE_OUTPUTS, delegateAgentName, delegateBrief, delegateDescription, delegateEngine, delegateOutput } from "../../../../../packages/shared/voice-delegate-brief.js";

const ENGINE_LABELS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const outputLabel = (output) => tr(`voice.delegateOutput.${delegateOutput(output)}`);
const projectLabel = ({ projectName }) => projectName || tr("voice.noProject");

// "No view or data can answer this": an agent gathers it and delivers a report, a dashboard or a page. Nothing exists before Confirm.
export const proposal = {
  kind: "delegate-agent",
  title: (values) => (values.blocked ? tr("voice.delegateLimit") : tr("voice.delegateTitle")),
  rows: (values) => (values.blocked
    ? [[tr("voice.delegateGoal"), values.goal], [tr("voice.delegateLimitReason"), values.blocked]]
    : [[tr("voice.delegateGoal"), values.goal], [tr("common.project"), projectLabel(values)], [tr("voice.delegateEngine"), ENGINE_LABELS[delegateEngine(values.engine)]], [tr("voice.delegateOutputLabel"), outputLabel(values.output)]]),
  // What the person may change on the card (the card renders each as a choice).
  fields: (values) => (values.blocked ? [] : [
    { key: "projectId", label: tr("common.project"), options: [{ value: "", label: tr("voice.noProject") }, ...(values.projectOptions || [])] },
    { key: "engine", label: tr("voice.delegateEngine"), options: DELEGATE_ENGINES.map((value) => ({ value, label: ENGINE_LABELS[value] })) },
    { key: "output", label: tr("voice.delegateOutputLabel"), options: DELEGATE_OUTPUTS.map((value) => ({ value, label: outputLabel(value) })) },
  ]),
  async run(values) {
    if (values.blocked) throw new Error(values.blocked);
    const projectId = values.projectId || null;
    const projectName = projectId ? (values.projectOptions || []).find((option) => option.value === projectId)?.label || values.projectName : null;
    const prompt = delegateBrief({ goal: values.goal, projectName, output: values.output });
    const { session } = await api("/api/sessions", { method: "POST", body: JSON.stringify({ assistant: delegateEngine(values.engine), name: delegateAgentName(values.goal), description: delegateDescription(values.goal), projectId: projectId || undefined, prompt }) });
    return { label: tr("voice.delegateStarted", session.name || delegateAgentName(values.goal)), openAgent: session.id };
  },
};
