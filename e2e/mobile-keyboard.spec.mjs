// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, devices } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Fil sur iPhone (WebKit, coque native simulée) : encoche, clavier ouvert (visualViewport réduit seul, comme iOS),
// rangée du compositeur et pièce jointe.
const { defaultBrowserType, ...iphone } = devices["iPhone 15"];
test.use({ ...iphone, browserName: "webkit", serviceWorkers: "block", locale: "fr-FR" });

const SAFE = 47;
const KEYBOARD = 336;
const shots = process.env.MOBILE_CAPTURE;
const tag = process.env.MOBILE_CAPTURE_TAG || "apres";

async function open(page, { width, height, theme }) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ safe }) => {
    window.CapacitorCustomPlatform = { name: "ios", plugins: {} };
    localStorage.setItem("noyau:demo", "1");
    // visualViewport factice : iOS ne réduit que lui à l'ouverture du clavier (innerHeight ne bouge pas).
    const fake = new EventTarget();
    Object.assign(fake, { offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
    Object.defineProperty(fake, "width", { get: () => window.innerWidth });
    let height = null;
    Object.defineProperty(fake, "height", { get: () => height ?? window.innerHeight });
    window.__keyboard = (px) => { height = px ? window.innerHeight - px : null; fake.dispatchEvent(new Event("resize")); };
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
    document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = `html{--safe-top-fallback:${safe}px !important}`; document.head.append(s); });
  }, { safe: SAFE });
  const base = test.info().project.use.baseURL.replace("127.0.0.1", "localhost");
  await page.goto(`${base}/?demo=1&session=demo-atlas-checkout${theme === "light" ? "&theme=light" : ""}`);
  await expect(page.locator(".terminal-page .agent-chat-compose")).toBeVisible();
  await expect(page.locator(".app-shell.native-app")).toHaveCount(1);
}

async function openKeyboard(page) {
  await page.locator(".terminal-page .agent-chat-compose textarea").focus();
  await page.evaluate((px) => window.__keyboard(px), KEYBOARD);
  await expect(page.locator("html.ny-keyboard-open")).toHaveCount(1);
  await page.waitForTimeout(300);
}

async function geometry(page) {
  return page.evaluate(() => {
    const box = (sel) => { const el = document.querySelector(sel); if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right, width: r.width }; };
    return {
      vv: window.visualViewport.height,
      title: box(".terminal-toolbar .terminal-identity"),
      toolbar: box(".terminal-page .terminal-toolbar"),
      switcher: box(".terminal-page .terminal-agent-switcher"),
      messages: box(".terminal-page .agent-chat-feed"),
      bottom: box(".terminal-page .agent-chat-bottom"),
      compose: box(".terminal-page .agent-chat-compose"),
      page: box(".terminal-page"),
      scrollY: window.scrollY,
    };
  });
}

