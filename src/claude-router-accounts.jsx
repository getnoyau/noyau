// SPDX-License-Identifier: AGPL-3.0-only
// Comptes Claude « fournisseur » : Claude Code passe par OpenRouter ou une API compatible Anthropic.
// La clé part une seule fois vers le serveur ; elle n'est jamais relue ni affichée.
import React, { useState } from "react";
import { tr } from "./i18n.js";

const PRESETS = [["openrouter", "OpenRouter"], ["custom", "API compatible"]];

function RouterFields({ value, onChange, keyRequired }) {
  const set = (key) => (event) => onChange({ ...value, [key]: event.target.value });
  return <>
    <select aria-label={tr("Fournisseur")} value={value.preset} onChange={set("preset")}>{PRESETS.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select>
    {value.preset === "custom" && <input aria-label={tr("Adresse de l'API")} placeholder="https://… ou http://localhost:3456" value={value.baseUrl} onChange={set("baseUrl")}/>}
    <input aria-label={tr("Clé d'API")} type="password" autoComplete="off" placeholder={keyRequired ? tr("Clé d'API") : tr("Nouvelle clé (vide = inchangée)")} value={value.token} onChange={set("token")}/>
    <input aria-label={tr("Modèle (facultatif)")} placeholder={tr("Modèle (facultatif)")} maxLength={120} value={value.model} onChange={set("model")}/>
  </>;
}

const empty = { preset: "openrouter", baseUrl: "", token: "", model: "" };

export function AddClaudeRouterAccount({ api, onDone }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [value, setValue] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function submit(event) {
    event.preventDefault(); setBusy(true); setNote("");
    try {
      await api("/api/claude-accounts", { method: "POST", body: JSON.stringify({ name, router: value }) });
      setName(""); setValue(empty); setOpen(false); onDone?.();
    } catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  if (!open) return <button type="button" className="ghost" onClick={() => setOpen(true)}>{tr("Ajouter OpenRouter ou une API compatible")}</button>;
  return <form className="engine-row-actions claude-router-form" onSubmit={submit}>
    <input aria-label={tr("Nom du compte Claude")} placeholder={tr("Nom du compte Claude")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}/>
    <RouterFields value={value} onChange={setValue} keyRequired/>
    <button className="primary" disabled={busy || !name.trim() || !value.token || (value.preset === "custom" && !value.baseUrl.trim())}>{tr("Ajouter")}</button>
    <button type="button" className="ghost" disabled={busy} onClick={() => { setOpen(false); setValue(empty); }}>{tr("Annuler")}</button>
    <small>{tr("Claude Code enverra les requêtes à ce fournisseur avec sa clé. La clé est enregistrée dans le dossier privé du compte, jamais affichée ensuite. Le fournisseur doit accepter le format de l'API Anthropic (OpenRouter, LiteLLM, claude-code-router…).")}</small>
    {note && <small role="status">{note}</small>}
  </form>;
}

export function ClaudeRouterSummary({ router }) {
  return <small>{[router.label, router.preset === "custom" ? router.baseUrl : null, router.model || tr("modèle par défaut")].filter(Boolean).join(" · ")}</small>;
}

export function EditClaudeRouter({ api, account, onDone, onCancel }) {
  const [value, setValue] = useState({ preset: account.router.preset, baseUrl: account.router.preset === "custom" ? account.router.baseUrl : "", token: "", model: account.router.model || "" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function submit(event) {
    event.preventDefault(); setBusy(true); setNote("");
    try {
      await api(`/api/claude-accounts/${encodeURIComponent(account.id)}`, { method: "PATCH", body: JSON.stringify({ router: value }) });
      onDone?.();
    } catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <form className="engine-row-actions claude-router-form" onSubmit={submit}>
    <RouterFields value={value} onChange={setValue}/>
    <button className="primary" disabled={busy}>{tr("Enregistrer")}</button>
    <button type="button" className="ghost" disabled={busy} onClick={onCancel}>{tr("Annuler")}</button>
    {note && <small role="status">{note}</small>}
  </form>;
}
