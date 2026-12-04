// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import NoyauHomePanel from "../apps/web/src/noyau-home-panel.jsx";
import { NativeServerSetup } from "../apps/web/src/mobile-setup.jsx";
import { validateNativeServer } from "../apps/web/src/native-connection.js";

// Harness: Noyau Connect admin panel (?view=panel) or the app's « Trouver mon instance » screen (?view=app[&store=1]).
const query = new URLSearchParams(location.search);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let state = { relay: "https://relay.getnoyau.com", paired: false, enabled: false, phase: "unpaired", name: "Maison", url: "", fingerprint: "", pairing: null, error: "" };
const error = (message, status) => Object.assign(new Error(message), { status });
async function api(path, options = {}) {
  await wait(window.__slowNoyauHome && path === "/api/noyau-home" && (options.method || "GET") === "GET" ? 2000 : 30);
  const method = options.method || "GET";
  if (path === "/api/noyau-home" && method === "GET") return state;
  if (path === "/api/noyau-home/pair") state = { ...state, phase: "pairing", pairing: { code: "K7QM-4XPA", approveUrl: "https://relay.getnoyau.com/pair?code=K7QM-4XPA", expiresAt: Date.now() + 900000, fingerprint: "3F9A-1C22-77B0-E4D1" } };
  else if (path === "/api/noyau-home/pair/cancel") state = { ...state, phase: "unpaired", pairing: null };
  else if (path === "/api/noyau-home/enabled") { const { enabled } = JSON.parse(options.body); state = { ...state, enabled, phase: enabled ? "online" : "off" }; }
  else if (path === "/api/noyau-home" && method === "DELETE") state = { ...state, paired: false, enabled: false, phase: "unpaired", url: "", fingerprint: "" };
  else throw error("inconnu", 404);
  return state;
}
// Simulated approval on the account side: the harness goes from pairing to « online ».
window.approvePairing = () => { state = { ...state, paired: true, enabled: true, phase: "online", pairing: null, url: "https://n4k2p9q7r1.noyau-home.example", fingerprint: "3F9A-1C22-77B0-E4D1", publicKey: "Q".repeat(43), transport: query.get("transport") || "direct" }; };
// End-to-end encrypted channel state, as the app broadcasts it.
window.homeE2e = (detail) => window.dispatchEvent(new CustomEvent("noyau:home-e2e", { detail: { origin: selected, code: "", fingerprint: "", plainAllowed: false, ...detail } }));

const instances = [
  { id: "ins_1", name: "Bureau", url: "https://nb0r3au0001.noyau-home.example", online: false },
  { id: "ins_2", name: "Maison", url: "https://nm4150n0002.noyau-home.example", online: true },
];
let token = "";
// ?iap=1 : store app with in-app purchases, account without subscription until the simulated purchase.
let bought = query.has("iap") ? null : "stripe";
const subscription = () => (bought ? { active: true, status: "active", source: bought } : { active: false, status: "none", source: null });
const billing = {
  getStoreProducts: async () => { await wait(20); return { available: true, products: [{ id: "com.getnoyau.app.home.monthly", price: "7,49 €", freeTrial: true }, { id: "com.getnoyau.app.home.yearly", price: "75,00 €" }] }; },
  subscribeInStore: async (_client, plan) => { await wait(20); window.__purchased = plan; bought = "ios"; return { ok: true }; },
  restoreInStore: async () => { await wait(20); throw error("Aucun abonnement à restaurer sur ce compte store.", 404); },
};
const client = {
  relay: "https://relay.getnoyau.com",
  signedIn: () => Boolean(token),
  requestCode: async (email) => { await wait(20); if (!email.includes("@")) throw error("Adresse e-mail invalide.", 400); return { sent: true }; },
  verify: async (_email, code) => { await wait(20); if (code !== "123456") throw error("Code incorrect ou expiré.", 400); token = "t"; return { token }; },
  account: async () => { await wait(20); return { email: "alice@example.com", subscription: subscription(), instances }; },
  exportData: async () => { await wait(20); return { format: "noyau-home-export", version: 1, account: { email: "alice@example.com" } }; },
  deleteAccount: async () => { await wait(20); window.__homeDeleted = true; token = ""; return { ok: true, deleted: true }; },
  logout: async () => { token = ""; }, forget: () => { token = ""; },
};
let selected = query.get("server") || "";
const runtime = {
  readServer: () => selected, saveServer: (value) => { selected = validateNativeServer(value); },
  loadHome: async () => null, network: async () => ({ connected: true, connectionType: "wifi" }),
  probe: async () => ({ reachable: true, authenticated: false }), shareCertificate: async () => {}, platform: () => "ios",
  startDemo: () => {}, openLink: async (url) => { document.title = url; },
  noyauHome: true, noyauHomeClient: client, store: query.has("store"), nativeBilling: query.has("iap"), billing,
};
function App() { const [mode, setMode] = useState(""); return mode ? <main><h1>{mode}</h1></main> : <NativeServerSetup runtime={runtime} onOnline={() => setMode("Connexion demandée")} onOffline={() => setMode("Hors ligne")} />; }
const view = query.get("view") === "app" ? <App /> : <main className="nh-harness" style={{ maxWidth: 820, margin: "24px auto", padding: "0 16px" }}><NoyauHomePanel api={api} /></main>;
createRoot(document.getElementById("root")).render(view);
