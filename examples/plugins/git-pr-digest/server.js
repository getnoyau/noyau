// SPDX-License-Identifier: AGPL-3.0-only
import { blocks, definePlugin } from "@getnoyau/plugin-sdk";

async function fetchOpenPrs({ repo } = {}, ctx) {
  const target = String(repo || ctx.settings?.repo || "").trim();
  if (!target || !target.includes("/")) throw new Error("Set a repository slug (owner/repo) in settings or tool input.");
  const provider = String(ctx.settings?.provider || "github").trim().toLowerCase();
  const token = String(ctx.settings?.token || "").trim();
  const headers = { Accept: "application/json", "User-Agent": "Noyau-PR-Digest/1.0" };
  let url;
  if (provider === "gitlab") {
    if (token) headers["PRIVATE-TOKEN"] = token;
    url = `https://gitlab.com/api/v4/projects/${encodeURIComponent(target)}/merge_requests?state=opened&per_page=15`;
  } else {
    if (token) headers.Authorization = `Bearer ${token}`;
    url = `https://api.github.com/repos/${target}/pulls?state=open&per_page=15`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Provider API returned HTTP ${res.status}.`);
  const list = await res.json();
  const items = (Array.isArray(list) ? list : []).map((pr) => ({
    number: pr.number || pr.iid,
    title: String(pr.title || "").slice(0, 140),
    author: pr.user?.login || pr.author?.username || "unknown",
    url: pr.html_url || pr.web_url || "",
  }));
  await ctx.storage.set("lastDigest", { repo: target, provider, fetchedAt: new Date().toISOString(), items });
  return { repo: target, count: items.length, items };
}

export default definePlugin({
  tools: { fetch_open_prs: fetchOpenPrs },
  actions: { refresh: fetchOpenPrs },
  views: {
    home: async (_payload, ctx) => {
      const last = await ctx.storage.get("lastDigest");
      const lines = (last?.items || []).slice(0, 8).map((pr) => `#${pr.number} · ${pr.title} (${pr.author})`);
      return blocks.view(
        "GitHub & GitLab PR Digest",
        blocks.text(last ? `${last.repo} (${last.provider}) — ${last.items.length} open` : "Configure owner/repo in plugin settings, then fetch open PRs or MRs."),
        blocks.stat("Open PRs / MRs", String(last?.items?.length || 0), last?.repo || "Not configured"),
        ...(lines.length ? [blocks.text(lines.join("\n"))] : []),
        blocks.button("Refresh digest", "refresh"),
      );
    },
  },
});
