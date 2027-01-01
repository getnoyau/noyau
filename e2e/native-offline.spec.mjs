// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect as baseExpect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";
// Full app served by Vite: under heavy load, first render and transitions exceed the default 5 s.
const expect = baseExpect.configure({ timeout: 20_000 });
test.slow();

test.use({ serviceWorkers: "block" });

// The native app runs on a localhost origin (capacitor://localhost, https://localhost); any other
// http(s) origin is taken for the server itself since remote updates (nativeServer).
const openApp = (page) => page.goto(test.info().project.use.baseURL.replace("127.0.0.1", "localhost") + "/");

async function mockNative(page, { cached = false, connected = false, biometric = false, slowSession = false, platform = "ios", measured = "" } = {}) {
  await page.addInitScript(({ cached, connected, biometric, slowSession, platform, measured }) => {
    window.CapacitorCustomPlatform = { name: platform };
    const headers = {
      BiometricVault: ["status", "enroll", "unlock", "clear"], CapacitorHttp: ["request"], Network: ["addListener", "removeListener", "getStatus"], App: ["addListener", "removeListener"],
      LocalNotifications: ["addListener", "removeListener", "checkPermissions", "getPending", "cancel", "schedule"],
      PushNotifications: ["addListener", "removeListener"], NoyauPairing: ["probe"], Preferences: ["get", "set", "remove"], CapacitorCookies: ["deleteCookie"],
    };
    window.Capacitor = {
      PluginHeaders: Object.entries(headers).map(([name, methods]) => ({ name, methods: methods.map((method) => ({ name: method, rtype: method === "addListener" || method === "removeListener" ? "callback" : "promise" })) })),
      nativeCallback: () => "fixture-listener",
      nativePromise: async (plugin, method, options) => {
        if (plugin === "BiometricVault" && method === "status") return { available: biometric, label: "Face ID" };
        if (plugin === "BiometricVault" && method === "enroll") { window.__vaultEnrollment = options.scope; return {}; }
        if (plugin === "NoyauPairing" && method === "probe") { if (!measured) throw Error("offline"); return { spki: measured }; }
        if (plugin === "Network" && method === "getStatus") return { connected, connectionType: connected ? "wifi" : "none" };
        // Every first-party request, POST included, goes through CapacitorHttp on the phone.
        if (plugin === "CapacitorHttp" && method === "request" && biometric) {
          const path = new URL(options.url).pathname;
          const json = { "/api/auth": { profile: { id: "owner" } }, "/api/auth/biometric/devices": { id: "device", token: "temporary-test-token", profileId: "owner", expiresAt: Date.now() + 86400000 }, "/api/auth/biometric/session": { profile: { id: "owner" } } }[path];
          if (json) return { status: 200, headers: { "content-type": "application/json" }, data: json };
        }
        if (plugin === "CapacitorHttp" && method === "request") window.__requests = (window.__requests || 0) + 1;
        if (plugin === "CapacitorHttp" && method === "request") { if (slowSession && options.url?.includes("/api/auth/session")) await new Promise(resolve => setTimeout(resolve, 1500)); if (!connected) throw Error("offline"); return { status: 401, headers: { "content-type": "application/json" }, data: { authenticated: false } }; }
        if (plugin === "LocalNotifications" && method === "checkPermissions") return { display: "denied" };
        if (plugin === "LocalNotifications" && method === "getPending") return { notifications: [] };
        if (plugin === "Preferences" && method === "get") return { value: null };
        return {};
      },
    };
    if (cached && !localStorage.getItem("noyau:profile")) {
      const origin = "https://home.example:4242"; localStorage.setItem("noyau:native-server", origin); localStorage.setItem("noyau:profile", "owner");
      const now = new Date(); const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const tasks = { todos: [{ id: "todo-demo-123456", text: "Tâche sauvegardée localement", status: "todo", dueDate: today }], folders: [], columns: [] };
      localStorage.setItem(`noyau-cache-${origin}:owner:todos`, JSON.stringify({ value: tasks, at: Date.now() }));
      // Last plugin list seen online: the calendar and Courses plugins declare their pages usable offline.
      const contributions = { plugins: [{ id: "noyau-calendar", name: "Calendrier", version: "2.0.0", kind: "community", verified: true, permissions: [], views: [{ id: "calendar", title: "Calendrier", kind: "frame", nav: "sidebar", icon: "calendar", aliases: ["calendar"] }], widgets: [], commands: [], slashCommands: [], offline: { views: ["calendar"], actions: [], collections: [] } }, { id: "noyau-groceries", name: "Courses", version: "2.0.0", kind: "community", verified: true, permissions: [], views: [{ id: "groceries", title: "Courses", kind: "frame", nav: "sidebar", icon: "basket", aliases: ["groceries"] }], widgets: [], commands: [], slashCommands: [], offline: { views: ["groceries"], actions: [], collections: ["groceries"] } }, { id: "noyau-budget", name: "Budget", version: "2.0.0", kind: "community", verified: true, permissions: [], views: [{ id: "finances", title: "Budget", kind: "frame", nav: "sidebar", icon: "budget", aliases: ["finances", "finance-transactions", "finance-agent", "finance-modules", "finance-banking"] }], widgets: [], commands: [], slashCommands: [], offline: { views: ["finances"], actions: [], collections: [] } }] };
      const open = indexedDB.open("noyau-offline", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("kv");
      open.onsuccess = () => { const tx = open.result.transaction("kv", "readwrite"); tx.objectStore("kv").put(contributions, `${origin}:owner|snap|plugins:contributions`); tx.oncomplete = () => open.result.close(); };
    }
  }, { cached, connected, biometric, slowSession, platform, measured });
  await page.route("**/native-home.json", (route) => route.fulfill({ json: { homeUrl: "https://home.example:4242", hasCertificate: true } }));
  await page.route("https://home.example:4242/**", (route) => {
    if (!biometric) return route.abort("internetdisconnected");
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth") return route.fulfill({ json: { profile: { id: "owner" } } });
    if (path === "/api/auth/biometric/devices") return route.fulfill({ json: { id: "device", token: "temporary-test-token", profileId: "owner", expiresAt: Date.now() + 86400000 } });
    if (path === "/api/auth/biometric/session") return route.fulfill({ json: { profile: { id: "owner" } } });
    return route.abort("internetdisconnected");
  });
}

const home = (page) => page.getByRole("heading", { name: "Sur cet appareil" });
const tile = (page, name) => page.locator(`.ny-offline-tile[data-view="${name}"]`);
const backHome = (page) => page.getByRole("button", { name: "Retour à l'accueil hors ligne" });

test("fresh iPhone opens an offline home, then each saved module", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await mockNative(page); await openApp(page);
  await expect(page.getByRole("button", { name: "Autre adresse" })).toBeVisible(); await expect(page.getByLabel("Ou saisissez l'adresse de votre serveur")).toBeHidden();
  await page.getByRole("button", { name: "Hors ligne", exact: true }).click(); await expect(home(page)).toBeVisible();
  await expect(page.getByText("Hors ligne · jamais synchronisé sur cet appareil")).toBeVisible();
  await expect(tile(page, "groceries")).toHaveCount(0); await expect(page.locator(".ny-offline-pending-row")).toHaveCount(0);
  await tile(page, "todos").click(); await expect(page.getByText(/Aucune tâche synchronisée sur cet appareil/)).toBeVisible();
  await backHome(page).click(); await expect(page.locator('.ny-offline-tile[data-view^="plugin:"]')).toHaveCount(0);
});

