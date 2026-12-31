// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { mockApi, reply } from "./helpers/api-mock.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const CSV = "name,url,username,password\nexample.test,https://example.test,alice,Fake-1\n";
const preview = {
  importId: "imp-1", format: "bitwarden", skipped: 2, expiresAt: new Date(Date.now() + 600000).toISOString(),
  entries: [
    { index: 0, service: "GitHub", username: "alex@example.com", url: "https://github.com", folder: "Work", secrets: ["password", "totp", "recovery codes"], files: [], status: "new", match: null },
    { index: 1, service: "Cloudflare with a very long service name that must not push the row", username: "ops-team-shared-login@example.com", url: "https://dash.cloudflare.com", folder: "Infrastructure/Production", secrets: ["password", "api token", "global key", "account id", "zone id"], files: ["cert.pem"], status: "conflict", match: { id: "e1", service: "Cloudflare" } },
    { index: 2, service: "Stripe", username: "billing@example.com", url: "https://dashboard.stripe.com", folder: "", secrets: ["password"], files: [], status: "duplicate", match: { id: "e2", service: "Stripe" } },
  ],
};

for (const item of [{ width: 1280, theme: "noyau" }, { width: 1280, theme: "light" }, { width: 390, theme: "noyau" }, { width: 390, theme: "light" }]) {
  test(`vault import and export at ${item.width}px, ${item.theme} + auditUi`, async ({ page }) => {
    await page.setViewportSize({ width: item.width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const touchMin = item.width < 640 ? 40 : 28;
    const profile = { id: "owner", name: "Test", theme: item.theme, primary: true, hasPassword: true };
    const seen = [];
    let settings = { serverPull: false };
    const bodies = {
      "/api/todos": () => ({ todos: [] }),
      "/api/projects/p1/vault/status": () => ({ initialized: true, unlocked: true, idleMs: 900000, lockAt: new Date(Date.now() + 900000).toISOString() }),
      "/api/projects/p1/vault/entries": () => ({ entries: [] }),
      "/api/projects/p1/vault/backup": () => ({ count: 0 }),
      "/api/projects/p1/vault/backup/plan": () => ({ total: 1, locked: [], projects: [{ name: "Noyau", count: 1, doubled: [], files: [], unreadable: [] }] }),
      "/api/projects/p1/vault/transfer/settings": (route) => { if (route.request().method() === "POST") settings = route.request().postDataJSON(); return settings; },
      "/api/projects/p1/vault/import/preview": (route) => {
        const body = route.request().postDataJSON();
        seen.push(["preview", body]);
        return body.password ? preview : reply(422, { error: "This Bitwarden export is password protected: enter its password.", code: "password" });
      },
      "/api/projects/p1/vault/import/commit": (route) => { seen.push(["commit", route.request().postDataJSON()]); return { created: 1, updated: 1, skipped: 1 }; },
      "/api/projects/p1/vault/export": (route) => {
        const body = route.request().postDataJSON();
        seen.push(["export", body]);
        if (body.format === "csv" && !body.reauth?.password) return reply(428, { error: "Confirm with your master password or a passkey before a plain export.", code: "reauth" });
        return { fileName: "noyau-vault.bitwarden.json", mime: "application/json", data: btoa("{}"), entries: 3, filesLeftOut: 1 };
      },
    };
    await mockApi(page, { profile, projects: [{ id: "p1", name: "Noyau", cwd: "/test" }], respond: (path, route) => bodies[path]?.(route) });

    await page.goto("/?view=projects");
    await page.locator(".pw-card-open", { hasText: "Noyau" }).click();
    await page.getByRole("button", { name: "Vault" }).click();
    await page.getByRole("button", { name: "Import & export" }).click();
    await expect(page.locator(".vault-transfer-card")).toHaveCount(4);
    expect(await auditUi(page, { scope: ".vault-view", touchMin })).toEqual([]);
    await page.screenshot({ path: shotPath(`vault-transfer-${item.width}-${item.theme}.png`) });

    // A protected file without its password: the server asks, the field takes the focus.
    await page.locator(".vault-transfer-drop input[type=file]").setInputFiles({ name: "bitwarden_export.json", mimeType: "application/json", buffer: Buffer.from(CSV) });
    await expect(page.locator(".vault-transfer-file")).toHaveText("bitwarden_export.json");
    await page.getByRole("button", { name: "Read the file" }).click();
    await expect(page.locator(".vault-transfer-card .vault-error")).toContainText("password protected");
    await expect(page.getByLabel("File password")).toBeFocused();
    await page.getByLabel("File password").fill("file-password");
    await page.getByRole("button", { name: "Read the file" }).click();

    await expect(page.locator(".vault-transfer-row")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Import 2" })).toBeEnabled();
    expect(await page.evaluate(() => document.querySelector(".vault-transfer-preview").scrollWidth - document.querySelector(".vault-transfer-preview").clientWidth)).toBeLessThanOrEqual(0);
    expect(await auditUi(page, { scope: ".vault-transfer-preview", touchMin })).toEqual([]);
    await page.locator(".vault-transfer-summary").scrollIntoViewIfNeeded();
    await page.screenshot({ path: shotPath(`vault-import-preview-${item.width}-${item.theme}.png`) });
    await page.locator(".vault-transfer-row").nth(1).getByRole("combobox").selectOption("add");
    await page.getByRole("button", { name: "Import 2" }).click();
    await expect(page.locator(".vault-transfer-done").first()).toContainText("1 added, 1 updated, 1 skipped");
    expect(seen.find(([kind]) => kind === "commit")[1]).toEqual({ importId: "imp-1", choices: { 0: "add", 1: "add", 2: "skip" } });

    // Plain export: warning, master password, then the file.
    await page.getByText("CSV, not encrypted").click();
    await expect(page.locator(".vault-transfer-warning")).toBeVisible();
    await expect(page.getByRole("button", { name: "Download in clear text" })).toBeDisabled();
    expect(await auditUi(page, { scope: ".vault-transfer-card:nth-child(3)", touchMin })).toEqual([]);
    await page.locator(".vault-transfer-card").nth(2).evaluate((card) => card.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: shotPath(`vault-export-plain-${item.width}-${item.theme}.png`) });
    await page.getByLabel("Master password of this vault").fill("master password");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download in clear text" }).click();
    expect((await download).suggestedFilename()).toBe("noyau-vault.bitwarden.json");
    expect(seen.find(([kind]) => kind === "export")[1]).toEqual({ format: "csv", reauth: { password: "master password" } });
    await expect(page.locator(".vault-transfer-done").last()).toContainText("Entries: 3");

    // The server pull setting adds a second import source.
    const serverPull = page.locator(".vault-transfer-toggle").getByRole("switch");
    await serverPull.click();
    await expect(serverPull).toBeChecked();
    await expect(page.getByRole("tab", { name: "From a Bitwarden server" })).toBeVisible();
    await page.getByRole("tab", { name: "From a Bitwarden server" }).click();
    await expect(page.getByLabel("Server address")).toBeVisible();
    expect(await auditUi(page, { scope: ".vault-transfer", touchMin })).toEqual([]);
  });
}
