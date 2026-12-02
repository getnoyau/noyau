// SPDX-License-Identifier: AGPL-3.0-only
// Moteurs du registre (OpenCode, Cursor, Grok, Kiro, Gemini, Copilot, Pi, commande personnalisée) :
// choix à la création d'un agent, installation et état de connexion.
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, LOCALE } from "./i18n.js";
import { writeClipboard } from "./copy-text.js";
import "./engine-providers.css";
import { PlanBadge } from "./plan-badge.jsx";

// Repris du registre serveur (server/engine-registry.js) pour afficher les icônes sans attendre le réseau.
export const GENERIC_ASSISTANT_META = {
  opencode: { label: "OpenCode", glyph: "O", color: "slate" },
  cursor: { label: "Cursor", glyph: "Cu", color: "slate" },
  grok: { label: "Grok", glyph: "X", color: "slate" },
  kiro: { label: "Kiro", glyph: "K", color: "violet" },
  gemini: { label: "Gemini CLI", glyph: "Ge", color: "blue" },
  copilot: { label: "GitHub Copilot", glyph: "GH", color: "slate" },
  pi: { label: "Pi", glyph: "π", color: "green" },
  acp: { label: tr("Agent ACP"), glyph: "⇄", color: "violet" },
  custom: { label: tr("Commande personnalisée"), glyph: "{}", color: "blue" },
};
export const GENERIC_ASSISTANTS = Object.keys(GENERIC_ASSISTANT_META);
// Moteurs lancés avec une commande saisie (exécutable + arguments).
export const COMMAND_ASSISTANTS = ["acp", "custom"];

const authLabel = (auth) => (auth?.state === "connected" ? tr("Connecté") : auth?.state === "disconnected" ? tr("Connexion non détectée") : tr("Connexion inconnue"));

export function useEngineRegistry(api) {
  const [registry, setRegistry] = useState(null);
  const load = () => api("/api/engine-registry").then(setRegistry).catch(() => setRegistry({ engines: [], canInstall: false }));
  useEffect(() => {
    load();
    window.addEventListener("noyau:engines-changed", load);
    return () => window.removeEventListener("noyau:engines-changed", load);
  }, []);
  return [registry, load];
}

export function registryEngine(registry, id) {
  return registry?.engines?.find((engine) => engine.id === id) || null;
}

// Case « Toutes les permissions » : drapeau historique pour Claude/Codex/Antigravity, drapeau du registre sinon ; null = non pris en charge.
export function yoloFlagFor(assistant, registry, label) {
  if (assistant === "shell") return null;
  if (assistant === "codex") return tr("Codex --yolo");
  if (!GENERIC_ASSISTANT_META[assistant]) return `${label} --dangerously-skip-permissions`;
  const engine = registryEngine(registry, assistant);
  return engine?.yoloFlag ? `${engine.label} ${engine.yoloFlag}` : null;
}

async function copyLogin(engine, setNote) {
  try { setNote(await writeClipboard(engine.loginCommand) ? tr("Commande copiée : exécute-la dans un terminal privé sur le serveur. Ne partage aucun code de connexion.") : tr("Copie impossible")); }
  catch { setNote(tr("Copie impossible")); }
}

function useInstaller(api, reload) {
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  async function run(engine, action) {
    setBusy(`${action}-${engine.id}`); setNote("");
    try {
      const result = await api(`/api/engine-registry/${encodeURIComponent(engine.id)}/${action}`, { method: "POST", body: "{}" });
      if (action === "install") setNote(result.changed ? tr("{0} {1} installé.", engine.label, result.version || "") : tr("{0} est déjà à jour.", engine.label));
    } catch (reason) { setNote(reason.message); }
    finally { setBusy(""); await reload(); if (action === "install") window.dispatchEvent(new Event("noyau:engines-changed")); }
  }
  return { busy, note, setNote, run };
}

function EngineStatus({ engine }) {
  if (engine.id === "acp") return <small>{tr("Tout agent ACP installé sur le serveur, via le pont Noyau.")}</small>;
  if (engine.custom) return <small>{tr("Toute CLI interactive installée sur le serveur.")}</small>;
  if (!engine.installed) return <small>{tr("Non installé")}{engine.installLabel ? ` · ${tr(engine.installLabel)}` : ""}</small>;
  return <small>{[engine.version, engine.available ? `→ ${engine.latest}` : null, authLabel(engine.auth), engine.auth?.via].filter(Boolean).join(" · ")}</small>;
}

