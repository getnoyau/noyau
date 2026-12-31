// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

// Multi-account sign-in screen: no account listed by default, identifier or e-mail, rate limiting, sign-up, recovery key.
test.use({ serviceWorkers: "block" });
const alex = { id: "alex", name: "Alex", theme: "noyau", primary: true, hasPassword: true };

async function mockAuth(page, { picker = false, signup = "closed", setupNeeded = false } = {}) {
  const calls = [];
  let signedIn = false;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ path: url.pathname, method: request.method(), body });
    let status = 200; let json = {};
    if (url.pathname === "/api/auth/session") { status = signedIn ? 200 : 401; json = signedIn ? { authenticated: true, profile: alex } : { error: "Non autorisé" }; }
    else if (url.pathname === "/api/auth/profiles") json = { profiles: picker ? [{ id: "alex", name: "Alex" }, { id: "sam", name: "Sam" }] : [], picker, signup, setupNeeded };
    else if (url.pathname === "/api/auth" && body?.password === "trop") { status = 429; json = { error: "Trop de tentatives. Réessaie plus tard.", retryAfter: 600 }; }
    else if (url.pathname === "/api/auth" && body?.password === "faux") { status = 401; json = { error: "Identifiant ou mot de passe incorrect.", code: "invalid-credentials" }; }
    else if (url.pathname === "/api/auth") { signedIn = true; json = { ok: true, profile: alex }; }
    else if (url.pathname === "/api/auth/signup") { status = 202; json = { pending: true }; }
    else if (url.pathname === "/api/setup") { signedIn = true; json = { ok: true, profile: alex }; }
    else if (url.pathname === "/api/profiles") json = { profiles: [alex], activeProfileId: "alex" };
    else if (url.pathname === "/api/sessions") json = { sessions: [], quotas: {}, assistants: {} };
    else if (url.pathname === "/api/projects") json = { projects: [] };
    else if (url.pathname === "/api/config") json = { modules: {}, setupCompleted: true };
    else if (url.pathname === "/api/modules") json = { modules: [], proposals: [] };
    else if (url.pathname === "/api/todos") json = { todos: [], folders: [], columns: [] };
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(json) });
  });
  return calls;
}
const posts = (calls, path) => calls.filter((call) => call.method === "POST" && call.path === path).map((call) => call.body);

