// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { CustomCommandFields, EngineProvidersSettings, GENERIC_ASSISTANT_META, MoreEnginesChoice, useEngineRegistry, yoloFlagFor } from "../apps/web/src/engine-providers.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/agent-conversation.css";
import { mockLogin } from "./helpers/mock-login.js";

const engine = (id, extra) => ({ id, label: GENERIC_ASSISTANT_META[id].label, builtin: false, custom: false, installable: true, installLabel: `npm install -g ${id}`, loginCommand: `${id} login`, capabilities: { resume: "latest-in-folder", yolo: false, prompt: true }, auth: { state: "unknown", via: null }, installed: false, updatable: true, ...extra });
const engines = [
  { id: "claude", label: "Claude Code", builtin: true, installed: true },
  engine("opencode", { installed: true, version: "1.0.3", auth: { state: "connected", via: "~/.local/share/opencode/auth.json" }, note: "Permissions réglées dans opencode.json : pas de mode « toutes permissions » en ligne de commande." }),
  engine("cursor", { installLabel: "curl https://cursor.com/install -fsS | bash", capabilities: { resume: "latest-in-folder", yolo: true, prompt: true }, yoloFlag: "--force" }),
  engine("gemini", { installed: true, version: "0.9.0", latest: "0.10.0", available: true, auth: { state: "disconnected", via: null }, capabilities: { resume: "latest-in-folder", yolo: true, prompt: true }, yoloFlag: "--yolo" }),
  engine("grok", { installed: true, version: "0.4.1", auth: { state: "connected", via: "models" }, capabilities: { resume: false, yolo: false, prompt: false } }),
  { id: "acp", label: "Agent ACP", builtin: false, custom: true, installed: true, yoloFlag: "autorise chaque demande ACP", capabilities: { resume: true, yolo: true, prompt: true, acp: true }, auth: { state: "unknown" } },
  { id: "custom", label: "Commande personnalisée", builtin: false, custom: true, installed: true, capabilities: { resume: false, yolo: false, prompt: false }, auth: { state: "unknown" } },
];
window.calls = [];
async function api(url, options) {
  window.calls.push([options?.method || "GET", url]);
  const login = mockLogin(url, options);
  if (login) return login;
  if (url.endsWith("/cursor/install")) { Object.assign(engines[2], { installed: true, version: "2025.11.25", auth: { state: "disconnected", via: null } }); return { ...engines[2], changed: true }; }
  if (options?.method === "POST") return {};
  return { engines, canInstall: true, acpUsage: [{ agent: "Gemini CLI 0.9", agents: 2, tokens: 12500, costs: { USD: 0.75 }, updatedAt: null }] };
}
const Icon = ({ assistant }) => <span className={`agent-icon small ${GENERIC_ASSISTANT_META[assistant]?.color || "blue"}`}>{GENERIC_ASSISTANT_META[assistant]?.glyph}</span>;
function Demo() {
  const [registry, reload] = useEngineRegistry(api);
  const [assistant, setAssistant] = useState("codex");
  const [custom, setCustom] = useState({ command: "", args: "" });
  const flag = yoloFlagFor(assistant, registry, assistant);
  return <>
    <section className="modal" aria-label="Lancer agent"><MoreEnginesChoice api={api} registry={registry} reload={reload} assistant={assistant} onSelect={setAssistant} AgentIcon={Icon} />
      {["custom", "acp"].includes(assistant) && <CustomCommandFields value={custom} onChange={setCustom} acp={assistant === "acp"} />}
      <p data-testid="selected">Moteur : {assistant}</p><p data-testid="yolo">{flag || "pas de mode toutes permissions"}</p></section>
    <EngineProvidersSettings api={api} />
  </>;
}
createRoot(document.getElementById("root")).render(<Demo />);
