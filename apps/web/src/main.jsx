// SPDX-License-Identifier: AGPL-3.0-only
import "./storage-guard-boot.js";
import { startRootScale } from "./shell/root-scale.js";
import { demoReady } from "./demo/install.js";
// Import order is the CSS cascade order: these modules bring the app's stylesheets, in this sequence.
// A module that only lazy views use is replaced by its stylesheets, so its code stays out of the initial bundle.
import "./quota-board.jsx";
import "./user-avatar.jsx";
import "./projects-workspace.css";
import "./styles.css";
import "./theme-castle.css";
import "./design/theme-neutral.css";
import "./design/theme-light.css";
import "./design/themes.css";
import "./design/tokens.css";
import "./appearance.css";
import "./sharing.css";
import "./auth-screens.css";
import "./design/shell.css";
import "./design/dashboard.css";
import "./design/settings.css";
import "./design/pages.css";
import "./design/views.css";
import "./design/overlays.css";
import "./design/todo-board.css";
import "./design/touch.css";
import "./design/wide-screens.css";
import "./threads/threads.css";
import "./threads/thread-header.css";
import "./shell/sidebar.jsx";
import "./shell/settings-sections.jsx";
import "./workspace-navigation.jsx";
import "./mobile-dashboard.jsx";
import "./quota-stats.css";
import "./usage.css";
import "./mobile-workspace.css";
import "./engine-mark.jsx";
import "./engine-accounts.css";
import "./mobile-setup.css";
import "./native-app-prompts.jsx";
import "./native-biometric.jsx";
import "./share-host.jsx";
import "./view-skeleton.jsx";
import { createRoot } from "react-dom/client";
import { Preferences } from "@capacitor/preferences";
import { App as CapacitorApp } from "@capacitor/app";
import { registerPlugin } from "@capacitor/core";
import { restoreIdentity, saveIdentity } from "./native-identity.js";
import { installSecureStorage } from "./secure-storage.js";
import { forgetWebSessionToken } from "./session-token.js";
import { isNative } from "./native-mobile.js";
import { BiometricBoundary } from "./native-biometric.jsx";
import { listenDesktopNavigation } from "./desktop-bridge.js";
import { installOverlayLayers } from "./overlay-layers.js";
import { App } from "./app/app.jsx";
import { BootCurtain } from "./app/boot-screens.jsx";
import { RootBoundary } from "./app/root-boundary.jsx";
import { startBootSessions } from "./app/boot-sessions.js";
import { preloadAgentViewWhenIdle, preloadNativeSetup } from "./app/lazy-views.jsx";

// Some native WebViews are edge to edge without exposing system insets.
if (["android", "ios"].includes(window.Capacitor?.getPlatform?.())) {
  document.documentElement.classList.add("native-platform");
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;padding-top:env(safe-area-inset-top,0px);visibility:hidden";
  document.documentElement.appendChild(probe);
  const inset = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  if (!inset && screen.height - window.innerHeight < 32) document.documentElement.style.setProperty("--safe-top-fallback", window.Capacitor?.getPlatform?.() === "ios" ? "54px" : "28px");
}

// Native phone and tablet apps keep their own scale; wide desktop windows scale up.
if (!isNative) startRootScale();
window.__noyauMounted = true;
listenDesktopNavigation();
installOverlayLayers();
// The demo intercepts /api before the first render; without ?demo the promise is already settled.
const renderApp = () => demoReady.finally(() => createRoot(document.getElementById("root")).render(<><RootBoundary><BiometricBoundary><App /></BiometricBoundary></RootBoundary><BootCurtain /></>));
if (isNative) {
  // Changing server is how the phone app recovers from one that no longer answers: its code is fetched before it is needed.
  preloadNativeSetup();
  const identity = { storage: localStorage, preferences: Preferences };
  const save = () => { saveIdentity(identity); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") save(); });
  CapacitorApp.addListener("pause", save).catch(() => {});
  installSecureStorage({ native: true, plugin: registerPlugin("NoyauSecureStore") }).catch(() => false)
    .then(() => restoreIdentity(identity)).finally(() => { renderApp(); setInterval(save, 30_000); });
} else { forgetWebSessionToken(localStorage, false); startBootSessions(); renderApp(); }
preloadAgentViewWhenIdle();
{
  // A window in the background keeps its ambient backdrop still instead of repainting it every frame.
  const syncFocus = () => document.documentElement.classList.toggle("app-unfocused", document.hidden || !document.hasFocus());
  window.addEventListener("focus", syncFocus);
  window.addEventListener("blur", syncFocus);
  document.addEventListener("visibilitychange", syncFocus);
  syncFocus();
}
