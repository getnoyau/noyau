// SPDX-License-Identifier: AGPL-3.0-only
import { VIEW_TABLE } from "../../voice-intents.js";
import { clip, pick } from "../_helpers.js";

// Moves the screen. The model names a target, the host resolves the real id. Plugin deep links (tab, filters) arrive with contributes.voice.
export const tools = [{
  name: "navigate",
  description: "Move the screen. Give exactly one target: view (one of the view ids), project (a project name), agent (an agent name) or page (a plugin page name). tasks:true with a project opens that project's tasks.",
  args: { view: "view id", project: "project name", agent: "agent name", page: "plugin page name", tasks: "boolean" },
  async run(args, ctx) {
    const { known } = ctx;
    if (args.view) {
      const view = VIEW_TABLE.find((entry) => entry.view === args.view);
      return view ? { action: { action: "view", view: view.view }, result: { ok: true, opened: view.view } } : { result: { error: `unknown view ${clip(args.view, 40)}` } };
    }
    if (args.page) {
      const page = pick(args.page, known.pages);
      return page ? { action: { action: "view", view: page.id }, result: { ok: true, opened: page.name } } : { result: { error: `no page named ${clip(args.page, 60)}` } };
    }
    if (args.project) {
      const project = pick(args.project, known.projects);
      return project ? { action: { action: "open-project", id: project.id, name: project.name, ...(args.tasks ? { tasks: true } : {}) }, result: { ok: true, opened: project.name } } : { result: { error: `no project named ${clip(args.project, 60)}` } };
    }
    if (args.agent) {
      const agent = pick(args.agent, known.agents);
      return agent ? { action: { action: "open-agent", id: agent.id, name: agent.name }, result: { ok: true, opened: agent.name } } : { result: { error: `no agent named ${clip(args.agent, 60)}` } };
    }
    return { result: { error: "navigate needs a view, project, agent or page" } };
  },
}];
