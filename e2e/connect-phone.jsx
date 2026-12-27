// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import ConnectPhone from "../apps/web/src/connect-phone.jsx";
import { PhoneApproval } from "../apps/web/src/phone-approval.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/design/touch.css";

// Fake /api/pairing: the test makes a phone arrive with window.phoneArrives().
const link = { url: "https://192.168.1.8:4243", qr: "https://192.168.1.8:4243/?pin=q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c%3D" };
// ?offlan=admin|member: Noyau listens on this machine only, as on a fresh install.
const offlan = new URLSearchParams(location.search).get("offlan");
const listen = { host: "127.0.0.1", lan: !offlan, nextLan: !offlan, lockedByEnv: false, restartRequired: false, restartCommand: "noyau service restart" };
// ?vpn=1: the computer also has a VPN address, so the QR code can carry either.
if (new URLSearchParams(location.search).has("vpn")) link.choices = [{ url: link.url, qr: link.qr, kind: "lan" }, { url: "https://10.8.0.4:4243", qr: link.qr.replace("192.168.1.8", "10.8.0.4"), kind: "vpn" }];
let status = { enabled: true, link, listen, admin: offlan !== "member" };
let request = null;
window.decisions = [];
window.phoneArrives = () => { request = { id: "p1", device: "Pixel 9 Pro", expiresAt: Date.now() + 120_000 }; };
const api = async (path, options = {}) => {
  if (path === "/api/pairing/request") return { enabled: true, request, account: { name: "Sam", avatarUrl: null } };
  if (path === "/api/pairing/resume") { status = { ...status, paused: false }; return { paused: false }; }
  if (path === "/api/exposure/listen") { window.opened = JSON.parse(options.body); status = { ...status, listen: { ...status.listen, nextLan: true, restartRequired: true } }; return {}; }
  if (path === "/api/pairing/decide") {
    const answer = JSON.parse(options.body); window.decisions.push(answer); request = null;
    const wrong = answer.approve && answer.digits !== "456";
    if (wrong || !answer.approve) status = { ...status, paused: true };
    return wrong ? { state: "refused", reason: "wrong-digits" } : { state: answer.approve ? "approved" : "refused" };
  }
  return status;
};
window.addEventListener("noyau:phone-paired", () => { window.paired = true; });
createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 16, maxWidth: 880, margin: "0 auto", boxSizing: "border-box" }}>
  <div className="ny-settings-body"><section className="ny-settings-section"><div className="panel settings-list"><ConnectPhone api={api} /></div></section></div>
  <PhoneApproval api={api} />
</div>);
