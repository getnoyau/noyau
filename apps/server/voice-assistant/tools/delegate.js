// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_DELEGATE_ENGINE, VOICE_AGENTS_PER_DAY, cleanGoal, delegateBrief, delegateOutput } from "../../../../packages/shared/voice-delegate-brief.js";
import { scoreCandidates } from "../../voice-commands.js";
import { isoDate } from "../_helpers.js";

const SURE_SCORE = 0.55;
const SURE_MARGIN = 0.15;
const CLOSEST_COUNT = 3;
const FALLBACK_COUNT = 5;

// The project a spoken name means, with the closest ones to offer when it is unsure. The host picks ids; the model never does.
export function resolveProject(spoken, projects) {
  const list = projects || [];
  if (!String(spoken || "").trim()) return { project: null, options: list.slice(0, FALLBACK_COUNT) };
  const ranked = scoreCandidates(spoken, list).filter((candidate) => candidate.score > 0);
  const [first, second] = ranked;
  const isSure = first && first.score >= SURE_SCORE && (!second || first.score - second.score >= SURE_MARGIN);
  return { project: first && first.score >= SURE_SCORE ? first : null, options: ranked.slice(0, CLOSEST_COUNT), isSure: Boolean(isSure) };
}

export const tools = [{
  name: "delegate",
  description: "Last resort: the request needs data or a screen that no view, query, plugin or other tool can give (a forecast, a custom table, an analysis). Proposes a card that starts an agent to gather it and deliver a report, a dashboard or an HTML page. Never end such a request with 'not understood': call this. Nothing is created before the person confirms.",
  args: { goal: "one line: what the agent must produce, in the person's words", project: "optional: the project's spoken name if the person named or implied one", output: "report | dashboard | html (default report; dashboard for figures, html for 'show me a page')" },
  async run(args, ctx) {
    const goal = cleanGoal(args.goal);
    if (!goal) return { result: { error: "delegate needs a goal" } };
    const today = isoDate(ctx.now);
    const started = ((await ctx.data.voiceAgents?.()) || []).filter((agent) => agent.day === today).length;
    const output = delegateOutput(args.output);
    const { project, options, isSure } = resolveProject(args.project, ctx.known.projects);
    const projectOptions = [...(project && !options.some((option) => option.id === project.id) ? [project] : []), ...options].map((option) => ({ value: option.id, label: option.name }));
    const values = { goal, projectId: project?.id || null, projectName: project?.name || null, projectOptions, isProjectSure: args.project ? Boolean(isSure) : true, engine: DEFAULT_DELEGATE_ENGINE, output, brief: delegateBrief({ goal, projectName: project?.name, output }) };
    if (started >= VOICE_AGENTS_PER_DAY) values.blocked = `Limit reached: ${VOICE_AGENTS_PER_DAY} agents started by voice today.`;
    return { result: { summary: values.blocked ? `Limit reached: ${VOICE_AGENTS_PER_DAY} agents started by voice today.` : `Start an agent: ${goal}`, started }, propose: { kind: "delegate-agent", values } };
  },
}];
