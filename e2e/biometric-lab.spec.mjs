// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const lab = (query) => `/e2e/biometric-lab.html?${new URLSearchParams(query)}`;
// After a failed attempt the same button reads "Réessayer avec Face ID".
const SENSOR_BUTTON = /^(Déverrouiller|Réessayer) avec Face ID$/;
// The password is typed on the lock screen itself (no detour through the sign-in page).
async function signInWithPassword(page) {
  await page.getByRole("button", { name: "Utiliser mon mot de passe" }).click();
  await page.getByLabel("Mot de passe", { exact: true }).fill("secret-de-test");
  await page.locator(".biometric-password").getByRole("button", { name: "Utiliser mon mot de passe" }).click();
}
const CASES = [
  ["CANCELLED", "quiet", /Déverrouillage annulé/],
  ["FAILED", "warning", /Non reconnu/],
  ["LOCKOUT", "warning", /Trop d’essais/],
  ["LOCKOUT_PERMANENT", "warning", /Biométrie bloquée/],
  ["NOT_ENROLLED", "warning", /Aucune biométrie enregistrée/],
  ["NO_PASSCODE", "warning", /Code du téléphone requis/],
  ["UNAVAILABLE", "warning", /Capteur indisponible/],
  ["OFFLINE", "warning", /Serveur injoignable/],
  ["HTTP500", "warning", /Erreur du serveur/],
  ["RAW", "warning", /Le déverrouillage n’a pas abouti/],
  ["INVALIDATED", "error", /Biométrie modifiée/],
  ["VAULT", "warning", /Coffre illisible/],
  ["EXPIRED", "error", /Accès expiré/],
  ["HTTP401", "error", /Accès révoqué/],
];

