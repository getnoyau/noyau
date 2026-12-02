// SPDX-License-Identifier: AGPL-3.0-only
// Banc de l'écran de déverrouillage et du réglage biométrique : runtime natif simulé, erreur choisie par ?error=CODE.
import React from "react";
import { createRoot } from "react-dom/client";
import "../src/styles.css";
import "../src/design/theme-neutral.css";
import "../src/design/theme-light.css";
import "../src/design/themes.css";
import "../src/design/tokens.css";
import "../src/auth-screens.css";
import "../src/design/settings.css";
import "../src/design/touch.css";
import { BiometricBoundary, BiometricSettings } from "../src/native-biometric.jsx";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";
const kind = params.get("kind") || "faceid";
const error = params.get("error") || "";
localStorage.setItem("noyau:profile", "owner");
try { sessionStorage.clear(); } catch {}
const fail = (code) => {
  if (code === "OFFLINE") return new TypeError("Failed to fetch");
  if (code === "HTTP401") return Object.assign(new Error("Connexion biométrique expirée ou révoquée."), { status: 401, serverCode: "REVOKED" });
  if (code === "HTTP401_ENROLL") return Object.assign(new Error("Mot de passe incorrect."), { status: 401, serverCode: "WRONG_PASSWORD" });
  if (code === "HTTP500") return Object.assign(new Error("Internal"), { status: 500 });
  if (code === "RAW") return new Error("NSOSStatusErrorDomain -25293 raw native text");
  return Object.assign(new Error(`native ${code}`), { code });
};
window.calls = [];
const lockRuntime = {
  isNative: true, now: () => Date.now(), nativeServer: () => "https://home.example",
  sensor: async () => ({ available: true, kind }),
  client: () => ({ record: async () => ({ id: "device", label: "Face ID · ios" }), unlock: async () => { window.calls.push("unlock"); const code = window.nextError ?? error; if (code) throw fail(code); } }),
  passwordLogin: async () => { window.calls.push("passwordLogin"); },
  passwordFallback: async () => { window.calls.push("passwordFallback"); },
  app: { addListener: async () => ({ remove() {} }) },
};
const settingsRuntime = {
  isNative: true,
  status: async () => (params.get("settings") === "enabled" ? { available: true, kind, enabled: true, record: { id: "device" } } : params.get("settings") === "missing" ? { available: false, kind, reason: "NOT_ENROLLED", enabled: false } : { available: true, kind, enabled: false }),
  enable: async () => { window.calls.push("enable"); if (error) throw fail(error); },
  disable: async () => { window.calls.push("disable"); return { revoked: true }; },
  signOut: async () => { window.calls.push("signOut"); }, reload: () => window.calls.push("reload"),
};
const api = async () => ({ devices: params.get("settings") === "enabled" ? [{ id: "device", name: "Face ID · ios", platform: "ios", expiresAt: Date.now() + 20 * 86400000 }, { id: "old", name: "Empreinte · android", platform: "android", expiresAt: Date.now() + 3 * 86400000 }] : [] });
const view = params.get("view") || "lock";
createRoot(document.getElementById("root")).render(view === "settings"
  ? <div className="page settings-page"><div className="ny-settings-body"><section className="ny-settings-section"><div className="panel settings-list"><BiometricSettings profileId="owner" api={api} runtime={settingsRuntime} /></div></section></div></div>
  : <BiometricBoundary runtime={lockRuntime}><p>Contenu déverrouillé</p></BiometricBoundary>);
