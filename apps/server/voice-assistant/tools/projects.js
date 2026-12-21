// SPDX-License-Identifier: AGPL-3.0-only
export const tools = [{
  name: "projects_list",
  description: "The names of the person's projects.",
  args: {},
  async run(_args, ctx) { return { result: { projects: ctx.known.projects.map((project) => project.name) } }; },
}];
