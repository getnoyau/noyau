// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { pluginsCatalogHtml, pluginText } from "../apps/site/plugins-catalog.mjs";
import { REGISTRY_TEXT } from "../apps/site/plugins-page.mjs";
import { safeIcon } from "../scripts/sync-plugin-registry.mjs";

const registry = JSON.parse(fs.readFileSync(new URL("../apps/site/plugins-registry.json", import.meta.url), "utf8"));
const esc = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

test("site icons: plain shapes kept, anything scriptable refused", () => {
  const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/></svg>';
  assert.equal(safeIcon(icon), icon);
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg onload="x()"><path d="M1"/></svg>', '<svg><a href="https://x"><path d="M1"/></a></svg>', '<svg><path d="M1" fill="url(#x)"/></svg>', '<svg><style>*{}</style></svg>', "<img src=x>"]) assert.equal(safeIcon(bad), null, bad);
});

test("registry snapshot: signed entries pinned to a commit, with explained permissions", () => {
  assert.ok(registry.plugins.length > 0);
  for (const plugin of registry.plugins) {
    assert.match(plugin.commit, /^[0-9a-f]{40}$/);
    assert.ok(plugin.permissions.every((permission) => permission.label && permission.risk));
    assert.ok(plugin.icon === null || safeIcon(plugin.icon) === plugin.icon);
    assert.match(`${plugin.name} ${plugin.description}`, /^[\x20-\x7e]+$/, `the registry text of ${plugin.id} is English`);
    assert.ok(REGISTRY_TEXT.fr[plugin.id], `French text for ${plugin.id}`);
  }
});

test("site catalog renders every registry plugin with its detail, escaped, French text kept for French", () => {
  const html = pluginsCatalogHtml({ lang: "en", esc, registry, examples: [{ dir: "hello", id: "hello", name: "Hello", icon: null, types: ["tool"] }], docsHref: "/docs/plugins-guide/", repoUrl: "https://github.com/getnoyau/noyau" });
  for (const plugin of registry.plugins) {
    assert.ok(html.catalog.includes(`href="#plugin-${plugin.id}"`));
    assert.ok(html.details.includes(`id="plugin-${plugin.id}"`));
    assert.ok(html.details.includes(plugin.commit.slice(0, 12)));
  }
  assert.ok(html.build.includes("examples/plugins/hello"));
  const hostile = { plugins: [{ ...registry.plugins[0], id: "evil", name: "<b>x</b>", description: '"><script>', icon: null }] };
  const rendered = pluginsCatalogHtml({ lang: "fr", esc, registry: hostile, examples: [], docsHref: "/", repoUrl: "" });
  assert.ok(!rendered.catalog.includes("<script>") && rendered.catalog.includes("&lt;b&gt;x&lt;/b&gt;"));
  const sample = registry.plugins[0];
  assert.equal(pluginText(sample, "en").description, sample.description);
  assert.equal(pluginText(sample, "de").description, sample.description, "untranslated languages show the registry English");
  assert.equal(pluginText(sample, "fr").description, REGISTRY_TEXT.fr[sample.id].description);
});

test("every example plugin in the repository is a valid, installable manifest", async () => {
  const { validateManifest } = await import("../packages/shared/plugin-manifest.js");
  const root = new URL("../examples/plugins/", import.meta.url);
  for (const dir of fs.readdirSync(root)) {
    const { ok, errors } = validateManifest(JSON.parse(fs.readFileSync(new URL(`${dir}/noyau-plugin.json`, root), "utf8")));
    assert.deepEqual(errors, [], dir);
    assert.ok(ok, dir);
  }
});
