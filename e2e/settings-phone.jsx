// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { PhoneSettings } from "../apps/web/src/mobile/settings-phone.jsx";
import { backStack } from "../apps/web/src/mobile/back-stack.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/mobile/mobile.css";

const sections = [
  { id: "general", title: "Général", description: "Langue, confirmations et mise à jour.", group: "Compte" },
  { id: "notifications", title: "Notifications", description: "Quand Noyau te prévient.", group: "Compte" },
  { id: "machine", title: "Machine", description: "Veille et consommation.", group: "Système" },
];
window.addEventListener("popstate", () => backStack().back());
createRoot(document.getElementById("root")).render(<div className="page"><PhoneSettings sections={sections} renderSection={(id) => <p data-testid="contenu">Contenu {id}</p>}/></div>);