for (const width of [390, 430]) {
  for (const theme of ["noyau", "light"]) {
    test(`fil iPhone ${width} ${theme} : encoche, clavier, compositeur, pièce jointe`, async ({ page }) => {
      const height = width === 430 ? 932 : 844;
      await open(page, { width, height, theme });
      const shot = (name) => shots && page.screenshot({ path: `${shots}/clavier-${width}-${theme}-${name}-${tag}.png` });

      // 1) En-tête sous la barre d'état, clavier fermé puis ouvert.
      let g = await geometry(page);
      expect(g.title.top).toBeGreaterThanOrEqual(SAFE);
      await shot("1-ferme");
      await openKeyboard(page);
      await shot("2-clavier");
      g = await geometry(page);
      expect(g.title.top, "titre sous l'heure").toBeGreaterThanOrEqual(SAFE);
      // 2) Barre d'agents visible, fil raccourci jusqu'au compositeur, compositeur collé au clavier, pas de défilement.
      expect(g.switcher, "barre d'agents visible").not.toBeNull();
      expect(g.switcher.top).toBeGreaterThanOrEqual(g.toolbar.bottom - 1);
      expect(g.page.bottom).toBeLessThanOrEqual(height - KEYBOARD + 1);
      expect(Math.abs(g.bottom.bottom - (height - KEYBOARD)), "compositeur collé au clavier").toBeLessThanOrEqual(2);
      expect(g.messages.top, "pas de bande vide sous la barre d'agents").toBeLessThanOrEqual(g.switcher.bottom + 1);
      expect(g.messages.bottom, "fil jusqu'au compositeur").toBeGreaterThanOrEqual(g.bottom.top - 1);
      expect(g.scrollY).toBe(0);

      // 3) Rangée du compositeur déplié, en accès complet (cas du fondateur) : alignée, cibles 40 px (règle du design téléphone, f941345), modèle lisible.
      await page.locator(".terminal-page .agent-chat-compose textarea").fill("Ajoute un test");
      // Le clic referme le clavier (la mise en page bouge) : réessayer jusqu'à ce que le menu reste ouvert.
      await expect(async () => {
        if (!(await page.locator(".permission-menu").count())) await page.locator(".terminal-page .permission-chip").click();
        await expect(page.locator(".permission-menu .mode-full")).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 10_000 });
      await page.locator(".permission-menu .mode-full").click();
      await expect(page.locator(".terminal-page .permission-chip.mode-full")).toHaveCount(1);
      await openKeyboard(page);
      await expect(page.locator(".terminal-page .engine-chip")).toBeVisible();
      await shot("3-compositeur");
      const row = await page.evaluate(() => [...document.querySelectorAll(".terminal-page .agent-chat-actions > *")]
        .filter((el) => el.getClientRects().length && getComputedStyle(el).display !== "none")
        .map((el) => { const r = el.getBoundingClientRect(); return { cls: el.className, text: el.textContent.trim(), top: r.top, height: r.height, width: r.width, left: r.left, right: r.right }; }));
      for (const item of row) expect(item.height, item.cls).toBeGreaterThanOrEqual(40);
      const centers = row.map((item) => item.top + item.height / 2);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
      const engine = row.find((item) => /engine-chip/.test(item.cls));
      if (engine) expect(engine.text, "nom du modèle lisible").not.toMatch(/…/);
      const engineSpan = await page.locator(".terminal-page .agent-chat-actions .engine-chip > span").first();
      if (await engineSpan.count()) expect(await engineSpan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "modèle non tronqué").toBe(true);
      const permission = page.locator(".terminal-page .agent-chat-actions .permission-chip");
      if (await permission.count()) expect(await permission.evaluate((el) => getComputedStyle(el).backgroundColor), "sans fond carré").toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      expect(await auditUi(page, { scope: ".terminal-page .agent-chat-bottom" })).toEqual([]);
      // Puce PR du sous-titre : 14 px voulus (sinon elle rogne le nom) ; tout l'en-tête s'ouvre au toucher.
      expect(await auditUi(page, { scope: ".terminal-page .terminal-toolbar", ignore: [".ny-pr-chip"] })).toEqual([]);

      // 4) Pièce jointe image : puce compacte.
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      await page.locator(".terminal-page .agent-chat-attach input[type=file]").setInputFiles({ name: "capture-ecran-du-tableau-de-bord-des-paiements-du-mois-de-novembre-version-finale.png", mimeType: "image/png", buffer: png });
      const chip = page.locator(".terminal-page .agent-chat-attachments > .agent-chat-attachment").first();
      await expect(chip).toBeVisible();
      await page.waitForTimeout(300);
      await shot("4-piece-jointe");
      const chipBox = await chip.boundingBox();
      expect(chipBox.height, "puce de pièce jointe ≤ 56 px").toBeLessThanOrEqual(56);
      expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(width);
      await expect(chip.locator(".agent-chat-attachment-thumb")).toBeVisible();
      expect(await chip.locator(".agent-chat-attachment-name").evaluate((el) => el.scrollWidth > el.clientWidth), "nom tronqué").toBe(true);
      expect(await auditUi(page, { scope: ".terminal-page .agent-chat-attachments" })).toEqual([]);
      // Retirer garde le clavier ouvert : la mise en page ne bouge pas sous le doigt.
      await chip.getByRole("button", { name: /^Retirer / }).tap();
      await expect(chip).toHaveCount(0);
      await expect(page.locator("html.ny-keyboard-open")).toHaveCount(1);
    });
  }
}
