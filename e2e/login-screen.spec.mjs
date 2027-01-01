// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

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
  await expect(page.locator(".nycl-view[aria-current]")).toHaveAccessibleName(/^Accueil/);
  expect(posts(calls, "/api/auth").at(-1)).toEqual({ identifier: "alex@exemple.test", password: "motdepasse-alex-1", remember: true });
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
  await expect(page.locator(".nycl-view[aria-current]")).toHaveAccessibleName(/^Accueil/);
  expect(posts(calls, "/api/setup")[0]).toMatchObject({ code: "0123456789abcdef0123456789abcdef", name: "Alex", password: "motdepasse-alex-1", remember: true });
});
