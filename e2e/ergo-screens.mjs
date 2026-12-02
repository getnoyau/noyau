// SPDX-License-Identifier: AGPL-3.0-only
// Écrans du téléphone pour la passe d'ergonomie (démo) : partagés par ergo-capture.mjs et ergo-passe.spec.mjs.
// Exceptions documentées : texte pour lecteur d'écran, interrupteurs (zone sensible élargie par ::before),
// en-tête du fil et bande d'agents (traités par Parité·mobile).
export const IGNORE = [".ny-guide-sr", ".ny-switch", ".sr-only", ".terminal-toolbar", ".terminal-agent-switcher"];
const dock = async (page, label) => page.locator(".workspace-dock").getByRole("button", { name: new RegExp(`^${label}`) }).click();

// needsData : écran qui suppose un projet ou un fil, absent de la démo vide.
export const SCREENS = [
  { name: "accueil", url: "" },
  { name: "accueil-bas", url: "", run: (page) => page.evaluate(() => { for (const el of document.querySelectorAll("*")) if (el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight; window.scrollTo(0, 1e6); }) },
  { name: "fils", url: "", run: (page) => dock(page, "Agents") },
  { name: "fils-projets", url: "", run: (page) => dock(page, "Projets|Projects").then(() => page.waitForTimeout(200)) },
  { name: "plus", url: "", run: (page) => dock(page, "Plus|More") },
  { name: "fil", url: "&session=demo-atlas-checkout" },
  { name: "fil-attente", url: "&session=demo-atlas-tests" },
  { name: "fil-menu", needsData: true, url: "&session=demo-atlas-checkout", run: (page) => page.locator('[data-tour="thread-more"]:visible').first().click() },
  { name: "projets", url: "&view=projects" },
  { name: "projet", needsData: true, url: "&view=projects", run: (page) => page.locator(".content").getByText(/^Atlas/).first().click() },
  { name: "notes", url: "&view=notes" },
  { name: "taches", url: "&view=todos" },
  { name: "fichiers", needsData: true, url: "&session=demo-atlas-checkout", run: (page) => page.locator('[data-tour="files"]:visible').first().click() },
  { name: "reglages", url: "&view=settings" },
  ...["general", "aide", "apparence", "notifications", "moteurs", "agents", "fils", "workers", "automations", "skills", "api", "passerelle", "runners", "appareil", "compte", "machine"].map((id) => ({ name: `reglages-${id}`, url: `&view=settings&section=${id}` })),
  { name: "admin", url: "&view=admin" },
  ...["comptes", "moteurs", "ollama", "passerelle", "modules", "exterieur", "securite", "journal", "stockage"].map((id) => ({ name: `admin-${id}`, url: `&view=admin&section=${id}` })),
  { name: "guide", url: "&view=setup" },
  { name: "guide-moteurs", url: "&view=setup", run: (page) => page.locator(".setup-progress button").nth(1).click() },
  { name: "guide-projet", url: "&view=setup", run: (page) => page.locator(".setup-progress button").nth(2).click() },
  { name: "guide-fin", url: "&view=setup", run: (page) => page.locator(".setup-progress button").nth(6).click() },
  { name: "nouvel-agent", url: "", run: async (page) => {
    await page.locator('[data-tour="new-agent"]:visible').first().click();
    // On the phone the button opens the grouped New menu first.
    const item = page.locator('[data-new="agent"]:visible').first();
    if (await item.isVisible().catch(() => false)) await item.click();
  } },
  { name: "connexion", url: null, login: true },
];

export async function mockLogin(page) {
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/session") return route.fulfill({ status: 401, contentType: "application/json", body: "{\"error\":\"Non autorisé\"}" });
    if (pathname === "/api/auth/profiles") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ profiles: [], picker: false, signup: "closed", setupNeeded: false }) });
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
}

// Contexte téléphone : thème, langue et jeu de données de démo fixés avant le chargement.
export async function phoneContext(browser, { engine, width, theme, lang, data }) {
  const context = await browser.newContext({ viewport: { width, height: width === 430 ? 932 : 844 }, isMobile: engine === "chromium", hasTouch: true, deviceScaleFactor: 2, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  await context.addInitScript(({ theme, lang, data }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
    localStorage.setItem("noyau:demo", data);
    // Écran de connexion : sans ?demo, pas de démo mémorisée.
    if (location.search === "") localStorage.removeItem("noyau:demo");
    localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
  }, { theme, lang, data });
  return context;
}

// Ouvre un écran ; renvoie les erreurs de page ou de parcours.
export async function openScreen(page, base, screen, data) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(`exception : ${error.message.slice(0, 140)}`));
  try {
    if (screen.login) { await mockLogin(page); await page.goto(`${base}/`); }
    else await page.goto(`${base}/?demo=${data}${screen.url}`);
    await page.waitForTimeout(900);
    if (screen.run) { await screen.run(page); await page.waitForTimeout(500); }
  } catch (error) { errors.push(`parcours : ${error.message.split("\n")[0].slice(0, 160)}`); }
  return errors;
}
