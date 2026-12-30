// SPDX-License-Identifier: AGPL-3.0-only
// The easy address in the demo and in its e2e page: the same answers as the server, without touching any computer.
const CHANGES = ["/etc/hosts", "/etc/noyau/easy-address.nft", "/etc/systemd/system/noyau-easy-address.socket", "/etc/systemd/system/noyau-easy-address.service", "the browsers of this account trust a new certificate, valid for noyau.local only"];
const RUN_MS = 2500;

/** Returns undefined for the paths it does not handle. */
export function createEasyAddressDemo(overrides = {}, { now = Date.now } = {}) {
  const view = { state: "off", unsupported: null, isHere: true, canAsk: true, isOpenToNetwork: true, confirm: { password: true, passkeys: 0 }, job: null, ...overrides.view };
  const preview = { name: "noyau.local", changes: CHANGES, warnings: [], ...overrides.preview };
  let endsAt = 0;
  const shown = () => {
    if (view.job?.isRunning && now() >= endsAt) {
      const { action } = view.job;
      view.job = { action, isRunning: false, ...(overrides.error ? { error: overrides.error } : { notes: [] }) };
      if (!overrides.error) Object.assign(view, action === "enable" ? { state: "active", name: "noyau.local", url: "https://noyau.local", reasons: [] } : { state: "off", name: undefined, url: undefined });
    }
    return { ...view, command: `noyau easy-address ${view.state === "off" ? "enable" : "disable"}`, repairCommand: "noyau easy-address enable" };
  };
  return function route(method, url, body = {}) {
    const { pathname } = new URL(url, "http://demo.local");
    if (!pathname.startsWith("/api/easy-address")) return undefined;
    const action = pathname.slice("/api/easy-address/".length);
    if (action === "device") return { url: null };
    if (action === "preview") return overrides.preview?.blocked ? { blocked: overrides.preview.blocked } : preview;
    if (method === "POST" && ["enable", "disable"].includes(action)) {
      if (!body.password || body.password === "wrong") throw Object.assign(new Error("Confirmation refused: incorrect password or passkey."), { status: 401 });
      view.job = { action, isRunning: true };
      endsAt = now() + RUN_MS;
    }
    return shown();
  };
}
