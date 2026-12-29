// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

// A terminal open on a session that another device then signs out.
async function open(page) {
  const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  const shell = { id: "noyau-shell", name: "Shell", assistant: "shell", managed: true, canEdit: true, profileId: "owner", cwd: "/atlas", projectId: "atlas", agentStatus: { state: "available", label: "Disponible" } };
  const state = { signedIn: true, sockets: [], opened: 0 };
  await seedStorage(page, { theme: "noyau" });
  await page.routeWebSocket(/\/ws\/(terminal\/|session-changes)/, (ws) => {
    state.opened += 1;
    state.sockets.push(ws);
    ws.onMessage(() => {});
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!state.signedIn && !path.startsWith("/api/auth")) return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Sign in." }) });
    let body = {};
    if (path === "/api/auth/session") body = state.signedIn ? { authenticated: true, profile } : { authenticated: false };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [shell], quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: [{ id: "atlas", name: "Atlas", canEdit: true }] };
    else if (path === "/api/todos") body = { todos: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?session=noyau-shell");
  await expect(page.locator(".terminal-page")).toBeVisible();
  await expect.poll(() => state.sockets.length).toBeGreaterThanOrEqual(2);
  return state;
}

// 4401 is what the server sends; the iOS pinned socket loses the code, and the next refused request says it instead.
for (const [name, code] of [["the socket closes with 4401", 4401], ["the socket loses the close code", 1000]]) {
  for (const width of [1280, 390]) {
    test(`signed out elsewhere, ${name}: the sign-in screen, and no more reconnecting (${width})`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 });
      const state = await open(page);
      state.signedIn = false;
      for (const socket of state.sockets) await socket.close({ code, reason: "signed-out" });
      await expect(page.locator('input[type="password"]')).toBeVisible();
      await expect(page.locator(".terminal-page")).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`signed-out-${code}-${width}.png`) });
      const opened = state.opened;
      // Longer than the longest reconnect delay.
      await page.waitForTimeout(10_000);
      expect(state.opened).toBe(opened);
    });
  }
}
