// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// The brand images of an account playbook on a real server, for a project that has no folder: its own logo comes from its
// shared files, and generated images are kept there.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.describe.configure({ mode: "serial", timeout: 120_000 });
let noyau;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

for (const { width, height } of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) for (const theme of ["noyau", "light"]) {
  test(`brand images without a project folder (${width}, ${theme})`, async ({ browser }) => {
    const phone = width < 760;
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height }, isMobile: phone, hasTouch: phone, locale: "fr-FR" });
    try {
      await noyau.login(context);
      const created = await noyau.api(context, "POST", "/api/projects", { name: `Fusée ${width} ${theme}` });
      const id = (created.project || created).id;
      await noyau.api(context, "PATCH", "/api/profiles/admin", { theme }); // the profile theme wins over local storage
      await context.addInitScript((value) => {
        localStorage.setItem("noyau:playbooks-project", value);
        localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
      }, id);
      const files = path.join(noyau.directory, "project-files", id);
      await fs.mkdir(files, { recursive: true });
      const logo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M50 8 78 60H22Z" fill="#ff5a36"/><path d="M36 66h28l-14 26Z" fill="#ffc23d"/></svg>';
      await fs.writeFile(path.join(files, "Logo Fusée.png"), await sharp(Buffer.from(logo), { density: 300 }).resize(512, 512).png().toBuffer());

      const page = await context.newPage();
      const form = `${noyau.url}/?view=playbooks&project=${id}`;
      await page.goto(form);
      await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: "Page Facebook de la marque" }).click();
      const picker = page.getByTestId("pb-avatar-picker");
      await expect(picker.getByTestId("pb-avatar-name")).toHaveText("Logo Fusée.png");
      await expect(picker).not.toContainText("Noyau");
      const audit = async (name) => {
        expect(await auditUi(page, { scope: ".pb-view" }), name).toEqual([]);
        if (SHOTS) { await picker.evaluate((node) => node.scrollIntoView({ block: "center" })); await page.screenshot({ path: `${SHOTS}/playbook-brand-${name}-${width}-${theme}.png` }); }
      };
      await expect.poll(() => picker.locator(".pb-avatar-crop img").first().evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      // The brand name stays inside the network's safe area.
      const [name, safe] = await Promise.all([picker.locator(".pb-avatar-banner-name").boundingBox(), picker.locator(".pb-avatar-safe").boundingBox()]);
      expect(name.x + name.width).toBeLessThanOrEqual(safe.x + safe.width);
      await audit("logo");
      for (const kind of ["avatar", "banner"]) {
        await picker.getByTestId(`pb-generate-${kind}`).click();
        await expect(picker.locator("[data-testid=pb-avatar-variant] img")).toHaveCount(3, { timeout: 45_000 });
        await expect(picker.locator("[role=alert]")).toHaveCount(0);
        await expect.poll(() => picker.locator("[data-testid=pb-avatar-variant] img").evaluateAll((images) => images.every((image) => image.naturalWidth > 0))).toBe(true);
        await picker.getByTestId("pb-avatar-variant").first().click();
        await audit(kind);
      }
      const listing = await noyau.api(context, "GET", `/api/projects/${id}/files`);
      const kept = listing.files.filter((file) => file.folder === "Brand images").map((file) => file.name).sort();
      expect(kept).toEqual(["avatar", "banner"].flatMap((kind) => [1, 2, 3].map((n) => `facebook-${kind}-${n}-1.png`)));
    } finally { await context.close(); }
  });
}
