// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect as baseExpect } from "@playwright/test";
// Application complète servie par Vite : sous forte charge, premier rendu et transitions dépassent les 5 s par défaut.
const expect = baseExpect.configure({ timeout: 20_000 });
test.slow();
test("native APK download uses in-app transport and shares the real file", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("noyau:native-server", "https://home.example:4242"); window.CapacitorCustomPlatform = { name: "ios" };
    const headers = { CapacitorHttp: ["request"], Filesystem: ["writeFile", "stat"], Share: ["share"], Network: ["addListener"], App: ["addListener"], LocalNotifications: ["addListener"], PushNotifications: ["addListener"] };
    window.Capacitor = { PluginHeaders: Object.entries(headers).map(([name, methods]) => ({ name, methods: methods.map((method) => ({ name: method, rtype: method === "addListener" ? "callback" : "promise" })) })), nativeCallback: () => "listener", nativePromise: async (plugin, method, options) => {
      if (plugin === "CapacitorHttp" && method === "request") return { status: 200, headers: { "content-type": "application/vnd.android.package-archive" }, data: btoa("PK\x03\x04test") };
      if (plugin === "Filesystem" && method === "writeFile") { window.savedFile = options; return { uri: "file:///cache/noyau.apk" }; }
      if (plugin === "Filesystem" && method === "stat") return { size: 8 };
      if (plugin === "Share" && method === "share") { window.sharedFile = options; return {}; }
      return {};
    } };
  });
  await page.goto("/e2e/native-release.html"); await page.getByRole("button", { name: "Enregistrer / partager APK" }).click();
  await expect.poll(() => page.evaluate(() => window.sharedFile?.files?.[0])).toBe("file:///cache/noyau.apk");
  expect(await page.evaluate(() => atob(window.savedFile.data))).toBe("PK\x03\x04test");
});