test("saved tasks and offline plugin pages survive offline reload without losing the cache", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await mockNative(page, { cached: true }); await openApp(page);
  await expect(home(page)).toBeVisible(); await expect(tile(page, "todos")).toContainText("1 tâche ouverte · 1 pour aujourd'hui");
  await expect(tile(page, "plugin:noyau-calendar/calendar")).toContainText("Ouvrable sur cet appareil"); await expect(page.getByText(/Hors ligne · dernière synchro/)).toBeVisible();
  await expect(tile(page, "plugin:noyau-groceries/groceries")).toContainText("Ouvrable sur cet appareil");
  expect(await auditUi(page, { scope: ".ny-offline", touchMin: 40 })).toEqual([]);
  await expect(page.getByText(/Hors ligne · dernière synchro \d{2}:\d{2}/)).toBeVisible();
  await tile(page, "todos").click(); await page.getByRole("button", { name: /Toutes les tâches/ }).click();
  await expect(page.getByText("Tâche sauvegardée localement").first()).toBeVisible();
  // Tasks editable offline: the addition stays displayed, goes into the queue and survives a reload.
  await expect(page.locator("form.todo-add .todo-add-assignee")).toHaveCount(0);
  await page.locator("form.todo-add input").fill("Tâche ajoutée hors ligne"); await page.locator("form.todo-add").getByRole("button", { name: "Ajouter" }).click();
  await expect(page.getByText("Tâche ajoutée hors ligne").first()).toBeVisible(); await expect(page.locator(".todo-app .error, .todo-error")).toHaveCount(0);
  await backHome(page).click(); await expect(page.locator(".ny-offline-pending-row")).toHaveCount(1); await expect(page.locator(".ny-offline-pending-row")).toContainText("Tâche ajoutée");
  await expect(page.getByText("Modifiables ici, envoyés automatiquement à la reconnexion. En cas de modification concurrente, les deux versions sont gardées.")).toBeVisible();
  await tile(page, "plugin:noyau-calendar/calendar").click();
  await expect(page.locator('[data-plugin-view="plugin:noyau-calendar/calendar"]')).toBeVisible(); await expect(page.locator(".ny-offline-bar-text")).toContainText("Calendrier");
  // Courses is a plugin now: its page opens offline from the same copy, and the former page id leads to it.
  await backHome(page).click(); await expect(tile(page, "groceries")).toHaveCount(0);
  await tile(page, "plugin:noyau-groceries/groceries").click();
  await expect(page.locator('[data-plugin-view="plugin:noyau-groceries/groceries"]')).toBeVisible(); await expect(page.locator(".ny-offline-bar-text")).toContainText("Courses");
  // Budget too: its page opens offline, and no built-in budget tile is left.
  await backHome(page).click(); await expect(tile(page, "finances")).toHaveCount(0);
  await expect(tile(page, "plugin:noyau-budget/finances")).toContainText("Ouvrable sur cet appareil");
  await tile(page, "plugin:noyau-budget/finances").click();
  await expect(page.locator('[data-plugin-view="plugin:noyau-budget/finances"]')).toBeVisible(); await expect(page.locator(".ny-offline-bar-text")).toContainText("Budget");
  await page.reload(); await expect(home(page).or(backHome(page))).toBeVisible();
  if (await home(page).isVisible()) await tile(page, "todos").click(); else { await backHome(page).click(); await tile(page, "todos").click(); }
  if (await page.getByRole("button", { name: /Toutes les tâches/ }).isVisible()) await page.getByRole("button", { name: /Toutes les tâches/ }).click(); await expect(page.getByText("Tâche sauvegardée localement").first()).toBeVisible();
  await expect(page.getByText("Tâche ajoutée hors ligne").first()).toBeVisible();
});

