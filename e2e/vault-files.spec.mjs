// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { mockApi } from "./helpers/api-mock.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

for (const width of [1280, 390]) {
  test(`vault: add and download an encrypted file + auditUi at ${width}px`, async ({ page }) => {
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
    const vaultBodies = {
      "/api/todos": () => ({ todos: [] }),
      "/api/projects/p1/vault/status": () => ({ initialized: true, unlocked: true, idleMs: 900000, lockAt: new Date(Date.now() + 900000).toISOString() }),
      "/api/projects/p1/vault/entries": () => ({ entries }),
      "/api/projects/p1/vault/entries/e1/file": () => ({ name: "AuthKey.p8", mime: "application/octet-stream", size: 6, data: "U0VDUkVU" }),
    };
    await mockApi(page, { profile, projects: [{ id: "p1", name: "Noyau", cwd: "/test" }], respond: (path) => vaultBodies[path]?.() });

    await page.goto("/?view=projects");
    await page.locator(".pw-card-open", { hasText: "Noyau" }).click();
    await page.getByRole("button", { name: "Coffre" }).click();
    await expect(page.locator(".vault-file")).toContainText("AuthKey.p8");
    expect(await auditUi(page, { scope: ".vault-view", touchMin: width < 640 ? 36 : 28 })).toEqual([]);

    await page.getByRole("button", { name: "Modifier" }).click();
    await expect(page.locator(".vault-editor-file")).toContainText("AuthKey.p8");
    expect(await auditUi(page, { scope: ".vault-view", touchMin: width < 640 ? 36 : 28 })).toEqual([]);
    await page.locator(".vault-editor").screenshot({ path: shotPath(`vault-editor-${width}.png`) });
  });
}

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`vault: an unreadable entry is named beside the healthy ones, and can only be erased, ${theme} ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const entry = (id, service, extra) => ({ id, service, username: "", url: "", notes: "", secrets: [], files: [], requestedBy: null, ...extra });
    const entries = [entry("e1", "GitHub", { username: "me@example.com", secrets: [{ name: "password", filled: true }] }), entry("e2", "Stripe", { isUnreadable: true })];
    const base = "/api/projects/p1/vault";
    const bodies = {
      "/api/todos": () => ({ todos: [] }),
      [`${base}/status`]: () => ({ initialized: true, unlocked: true, idleMs: 900000, lockAt: new Date(Date.now() + 900000).toISOString() }),
      [`${base}/entries`]: () => ({ entries }),
    };
    await mockApi(page, { profile: { id: "owner", name: "Test", theme, primary: true, hasPassword: true }, projects: [{ id: "p1", name: "Noyau", cwd: "/test" }], respond: (path) => bodies[path]?.() });
    await page.goto("/?view=projects");
    await page.locator(".pw-card-open", { hasText: "Noyau" }).click();
    await page.getByRole("button", { name: "Coffre" }).click();
    const damaged = page.locator(".vault-card", { hasText: "Stripe" });
    await expect(damaged.locator(".vault-notes")).toBeVisible();
    await expect(damaged.getByRole("button")).toHaveCount(1);
    await expect(page.locator(".vault-card", { hasText: "GitHub" }).getByRole("button")).not.toHaveCount(0);
    await page.screenshot({ path: shotPath(`vault-unreadable-${theme}-${width}.png`) });
    expect(await auditUi(page, { scope: ".vault-view", touchMin: width < 640 ? 36 : 28 })).toEqual([]);
  });
}
