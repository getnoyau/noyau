// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

const PHONES = [[390, 844], [375, 667]];
const SPKI = "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=";
const noScroll = (page) => page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth]);
async function settled(page, name) {
  expect(await noScroll(page)).toEqual([0, 0]);
  await page.waitForFunction(() => !document.getAnimations().some((animation) => animation.playState === "running" && animation.effect.getTiming().iterations === 1));
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  if (process.env.WELCOME_SHOTS) await page.screenshot({ path: shotPath(`${name}.png`, process.env.WELCOME_SHOTS) });
}

for (const [width, height] of [...PHONES, [1280, 800]]) for (const theme of ["noyau", "light"]) test(`first screen, code and address fit without scrolling (${width}x${height}, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1");
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  const found = page.getByRole("button", { name: /Bureau/ });
  await expect(found).toBeVisible();
  expect((await found.boundingBox()).y).toBeLessThan((await page.getByRole("button", { name: "Scanner", exact: true }).boundingBox()).y);
  await settled(page, `choose-${theme}-${width}`);
  await found.click();
  const code = page.locator(".native-pair__code");
  await expect(code).toHaveText(/^\d{3} \d{3}$/);
  const serverCode = await page.evaluate(() => window.serverCode);
  await expect(code).toHaveText(`${serverCode.slice(0, 3)} ${serverCode.slice(3)}`);
  await expect(page.getByRole("heading", { name: "Autorise ce téléphone sur ton Noyau" })).toBeVisible();
  await settled(page, `code-${theme}-${width}`);
  await page.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: "Retour" }).click();
  await page.getByRole("button", { name: "Autre adresse" }).click();
  await settled(page, `address-${theme}-${width}`);
});

test("allowed on the computer: the key is pinned, the token kept and Noyau opens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1");
  await page.getByRole("button", { name: /Bureau/ }).click();
  await expect(page.locator(".native-pair__code")).toBeVisible();
  await page.evaluate(() => window.approve());
  await expect(page.getByRole("heading", { name: "Connexion demandée" })).toBeVisible();
  expect(await page.evaluate(() => [window.pinned, window.token])).toEqual([["https://192.168.1.8:4243", SPKI], "device-token"]);
});

for (const [width, height] of PHONES) test(`a typed address without https:// that this phone does not know offers to compare a code (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await page.goto("/e2e/native-welcome.html?store=1&wifi=none&cert=unknown");
  await page.getByRole("button", { name: "Autre adresse" }).click();
  await page.getByLabel("Ou saisissez l'adresse de votre serveur").fill("10.8.0.4:4242");
  await page.getByRole("button", { name: "Connecter", exact: true }).click();
  await expect(page.getByRole("heading", { name: "10.8.0.4 n'est pas encore vérifié" })).toBeVisible();
  // The screen is about this computer: it is not offered a second time under the button.
  await expect(page.locator(".native-computers__row")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Se connecter à Noyau/ })).toHaveCount(0);
  await settled(page, `unverified-${width}`);
  await page.getByRole("button", { name: "Comparer un code" }).click();
  await expect(page.locator(".native-pair__code")).toBeVisible();
});

for (const [width, height] of PHONES) test(`an unreachable computer is named, with the others one tap away (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await page.goto("/e2e/native-welcome.html?wifi=1&offline=1");
  await expect(page.getByRole("heading", { name: "home.example est injoignable" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Atelier/ })).toBeVisible();
  await settled(page, `unreachable-${width}`);
  await page.getByRole("button", { name: "Hors ligne", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mode hors ligne" })).toBeVisible();
});

test("a reachable computer opens in one tap, and the address screen refuses a plain HTTP address", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html");
  await expect(page.getByRole("heading", { name: "home.example" })).toBeVisible();
  await page.getByRole("button", { name: "Autre adresse" }).click();
  await page.getByLabel("Ou saisissez l'adresse de votre serveur").fill("http://unsafe.example");
  await page.getByRole("button", { name: "Connecter", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("HTTPS");
  await page.getByText("Connexion sécurisée impossible ?").click();
  await expect(page.getByRole("button", { name: "Partager le certificat Noyau" })).toBeVisible();
  await page.getByRole("button", { name: "Retour" }).click();
  await page.getByRole("button", { name: /Se connecter à Noyau/ }).click();
  await expect(page.getByRole("heading", { name: "Connexion demandée" })).toBeVisible();
});

for (const [width, height] of PHONES) test(`many computers scroll inside the list, and Edit removes a saved one (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1&saved=5");
  await expect(page.locator(".native-computers__row")).toHaveCount(7);
  await settled(page, `many-${width}`);
  await page.getByRole("button", { name: "Modifier" }).click();
  await page.getByRole("button", { name: "Oublier Computer 1" }).click();
  await expect(page.locator(".native-computers__row")).toHaveCount(6);
  await settled(page, `editing-${width}`);
});

