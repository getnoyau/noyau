// SPDX-License-Identifier: AGPL-3.0-only
// Phone side of Wi-Fi pairing: Bonjour discovery, the pairing transport (TLS without trusting the certificate, for
// /api/pairing/* only, the certificate key measured natively) and the per-origin certificate pin.
import { Capacitor, registerPlugin } from "@capacitor/core";
import { tr } from "./i18n.js";

const plugin = registerPlugin("NoyauPairing");
const PRIVATE_V4 = /^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/;
const SPKI = /^[A-Za-z0-9+/]{43}=$/;

export const isSpkiPin = (value) => SPKI.test(String(value || ""));

// Only private IPv4 addresses on a known port: a Bonjour answer cannot send the app anywhere else.
// `others`: the computer's further addresses, tried when the first one does not answer.
export function normalizeServers(list = []) {
  const seen = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const port = Number(item?.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    const [origin, ...more] = [item.host, ...String(item.addresses || "").split(",")].map((host) => String(host || "")).filter((host) => PRIVATE_V4.test(host)).map((host) => `https://${host}:${port}`);
    if (!PRIVATE_V4.test(String(item.host || ""))) continue;
    const id = /^[0-9a-f]{12}$/.test(item.id) ? item.id : `${item.host}:${port}`;
    const name = String(item.name || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40) || String(item.host);
    const server = seen.get(id) || { id, name, origin, others: new Set() };
    for (const other of [origin, ...more]) if (other !== server.origin) server.others.add(other);
    seen.set(id, server);
  }
  return [...seen.values()].map(({ others, ...server }) => (others.size ? { ...server, others: [...others].slice(0, 4) } : server)).sort((a, b) => a.name.localeCompare(b.name));
}

// The QR code shown on the computer may carry the pin: https://192.168.1.8:4243/?pin=<base64 SHA-256 of the key>.
export function pinFromScan(text) {
  try { const pin = new URL(String(text || "").trim()).searchParams.get("pin"); return isSpkiPin(pin) ? pin : null; } catch { return null; }
}

// Only these can be probed, pinned or paired: the native side refuses any other host.
export function isPrivateAddress(origin) {
  try { return PRIVATE_V4.test(new URL(origin).hostname); } catch { return false; }
}

// Why a server that did not answer cannot be trusted: "changed" (not the key pinned before), "unknown" (a key this
// phone never pinned), or null (nothing answers, or the key is the pinned one). The probe sends no HTTP request.
export async function certificateProblem({ origin, pin, pairing }) {
  if (!pairing?.measure || !isPrivateAddress(origin)) return null;
  let spki;
  try { spki = await pairing.measure(origin); } catch { return null; }
  if (!isSpkiPin(spki) || spki === pin) return null;
  return pin ? "changed" : "unknown";
}

export function createNativePairing(native = plugin) {
  return {
    async discover({ timeoutMs = 4000 } = {}) {
      const { servers } = await native.browse({ timeout: timeoutMs });
      return normalizeServers(servers);
    },
    async device() {
      try { return String((await native.info()).device || "").slice(0, 60) || "Téléphone"; } catch { return "Téléphone"; }
    },
    transport(origin) {
      return async (path, body) => {
        const answer = await native.post({ url: `${origin}${path}`, body: JSON.stringify(body) });
        let parsed = null;
        try { parsed = JSON.parse(answer.body); } catch { /* not JSON: status decides */ }
        return { status: Number(answer.status), body: parsed, spki: answer.spki || null };
      };
    },
    // TLS handshake only, to tell an untrusted certificate from a server that is away.
    measure: async (origin) => (await native.probe({ url: origin })).spki,
    async pinned(origin) {
      const { spki } = await native.pinned({ origin });
      return isSpkiPin(spki) ? spki : null;
    },
    // Native only stores a pin it measured itself on this origin during this session.
    pin: (origin, spki) => native.pin({ origin, spki }),
    // QR path: measure the key now, pin only if it matches what the computer screen showed.
    async pinScanned(origin, expected) {
      const { spki } = await native.probe({ url: origin });
      if (spki !== expected) throw new Error(tr("misc.serverCertificateDoesNotMatch"));
      await native.pin({ origin, spki });
    },
  };
}

export const nativePairing = () => (Capacitor.isNativePlatform() && ["ios", "android"].includes(Capacitor.getPlatform()) ? createNativePairing() : null);