for (const [code, tone, text] of CASES) test(`unlock: ${code} gives a clear sentence and the next action`, async ({ page }) => {
  await page.goto(lab({ error: code }));
  const card = page.locator(".biometric-unlock");
  await expect(card.getByText(text)).toBeVisible();
  await expect(card).not.toContainText(/native |NSOSStatus|Failed to fetch|Internal|raw|vous|votre/i);
  if (tone === "quiet") { await expect(page.getByRole("alert")).toHaveCount(0); await expect(card.locator(".biometric-hint")).toBeVisible(); }
  else await expect(page.getByRole("alert")).toHaveAttribute("data-tone", tone);
  if (tone === "error") {
    await expect(page.getByRole("button", { name: SENSOR_BUTTON })).toHaveCount(0);
    await signInWithPassword(page);
    await expect.poll(() => page.evaluate(() => window.calls)).toContain("passwordLogin");
  } else {
    await expect(page.getByRole("button", { name: SENSOR_BUTTON })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Utiliser mon mot de passe" })).toBeVisible();
  }
});

test("unlock: new attempt succeeds, password without disabling, disabling confirmed", async ({ page }) => {
  await page.goto(lab({ error: "FAILED" }));
  // The lab mounts (and makes its first, failing attempt) once i18n.js has loaded its table, possibly after the load event.
  await expect(page.getByRole("button", { name: SENSOR_BUTTON })).toBeEnabled();
  await page.evaluate(() => { window.nextError = ""; });
  await page.getByRole("button", { name: SENSOR_BUTTON }).click();
  await expect(page.getByText("Contenu déverrouillé")).toBeVisible();

  await page.goto(lab({ error: "CANCELLED" }));
  await signInWithPassword(page);
  await expect(page.getByText("Contenu déverrouillé")).toBeVisible();
  expect(await page.evaluate(() => window.calls)).toEqual(["unlock", "passwordLogin"]);

  await page.goto(lab({ error: "CANCELLED" }));
  await page.getByRole("button", { name: "Désactiver sur ce téléphone" }).click();
  await expect(page.getByText("Désactiver le déverrouillage sur ce téléphone ?")).toBeVisible();
  await page.getByRole("button", { name: "Annuler" }).click();
  expect(await page.evaluate(() => window.calls)).toEqual(["unlock"]);
  await page.getByRole("button", { name: "Désactiver sur ce téléphone" }).click();
  await page.getByRole("button", { name: "Désactiver", exact: true }).click();
  await expect(page.getByText("Contenu déverrouillé")).toBeVisible();
  expect(await page.evaluate(() => window.calls)).toEqual(["unlock", "passwordFallback"]);
});

test("the label follows the real sensor", async ({ page }) => {
  for (const [kind, sensor] of [["touchid", "Touch ID"], ["fingerprint", "ton empreinte"], ["face", "ton visage"], ["biometric", "la biométrie"]]) {
    await page.goto(lab({ error: "CANCELLED", kind }));
    await expect(page.getByRole("button", { name: new RegExp(`^(Déverrouiller|Réessayer) avec ${sensor}$`) })).toBeVisible();
  }
});

test("setting: switch, password asked, clear error, disabling confirmed", async ({ page }) => {
  await page.goto(lab({ view: "settings", error: "HTTP401_ENROLL" }));
  const toggle = page.getByRole("switch", { name: "Déverrouiller avec Face ID" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await page.getByLabel("Mot de passe de ce compte").fill("secret-de-test");
  await page.getByRole("button", { name: "Confirmer et activer" }).click();
  await expect(page.getByRole("alert")).toContainText("Mot de passe incorrect");
  await expect(page.getByLabel("Mot de passe de ce compte")).toHaveValue("");

  await page.goto(lab({ view: "settings", settings: "enabled" }));
  await expect(page.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Ce téléphone", { exact: true })).toBeVisible();
  await page.getByRole("switch").click();
  await page.getByRole("button", { name: "Désactiver", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.calls)).toEqual(["disable", "signOut", "reload"]);

  await page.goto(lab({ view: "settings", settings: "missing" }));
  await expect(page.getByRole("switch")).toBeDisabled();
  await expect(page.getByText(/Ajoute un visage ou une empreinte/)).toBeVisible();
});

for (const theme of ["dark", "light"]) for (const width of [1280, 390]) test(`ui-audit ${theme} ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: width > 400 ? 820 : 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const shots = [["lock", { error: "CANCELLED" }], ["lock-error", { error: "INVALIDATED" }], ["lock-warning", { error: "LOCKOUT" }], ["settings", { view: "settings", settings: "enabled" }]];
  for (const [name, query] of shots) {
    await page.goto(lab({ ...query, theme }));
    await expect(page.locator(name === "settings" ? ".biometric-device" : ".biometric-unlock .biometric-actions button").first()).toBeVisible();
    expect(await auditUi(page, { scope: name === "settings" ? ".settings-list" : ".biometric-unlock", touchMin: width > 400 ? 32 : 40 }), `${name} ${theme} ${width}`).toEqual([]);
    if (process.env.BIOMETRIC_SHOTS) await page.screenshot({ path: `${process.env.BIOMETRIC_SHOTS}/apres-${name}-${theme}-${width}.png`, fullPage: true });
  }
  if (width === 390) {
    await page.goto(lab({ error: "CANCELLED", theme }));
    // The lock glow is wider than a phone: the overlay must never scroll sideways.
    expect(await page.evaluate(() => [document.scrollingElement, ...document.querySelectorAll(".biometric-overlay, .nyauth-stage")].filter((el) => el.scrollWidth > el.clientWidth || getComputedStyle(el).overflowX === "auto").length)).toBe(0);
    await page.getByRole("button", { name: "Désactiver sur ce téléphone" }).click();
    expect(await auditUi(page, { scope: ".biometric-unlock", touchMin: 40 })).toEqual([]);
    if (process.env.BIOMETRIC_SHOTS) await page.screenshot({ path: `${process.env.BIOMETRIC_SHOTS}/apres-confirmation-${theme}-${width}.png`, fullPage: true });
  }
});
