// SPDX-License-Identifier: AGPL-3.0-only
// Dictation overlay: the composer mic toggles dictation for this agent; the overlay is readable, tidy and easy to stop.
import { test, expect } from "@playwright/test";
import { FAKE_MICROPHONE } from "./helpers/media.mjs";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ ...FAKE_MICROPHONE });

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", PHONE_VIEWPORT]]) {
  for (const theme of ["noyau", "light"]) {
    test(`dictation: readable panel, ${label}, ${theme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await seedStorage(page, { theme, demoTheme: theme, tourSeen: true });
      await page.goto("/?demo=1&session=demo-atlas-checkout");
      const mic = page.locator(".agent-chat-dictate").first();
      await expect(mic).toBeVisible({ timeout: 15000 });
      await mic.click();
      const overlay = page.locator(".voice-overlay");
      await expect(overlay).toBeVisible();
      await expect(overlay).toContainText("Dictée pour");
      await expect(mic).toHaveAttribute("aria-pressed", "true");
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`voice-${label}-${theme}.png`) });
      expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);
      // The overlay never covers the composer the dictation writes into.
      const [box, composer] = await Promise.all([overlay.boundingBox(), page.locator(".agent-conversation textarea").first().boundingBox()]);
      const overlaps = box.x < composer.x + composer.width && composer.x < box.x + box.width && box.y < composer.y + composer.height && composer.y < box.y + box.height;
      expect(overlaps).toBe(false);
      // Folded: a slim pill that still stops.
      await overlay.getByRole("button", { name: "Replier" }).click();
      await expect(overlay).toHaveClass(/folded/);
      expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);
      await overlay.getByRole("button", { name: "Couper le micro" }).click();
      await expect(overlay).toBeHidden();
      await expect(mic).toHaveAttribute("aria-pressed", "false");
    });
  }
}

test("dictation: the mic button also stops dictation", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, { lang: null, tourSeen: true });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const mic = page.locator(".agent-chat-dictate").first();
  await mic.click();
  await expect(page.locator(".voice-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Arrêter la dictée" }).click();
  await expect(page.locator(".voice-overlay")).toBeHidden();
});

const overlapping = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", PHONE_VIEWPORT]]) {
  test(`dictation panel: draggable, remembered, kept on screen, ${label}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await seedStorage(page, { tourSeen: true });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    const mic = page.locator(".agent-chat-dictate").first();
    await expect(mic).toBeVisible({ timeout: 15000 });
    await mic.click();
    const overlay = page.locator(".voice-overlay");
    const handle = overlay.getByRole("button", { name: "Déplacer le panneau vocal" });
    await expect(handle).toBeVisible();
    // By default it does not cover the composer's send button.
    await page.locator(".agent-conversation textarea").first().fill("hello");
    const send = page.locator(".agent-chat-send").first();
    await expect(send).toBeVisible();
    expect(overlapping(await overlay.boundingBox(), await send.boundingBox())).toBe(false);
    // The title is shown in full, not cut with an ellipsis.
    const title = overlay.locator(".voice-overlay-title strong");
    await expect(title).toContainText("Dictée pour");
    expect(await title.evaluate((node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight && getComputedStyle(node).textOverflow === "clip")).toBe(true);
    const before = await overlay.boundingBox();
    const grip = await handle.boundingBox();
    const startX = grip.x + grip.width / 2;
    const startY = grip.y + grip.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 60, startY + 180, { steps: 6 });
    await page.mouse.up();
    const moved = await overlay.boundingBox();
    expect(moved.y).toBeGreaterThan(before.y + 100);
    expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-moved-${label}.png`) });
    // Dragged past every edge: it stays fully inside the viewport.
    await page.mouse.move(moved.x + 20, moved.y + 20);
    await page.mouse.down();
    await page.mouse.move(viewport.width + 400, viewport.height + 400, { steps: 4 });
    await page.mouse.up();
    const edge = await overlay.boundingBox();
    expect(edge.x + edge.width).toBeLessThanOrEqual(viewport.width);
    expect(edge.y + edge.height).toBeLessThanOrEqual(viewport.height);
    expect(edge.x).toBeGreaterThanOrEqual(0);
    // Keyboard: arrows move it, Home resets.
    await handle.focus();
    const parked = await overlay.boundingBox();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Shift+ArrowUp");
    const nudged = await overlay.boundingBox();
    expect(nudged.x).toBeLessThanOrEqual(parked.x);
    expect(nudged.y).toBeLessThan(parked.y);
    // The place survives a reload, then a resize keeps it on screen.
    await page.reload();
    await page.locator(".agent-chat-dictate").first().click();
    await expect(overlay).toBeVisible();
    const reloaded = await overlay.boundingBox();
    expect(Math.abs(reloaded.x - nudged.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(reloaded.y - nudged.y)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: viewport.width, height: Math.round(viewport.height / 2) });
    await expect.poll(async () => { const box = await overlay.boundingBox(); return box.y + box.height; }).toBeLessThanOrEqual(Math.round(viewport.height / 2));
    await page.setViewportSize(viewport);
    // Double-click on the handle brings it back to the default spot.
    await overlay.getByRole("button", { name: "Déplacer le panneau vocal" }).dblclick();
    await expect.poll(async () => (await overlay.boundingBox()).y).toBeCloseTo(before.y, -1);
    expect(await page.evaluate(() => localStorage.getItem("noyau:voice-overlay-position"))).toBeNull();
  });
}
