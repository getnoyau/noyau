// SPDX-License-Identifier: AGPL-3.0-only
// The host side of contributes.voice: every deep link and read-only query a plugin declares becomes a tool for this person.
// Nothing here knows a plugin: names, descriptions and params come from its manifest.
import { clip } from "../_helpers.js";
import { describeParams, resolveParams } from "../_plugin-params.js";

export const tools = [];

const snake = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const toolName = (...parts) => snake(parts.join("_")).slice(0, 48);

export async function dynamic(ctx) {
  const { deps } = ctx;
  const owner = deps.owner?.();
  if (!owner || !deps.plugins?.voiceDeclarations) return [];
  const admin = Boolean(deps.profileService?.isAdmin?.(owner));
  const out = [];
  for (const plugin of deps.plugins.voiceDeclarations({ admin })) {
    for (const link of plugin.links) {
      out.push({
        name: toolName("open", plugin.id, link.id),
        description: `[${plugin.name}] Open "${link.title}" in the ${plugin.name} plugin${link.aliases?.length ? ` (also called: ${link.aliases.join(", ")})` : ""}, with the given tab or filters.`,
        args: describeParams(link.params),
        async run(args) {
          const resolved = resolveParams(link.params, args, ctx);
          if (resolved.error) return { result: { error: resolved.error } };
          return { action: { action: "view", view: `plugin:${plugin.id}/${link.view}`, link: link.id, title: link.title, in: plugin.name, params: { ...resolved.query } }, result: { asked: `${plugin.name}: ${link.title}`, params: resolved.query } };
        },
      });
    }
    for (const query of plugin.queries) {
      out.push({
        name: toolName(plugin.id, query.id),
        description: `[${plugin.name}] ${query.description}${query.returns ? ` Returns ${query.returns}.` : ""}`,
        args: describeParams(query.params),
        async run(args) {
          const resolved = resolveParams(query.params, args, ctx);
          if (resolved.error) return { result: { error: resolved.error } };
          try {
            return { result: await deps.plugins.voiceQuery(plugin.id, query.id, resolved.query, { profileId: owner, admin }) };
          } catch (error) {
            return { result: { error: clip(error?.message || "the plugin could not answer", 160) } };
          }
        },
      });
    }
  }
  return out;
}
