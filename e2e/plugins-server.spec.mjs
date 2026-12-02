// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Vrai serveur isolé : plugins intégrés coupés sur une nouvelle installation, routes et outil MCP qui suivent leur état.
test.describe.configure({ mode: "serial" });
let noyau;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

async function call(context, method, route, body) {
  const page = await context.newPage();
  await page.goto(`${noyau.url}/version.json`);
  const result = await page.evaluate(async ({ method, route, body }) => {
    const response = await fetch(route, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, { method, route, body });
  await page.close();
  return result;
}

const mcpTools = async (context) => (await call(context, "POST", "/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })).body.result.tools.map((tool) => tool.name);

test("plugins intégrés : état, routes coupées, outil MCP et ancien réglage Modules", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const list = await call(context, "GET", "/api/plugins");
  expect(list.status).toBe(200);
  expect(list.body.problems).toEqual([]);
  expect(list.body.plugins.map((plugin) => [plugin.id, plugin.installed, plugin.enabled])).toEqual([["noyau-budget", true, false], ["noyau-calendar", true, false], ["noyau-groceries", true, false]]);

  expect((await call(context, "GET", "/api/calendar/events")).body.code).toBe("plugin-disabled");
  expect((await call(context, "GET", "/api/groceries")).status).toBe(404);
  expect((await call(context, "GET", "/api/config")).body.modules).toMatchObject({ calendar: false, groceries: false, budget: false, notes: true });
  expect(await mcpTools(context)).not.toContain("calendar");
  expect((await call(context, "GET", "/api/plugins/contributions")).body.plugins).toEqual([]);

  expect((await call(context, "PATCH", "/api/plugins/noyau-calendar", { enabled: true })).body.plugin.enabled).toBe(true);
  expect((await call(context, "GET", "/api/calendar/events")).status).toBe(200);
  expect(await mcpTools(context)).toContain("calendar");
  expect((await call(context, "GET", "/api/plugins/contributions")).body.plugins.map((plugin) => plugin.views[0].id)).toEqual(["calendar"]);

  // Ancien client : PUT /api/config/modules pilote le plugin correspondant.
  const legacy = await call(context, "PUT", "/api/config/modules", { modules: { groceries: true } });
  expect(legacy.body.modules.groceries).toBe(true);
  expect((await call(context, "GET", "/api/plugins")).body.plugins.find((plugin) => plugin.id === "noyau-groceries").enabled).toBe(true);

  expect((await call(context, "DELETE", "/api/plugins/noyau-calendar")).body.plugin.installed).toBe(false);
  expect((await call(context, "GET", "/api/calendar/events")).status).toBe(404);
  expect((await call(context, "POST", "/api/plugins/noyau-calendar/install", { acceptedPermissions: [] })).status).toBe(422);
  expect((await call(context, "POST", "/api/plugins/noyau-calendar/install", { acceptedPermissions: ["todos:read", "projects:read"] })).body.plugin.enabled).toBe(true);
  await context.close();
});
