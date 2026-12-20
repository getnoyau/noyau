// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// The figures a project's agents leave in .noyau/plugins/<id>.json reach the plugin's server, on a real isolated Noyau.
let noyau;
let source;

test.beforeAll(async () => {
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-data-"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "figures", name: "Figures", version: "1.0.0", description: "Reads figures.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: ["projects:data"], server: "server.js",
  }));
  await fs.writeFile(path.join(source, "server.js"), "import { definePlugin } from \"@getnoyau/plugin-sdk\";\nexport default definePlugin({ routes: { \"GET /read/:id\": async ({ params }, ctx) => ctx.noyau.projects.data({ projectId: params.id }) } });");
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

test("a plugin reads the file its project's agents wrote for it", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const rootPath = path.join(noyau.directory, "shop");
  await fs.mkdir(path.join(rootPath, ".noyau", "plugins"), { recursive: true });
  const { project } = await noyau.api(context, "POST", "/api/projects", { name: "Shop", rootPath });
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: ["projects:data"] });
  await noyau.api(context, "PATCH", "/api/plugins/figures", { enabled: true });
  const read = () => noyau.api(context, "GET", `/api/plugins/figures/routes/read/${project.id}`);
  expect(await read()).toEqual({ data: null, updatedAt: null });
  await fs.writeFile(path.join(rootPath, ".noyau", "plugins", "figures.json"), JSON.stringify({ followers: 12 }));
  expect((await read()).data).toEqual({ followers: 12 });
  await context.close();
});
