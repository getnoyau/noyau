// SPDX-License-Identifier: AGPL-3.0-only
// Table view of the tasks against a real server: bulk changes are saved, and a refused one puts the rows back.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { seedStorage } from "./helpers/storage.mjs";

let noyau;
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

test("bulk changes reach the server, a refused one is undone", async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
  await noyau.login(context);
  await seedStorage(context, { lang: "en" });
  await noyau.api(context, "PUT", "/api/todos/raw", { raw: `## Inbox\n${[1, 2, 3, 4].map((n) => `- [ ] Table task ${n}`).join("\n")}\n` });
  const saved = async () => (await noyau.api(context, "GET", "/api/todos")).todos.filter((todo) => todo.text.startsWith("Table task"));
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=todos`);
  await page.getByRole("button", { name: "Classic", exact: true }).click({ timeout: 30_000 });
  await page.locator(".todos-page").getByText("All tasks", { exact: true }).first().click();
  const rows = page.locator(".todo-table-row").filter({ hasText: "Table task" });
  await expect(rows).toHaveCount(4);
  const select = async (count) => { for (let n = 0; n < count; n += 1) await rows.nth(n).getByRole("checkbox").click(); };
  const bar = page.getByRole("group", { name: "Actions on the selection" });
  const setStatus = async (name) => { await bar.getByRole("button", { name: /^Status/ }).click(); await page.getByRole("option", { name }).click(); };

  await select(2);
  await setStatus("Done");
  await expect(page.locator(".todo-table-notice")).toHaveText("2 tasks set to Done");
  expect((await saved()).filter((todo) => todo.status === "done")).toHaveLength(2);
  await expect(rows).toHaveCount(2);

  await page.route("**/api/todos/*", (route) => (route.request().method() === "PATCH" ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Read-only folder" }) }) : route.fallback()));
  await select(2);
  await setStatus("Done");
  await expect(page.getByText("Read-only folder")).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(page.locator(".todo-table-notice")).toHaveText("");
  await page.unroute("**/api/todos/*");

  await select(2);
  await bar.getByRole("button", { name: "Delete" }).click();
  await bar.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".todo-table-notice")).toHaveText("2 tasks deleted");
  expect(await saved()).toHaveLength(2);
  await context.close();
});