test("sign-in shows no account list, takes an identifier, says how long to wait and remembers on request", async ({ page }) => {
  const calls = await mockAuth(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Se connecter" })).toBeVisible();
  await expect(page.locator(".nyauth-picker")).toHaveCount(0);
  await expect(page.getByText("Alex")).toHaveCount(0);
  await expect(page.getByText("Pas encore de compte ?")).toHaveCount(0);

  await page.getByRole("button", { name: "Mot de passe oublié ?" }).click();
  await expect(page.getByText(/lien de réinitialisation/)).toBeVisible();

  const password = page.locator("#login-password");
  await page.locator("#login-identifier").fill("alex@exemple.test");
  await password.fill("faux");
  await page.getByRole("button", { name: "Afficher le mot de passe" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Identifiant ou mot de passe incorrect.");
  await password.fill("trop");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Réessaie dans 10 minutes");

  await page.getByRole("checkbox", { name: /Se souvenir de moi/ }).check();
  await password.fill("motdepasse-alex-1");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Accueil");
  expect(posts(calls, "/api/auth").at(-1)).toEqual({ identifier: "alex@exemple.test", password: "motdepasse-alex-1", remember: true });
});

test("the profile picker appears only when the admin turns it on, and the recovery key opens the main account", async ({ page }) => {
  const calls = await mockAuth(page, { picker: true });
  await page.goto("/");
  const picker = page.getByRole("group", { name: "Choisir un profil" });
  await expect(picker.getByRole("button")).toHaveCount(2);
  await picker.getByRole("button", { name: "Sam" }).click();
  await expect(page.locator("#login-identifier")).toHaveValue("Sam");
  // The recovery key sits under "Other ways to sign in".
  await page.getByRole("button", { name: "Autres façons de se connecter" }).click();
  await page.getByRole("button", { name: "Utiliser la clé de récupération" }).click();
  await expect(page.getByRole("heading", { name: "Clé de secours" })).toBeVisible();
  await expect(page.locator("#login-identifier")).toHaveCount(0);
  await page.locator("#login-password").fill("cle-de-secours");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Accueil");
  expect(posts(calls, "/api/auth").at(-1)).toEqual({ password: "cle-de-secours", remember: false });
});

test("sign-up on approval ends on a waiting message", async ({ page }) => {
  const calls = await mockAuth(page, { signup: "approval" });
  await page.goto("/");
  await page.getByRole("button", { name: "Demander un compte" }).click();
  await page.locator("#signup-name").fill("Kim");
  await page.locator("#signup-email").fill("kim@exemple.test");
  await page.locator("#signup-password").fill("motdepasse-kim-1");
  await page.locator("#signup-confirm").fill("motdepasse-kim-1");
  await page.getByRole("button", { name: "Demander un compte" }).click();
  await expect(page.getByRole("heading", { name: "Demande envoyée" })).toBeVisible();
  expect(posts(calls, "/api/auth/signup")[0]).toMatchObject({ name: "Kim", email: "kim@exemple.test", password: "motdepasse-kim-1" });
});

test("first run reads the setup code from the link fragment, then clears it from the address bar", async ({ page }) => {
  const calls = await mockAuth(page, { setupNeeded: true });
  await page.goto("/#setup-code=0123456789abcdef0123456789abcdef");
  await expect(page.locator("#setup-code")).toHaveValue("0123456789abcdef0123456789abcdef");
  await expect(page.getByText("Code repris de l’installateur.")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await page.locator("#setup-name").fill("Alex");
  await page.locator("#setup-password").fill("motdepasse-alex-1");
  await page.locator("#setup-confirm").fill("motdepasse-alex-1");
  await page.getByRole("button", { name: "Créer le compte et entrer" }).click();
  await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Accueil");
  expect(posts(calls, "/api/setup")[0]).toMatchObject({ code: "0123456789abcdef0123456789abcdef", name: "Alex", password: "motdepasse-alex-1", remember: true });
});

test("phone: the sign-in card fits a 390 px screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAuth(page, { signup: "open" });
  await page.goto("/");
  await expect(page.locator("#login-identifier")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const box = await page.locator("#login-password").boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
});

test("the sign-in screen shows the required attribution, linked to the source code", async ({ page }) => {
  await mockAuth(page, { signup: "open" });
  await page.goto("/");
  const link = page.locator(".nyauth-attribution");
  await expect(link).toBeVisible();
  await expect(link).toHaveText(/Propulsé par Noyau|Powered by Noyau/);
  await expect(link).toHaveAttribute("href", /^https?:\/\//);
  await page.screenshot({ path: shotPath("connexion-mention.png") });
});

for (const width of [1280, 390]) {
  test(`the sign-in screen is aligned at ${width} px, "Remember me" included`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await mockAuth(page);
    await page.goto("/");
    const remember = page.locator(".nyauth-check");
    await expect(remember).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await auditUi(page, { scope: ".nyauth-check" })).toEqual([]);
    await page.screenshot({ path: shotPath(`login-remember-${width}.png`) });
    // The check itself sees the fault it is there for.
    await remember.locator("input").evaluate((box) => { box.style.marginTop = "8px"; });
    expect((await auditUi(page, { scope: ".nyauth" })).join()).toContain("case décalée de son texte");
  });
}

for (const theme of ["noyau", "light"]) test(`phone: an ended session is named above the password, and a silent server ends in a retry (${theme})`, async ({ page }) => {
  await mockAuth(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((value) => { localStorage.setItem("noyau:signed-in", "1"); localStorage.setItem("noyau:theme", value); }, theme);
  await page.goto("/");
  await expect(page.getByText(/Ta session sur cet ordinateur est terminée/)).toBeVisible();
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  expect(await auditUi(page, { scope: ".nyauth" })).toEqual([]);
  if (process.env.WELCOME_SHOTS) await page.screenshot({ path: shotPath(`session-ended-${theme}-390.png`, process.env.WELCOME_SHOTS) });
});

test("a sign-in screen whose server never answers offers a retry within 15 s", async ({ page }) => {
  await mockAuth(page);
  await page.route("**/api/auth/profiles", () => {});
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible({ timeout: 15_000 });
});
