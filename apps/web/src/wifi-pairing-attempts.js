// SPDX-License-Identifier: AGPL-3.0-only
// One pairing screen's attempts: one complete automatic retry when `start` got no answer, and why a failure happened.
// The retry is a new request with new keys: a request is never revealed twice.
import { beginPairing } from "../../../packages/shared/wifi-pairing-phone.js";
import { MEASURE_MS, otherPortOrigin } from "./same-computer.js";
import { withTimeout } from "./with-timeout.js";
import { isSpkiPin } from "./wifi-pairing-native.js";

export function pairingAttempts({ pairing, server, timeoutMs = MEASURE_MS }) {
  let origin = server.origin;
  let reference = null;
  let retried = false;

  const measure = async (target) => {
    try {
      const spki = await withTimeout(pairing.measure(target), timeoutMs);
      return isSpkiPin(spki) ? spki : null;
    } catch { return null; }
  };

  // The other port first, then the other announced addresses, then the same one again; all with one key.
  const retryTarget = async () => {
    const others = [server.origin, ...(server.others || [])];
    const candidates = [...new Set([otherPortOrigin(server.origin), ...others.slice(1), ...others.slice(1).map(otherPortOrigin), server.origin].filter(Boolean))];
    const keys = await Promise.all(candidates.map(measure));
    const expected = keys[candidates.indexOf(server.origin)] || keys.find(Boolean);
    const at = keys.findIndex((key) => key && key === expected);
    return at < 0 ? null : { origin: candidates[at], spki: expected };
  };

  const once = async (device) => {
    const call = pairing.transport(origin);
    const started = await beginPairing({ call, device });
    if (reference && started.spki !== reference) throw Object.assign(new Error("The server certificate changed during connection."), { code: "spki-changed" });
    return { call, origin, started };
  };

  return {
    get retried() { return retried; },
    call: () => pairing.transport(origin),
    async begin(device) {
      try {
        return await once(device);
      } catch (failure) {
        if (!failure.beforeReveal || retried) throw failure;
        retried = true;
        const next = await retryTarget();
        if (!next) throw failure;
        ({ origin, spki: reference } = next);
        return once(device);
      }
    },
    // Without an HTTP answer, a handshake tells a computer that is there from one nothing reaches.
    async diagnose(failure) {
      if (failure && !failure.status && !failure.code) failure.answered = Boolean(await measure(origin));
      return failure;
    },
  };
}