// Moteurs supplémentaires dans « Nouvel agent » : sélectionnables une fois installés.
export function MoreEnginesChoice({ api, registry, reload, assistant, onSelect, AgentIcon }) {
  const { busy, note, setNote, run } = useInstaller(api, reload);
  const engines = (registry?.engines || []).filter((engine) => !engine.builtin && !engine.adminDisabled);
  const selected = GENERIC_ASSISTANT_META[assistant] ? registryEngine(registry, assistant) : null;
  return <details className="more-engines" open={Boolean(selected)}>
    <summary><AppIcon name="chevron" size={14}/><span>{tr("Plus de moteurs")}</span>{(selected || engines.length > 0) && <small>{selected ? selected.label : trCount(engines.length, "{0} moteur", "{0} moteurs")}</small>}</summary>
    {!registry && <small role="status">{tr("Chargement des moteurs…")}</small>}
    <div className="more-engines-list">{engines.map((engine) => <div className={`more-engine ${assistant === engine.id ? "selected" : ""}`} key={engine.id}>
      <button type="button" className="more-engine-pick" disabled={!engine.installed} onClick={() => onSelect(engine.id)} title={engine.installed ? engine.label : tr("{0} n'est pas installé sur ce PC", engine.label)}>
        <AgentIcon assistant={engine.id} small /><span><b>{engine.label}</b><EngineStatus engine={engine} /></span>
      </button>
      {!engine.custom && !engine.installed && registry.canInstall && engine.installable && <button type="button" className="ghost" disabled={Boolean(busy) || engine.installing} onClick={() => run(engine, "install")}>{busy === `install-${engine.id}` || engine.installing ? tr("Installation…") : tr("Installer")}</button>}
      {engine.installed && engine.auth?.state === "disconnected" && engine.loginCommand && <button type="button" className="ghost" onClick={() => copyLogin(engine, setNote)}>{tr("Copier la connexion")}</button>}
    </div>)}</div>
    {selected?.note && <small className="form-hint">{tr(selected.note)}</small>}
    {selected && !selected.custom && selected.capabilities && !selected.capabilities.resume && <small className="form-hint">{tr("Ce moteur ne sait pas reprendre une conversation : une relance repart de zéro.")}</small>}
    {note && <small role="status">{note}</small>}
  </details>;
}

// Exécutable et arguments littéraux : rien ne passe par un shell.
export function CustomCommandFields({ value, onChange, acp = false }) {
  return <div className="custom-command-fields">
    <label htmlFor="custom-command">{tr("Exécutable")}</label>
    <input id="custom-command" value={value.command} onChange={(event) => onChange({ ...value, command: event.target.value })} placeholder={acp ? tr("ex. gemini, opencode ou /usr/local/bin/mon-agent-acp") : tr("ex. aider ou /usr/local/bin/mon-agent")} autoComplete="off" spellCheck="false" />
    <label htmlFor="custom-args">{tr("Arguments")}{" "}<small className="label-optional">{tr("(un par ligne, facultatif)")}</small></label>
    <textarea id="custom-args" rows={3} value={value.args} onChange={(event) => onChange({ ...value, args: event.target.value })} placeholder={acp ? "--experimental-acp" : "--model\nsonnet"} spellCheck="false" />
    <p className="form-hint">{acp ? tr("Commande qui démarre l'agent en mode ACP (stdio), sans shell. Noyau l'affiche dans un terminal ; sans « Toutes les permissions », chaque action demandée par l'agent attend ta réponse.") : tr("Lancée telle quelle dans le terminal de l'agent, sans shell. Pour un agent ACP sans interface terminal, choisis « Agent ACP ».")}</p>
  </div>;
}

const formatCost = (amount, currency) => new Intl.NumberFormat(LOCALE, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);

// Usage déclaré par les agents ACP eux-mêmes (tokens, coût) ; rien n'est estimé.
function AcpUsage({ rows }) {
  if (!rows?.length) return null;
  return <div className="acp-usage">
    <b>{tr("Consommation des agents ACP")}</b>
    {rows.map((row) => <div className="engine-row" key={row.agent}>
      <div><b>{row.agent}</b><small>{[trCount(row.agents, "{0} agent", "{0} agents"), row.tokens ? tr("{0} tokens", new Intl.NumberFormat().format(row.tokens)) : null, ...Object.entries(row.costs || {}).map(([currency, amount]) => formatCost(amount, currency))].filter(Boolean).join(" · ")}</small></div>
    </div>)}
    <small className="form-hint">{tr("Chiffres transmis par chaque agent via ACP, cumulés sur ses conversations. Pour les autres moteurs du registre, Noyau lit le contexte restant quand la CLI l'affiche.")}</small>
  </div>;
}

