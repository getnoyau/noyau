// SPDX-License-Identifier: AGPL-3.0-only
// Planned posts of any enabled plugin that declares a `planned` query in contributes.voice (the Social plugin does).
// Returns { available, posts }: available is false when no plugin offers the query, so "none planned" is never guessed.
const text = (value, size) => String(value ?? "").slice(0, size);
const stamp = (post) => post.at ?? post.date ?? post.scheduledAt ?? post.when ?? null;
const rowsOf = (body) => (Array.isArray(body) ? body : Array.isArray(body?.posts) ? body.posts : Array.isArray(body?.planned) ? body.planned : []);

export const source = {
  name: "plannedPosts",
  create: (deps) => async ({ from, to, projectId } = {}) => {
    const owner = deps.owner?.();
    const service = deps.plugins;
    if (!owner || !service?.list) return { available: false, posts: [] };
    const posts = [];
    let available = false;
    for (const plugin of service.list().plugins.filter((item) => item.enabled)) {
      const manifest = service.entry?.(plugin.id)?.manifest;
      const query = (manifest?.contributes?.voice?.queries || []).find((item) => item.id === "planned");
      if (!query) continue;
      const [verb, routePath] = String(query.route || "").split(/\s+/);
      if (verb !== "GET" || !routePath) continue;
      available = true;
      const params = query.params || {};
      const asked = params.range ? [{ range: JSON.stringify({ from, to }), ...(projectId && params.project ? { project: projectId } : {}) }] : [];
      if (!params.range && params.date) {
        const last = new Date(`${to}T00:00:00`);
        for (const day = new Date(`${from}T00:00:00`); day <= last && asked.length < 14; day.setDate(day.getDate() + 1)) {
          asked.push({ date: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`, ...(projectId && params.project ? { project: projectId } : {}) });
        }
      }
      for (const queryString of asked) {
        try {
          const reply = await service.invoke(plugin.id, "route", null, { method: "GET", path: routePath, query: queryString, body: null }, { profileId: owner, admin: false });
          for (const post of rowsOf(reply?.body)) posts.push({ title: text(post.title ?? post.text ?? post.caption, 120), at: stamp(post), project: post.project ? text(post.project, 60) : null, network: post.network || post.platform || post.account ? text(post.network || post.platform || post.account, 40) : null, plugin: plugin.name });
        } catch { /* a plugin that fails is skipped; the others still answer */ }
      }
    }
    return { available, posts };
  },
};
