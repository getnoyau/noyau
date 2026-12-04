// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { MemberClaudeAccount } from "../apps/web/src/claude-sign-in.jsx";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/design/touch.css";

const state = () => window.fixtureMine || { sandboxed: true, connected: false, agents: [] };
const api = async () => state();
window.addEventListener("noyau:native-navigation", (event) => { window.navigated = event.detail; });
window.addEventListener("noyau:guide-action", (event) => { window.guideAction = event.detail; });
createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 16, maxWidth: 880, margin: "0 auto", boxSizing: "border-box" }}>
  <div className="ny-settings-body"><section className="ny-settings-section"><div className="panel settings-list"><MemberClaudeAccount api={api}/></div></section></div>
</div>);
