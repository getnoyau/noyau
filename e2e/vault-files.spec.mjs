// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

for (const width of [1280, 390]) {
  test(`coffre : ajout et téléchargement de fichier chiffré + auditUi à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
    const entries = [
      {
        id: "e1",
        service: "Apple APNs",
        username: "team@example.com",
        url: "",
        notes: "",
        secrets: [{ name: "Key ID", filled: true }],
        files: [{ name: "AuthKey.p8", size: 256, mime: "application/octet-stream" }],
        requestedBy: null,
      },
    ];
    await page.route("**/api/**", async (route) => {
      const p = new URL(route.request().url()).pathname;
      let body = {};
      if (p === "/api/auth/session") body = { authenticated: true, profile };
      else if (p === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
      else if (p === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
      else if (p === "/api/projects") body = { projects: [{ id: "p1", name: "Noyau", cwd: "/test" }] };
      else if (p === "/api/todos") body = { todos: [] };
      else if (p === "/api/projects/p1/vault/status") body = { initialized: true, unlocked: true, idleMs: 900000, lockAt: new Date(Date.now() + 900000).toISOString() };
      else if (p === "/api/projects/p1/vault/entries") body = { entries };
      else if (p === "/api/projects/p1/vault/entries/e1/file") body = { name: "AuthKey.p8", mime: "application/octet-stream", size: 6, data: "U0VDUkVU" };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });

    await page.goto("/?view=projects");
    await page.getByRole("button", { name: "Ouvrir Noyau" }).click();
    await page.getByRole("button", { name: "Coffre" }).click();
    await expect(page.locator(".vault-file")).toContainText("AuthKey.p8");
    expect(await auditUi(page, { scope: ".vault-view", touchMin: width < 640 ? 36 : 28 })).toEqual([]);

    await page.getByRole("button", { name: "Modifier" }).click();
    await expect(page.locator(".vault-editor-file")).toContainText("AuthKey.p8");
    expect(await auditUi(page, { scope: ".vault-view", touchMin: width < 640 ? 36 : 28 })).toEqual([]);
    await page.locator(".vault-editor").screenshot({ path: `.data/e2e-results/vault-editor-${width}.png` });
  });
}