for (const name of ["Public", "Connect", "Tailscale"]) test(`a saved ${name} computer without a pin is used as it is, without the code`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=none&public=1");
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Se connecter à Noyau/ })).toBeVisible();
  expect(await page.evaluate(() => window.pairingCalls)).toEqual([]);
});

test("cancelling once the code is shown says how to ask again", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1");
  await page.getByRole("button", { name: /Bureau/ }).click();
  await expect(page.locator(".native-pair__code mark")).toHaveText(/^\d{3}$/);
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByRole("alert")).toContainText("ouvre Connecter un téléphone");
  await settled(page, "cancelled-375");
  expect(await page.evaluate(() => window.pairingCalls.at(-1))).toBe("/api/pairing/cancel");
});

test("a server from before the popup: the phone waits for its connection window", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1&closed=1");
  await page.getByRole("button", { name: /Bureau/ }).click();
  await expect(page.getByRole("heading", { name: "Ouvrez la connexion sur l'ordinateur" })).toBeVisible();
  await settled(page, "waiting-375");
  await page.evaluate(() => window.openWindow());
  await expect(page.locator(".native-pair__code")).toHaveText(/^\d{3} \d{3}$/, { timeout: 6000 });
});

test("store app without Noyau yet: scan, discover and demo", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => { throw new DOMException("denied", "NotAllowedError"); } } }); });
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1");
  await page.getByRole("button", { name: "Scanner", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Scanner le QR code" })).toContainText("Accès à la caméra refusé");
  await page.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: "Pas encore Noyau ?" }).click();
  await expect(page.getByRole("heading", { name: "Vos agents IA, dans votre poche" })).toBeVisible();
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  await page.getByRole("button", { name: "M'envoyer le lien d'installation" }).click(); await expect(page).toHaveTitle(/^share https:\/\/getnoyau\.com\//);
  await page.getByRole("button", { name: "J'ai déjà Noyau" }).click();
  await page.getByRole("button", { name: /Essayer la démo/ }).click(); await expect(page).toHaveTitle("demo");
});

test("away from home, Noyau Connect stays one small link away", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await page.goto("/e2e/native-welcome.html?offline=1&home=1");
  await page.getByRole("button", { name: "Noyau Connect" }).click();
  await expect(page.getByRole("heading", { name: "Trouver mon instance" })).toBeVisible();
});

for (const theme of ["noyau", "light"]) test(`a silent port: the other port of the same computer is used with its session (${theme})`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/e2e/native-welcome.html?store=1&ports=1&theme=${theme}`);
  await expect(page.getByRole("status").filter({ hasText: "Le port 4243 ne répond pas" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ouvrir Noyau" })).toBeVisible();
  await expect(page.locator(".native-welcome__head")).toContainText("192.168.1.8:4242");
  expect(await page.evaluate(() => localStorage.getItem("noyau:token"))).toBe("kept");
  await expect(page.locator(".native-computers__row")).toHaveCount(0);
  await settled(page, `other-port-${theme}-390`);
});

test("another key on the other port: no switch and no token", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&ports=1&other=1");
  await expect(page.getByRole("heading", { name: "192.168.1.8 est injoignable" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("noyau:token"))).toBeNull();
});

for (const theme of ["noyau", "light"]) test(`a computer that never answers is said unreachable within 15 s (${theme})`, async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/e2e/native-welcome.html?store=1&hang=1&server=https://192.168.1.8:4243&theme=${theme}`);
  await expect(page.getByRole("heading", { name: "Connexion à 192.168.1.8" })).toBeVisible();
  await page.clock.fastForward(15_000);
  await expect(page.getByRole("heading", { name: "192.168.1.8 est injoignable" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeEnabled();
  await page.clock.resume();
  await settled(page, `never-answers-${theme}-390`);
});
