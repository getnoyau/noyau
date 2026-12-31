// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/themes.css";
import { NativeServerSetup } from "../apps/web/src/mobile-setup.jsx";
import { validateNativeServer } from "../apps/web/src/native-connection.js";
import { switchServerSession } from "../apps/web/src/known-servers.js";
import { commitment, comparisonCode, envelopeKey, generateKeyPair, randomNonce, seal, transcriptHash } from "../packages/shared/wifi-pairing-protocol.js";

// ?wifi=1: two computers on the Wi-Fi and a fake server running the real protocol; the test approves with window.approve().
// &closed=1: no pairing window open yet; window.openWindow() opens it as the computer's Connect button would.
const SPKI = "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=";
function fakeWifi(found, closed) {
  let pending = null; let approved = false; let open = !closed;
  window.approve = () => { approved = true; };
  window.openWindow = () => { open = true; };
  window.pairingCalls = [];
  return {
    discover: async () => found,
    device: async () => "iPhone de test",
    pin: async (origin, spki) => { window.pinned = [origin, spki]; },
    pinScanned: async () => {},
    // ?cert=unknown: the computer answers with a certificate this phone never pinned.
    measure: async () => { if (new URLSearchParams(location.search).get("cert") !== "unknown") throw new Error("unreachable"); return SPKI; },
    transport: () => async (path, body) => {
      window.pairingCalls.push(path);
      if (path === "/api/pairing/ready") return { status: 200, spki: SPKI, body: { open } };
      if (path === "/api/pairing/cancel") return { status: 200, spki: SPKI, body: { paused: true } };
      if (path === "/api/pairing/start" && !open) return { status: 403, spki: SPKI, body: { code: "no-window", error: "no window" } };
      if (path === "/api/pairing/start") {
        const keys = await generateKeyPair();
        pending = { pairingId: "pair-1", phoneKey: body.phoneKey, keys, serverNonce: randomNonce() };
        return { status: 200, spki: SPKI, body: { pairingId: pending.pairingId, serverKey: keys.publicKey, commitment: await commitment({ serverNonce: pending.serverNonce, spki: SPKI, phoneKey: body.phoneKey, serverKey: keys.publicKey }) } };
      }
      const fields = () => ({ spki: SPKI, phoneKey: pending.phoneKey, serverKey: pending.keys.publicKey, phoneNonce: pending.phoneNonce, serverNonce: pending.serverNonce });
      if (path === "/api/pairing/reveal") { pending.phoneNonce = body.phoneNonce; window.serverCode = await comparisonCode(fields()); return { status: 200, spki: SPKI, body: { serverNonce: pending.serverNonce } }; }
      if (!approved) return { status: 200, spki: SPKI, body: { state: "pending" } };
      const key = await envelopeKey({ privateKey: pending.keys.privateKey, peerKey: pending.phoneKey, transcript: await transcriptHash({ pairingId: pending.pairingId, ...fields() }) });
      return { status: 200, spki: SPKI, body: { state: "approved", envelope: await seal(key, { token: "device-token", profile: { id: "sam", name: "Sam" }, expiresAt: Date.now() + 1e9 }) } };
    },
  };
}

const query = new URLSearchParams(location.search);
// ?saved=4: that many computers used before. ?theme=light and ?big=1 (200 % text) check the layout.
const saved = Array.from({ length: Number(query.get("saved") || 0) }, (_, index) => ({ origin: `https://10.0.0.${index + 2}:4242`, name: `Computer ${index + 1}`, pin: null }));
// &public=1: computers on addresses the code cannot reach.
if (query.has("public")) saved.push(...[["Public", "https://noyau.example.com"], ["Connect", "https://nm4150n0002.noyau-home.example"], ["Tailscale", "https://100.101.102.103:4242"]].map(([name, origin]) => ({ origin, name, pin: null })));
localStorage.setItem("noyau:known-servers", JSON.stringify(saved));
if (query.get("theme")) document.documentElement.dataset.theme = query.get("theme");
if (query.has("big")) for (const [token, size] of [["2xs", 22], ["xs", 24], ["sm", 26], ["md", 30], ["lg", 34], ["xl", 40]]) document.documentElement.style.setProperty(`--ny-text-${token}`, `${size}px`);
// ?server=: the address the app already knows.
let selected = new URLSearchParams(location.search).get("server") || ""; const offline = query.has("offline") || query.has("cert"); const store = query.has("store"); const wifi = query.get("wifi");
// ?ports=1: paired and signed in on port 4242 of a computer whose port 4243 does not answer. &other=1: it answers with another key.
const PAIRED = "https://192.168.1.8:4242";
let pairing = wifi ? fakeWifi(wifi === "none" ? [] : [{ id: "abcdef012345", name: "Bureau", origin: "https://192.168.1.8:4243" }, { id: "0123456789ab", name: "Atelier", origin: "https://192.168.1.20:4243" }], query.has("closed")) : null;
if (query.has("ports")) {
  localStorage.setItem("noyau:known-servers", JSON.stringify([{ origin: PAIRED, name: "Bureau", pin: SPKI }]));
  localStorage.setItem("noyau:server-tokens", JSON.stringify({ [PAIRED]: { token: "kept", profile: "sam" } }));
  localStorage.removeItem("noyau:token");
  selected = "https://192.168.1.8:4243";
  pairing = { ...fakeWifi([], false), measure: async (origin) => { if (origin !== PAIRED) throw new Error("silent"); return query.has("other") ? "z".repeat(43) + "=" : SPKI; } };
}
// ?hang=1: a computer that takes the connection and never answers.
const probe = async () => {
  if (query.has("hang")) return new Promise(() => {});
  if (query.has("ports")) { if (selected !== PAIRED) throw new Error("silent"); return { reachable: true, authenticated: Boolean(localStorage.getItem("noyau:token")) }; }
  if (offline) throw new Error("TLS unavailable");
  return { reachable: true, authenticated: false };
};
const runtime = {
  store,
  readServer: () => selected,
  saveServer: (value) => { const next = validateNativeServer(value); switchServerSession(selected, next); selected = next; },
  loadHome: async () => store ? null : ({ homeUrl: "https://home.example:4242", hasCertificate: true, caFingerprint: Array(32).fill("AB").join(":") }),
  network: async () => ({ connected: true, connectionType: "wifi" }),
  probe,
  shareCertificate: async () => {}, platform: () => "ios",
  startDemo: () => { document.title = "demo"; }, openLink: async (url) => { document.title = url; }, share: async (text, url) => { document.title = `share ${url}`; },
  pairing,
  rememberToken: (token) => { window.token = token; },
  noyauHome: query.has("home"),
};
function Fixture() { const [mode, setMode] = useState(""); return mode ? <main><h1>{mode}</h1></main> : <NativeServerSetup runtime={runtime} onOnline={() => setMode("Connexion demandée")} onOffline={() => setMode("Mode hors ligne")} />; }
createRoot(document.getElementById("root")).render(<Fixture />);
