// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect as baseExpect } from "@playwright/test";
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

test("signed-in iPhone whose session the server refuses goes to sign-in, not the offline home", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await mockNative(page, { cached: true, connected: true });
  await seedStorage(page, { lang: null, local: { "noyau:signed-in": "1" } });
  await openApp(page);
  await expect(page.getByRole("heading", { name: "Se connecter" })).toBeVisible();
  await expect(home(page)).toHaveCount(0);
});
