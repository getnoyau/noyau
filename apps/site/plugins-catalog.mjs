// SPDX-License-Identifier: AGPL-3.0-only
// /plugins catalog markup, built from the signed registry snapshot and the repository's example plugins.
// Type filters are radio inputs read by CSS (:has), so filtering needs no script and never shifts the layout.
import { PLUGINS_CATALOG_COPY, REGISTRY_TEXT } from "./plugins-page.mjs";

const pick = (table, lang) => ({ ...table.en, ...(table[lang] || {}) });

// Registry text is English; a language's own rendering replaces it when there is one.
export function pluginText(plugin, lang) {
  return { name: plugin.name, description: plugin.description, ...(REGISTRY_TEXT[lang]?.[plugin.id] || REGISTRY_TEXT.en[plugin.id] || {}) };
}

const dateText = (iso, lang) => (iso ? new Intl.DateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(iso)) : "");
const initial = (name) => `<b>${String(name || "?").trim().charAt(0).toUpperCase()}</b>`;

export function pluginsCatalogHtml({ lang, esc, registry, examples, docsHref, repoUrl }) {
  const t = pick(PLUGINS_CATALOG_COPY, lang);
  const plugins = registry.plugins.map((plugin) => ({ ...plugin, ...pluginText(plugin, lang) })).sort((a, b) => a.name.localeCompare(b.name, lang));
  const types = Object.keys(t.types).filter((type) => plugins.some((plugin) => plugin.types.includes(type)));
  const chips = (list) => list.map((type) => `<span class="plug-chip">${esc(t.types[type] || type)}</span>`).join("");
  const signed = `<span class="plug-chip plug-signed" title="${esc(t.signedHint)}">${esc(t.signed)}</span>`;
  const icon = (plugin) => `<span class="plug-icon" aria-hidden="true">${plugin.icon || initial(plugin.name)}</span>`;
  const filters = types.length > 1 ? `<fieldset class="plug-filters"><legend class="sr">${esc(t.filterLabel)}</legend>${["all", ...types].map((type) => `<label><input type="radio" name="plug-type" value="${type}"${type === "all" ? " checked" : ""}><span>${esc(type === "all" ? t.all : t.types[type])}</span></label>`).join("")}</fieldset>` : "";
  const cards = plugins.map((plugin) => `<a class="plug-card" href="#plugin-${esc(plugin.id)}" data-types="${esc(plugin.types.join(" "))}">
<span class="plug-top">${icon(plugin)}${signed}</span>
<h3>${esc(plugin.name)}</h3><code>${esc(plugin.id)}</code>
<p>${esc(plugin.description)}</p>
<span class="plug-chips"><span class="plug-chip">${esc(plugin.version)}</span>${chips(plugin.types)}</span></a>`).join("\n");
  const details = plugins.map((plugin) => {
    const facts = [
      [t.author, esc(plugin.author || plugin.maintainers.join(", "))],
      [t.license, esc(plugin.license)],
      [t.works, esc(plugin.noyau)],
      [t.source, plugin.repository ? `<a href="${esc(plugin.repository)}">${esc(plugin.repository.replace(/^https:\/\//, ""))}</a>` : ""],
      [t.pinned, `<code>${esc(plugin.commit.slice(0, 12))}</code>`],
    ].filter(([, value]) => value);
    return `<article class="plug-detail" id="plugin-${esc(plugin.id)}">
<header>${icon(plugin)}<div><h3>${esc(plugin.name)}</h3><code>${esc(plugin.id)}</code></div>${signed}</header>
<p>${esc(plugin.description)}</p>
<div class="plug-cols">
<div><h4>${esc(t.adds)}</h4><p class="plug-chips">${chips(plugin.types)}</p>
<h4>${esc(t.permissions)}</h4><ul class="plug-perms">${plugin.permissions.map((permission) => `<li><span>${esc(permission.label)}</span><b class="risk-${esc(permission.risk)}">${esc(t.risk[permission.risk] || permission.risk)}</b></li>`).join("")}</ul></div>
<div><h4>${esc(t.details)}</h4><dl>${facts.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${value}</dd>`).join("")}</dl>
<h4>${esc(t.history)}</h4><ol class="plug-versions">${plugin.versions.map((release) => `<li><b>${esc(release.version)}</b><span>${esc(dateText(release.publishedAt, lang))}</span></li>`).join("")}</ol></div>
</div>
<p class="note">${esc(t.install)}</p>
</article>`;
  }).join("\n");
  const exampleCards = examples.map((example) => `<a class="plug-card compact" href="${esc(`${repoUrl}/tree/main/examples/plugins/${example.dir}`)}">
<span class="plug-top">${icon(example)}</span><h3>${esc(example.name)}</h3><code>${esc(example.id)}</code><span class="plug-chips">${chips(example.types)}</span></a>`).join("\n");
  return {
    catalog: plugins.length ? `${filters}<div class="plug-grid" data-count="${plugins.length}">${cards}</div>` : `<p class="note">${esc(t.empty)}</p>`,
    details: details ? `<div class="plug-details">${details}</div>` : "",
    build: `<h2>${esc(t.buildTitle)}</h2><p class="lead">${esc(t.buildLead)}</p>
<div class="actions"><a class="btn primary" href="${esc(docsHref)}">${esc(t.guide)}</a></div>
<h3 class="plug-sub">${esc(t.examples)}</h3><div class="plug-grid examples">${exampleCards}</div>`,
  };
}
