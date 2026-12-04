// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { McpSignInCard } from "../apps/web/src/mcp-sign-in.jsx";
import "../apps/web/src/styles.css";

window.calls = [];
async function api(url, options = {}) {
  const body = JSON.parse(options.body);
  window.calls.push([url, body]);
  if (!body.url.startsWith("http://localhost:")) throw new Error("Ce n'est pas une adresse de retour locale (http://localhost:…).");
  return { ok: true };
}
createRoot(document.getElementById("root")).render(<McpSignInCard api={api} sessionId="noyau-1"/>);