test("offline home lists recent notes and pending changes, unsent edits of the former Courses page included, and retries without a dialog", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await mockNative(page, { cached: true });
  await page.addInitScript(() => {
    if (localStorage.getItem("noyau:test-seeded")) return; localStorage.setItem("noyau:test-seeded", "1");
    const origin = "https://home.example:4242"; 
    localStorage.setItem(`noyau-cache-${origin}:owner:notes-recent`, JSON.stringify({ value: [{ id: "n1", title: "Idées Orbit", snippet: "Relire le plan", updatedAt: new Date().toISOString() }], at: Date.now() }));
    localStorage.setItem(`noyau:groceries:${origin}:owner`, JSON.stringify({ server: { plan: [] }, pending: ["extra", "pantry", "slot-add", "settings"].map((type, index) => ({ id: `op${index}`, type, payload: {} })), lastSyncAt: null }));
  });
  const dialogs = []; page.on("dialog", (dialog) => { dialogs.push(dialog.message()); dialog.dismiss(); });
  await openApp(page); await expect(home(page)).toBeVisible();
  await expect(tile(page, "groceries")).toHaveCount(0); await expect(page.getByText("Idées Orbit")).toBeVisible();
  await expect(page.locator(".ny-offline-pending-row")).toHaveCount(3); await page.getByRole("button", { name: "Tout afficher (4)" }).click();
  await expect(page.locator(".ny-offline-pending-row")).toHaveCount(4); await expect(page.getByText("Article ajouté à la liste")).toBeVisible();
  await page.getByRole("button", { name: "Réessayer la connexion" }).click();
  await expect(page.getByText("Noyau ne répond pas encore. Vérifiez votre connexion réseau.")).toBeVisible(); expect(dialogs).toEqual([]);
});


