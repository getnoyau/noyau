// SPDX-License-Identifier: AGPL-3.0-only
import { localAlertKey } from "./local-agent-alerts.js";

export const pushActiveKey = (server, profileId) => `noyau:push-active:${server}:${profileId}`;

// Best effort: the server logs the stage and a scrubbed message, never the token.
export function reportPushFailure(api, stage, platform, deviceId, error) {
  return api("/api/mobile/push-report", { method: "POST", body: JSON.stringify({ stage, platform, deviceId, message: String(error?.message || error || "") }) }).catch(() => {});
}

const failed = (error, stage, detail) => Object.assign(error instanceof Error ? error : new Error(String(error)), { stage, detail });

// Asks iOS/Android for the token and hands it to the server; shows no prompt (callers check the permission first).
export async function registerPushToken({ api, platform, deviceId, plugin, storage, server, timeoutMs = 20000 }) {
  try {
    await new Promise((resolve, reject) => {
      let registration; let failure; const timer = setTimeout(() => { cleanup(); reject(failed(new Error("Enregistrement push : délai dépassé."), "timeout")); }, timeoutMs);
      const cleanup = () => { clearTimeout(timer); registration?.remove(); failure?.remove(); };
      const setup = async () => {
        registration = await plugin.addListener("registration", async ({ value }) => { try { await api("/api/mobile/push", { method: "POST", body: JSON.stringify({ platform, token: value, deviceId }) }); cleanup(); resolve(); } catch (error) { cleanup(); reject(failed(error, "subscribe")); } });
        failure = await plugin.addListener("registrationError", ({ error } = {}) => { cleanup(); reject(failed(new Error("Enregistrement push refusé ; vérifiez la configuration native Firebase/APNs."), "registration", error)); });
        await plugin.register();
      };
      setup().catch((error) => { cleanup(); reject(failed(error, "registration")); });
    });
  } catch (error) { await reportPushFailure(api, error.stage || "registration", platform, deviceId, error.detail || error); throw error; }
  // The server already holds the token: a full WebView storage (QuotaExceededError) must not turn this success into an error.
  const profile = storage.getItem("noyau:profile") || ""; storage.removeItem(localAlertKey(server, profile));
  try { storage.setItem(pushActiveKey(server, profile), "1"); } catch { /* cosmetic marker */ }
}

// registered: the server holds this phone; inactive: permission still to grant; unavailable: the server cannot send (no keys, Noyau Connect unpaired or offline).
export async function restorePush({ api, platform, deviceId, plugin, storage, server }) {
  const status = await api("/api/mobile/push-status");
  const source = status.sources?.[platform] || (status.configured?.[platform] ? "relay" : "none");
  if (!status.configured?.[platform]) return { state: "unavailable", source };
  const permission = await plugin.checkPermissions().catch(() => ({ receive: "prompt" }));
  if (permission.receive !== "granted") return { state: "inactive", source };
  await registerPushToken({ api, platform, deviceId, plugin, storage, server }); return { state: "registered", source };
}
