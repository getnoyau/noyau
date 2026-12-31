// SPDX-License-Identifier: AGPL-3.0-only
// One computer answers on two ports with one key: what was verified on one serves the other, only after the phone has
// measured that very key on the new port. A TLS handshake measures it: no request and no token is sent before.
import { knownServer, knownServers, rememberServer, serverSession, shareServerSession } from "./known-servers.js";
import { isPrivateAddress, isSpkiPin } from "./wifi-pairing-native.js";
import { withTimeout } from "./with-timeout.js";

const STANDARD_PORTS = ["4242", "4243"];
export const MEASURE_MS = 3000;

export function otherPortOrigin(origin) {
  const url = new URL(origin);
  const at = STANDARD_PORTS.indexOf(url.port);
  if (at < 0) return null;
  url.port = STANDARD_PORTS[1 - at];
  return url.origin;
}

const pinnedOnSameHost = (origin, storage) => {
  const { hostname } = new URL(origin);
  return knownServers(storage).filter((item) => item.pin && new URL(item.origin).hostname === hostname);
};

async function measure(origin, pairing, timeoutMs) {
  try {
    const spki = await withTimeout(pairing.measure(origin), timeoutMs);
    return isSpkiPin(spki) ? spki : null;
  } catch { return null; }
}

// Pins `origin` and hands it the session kept for the same computer. `isRefused`: the server there just refused the
// session kept for `origin`, so the other one may replace it.
export async function adoptSameComputer(origin, { pairing, current, isRefused = false, storage = globalThis.localStorage, timeoutMs = MEASURE_MS }) {
  if (!pairing?.measure || !isPrivateAddress(origin)) return false;
  if (!isRefused && serverSession(origin, current, storage)) return false;
  const siblings = pinnedOnSameHost(origin, storage).filter((item) => item.origin !== origin);
  if (!siblings.length) return false;
  const spki = await measure(origin, pairing, timeoutMs);
  if (!spki || (knownServer(origin, storage)?.pin ?? spki) !== spki) return false;
  const matching = siblings.filter((item) => item.pin === spki);
  const source = matching.find((item) => serverSession(item.origin, current, storage));
  if (!matching.length || (isRefused && !source)) return false;
  await pairing.pin(origin, spki);
  rememberServer(origin, { name: matching[0].name, pin: spki }, storage);
  if (source) shareServerSession(source.origin, origin, current, storage);
  return true;
}

// The other standard port of this computer, when it answers with a key already pinned for this host.
export async function otherPortOfSameComputer(origin, { pairing, storage = globalThis.localStorage, timeoutMs = MEASURE_MS }) {
  const other = pairing?.measure && isPrivateAddress(origin) ? otherPortOrigin(origin) : null;
  if (!other) return null;
  const pins = new Set(pinnedOnSameHost(origin, storage).map((item) => item.pin));
  if (!pins.size) return null;
  const spki = await measure(other, pairing, timeoutMs);
  return spki && pins.has(spki) ? other : null;
}
