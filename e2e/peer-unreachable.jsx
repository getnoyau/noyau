// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import PeerPanel from "../apps/web/src/admin/peer-panel.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

let calls = 0;
async function api() {
  calls += 1;
  if (calls === 1) throw new Error("Le serveur n'a pas répondu.");
  return { destinations: [], received: [] };
}
createRoot(document.getElementById("root")).render(<PeerPanel api={api} />);
