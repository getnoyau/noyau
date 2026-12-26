// SPDX-License-Identifier: AGPL-3.0-only
// Git panel bench: simulated API built from mock data generated on a small real repo.
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import { GitPanel } from "../apps/web/src/git-panel.jsx";
import { createGitDemo } from "../apps/web/src/demo/git-demo.js";
import { mockLogin } from "./helpers/mock-login.js";

const params = new URLSearchParams(location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "moving-castle";
const route = createGitDemo({ gh: params.get("gh") || "ok" });
window.calls = [];
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : {};
  window.calls.push([method, url, body]);
  await window.holdApi?.(options.method || "GET", url);
  const login = mockLogin(url, options);
  if (login) return login;
  await new Promise((resolve) => setTimeout(resolve, 30));
  const value = route(method, url, body);
  if (value === undefined) throw new Error(`Unknown simulated route: ${method} ${url}`);
  return value;
}

function Demo() {
  const [open, setOpen] = useState(true);
  const [composer, setComposer] = useState("");
  const [sent, setSent] = useState([]);
  const [request, setRequest] = useState({ path: params.get("path"), tab: params.get("tab") || "changes" });
  // Same contract as main.jsx: the thread sends noyau:open-diff with an often absolute path.
  useEffect(() => {
    const listen = (event) => { setRequest({ path: event.detail.path || null, tab: event.detail.tab || "changes", pr: event.detail.pr || null, at: Date.now() }); setOpen(true); };
    window.addEventListener("noyau:open-diff", listen);
    return () => window.removeEventListener("noyau:open-diff", listen);
  }, []);
  return <>
    <div style={{ padding: 16 }}>
      <button type="button" onClick={() => setOpen(true)}>Ouvrir Git</button>
      <pre data-testid="composer">{composer}</pre>
      <pre data-testid="sent">{sent.join("\n---\n")}</pre>
    </div>
    {open && <GitPanel session={{ id: "demo", name: "Atelier" }} api={api} initialPath={request.path} initialTab={request.tab} request={request.at} initialPr={request.pr || (params.get("pr") ? Number(params.get("pr")) : null)} onClose={() => setOpen(false)} onInsert={(text) => setComposer((value) => value + text)} onSend={(text) => setSent((list) => [...list, text])}/>}
  </>;
}
createRoot(document.getElementById("root")).render(<Demo/>);