// Réglages : état, installation, mise à jour et connexion de chaque moteur du registre.
export function EngineProvidersSettings({ api }) {
  const [registry, reload] = useEngineRegistry(api);
  const { busy, note, setNote, run } = useInstaller(api, reload);
  const engines = (registry?.engines || []).filter((engine) => !engine.builtin && !engine.custom);
  return <article className="setting-select-row module-settings engine-settings engine-providers-settings"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("Autres moteurs d'agents")}</strong>
    <p>{tr("OpenCode, Cursor, Grok, Kiro, Gemini CLI, GitHub Copilot et Pi. Noyau détecte l'installation et la connexion sans jamais ouvrir de session à ta place.")}</p>
    <div className="engine-rows">{engines.map((engine) => <div className="engine-row" key={engine.id}>
      <div><b>{engine.label}<PlanBadge plan={engine.auth?.state === "connected" ? engine.auth.plan : null} provider={engine.id}/></b><EngineStatus engine={engine} />{engine.error && <small className="engine-error">{engine.error}</small>}</div>
      <div className="engine-row-actions">
        {registry.canInstall && engine.installable && (!engine.installed || engine.available || engine.updatable) && <button type="button" className={!engine.installed || engine.available ? "primary" : "ghost"} disabled={Boolean(busy) || engine.installing} onClick={() => run(engine, "install")}>{busy === `install-${engine.id}` || engine.installing ? tr("Installation…") : !engine.installed ? tr("Installer") : engine.available ? tr("Mettre à jour") : tr("Réinstaller / mettre à jour")}</button>}
        {engine.installed && engine.loginCommand && <button type="button" className="ghost" onClick={() => copyLogin(engine, setNote)}>{engine.auth?.state === "connected" ? tr("Copier la reconnexion") : tr("Copier la connexion")}</button>}
        <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => run(engine, "refresh")}>{busy === `refresh-${engine.id}` ? tr("Vérification…") : tr("Vérifier")}</button>
      </div>
    </div>)}</div>
    <AcpUsage rows={registry?.acpUsage} />
    {!registry && <small role="status">{tr("Chargement des moteurs…")}</small>}
    {note && <small role="status">{note}</small>}
  </div></article>;
}

const planLine = (item) => `${item.label}${item.from && item.to ? ` ${item.from} → ${item.to}` : ""}`;

// « Tout mettre à jour » : tous les moteurs en retard, l'un après l'autre ; le survol liste ce qui changera.
export function UpdateAllEngines({ api, onDone }) {
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const load = () => api("/api/engines/update-all").then(setPlan).catch(() => setPlan(null));
  useEffect(() => {
    load();
    window.addEventListener("noyau:engines-changed", load);
    return () => window.removeEventListener("noyau:engines-changed", load);
  }, []);
  if (!plan) return null;
  // Réponse partielle (serveur ancien, démonstration) : listes vides plutôt qu'un écran planté.
  const update = Array.isArray(plan.update) ? plan.update : [];
  const skipped = Array.isArray(plan.skipped) ? plan.skipped : [];
  const count = update.length;
  const title = [count ? tr("Sera mis à jour : {0}", update.map(planLine).join(", ")) : tr("Tous les moteurs sont à jour."), ...skipped.map((item) => `${item.label} : ${tr(item.reason)}`)].join("\n");
  async function run() {
    setBusy(true); setNote("");
    try {
      const result = await api("/api/engines/update-all", { method: "POST", body: "{}" });
      const updated = result?.updated || [], failed = result?.failed || [];
      setNote([
        updated.length ? tr("Mis à jour : {0}.", updated.map((item) => `${item.label} ${item.to || ""}`.trim()).join(", ")) : null,
        ...failed.map((item) => item.error),
        !updated.length && !failed.length ? tr("Rien à mettre à jour.") : null,
      ].filter(Boolean).join(" "));
    } catch (reason) { setNote(reason.message); }
    finally { setBusy(false); window.dispatchEvent(new Event("noyau:engines-changed")); onDone?.(); }
  }
  // Nothing to update: the per-engine rows already say so; a disabled button would only repeat it.
  if (!count && !busy && !plan.running && !note) return null;
  return <div className="update-all-engines">
    <button type="button" className={count ? "primary" : "ghost"} disabled={busy || plan.running || !count} title={title} onClick={run}>
      {busy || plan.running ? tr("Mise à jour de tous les moteurs…") : count ? tr("Tout mettre à jour ({0})", count) : tr("Tous les moteurs sont à jour")}
    </button>
    {count > 0 && !busy && <small>{update.map(planLine).join(" · ")}</small>}
    {note && <small role="status">{note}</small>}
    {(count > 0 || busy) && <small className="form-hint">{tr("Les agents déjà lancés gardent leur version jusqu'à leur relance.")}</small>}
  </div>;
}
