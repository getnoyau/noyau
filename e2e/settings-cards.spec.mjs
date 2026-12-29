// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
test.use({ serviceWorkers: "block", locale: "en-US" });

// Settings cards: no doubled rule under a card header, actions grouped on the right.
async function boot(page, theme) {
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: [] };
    else if (path === "/api/auth/api-tokens") body = { tokens: [{ id: "t1", name: "Desktop", scope: "agents", createdAt: Date.parse("2026-11-22"), expiresAt: null, expired: false, lastUsedAt: Date.parse("2026-12-06") }, { id: "t2", name: "CI", scope: "read", createdAt: Date.parse("2026-11-20"), expiresAt: null, expired: false, lastUsedAt: null }], confirm: { password: true, passkeys: 1 } };
    else if (path === "/api/auth/sessions") body = { sessions: [{ id: "s0", device: "Firefox · Linux", current: true, lastSeenAt: Date.now() }, ...["Navigateur · Linux", "Browser", "Inconnu", "App Noyau · iOS", "Firefox · macOS"].map((device, i) => ({ id: `s${i + 1}`, device, lastSeenAt: Date.now() - (i + 1) * 3_600_000, remember: true }))] };
    else if (path === "/api/mcp-servers") body = { servers: [] };
    else if (path === "/api/subscription-shares") body = { people: [], mine: [], given: [], received: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
}

async function open(page, section) {
  await page.goto(`/?view=settings&section=${section}`);
  await expect(page.locator(`#reglages-${section}`)).toBeVisible();
}

for (const theme of ["noyau", "light"]) for (const width of [1280, 820, 390]) {
  test(`settings cards stay clean (${theme}, ${width}px)`, async ({ page }, info) => {
    // Taller than every captured element: a taller capture resizes the window for a moment, which remounts the settings.
    await page.setViewportSize({ width, height: 1400 });
    await boot(page, theme);

    await open(page, "api");
    const first = page.locator(".nya-list > .nya-token").first();
    await expect(first).toBeVisible();
    await expect(first).toHaveCSS("border-top-width", "0px");
    await expect(page.locator(".nya-list > .nya-token").nth(1)).toHaveCSS("border-top-width", "1px");
    expect(await auditUi(page, { scope: "#reglages-api" })).toEqual([]);
    await page.locator("#reglages-api").screenshot({ path: info.outputPath(`api-${theme}-${width}.png`) });

    // Creating a token asks for the password, or a passkey.
    await page.getByRole("button", { name: "New token" }).click();
    const create = page.getByRole("button", { name: "Create token" });
    await page.getByLabel("Client").fill("CI");
    await expect(create).toBeDisabled();
    expect(await auditUi(page, { scope: "#reglages-api" })).toEqual([]);
    await page.locator("#reglages-api").screenshot({ path: info.outputPath(`api-form-${theme}-${width}.png`) });
    await page.getByLabel("Confirm your password").fill("secret-9");
    const sent = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/auth/api-tokens"));
    await create.click();
    expect((await sent).postDataJSON()).toMatchObject({ name: "CI", password: "secret-9" });

    await open(page, "fils");
    const card = page.locator(".mcp-settings").filter({ has: page.locator(".t3-kb-textarea") });
    await card.scrollIntoViewIfNeeded();
    const reset = card.getByRole("button", { name: "Reset defaults" });
    const save = card.getByRole("button", { name: "Save" });
    const [r, s] = [await reset.boundingBox(), await save.boundingBox()];
    expect(Math.abs(r.y - s.y)).toBeLessThan(2);
    expect(s.x - (r.x + r.width)).toBeLessThan(16);
    // Independent on/off choices are switches in rows, not a grid of checkboxes.
    await expect(card.getByRole("switch")).toHaveCount(4);
    await expect(card.locator("input[type=checkbox]")).toHaveCount(0);
    expect(await auditUi(page, { scope: "#reglages-fils" })).toEqual([]);
    await page.locator("#reglages-fils").screenshot({ path: info.outputPath(`fils-${theme}-${width}.png`) });

    // Signed-in devices: generic names follow the interface language, a long list folds into a drawer.
    await open(page, "compte");
    const drawer = page.locator(".nymy-devices-drawer");
    await drawer.locator("summary").click();
    await expect(drawer.locator(".nymy-list strong").nth(1)).toHaveText("Browser · Linux");
    await expect(drawer.locator(".nymy-list strong").nth(3)).toHaveText("Unknown");
    await expect(drawer.locator(".nymy-list strong").nth(4)).toHaveText("Noyau app · iOS");
    await expect(drawer).not.toContainText("Navigateur");
    // Close sits beside its device on every width, never across the name (the phone rule for setting buttons once stretched it).
    const rows = await drawer.locator(".nymy-list li:has(button)").evaluateAll((items) => items.map((item) => { const text = item.querySelector(":scope > span").getBoundingClientRect(); const button = item.querySelector(":scope > button").getBoundingClientRect(); return { textRight: text.right, buttonLeft: button.left, buttonHeight: button.height, textWidth: text.width }; }));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) { expect(row.buttonLeft).toBeGreaterThanOrEqual(row.textRight - 1); expect(row.textWidth).toBeGreaterThan(120); if (width === 390) expect(row.buttonHeight).toBeGreaterThanOrEqual(40); }
    expect(await auditUi(page, { scope: ".nymy-row" })).toEqual([]);
  });
}