test("signed-in iPhone whose session the server refuses goes to sign-in, not the offline home", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await mockNative(page, { cached: true, connected: true });
  await seedStorage(page, { lang: null, local: { "noyau:signed-in": "1" } });
  await openApp(page);
  await expect(page.getByRole("heading", { name: "Se connecter" })).toBeVisible();
  await expect(home(page)).toHaveCount(0);
});

test("offline home keeps its main action on screen without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await mockNative(page, { cached: true });
  await openApp(page); await expect(home(page)).toBeVisible();
  const box = await page.getByRole("button", { name: "Réessayer la connexion" }).boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  await page.screenshot({ path: shotPath("offline-home-390.png") });
});

test("iPhone uses native pinned read to detect reachable server and open login", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await mockNative(page, { connected: true }); await openApp(page);
  await expect(page.getByRole("button", { name: /Se connecter à Noyau/ })).toBeEnabled();
  await page.getByRole("button", { name: /Se connecter à Noyau/ }).click();
  await expect(page.locator('input[type="password"]')).toBeVisible();
});


test("after first native profile login Face ID enrollment is offered without saving password", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await mockNative(page, { connected: true, biometric: true }); await openApp(page);
  await page.getByRole("button", { name: /Se connecter à Noyau/ }).click();
  await page.locator("#login-identifier").fill("owner"); await page.locator("#login-password").fill("temporary-test-password");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connexion plus rapide" })).toBeVisible();
  await page.getByRole("button", { name: "Activer Face ID" }).click();
  await expect.poll(() => page.evaluate(() => window.__vaultEnrollment)).toBe("https://home.example:4242|owner");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("temporary-test-password");
});


test("native startup waits for session instead of flashing the offline home", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await mockNative(page, { cached: true, connected: true, slowSession: true });
  await openApp(page);
  await expect(page.getByRole("heading", { name: "Sur cet appareil" })).toHaveCount(0);
  // Observe the delayed session for an offline-home flash.
  const NO_FLASH_WINDOW_MS = 500;
  await page.waitForTimeout(NO_FLASH_WINDOW_MS);
  await expect(page.getByRole("heading", { name: "Sur cet appareil" })).toHaveCount(0);
});

