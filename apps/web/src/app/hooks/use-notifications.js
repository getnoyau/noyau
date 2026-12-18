// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { noyauAlert } from "../../dialog-host.jsx";
import { setPushState } from "../../notification-center.jsx";
import { isNative, nativeServer, enableNativePush, restoreNativePush, enableNativeLocalAlerts, enableNativeBackgroundAlerts, upgradeNativeBackgroundAlerts, nativeLocalAlertsEnabled } from "../../native-mobile.js";
import { STORE_BUILD, nativeDemoActive } from "../../native-store.js";
import { tr } from "../../i18n.js";
import { api } from "../api.js";
import { activeProfileId, deviceId } from "../profile.js";

function applicationServerKey(value) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function initialPermission() {
  if (isNative) return nativeLocalAlertsEnabled(activeProfileId()) ? "local" : "default";
  if (!window.isSecureContext) return "insecure";
  return typeof Notification === "undefined" ? "denied" : Notification.permission;
}

// Alert permission of this device: web push in a browser, server push or local alerts in the phone app.
export function useNotifications({ auth, profileId }) {
  const [nativePush, setNativePush] = useState(null);
  const [permission, setPermission] = useState(initialPermission);
  const [notificationInfo, setNotificationInfo] = useState("");
  const enableRef = useRef(null);
  enableRef.current = enableNotifications;
  useEffect(() => { setPushState({ permission, enable: () => enableRef.current() }); }, [permission]);

  useEffect(() => {
    if (!isNative) return;
    setPermission(nativeLocalAlertsEnabled(profileId) ? "local" : localStorage.getItem(`noyau:push-active:${nativeServer()}:${profileId}`) ? "active" : "default");
    setNotificationInfo("");
  }, [profileId]);
  useEffect(() => { if (!isNative || !auth) return; upgradeNativeBackgroundAlerts(api, activeProfileId(), deviceId()).catch(() => {}); }, [auth, profileId]);
  // Once per launch and profile: a phone that already allowed notifications sends its token again (wiped by a logout or dropped by Apple).
  useEffect(() => {
    if (!isNative || !auth || nativeDemoActive()) return; let live = true; setNativePush({ state: "checking" });
    restoreNativePush(api, deviceId()).then((result) => { if (!live || !result) return; setNativePush(result); if (result.state === "registered") setPermission("active"); else setPermission((current) => current === "active" ? "default" : current); }).catch(() => { if (live) setNativePush({ state: "error" }); });
    return () => { live = false; };
  }, [auth, profileId]);

  useEffect(() => {
    if (!auth || !window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => subscription && setPermission("active"))
      .catch(() => {});
  }, [auth]);

  async function enableNativeNotifications() {
    try {
      const status = await api("/api/mobile/push-status");
      const platform = window.Capacitor?.getPlatform?.(); const source = status.sources?.[platform];
      if (status.configured?.[platform]) {
        if (await enableNativePush(api, deviceId())) { setPermission("active"); setNativePush({ state: "registered", source }); setNotificationInfo(tr("app.serverAlertsEnabledDevice")); }
        else setNativePush({ state: "inactive", source });
        return;
      }
      setNativePush({ state: "unavailable", source });
      await enableNativeLocalAlerts(activeProfileId());
      setPermission("local");
      const background = await enableNativeBackgroundAlerts(api, activeProfileId(), deviceId());
      setNotificationInfo(background ? tr("app.alertsEnabledEvenAppClosed") : STORE_BUILD ? tr("app.localAlertsWhileAppRunningEnabled") : tr("app.localAlertsEnabledWhileApp"));
    } catch (error) { noyauAlert(error.message); }
  }

  async function enableNotifications() {
    if (isNative) return enableNativeNotifications();
    try {
      if (!window.isSecureContext) throw new Error(tr("app.httpsRequiredIphoneNotifications"));
      if (typeof Notification === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error(tr("app.pushNotificationsNotSupported"));
      const granted = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (granted !== "granted") {
        setPermission(granted);
        return;
      }
      const [{ publicKey }, registration] = await Promise.all([api("/api/notifications"), navigator.serviceWorker.ready]);
      async function register(reset = false) {
        let subscription = await registration.pushManager.getSubscription();
        if (reset && subscription) {
          await api("/api/notifications/subscribe", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) });
          await subscription.unsubscribe();
          subscription = null;
        }
        subscription ||= await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(publicKey),
        });
        await api("/api/notifications/subscribe", { method: "POST", body: JSON.stringify({ subscription: subscription.toJSON(), deviceId: deviceId() }) });
      }
      await register();
      setPermission("active");
      try {
        await api("/api/notifications/test", { method: "POST" });
      } catch (error) {
        // Older servers return the translated message without a machine-readable code.
        if (error.body?.code !== "no-active-push-device" && error.message !== tr("app.noActivePushDeviceRe")) throw error;
        await register(true);
        await api("/api/notifications/test", { method: "POST" });
      }
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  return { permission, nativePush, notificationInfo, enableNotifications };
}
