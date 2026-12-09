// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test("iPhone welcome is centered inside safe margins and proposes both modes", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await page.goto("/e2e/native-welcome.html");
  const title = page.getByRole("heading", { name: "Noyau" }); await expect(title).toBeVisible();
  const box = await title.boundingBox(); expect(box.y).toBeGreaterThan(32); expect(Math.abs(box.x + box.width / 2 - 196.5)).toBeLessThan(2);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 393);
  await expect(page.getByText("Noyau est accessible")).toBeVisible(); await expect(page.getByText(/Wi-Fi connecté · état VPN non vérifiable/)).toBeVisible();
  await expect(page.getByLabel("Adresse HTTPS du serveur privé")).toBeHidden();
  await expect(page.getByRole("button", { name: /Continuer hors ligne/ })).toBeVisible();
  await page.getByRole("button", { name: /Se connecter à Noyau/ }).click(); await expect(page.getByRole("heading", { name: "Connexion demandée" })).toBeVisible();
});
test("offline mode stays usable immediately, without pretending VPN or TLS is connected", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await page.goto("/e2e/native-welcome.html?offline=1");
  await expect(page.getByText("Noyau est hors ligne")).toBeVisible(); await expect(page.getByRole("button", { name: /Se connecter à Noyau/ })).toBeDisabled();
  await page.getByText("Connexion sécurisée impossible ?").click(); await expect(page.getByRole("button", { name: "Partager le certificat Noyau" })).toBeVisible();
  await page.getByRole("button", { name: "Options de connexion" }).click(); await page.getByLabel("Adresse HTTPS du serveur privé").fill("http://unsafe.example"); await page.getByRole("button", { name: "Utiliser cette adresse" }).click(); await expect(page.getByRole("alert")).toContainText("HTTPS");
  await page.getByRole("button", { name: /Continuer hors ligne/ }).click(); await expect(page.getByRole("heading", { name: "Mode hors ligne" })).toBeVisible();
});
test("store app: first screen connects by QR or address, or opens the demo without a server", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => { throw new DOMException("denied", "NotAllowedError"); } } }); });
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1");
  await expect(page.getByRole("heading", { name: "Connecter votre serveur Noyau" })).toBeVisible();
  const scan = page.getByRole("button", { name: "Scanner le QR code" }); const demo = page.getByRole("button", { name: /Essayer la démo/ });
  for (const control of [scan, demo]) { const box = await control.boundingBox(); expect(box.height).toBeGreaterThanOrEqual(44); expect(box.y + box.height).toBeLessThan(844); }
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  await scan.click();
  expect(await auditUi(page, { scope: ".native-scan__panel" })).toEqual([]); await expect(page.getByRole("dialog", { name: "Scanner le QR code" })).toContainText("Accès à la caméra refusé");
  await page.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: /Pas encore Noyau sur votre ordinateur/ }).click();
  await expect(page.getByRole("heading", { name: "Vos agents IA, dans votre poche" })).toBeVisible();
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  await page.getByRole("button", { name: "M'envoyer le lien d'installation" }).click(); await expect(page).toHaveTitle(/^share https:\/\/getnoyau\.com\/.*(telecharger|download)\/$/);
  await page.getByRole("button", { name: "Voir le site" }).click(); await expect(page).toHaveTitle(/^https:\/\/getnoyau\.com\/.*(telecharger|download)\/$/);
  await page.getByRole("button", { name: "J'ai déjà Noyau" }).click();
  // The address is a secondary way: folded under "Other ways to connect".
  await page.locator(".native-welcome__more > summary").click();
  const connect = page.getByRole("button", { name: "Connecter", exact: true }); await expect(connect).toBeDisabled();
  await page.getByLabel("Ou saisissez l'adresse de votre serveur").fill("http://unsafe.example"); await connect.click(); await expect(page.getByRole("alert")).toContainText("HTTPS");
  await page.getByLabel("Ou saisissez l'adresse de votre serveur").fill("https://home.example:4242"); await connect.click();
  await expect(page.getByText("home.example:4242")).toBeVisible(); await expect(page.getByText("Noyau est accessible")).toBeVisible();
  await page.getByRole("button", { name: "Options de connexion" }).click();
  await expect(page.getByRole("checkbox", { name: /WireGuard/i })).toHaveCount(0);
  await expect(page.locator(".native-welcome__card")).not.toContainText(/VPN|WireGuard/i);
  expect(await auditUi(page, { scope: ".native-welcome__advanced" })).toEqual([]);
  await page.goto("/e2e/native-welcome.html?store=1"); await demo.click(); await expect(page).toHaveTitle("demo");
});
for (const theme of ["dark", "light"]) test(`store first screen audit, ${theme}, iPad and phone`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  for (const [width, height] of [[1032, 1376], [390, 844]]) {
    await page.setViewportSize({ width, height }); await page.goto(`/e2e/native-welcome.html?store=1`);
    await page.evaluate((value) => { document.documentElement.dataset.theme = value === "light" ? "light" : "noyau"; }, theme);
    await expect(page.locator(".native-welcome__connect")).toBeVisible();
    expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
    const card = await page.locator(".native-welcome__card").boundingBox(); expect(card.x).toBeGreaterThanOrEqual(16); expect(card.x + card.width).toBeLessThanOrEqual(width - 16);
    for (const box of await page.locator(".native-welcome__card button:visible, .native-welcome__card input:visible").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().right))) expect(box).toBeLessThanOrEqual(card.x + card.width - 12);
    if (process.env.WELCOME_SHOTS) await page.screenshot({ path: shotPath(`welcome-${theme}-${width}.png`, process.env.WELCOME_SHOTS) });
  }
});
for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`Wi-Fi first: computers found on the Wi-Fi, same code on both sides, then Noyau opens (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1");
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  const found = page.getByRole("button", { name: /Noyau trouvé sur Atelier/ });
  await expect(found).toBeVisible(); await expect(page.getByRole("button", { name: /Noyau trouvé sur Bureau/ })).toBeVisible();
  const scan = await page.getByRole("button", { name: "Scanner le QR code" }).boundingBox();
  expect((await found.boundingBox()).y).toBeLessThan(scan.y);
  expect((await found.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  await page.getByRole("button", { name: /Noyau trouvé sur Bureau/ }).click();
  await expect(page.getByRole("heading", { name: "Connexion à Bureau" })).toBeVisible();
  await expect(page.getByText("Vérifiez que le code est identique sur l'ordinateur")).toBeVisible();
  const code = page.locator(".native-pair__code");
  await expect(code).toHaveText(/^\d{3} \d{3}$/);
  const serverCode = await page.evaluate(() => window.serverCode);
  await expect(code).toHaveText(`${serverCode.slice(0, 3)} ${serverCode.slice(3)}`);
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  if (process.env.WELCOME_SHOTS) await page.screenshot({ path: shotPath(`wifi-pair-${theme}-${width}.png`, process.env.WELCOME_SHOTS) });
  await page.evaluate(() => window.approve());
  await expect(page.getByRole("heading", { name: "Connexion demandée" })).toBeVisible();
  expect(await page.evaluate(() => [window.pinned, window.token])).toEqual([["https://192.168.1.8:4243", "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c="], "device-token"]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("noyau:home-offer")).localAt > 0)).toBe(true);
});
for (const [width, theme] of [[390, "noyau"], [390, "light"], [1280, "noyau"]]) test(`Wi-Fi: Connect before the computer opened pairing, the phone waits and shows the code on its own (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1&closed=1");
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  await page.getByRole("button", { name: /Noyau trouvé sur Bureau/ }).click();
  await expect(page.getByText("Ouvrez la connexion sur l'ordinateur")).toBeVisible();
  await expect(page.getByText("En attente de l'ordinateur…")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  if (process.env.WELCOME_SHOTS) await page.screenshot({ path: shotPath(`wifi-wait-${theme}-${width}.png`, process.env.WELCOME_SHOTS) });
  // The phone checks the cheap ready endpoint while waiting, not the rate-limited start.
  await expect.poll(() => page.evaluate(() => window.pairingCalls.filter((path) => path === "/api/pairing/ready").length)).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => window.pairingCalls.filter((path) => path === "/api/pairing/start").length)).toBe(1);
  // The computer opens the window: no tap on the phone, the code appears.
  await page.evaluate(() => window.openWindow());
  const code = page.locator(".native-pair__code");
  await expect(code).toHaveText(/^\d{3} \d{3}$/, { timeout: 6000 });
  const serverCode = await page.evaluate(() => window.serverCode);
  await expect(code).toHaveText(`${serverCode.slice(0, 3)} ${serverCode.slice(3)}`);
  expect(await page.evaluate(() => window.pairingCalls.filter((path) => path === "/api/pairing/start").length)).toBe(2);
  await page.evaluate(() => window.approve());
  await expect(page.getByRole("heading", { name: "Connexion demandée" })).toBeVisible();
});
test("Wi-Fi first: nothing found keeps QR and address, with a retry", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=none");
  await expect(page.getByText("Aucun Noyau trouvé sur ce Wi-Fi.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Chercher à nouveau" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Scanner le QR code" })).toBeVisible();
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
});

for (const [width, theme] of [[390, "noyau"], [390, "light"], [1280, "noyau"]]) test(`known server, options open: the Wi-Fi computer comes first, with room around each block (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 }); await page.goto("/e2e/native-welcome.html?wifi=1");
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  await page.getByRole("button", { name: "Options de connexion" }).click();
  const wifi = page.locator(".native-wifi"); await expect(wifi.getByRole("button", { name: /Noyau trouvé sur/ })).toHaveCount(2);
  const links = await page.locator(".native-welcome__links").boundingBox(); const title = await wifi.locator("h3").boundingBox();
  const form = await page.locator(".native-welcome__advanced").boundingBox(); const wifiBox = await wifi.boundingBox();
  expect(title.y - (links.y + links.height)).toBeGreaterThanOrEqual(16);
  expect(form.y - (wifiBox.y + wifiBox.height)).toBeGreaterThanOrEqual(16);
  // The connect button fades from disabled to the accent once the Wi-Fi check answers: audit its final colors.
  await page.waitForFunction(() => !document.querySelector(".native-welcome__online")?.getAnimations().length);
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  if (process.env.WELCOME_SHOTS) await page.screenshot({ path: shotPath(`options-${theme}-${width}.png`, process.env.WELCOME_SHOTS), fullPage: true });
});

test("away from home, the offline screen offers Noyau Connect", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await page.goto("/e2e/native-welcome.html?offline=1&home=1");
  const offer = page.getByRole("button", { name: /Hors de chez vous \? Essayez Noyau Connect/ });
  await expect(offer).toBeVisible();
  await page.screenshot({ path: shotPath("native-welcome-home-offer.png") });
  await offer.click();
  await expect(page.getByRole("heading", { name: "Trouver mon instance" })).toBeVisible();
  await page.goto("/e2e/native-welcome.html?offline=1");
  await expect(page.getByText("Noyau est hors ligne")).toBeVisible();
  await expect(page.getByRole("button", { name: /Essayez Noyau Connect/ })).toHaveCount(0);
});
