// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Vrai serveur isolé : aucun plugin livré avec le cœur ; les anciennes routes des modules répondent « plugin-disabled ».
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

test("anciens modules : routes coupées et outil MCP absent tant que le plugin du catalogue n'est pas installé", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const list = await call(context, "GET", "/api/plugins");
  expect(list.status).toBe(200);
  expect(list.body.problems).toEqual([]);
  expect(list.body.plugins).toEqual([]);

  // Calendar, Courses and Budget left the core: their former paths and tools answer only once the catalogue plugin is installed.
  expect((await call(context, "GET", "/api/calendar/events")).body.code).toBe("plugin-disabled");
  expect((await call(context, "GET", "/api/groceries")).body.code).toBe("plugin-disabled");
  expect((await call(context, "GET", "/api/mobile/groceries")).status).toBe(404); // paired phones answer once the plugin is back
  expect((await call(context, "GET", "/api/finance/summary")).body.code).toBe("plugin-disabled");
  expect((await call(context, "GET", "/api/finance/banking/callback?state=x")).status).toBe(404); // no plugin, no bounce
  expect((await call(context, "GET", "/api/config")).body.modules).toMatchObject({ groceries: false, budget: false, notes: true });
  expect(await mcpTools(context)).not.toContain("calendar");
  expect((await call(context, "GET", "/api/plugins/contributions")).body).toMatchObject({ plugins: [], reinstall: [] });

  await context.close();
});