for (const [platform, width, button] of [["ios", 390, "Voir WireGuard dans l’App Store"], ["android", 1280, "Ouvrir WireGuard"]]) {
  test(`offline WireGuard shortcut requires explicit server configuration on ${platform}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockNative(page, { cached: true, platform });
    await openApp(page);
    const shortcut = page.getByRole("button", { name: button });
    await expect(home(page)).toBeVisible();
    await expect(shortcut).toHaveCount(0);
    await page.getByRole("button", { name: /Réglages de connexion|Paramètres de connexion/ }).click();
    await page.getByRole("button", { name: "Autre adresse" }).click();
    const wireGuard = page.getByRole("checkbox", { name: "J’utilise WireGuard pour accéder à ce serveur" });
    await expect(wireGuard).not.toBeChecked();
    await wireGuard.check();
    await page.screenshot({ path: shotPath(`wireguard-settings-${platform}.png`) });
    expect(await auditUi(page, { scope: ".native-welcome__vpn", ignore: ["input[type=checkbox]"] })).toEqual([]);
    await page.getByRole("button", { name: "Connecter", exact: true }).click();
    await page.getByRole("button", { name: "Hors ligne", exact: true }).click();
    await expect(shortcut).toBeVisible();
    await page.reload();
    await expect(shortcut).toBeVisible();
    await page.evaluate(() => localStorage.setItem("noyau:wireguard-server", "https://another.example"));
    await page.reload();
    await expect(home(page)).toBeVisible();
    await expect(shortcut).toHaveCount(0);
  });
}

const PAIRED = `${"A".repeat(43)}=`;
async function openPaired(page, measured) {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNative(page, { cached: true, connected: true, measured });
  // Paired over the Wi-Fi: a private address with the key compared at pairing. Nothing answers there over HTTP.
  await page.addInitScript(({ pin, measured }) => {
    // What answers at the paired address, changed by a test: the key it shows, and whether it serves the app.
    window.__computer = { spki: measured, up: false };
    const origin = "https://192.168.50.20:4243";
    localStorage.setItem("noyau:native-server", origin);
    localStorage.setItem("noyau:known-servers", JSON.stringify([{ origin, name: "Desk", pin }]));
    const send = window.Capacitor.nativePromise;
    window.Capacitor.nativePromise = async (plugin, method, options) => {
      if (plugin === "NoyauPairing" && method === "probe") { if (!window.__computer.spki) throw Error("offline"); return { spki: window.__computer.spki }; }
      if (plugin === "CapacitorHttp" && method === "request") {
        window.__requests = (window.__requests || 0) + 1;
        if (!window.__computer.up) throw Error("TLS");
        // No version in the answer: nothing to update, so the page is not reloaded under the test.
        const data = { "/version.json": {}, "/api/auth/session": { authenticated: true, profile: { id: "owner" } } }[new URL(options.url).pathname];
        return { status: data ? 200 : 503, headers: { "content-type": "application/json" }, data: data || {} };
      }
      return send(plugin, method, options);
    };
  }, { pin: PAIRED, measured });
  await page.route("https://192.168.50.20:4243/**", (route) => route.abort("connectionfailed"));
  await openApp(page);
}

test("a computer with another key says so, promises no retry and offers to pair again", async ({ page }) => {
  await openPaired(page, `${"B".repeat(43)}=`);
  await expect(page.getByText("This computer's identity has changed")).toBeVisible();
  await expect(page.getByText(/Nothing was sent/)).toBeVisible();
  // No banner may keep promising a retry over it.
  await expect(page.locator(".nysl")).toHaveCount(0);
  expect(await auditUi(page, { scope: ".ny-offline", touchMin: 40 })).toEqual([]);
  await page.screenshot({ path: shotPath("offline-new-identity-390.png") });
  // The checks behind the screen fail at the handshake: the words must not change back to a promised retry.
  await page.waitForTimeout(9000);
  await expect(page.getByText("This computer's identity has changed")).toBeVisible();
  await expect(page.getByText(/Nouvel essai automatique/)).toHaveCount(0);
  await page.getByRole("button", { name: "Pair this phone again" }).click();
  await expect(page.getByRole("heading", { name: /identité différente/ })).toBeVisible();
});

test("a silent computer with the paired key keeps being retried", async ({ page }) => {
  await openPaired(page, PAIRED);
  await expect(home(page)).toBeVisible();
  const sent = await page.evaluate(() => window.__requests || 0);
  await expect.poll(() => page.evaluate(() => window.__requests || 0)).toBeGreaterThan(sent);
  await expect(page.getByText("This computer's identity has changed")).toHaveCount(0);
});

const answer = (page, computer) => page.evaluate((next) => { window.__computer = next; window.dispatchEvent(new Event("noyau:network-return")); }, computer);
const identity = (page) => page.getByText("This computer's identity has changed");

test("once the paired computer answers again, the next cut is an ordinary one", async ({ page }) => {
  await openPaired(page, `${"B".repeat(43)}=`);
  await expect(identity(page)).toBeVisible();
  await answer(page, { spki: PAIRED, up: true });
  await expect(home(page)).toHaveCount(0);
  await page.evaluate(() => { window.__computer.up = false; window.dispatchEvent(new Event("focus")); });
  // The probe waits for several failures over 12 s before it calls the server lost.
  await expect(page.locator(".nysl")).toBeVisible({ timeout: 60_000 });
  await expect(identity(page)).toHaveCount(0);
});

test("leaving the other computer's network brings the ordinary offline screen back", async ({ page }) => {
  await openPaired(page, `${"B".repeat(43)}=`);
  await expect(identity(page)).toBeVisible();
  await answer(page, { spki: "", up: false });
  await expect(identity(page)).toHaveCount(0);
  await expect(page.getByText(/Nouvel essai automatique/)).toBeVisible();
});
