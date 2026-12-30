// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import EasyAddressPanel from "../apps/web/src/admin/easy-address-panel.jsx";
import { createEasyAddressDemo } from "../apps/web/src/demo/easy-address-demo.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/design/touch.css";
import "../apps/web/src/admin/admin-panel.css";

// ?case= picks the computer the panel talks about.
const CASES = {
  off: {},
  taken: { preview: { blocked: "Another program already uses port 443 on this computer. Nothing was changed; the address with a port keeps working." } },
  managed: { preview: { warnings: ["This computer already gives Firefox its own policies (/usr/lib/firefox/distribution/policies.json). Firefox was left alone and will keep warning."] } },
  refused: { error: "This computer did not give its agreement. It was left as it was." },
  partial: { view: { state: "partial", name: "noyau-2.local", url: "https://noyau-2.local", reasons: ["Another Noyau answers at this address."] } },
  active: { view: { state: "active", name: "noyau.local", url: "https://noyau.local", isOpenToNetwork: false } },
  away: { view: { isHere: false, canAsk: false } },
  bare: { view: { canAsk: false } },
  notOffered: { view: { isOffered: false, unsupported: "The easy address is not available on Windows yet." } },
  unsupported: { view: { unsupported: "Noyau runs in a container here. Set the address up on the computer that runs it." } },
};
const route = createEasyAddressDemo(CASES[new URLSearchParams(location.search).get("case")] || {});
const api = async (path, options = {}) => route(options.method || "GET", path, JSON.parse(options.body || "{}"));
createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 16, maxWidth: 880, margin: "0 auto", boxSizing: "border-box" }}><div className="nyadm"><EasyAddressPanel api={api} /></div></div>);
