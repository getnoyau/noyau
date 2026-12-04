// SPDX-License-Identifier: AGPL-3.0-only
// Accès depuis l'extérieur en démo (et dans la page e2e de l'assistant) : même vue que GET /api/exposure,
// calculée avec la logique du serveur, sans réseau ni fichier.
import { EXPOSURE_MODES, exposureCommands, nativeUrlProblem, phoneUrl, proxiedMode, securityAudit } from "../../../server/exposure-logic.js";

const DEFAULTS = {
  mode: "local", publicUrl: null, port: 4242, httpsPort: 4243,
  lan: ["192.168.1.50"],
  vpn: [{ address: "10.8.0.2", kind: "wireguard" }, { address: "10.147.17.4", kind: "zerotier" }],
  tailscale: { installed: false, connected: false, name: null, ips: [], https: false },
  wireguard: { installed: true, interfaceUp: true },
  cloudflare: { installed: true, running: false },
  admins: [{ name: "Camille", passkeys: 1 }],
  auth: { signup: "closed", picker: false },
  allowedHosts: [],
  listenLan: true,
};

function config(state) {
  return { exposure: state.mode, port: state.port, httpsPort: state.httpsPort, host: proxiedMode(state.mode) || !state.listenLan ? "127.0.0.1" : "0.0.0.0", behindProxy: proxiedMode(state.mode), publicUrl: state.publicUrl, trustProxy: "loopback", tlsCert: null, tlsKey: null };
}

function view(state, domain = "") {
  const current = config(state);
  const phone = phoneUrl({ config: current, lan: state.lan, securePort: current.behindProxy ? null : state.httpsPort, vpn: state.vpn.map((item) => item.address) });
  return {
    mode: state.mode, config: current, lockedByEnv: [], restartRequired: false, restartCommand: "noyau service restart",
    lan: state.lan,
    vpn: { addresses: state.vpn, tailscale: { ...state.tailscale, serve: { serving: false, url: null, target: null } }, wireguard: state.wireguard },
    tunnel: state.cloudflare,
    phone: { url: phone, nativeProblem: nativeUrlProblem(phone) },
    commands: exposureCommands({ config: current, domain }),
    security: securityAudit({ mode: state.mode, config: current, auth: state.auth, admins: state.admins }),
    listen: { host: current.host, lan: current.host !== "127.0.0.1", nextLan: current.host !== "127.0.0.1", lockedByEnv: false, restartRequired: false, restartCommand: "noyau service restart" },
    hosts: { extra: state.allowedHosts, automatic: ["localhost", "noyau-demo", "noyau-demo.local", "*.localhost", "*.ts.net"], lockedByEnv: false },
  };
}

// Vérification simulée : ce qu'afficherait un accès qui fonctionne pour ce mode.
function check(state, url) {
  const local = !proxiedMode(state.mode) && state.mode !== "direct";
  const checks = [
    { id: "reach", ok: true, label: "Accès", detail: `${url} mène bien à ce Noyau.` },
    local ? { id: "certificate", ok: null, label: "Certificat", detail: "Autorité locale Noyau : chaque appareil doit l'installer (/noyau-ca.cer)." }
      : { id: "certificate", ok: true, label: "Certificat", detail: "Reconnu par les appareils : émis par Let's Encrypt, valable encore 74 jours." },
    { id: "cookie", ok: true, label: "Cookies", detail: "Cookie de session Secure, HttpOnly et SameSite transmis intact." },
    proxiedMode(state.mode) ? { id: "proxy", ok: true, label: "En-têtes proxy", detail: "X-Forwarded-Proto, -For et Host reçus ; visiteur vu depuis 203.0.113.24." }
      : { id: "proxy", ok: true, label: "Connexion", detail: "HTTPS vu de bout en bout par Noyau." },
    { id: "websocket", ok: true, label: "WebSocket (terminaux)", detail: "WebSocket chiffré (wss) établi jusqu'à Noyau." },
  ];
  return { url, ok: true, checks };
}

/** Routeur de démo : renvoie undefined pour les chemins qui ne le concernent pas. */
export function createExposureDemo(overrides = {}) {
  const state = { ...DEFAULTS, ...overrides };
  return function route(method, url, body = {}) {
    const { pathname, searchParams } = new URL(url, "http://demo.local");
    if (pathname === "/api/exposure" && method === "GET") return view(state, String(searchParams.get("domain") || "").replace(/[^a-zA-Z0-9.-]/g, ""));
    if (pathname === "/api/exposure" && method === "PUT") {
      if (!EXPOSURE_MODES.includes(body.mode)) throw Object.assign(new Error(`Unknown mode (options: ${EXPOSURE_MODES.join(", ")}).`), { status: 400 });
      const publicUrl = body.mode === "local" ? null : Object.hasOwn(body, "publicUrl") ? body.publicUrl || null : state.publicUrl;
      if (["tunnel", "proxy", "direct"].includes(body.mode) && !publicUrl) throw Object.assign(new Error("Enter the public URL (e.g. https://noyau.example.com)."), { status: 400 });
      Object.assign(state, { mode: body.mode, publicUrl });
      return view(state);
    }
    if (pathname === "/api/exposure/hosts" && method === "PUT") {
      const list = (body.allowedHosts || []).map((item) => String(item).trim().toLowerCase()).filter(Boolean);
      const invalid = list.find((item) => !/^(\*\.)?[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(item));
      if (invalid) throw Object.assign(new Error(`Invalid hostname: ${invalid} (e.g. noyau.example.com or *.example.com).`), { status: 400 });
      state.allowedHosts = [...new Set(list)];
      return view(state);
    }
    if (pathname === "/api/exposure/listen" && method === "PUT") { state.listenLan = body.lan === true; return view(state); }
    if (pathname === "/api/exposure/check" && method === "POST") return check(state, body.url || view(state).phone.url);
    return undefined;
  };
}
