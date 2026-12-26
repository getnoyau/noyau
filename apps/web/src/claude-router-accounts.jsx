// SPDX-License-Identifier: AGPL-3.0-only
// "Provider" Claude accounts: Claude Code goes through OpenRouter or an Anthropic-compatible API.
// The key goes to the server only once; it is never read back or shown.
import React, { useState } from "react";
import { tr, trKey } from "./i18n.js";
import { useStillOpen } from "./ui/refused-saves.jsx";
import { keepsStoredKey } from "../../../packages/shared/stored-key.js";

const PRESETS = [["openrouter", "OpenRouter"], ["custom", trKey("misc.compatibleApi")]];

function RouterFields({ value, onChange, keyRequired, keyLost }) {
  const set = (key) => (event) => onChange({ ...value, [key]: event.target.value });
  return <>
    <select aria-label={tr("common.provider")} value={value.preset} onChange={set("preset")}>{PRESETS.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select>
    {value.preset === "custom" && <input aria-label={tr("claude.apiAddress")} placeholder="https://… ou http://localhost:3456" value={value.baseUrl} onChange={set("baseUrl")}/>}
    <input aria-label={tr("claude.apiKey")} type="password" autoComplete="off" placeholder={keyRequired ? tr("claude.apiKey") : keyLost ? tr("common.keyAgainNewAddress") : tr("claude.newKeyEmptyUnchanged")} value={value.token} onChange={set("token")}/>
    <input aria-label={tr("claude.modelOptional")} placeholder={tr("claude.modelOptional")} maxLength={120} value={value.model} onChange={set("model")}/>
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
  if (!open) return <button type="button" className="ghost" onClick={() => setOpen(true)}>{tr("claude.addOpenrouterCompatibleApi")}</button>;
  return <form className="engine-row-actions claude-router-form" onSubmit={submit}>
    <input aria-label={tr("common.claudeAccountName")} placeholder={tr("common.claudeAccountName")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}/>
    <RouterFields value={value} onChange={setValue} keyRequired/>
    <button className="primary" disabled={busy || !name.trim() || !value.token || (value.preset === "custom" && !value.baseUrl.trim())}>{tr("common.add")}</button>
    <button type="button" className="ghost" disabled={busy} onClick={() => { setOpen(false); setValue(empty); }}>{tr("common.cancel")}</button>
    <small>{tr("claude.claudeCodeWillSendRequests")}</small>
    {note && <small role="status">{note}</small>}
  </form>;
}

export function ClaudeRouterSummary({ router }) {
  return <small>{[router.label, router.preset === "custom" ? router.baseUrl : null, router.model || tr("claude.defaultModel")].filter(Boolean).join(" · ")}</small>;
}

export function EditClaudeRouter({ api, account, onDone, onCancel, refused }) {
  const stillOpen = useStillOpen();
  const [value, setValue] = useState({ preset: account.router.preset, baseUrl: account.router.preset === "custom" ? account.router.baseUrl : "", token: "", model: account.router.model || "" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function submit(event) {
    event.preventDefault(); setBusy(true); setNote("");
    try {
      await api(`/api/claude-accounts/${encodeURIComponent(account.id)}`, { method: "PATCH", body: JSON.stringify({ router: value }) });
      refused.settle(account.id);
      onDone?.();
    } catch (error) {
      if (stillOpen.current) setNote(error.message);
      else refused.add({ id: account.id, name: account.name, reason: error.message, secrets: [value.token] });
    } finally { setBusy(false); }
  }
  const keyLost = value.preset !== account.router.preset || (value.preset === "custom" && !keepsStoredKey(account.router.baseUrl, value.baseUrl));
  return <form className="engine-row-actions claude-router-form" onSubmit={submit}>
    <RouterFields value={value} onChange={setValue} keyLost={keyLost}/>
    <button className="primary" disabled={busy}>{tr("common.save")}</button>
    <button type="button" className="ghost" disabled={busy} onClick={onCancel}>{tr("common.cancel")}</button>
    {note && <small role="status">{note}</small>}
  </form>;
}
