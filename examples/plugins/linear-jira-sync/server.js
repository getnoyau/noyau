// SPDX-License-Identifier: AGPL-3.0-only
import { blocks, definePlugin } from "@getnoyau/plugin-sdk";

const QUERY = `query ($first: Int!) {
  issues(first: $first, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
    nodes { identifier title url state { name } team { key } }
  }
}`;

async function listIssues({ limit = 12 } = {}, ctx) {
  const apiKey = String(ctx.settings?.apiKey || "").trim();
  if (!apiKey) throw new Error("Set your Linear API key in plugin settings first.");
  const first = Math.max(1, Math.min(25, Number(limit) || 12));
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: apiKey },
    body: JSON.stringify({ query: QUERY, variables: { first } }),
  });
  if (!res.ok) throw new Error(`Linear API returned HTTP ${res.status}.`);
  const body = await res.json();
  const teamKey = String(ctx.settings?.teamKey || "").trim().toUpperCase();
  const nodes = (body?.data?.issues?.nodes || []).filter((n) => !teamKey || n.team?.key === teamKey);
  const items = nodes.map((n) => ({ id: n.identifier, title: n.title, state: n.state?.name || "", url: n.url || "" }));
  await ctx.storage.set("lastIssues", { fetchedAt: new Date().toISOString(), items });
  return { count: items.length, items };
}

export default definePlugin({
  tools: { list_issues: listIssues },
  actions: { sync: listIssues },
  views: {
    home: async (_payload, ctx) => {
      const last = await ctx.storage.get("lastIssues");
      const lines = (last?.items || []).slice(0, 8).map((item) => `${item.id} · ${item.title} [${item.state}]`);
      return blocks.view(
        "Linear Issue Bridge",
        blocks.text("Sync active Linear issues and expose list_issues as an MCP tool for every Noyau agent."),
        blocks.stat("Active issues", String(last?.items?.length || 0), ctx.settings?.teamKey || "All teams"),
        ...(lines.length ? [blocks.text(lines.join("\n"))] : []),
        blocks.button("Sync Linear issues", "sync"),
      );
    },
  },
});
