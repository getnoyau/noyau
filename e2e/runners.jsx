// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import RunnersSettings from "../apps/web/src/runners-settings.jsx";
import { createRunnersDemo } from "../apps/web/src/demo/runners-demo.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

const theme = new URLSearchParams(location.search).get("theme");
if (theme) document.documentElement.dataset.theme = theme;
const route = createRunnersDemo();
window.apiCalls = [];
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method: options.method || "GET", body });
  if (url === "/api/profiles") return { profiles: [{ id: "alex", name: "Alex" }, { id: "sam", name: "Sam" }], activeProfileId: "alex" };
  return route(options.method || "GET", url, body);
}
createRoot(document.getElementById("root")).render(<div style={{ maxWidth: 860, margin: "0 auto", padding: 16 }}><RunnersSettings api={api} /></div>);
