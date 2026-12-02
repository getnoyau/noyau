// SPDX-License-Identifier: AGPL-3.0-only
// A read-only viewer pins a shared thread for themselves: the owner's pin never shows, settling stays out of reach.
import { test, expect, request as playwrightRequest } from "@playwright/test";
import { startIsolatedNoyau, TOKEN } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
const PASSWORD = "Kim-lit-seulement-42";
let noyau;
let http;
let sessionId;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  const base = Number(process.env.PW_PORT) || 0;
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n", ports: base ? [base + 1, base + 2] : null });
  http = await playwrightRequest.newContext({ ignoreHTTPSErrors: true, baseURL: noyau.url });
  const token = (await (await http.post("/api/auth", { data: { token: TOKEN } })).json()).token;
  const headers = { authorization: `Bearer ${token}` };
  const call = async (method, url, data) => {
    const response = await http.fetch(url, { method, headers, data });
    expect(response.ok(), `${method} ${url} ${response.status()} ${await response.text()}`).toBeTruthy();
    return response.json();
  };
  await call("POST", "/api/profiles", { name: "Kim", password: PASSWORD, role: "user", appearance: { mode: "system" } });
  sessionId = (await call("POST", "/api/sessions", { name: "Agent partagé", assistant: "claude", cwd: noyau.directory })).session.id;
  await call("PATCH", `/api/sessions/${sessionId}`, { sharing: { mode: "users", users: [{ id: "kim", access: "read" }] } });
  await call("POST", `/api/sessions/${sessionId}/thread`, { type: "pin" });
});

test.afterAll(async () => {
  await http?.dispose();
  await noyau?.stop();
});

async function openAsKim(page, { width, height, theme }) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: theme === "light" ? "light" : "dark" });
  await page.goto(`${noyau.url}/version.json`);
  await page.evaluate(async (password) => { await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: "kim", password }) }); }, PASSWORD);
  await page.addInitScript((look) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", look); }, theme);
  await page.goto(noyau.url);
}

async function longPress(row) {
  const box = await row.boundingBox();
  const point = { pointerType: "touch", isPrimary: true, clientX: box.x + 60, clientY: box.y + box.height / 2 };
  await row.dispatchEvent("pointerdown", point);
  await row.page().waitForTimeout(650);
  await row.dispatchEvent("pointerup", point);
  await row.dispatchEvent("click", point);
}

for (const [label, width, height] of [["bureau", 1280, 800], ["telephone", 390, 844]]) {
  for (const theme of ["noyau", "light"]) {
    test(`lecteur d'un fil partagé : épingle pour lui seul, ${label}, ${theme}`, async ({ page }) => {
      const phone = width < 800;
      await openAsKim(page, { width, height, theme });
      if (phone) await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
      const list = page.locator(phone ? ".ny-m-threads" : ".ny-sidebar");
      const row = list.locator(`[data-thread-id="${sessionId}"]`).first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      if (phone) await longPress(row); else await row.click({ button: "right" });
      const menu = page.locator(".ny-thread-menu");
      await expect(menu).toBeVisible();
      // The owner's pin is the owner's: Kim starts unpinned and cannot settle a read-only thread.
      await expect(menu.getByRole("menuitem", { name: /^Épingler/ })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: /^Régler/ })).toHaveCount(0);
      expect(await auditUi(page, { scope: ".ny-thread-menu" })).toEqual([]);
      if (process.env.THREADS_CAPTURE) await page.screenshot({ path: `${process.env.THREADS_CAPTURE}/fil-lecteur-${label}-${theme}.png` });
      await menu.getByRole("menuitem", { name: /^Épingler/ }).click();
      const pinned = phone ? list.locator(`[data-thread-section="pinned"] [data-thread-id="${sessionId}"]`) : list.locator(`[data-thread-lane="pinned"] [data-thread-id="${sessionId}"]`);
      await expect(pinned).toHaveCount(1);
      await page.reload();
      if (phone) await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
      await expect(pinned).toHaveCount(1, { timeout: 20_000 });
      // Unpin so every variant starts from the same state.
      if (phone) await longPress(pinned); else await pinned.click({ button: "right" });
      await menu.getByRole("menuitem", { name: /^Désépingler/ }).click();
      await expect(pinned).toHaveCount(0);
    });
  }
}
