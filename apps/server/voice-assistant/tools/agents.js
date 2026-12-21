// SPDX-License-Identifier: AGPL-3.0-only
import { LIST_LIMIT, clip, pick } from "../_helpers.js";

export const tools = [{
  name: "agents_status",
  description: "The agents (conversations) with their state; optional name filter.",
  args: { name: "agent name" },
  async run(args, ctx) {
    const all = await ctx.data.agents?.() || [];
    const rows = args.name ? all.filter((agent) => pick(args.name, [agent])) : all;
    return { result: { count: rows.length, agents: rows.slice(0, LIST_LIMIT).map((agent) => ({ name: clip(agent.name, 80), state: agent.state || "unknown", project: agent.project || null })) } };
  },
}];
