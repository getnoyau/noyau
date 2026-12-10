// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { mockApi } from "./helpers/api-mock.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const ENTRIES = [
  { id: "e1", service: "GitHub", username: "alex@example.test", url: "github.com", notes: "", secrets: [{ name: "password", filled: true }, { name: "api token", filled: true }, { name: "backup", filled: false }], files: [{ name: "key.pem", size: 120 }] },
  { id: "e2", service: "Stripe keys", username: "", url: "", notes: "live account", secrets: [{ name: "secret key", filled: true }], files: [] },
];
const VALUES = { e1: { password: "Fake-pass-1", "api token": "ghp_fake" }, e2: { "secret key": "sk_fake" } };

const readDownload = async (download) => JSON.parse(await fs.readFile(await download.path(), "utf8"));

for (const item of [{ width: 1280, theme: "noyau" }, { width: 1280, theme: "light" }, { width: 390, theme: "noyau" }, { width: 390, theme: "light" }]) {
  test(`vault export to Bitwarden at ${item.width}px, ${item.theme} + auditUi`, async ({ page, context }) => {
    await page.setViewportSize({ width: item.width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    await context.route(/^https:\/\/vault\.bitwarden\.(com|eu)\//, (route) => route.fulfill({ contentType: "text/html", body: "<title>Bitwarden</title>" }));
    const touchMin = item.width < 640 ? 40 : 28;
    const profile = { id: "owner", name: "Test", theme: item.theme, primary: true, hasPassword: true };
    const reveals = [];
    await mockApi(page, {
      profile, projects: [{ id: "p1", name: "Noyau", cwd: "/test" }],
      respond: (path, route) => {
        if (path === "/api/todos") return { todos: [] };
        if (path === "/api/projects/p1/vault/status") return { initialized: true, unlocked: true, idleMs: 900000, lockAt: new Date(Date.now() + 900000).toISOString() };
        if (path === "/api/projects/p1/vault/entries") return { entries: ENTRIES };
        if (path === "/api/projects/p1/vault/transfer/settings") return { serverPull: false };
        if (path === "/api/projects/p1/vault/log") return { events: [{ at: new Date().toISOString(), actor: "fondateur", action: "bitwarden", service: "GitHub", secret: "password" }] };
        const reveal = path.match(/^\/api\/projects\/p1\/vault\/entries\/(\w+)\/reveal$/);
        if (reveal) { const body = route.request().postDataJSON(); reveals.push([reveal[1], body.name, body.action]); return { value: VALUES[reveal[1]][body.name] }; }
        return undefined;
      },
    });

    await page.goto("/?view=projects");
    await page.locator(".pw-card-open", { hasText: "Noyau" }).click();
    await page.getByRole("button", { name: "Vault" }).click();
    await expect(page.locator(".vault-card")).toHaveCount(2);
    expect(await auditUi(page, { scope: ".vault-view", touchMin })).toEqual([]);

    // One entry, from its ••• menu: only its filled values are revealed, each logged as a Bitwarden export.
    await page.getByRole("button", { name: "Actions for GitHub" }).click();
    await expect(page.locator(".vault-menu-panel")).toBeVisible();
    expect(await auditUi(page, { scope: ".vault-menu-panel", touchMin })).toEqual([]);
    await page.locator(".vault-menu-panel").getByRole("button", { name: "Export to Bitwarden" }).click();
    const sheet = page.getByRole("dialog", { name: "Export GitHub to Bitwarden" });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(".vault-transfer-warning")).toContainText("clear text");
    await expect(sheet).toContainText("bitwarden-github.json");
    expect(await auditUi(page, { scope: ".vault-bw", touchMin })).toEqual([]);
    await page.waitForTimeout(400); // phone sheet slide-in
    await page.screenshot({ path: shotPath(`vault-bitwarden-${item.width}-${item.theme}.png`) });

    const download = page.waitForEvent("download");
    const tab = context.waitForEvent("page");
    await sheet.getByRole("button", { name: "Download and open Bitwarden" }).click();
    expect((await download).suggestedFilename()).toBe("bitwarden-github.json");
    const file = await readDownload(await download);
    expect(file.encrypted).toBe(false);
    expect(file.folders).toEqual([]);
    expect(file.items).toHaveLength(1);
    expect(file.items[0]).toMatchObject({ type: 1, name: "GitHub", login: { username: "alex@example.test", password: "Fake-pass-1", uris: [{ uri: "https://github.com" }] }, fields: [{ name: "api token", value: "ghp_fake", type: 1 }] });
    expect((await tab).url()).toBe("https://vault.bitwarden.com/#/tools/import");
    await (await tab).close();
    expect(reveals).toEqual([["e1", "password", "bitwarden"], ["e1", "api token", "bitwarden"]]);
    await expect(sheet.locator(".vault-bw-done")).toContainText("Attached files stay in Noyau (1)");
    await expect(sheet.getByRole("link", { name: "Open Bitwarden import" })).toHaveAttribute("href", "https://vault.bitwarden.com/#/tools/import");
    expect(await auditUi(page, { scope: ".vault-bw", touchMin })).toEqual([]);

    // The server is remembered locally (bitwarden.eu or self-hosted).
    await sheet.getByLabel("Bitwarden server").fill("vault.bitwarden.eu");
    await sheet.getByLabel("Bitwarden server").blur();
    await expect(sheet.getByLabel("Bitwarden server")).toHaveValue("https://vault.bitwarden.eu");
    await sheet.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(sheet).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("noyau:vault:bitwarden-server"))).toBe("https://vault.bitwarden.eu");

    // Every entry at once, from the toolbar.
    reveals.length = 0;
    await page.getByRole("button", { name: "Vault actions" }).click();
    await page.locator(".vault-menu-panel").getByRole("button", { name: "Export all to Bitwarden" }).click();
    const all = page.getByRole("dialog", { name: "Export 2 entries to Bitwarden" });
    await expect(all.getByLabel("Bitwarden server")).toHaveValue("https://vault.bitwarden.eu");
    const allDownload = page.waitForEvent("download");
    const euTab = context.waitForEvent("page");
    await all.getByRole("button", { name: "Download and open Bitwarden" }).click();
    expect((await allDownload).suggestedFilename()).toBe("bitwarden-noyau.json");
    const allFile = await readDownload(await allDownload);
    expect(allFile.items.map((entry) => [entry.name, entry.type])).toEqual([["GitHub", 1], ["Stripe keys", 2]]);
    expect(allFile.items[1]).toMatchObject({ notes: "live account", secureNote: { type: 0 }, fields: [{ name: "secret key", value: "sk_fake" }] });
    expect((await euTab).url()).toBe("https://vault.bitwarden.eu/#/tools/import");
    await (await euTab).close();
    expect(reveals.every(([, , action]) => action === "bitwarden")).toBe(true);
    await all.getByRole("button", { name: "Close", exact: true }).last().click();

    await page.getByRole("button", { name: "Log", exact: true }).click();
    await expect(page.locator(".vault-log-row")).toContainText("Exported to Bitwarden");
  });
}
