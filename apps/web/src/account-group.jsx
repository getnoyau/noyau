// SPDX-License-Identifier: AGPL-3.0-only
// One engine inside the "Accounts" section: its name, a + that opens the add form, its account rows.
// Every engine (Claude, Codex, Antigravity, the others) uses this same frame.
import React, { useState } from "react";
import "./account-group.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { Chip } from "./setup-accounts.jsx";

export function AccountsSection({ children }) {
  return <article className="setting-select-row module-settings engine-settings nyaccts" id="comptes"><span className="setting-symbol"><AppIcon name="settings"/></span><div>{children}</div></article>;
}

export function AddAccountForm({ label, placeholder, busy, onSubmit, onCancel }) {
  const [name, setName] = useState("");
  return <form className="engine-row-actions nyaccts-add" onSubmit={(event) => { event.preventDefault(); void Promise.resolve(onSubmit(name.trim())).then((added) => { if (added !== false) setName(""); }); }}>
    <input aria-label={label} placeholder={placeholder || label} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} autoFocus/>
    <button className="primary" disabled={busy || !name.trim()}>{tr("common.addAccount")}</button>
    <button type="button" className="ghost" onClick={onCancel}>{tr("common.cancel")}</button>
  </form>;
}

// `addForm(close)` renders the form under the header; without it the group has no + (nothing can be added).
export function AccountGroup({ engine, label, className = "", note, addForm, empty, children }) {
  const [adding, setAdding] = useState(false);
  const close = () => setAdding(false);
  return <div className={`nyaccts-group ${className}`} data-engine={engine}>
    <div className="nyaccts-head">
      <span className="nysub-engine">{label}</span>{note && <small className="nyaccts-note">{note}</small>}
      {addForm && <button type="button" className="ghost nyaccts-icon" aria-expanded={adding} aria-label={tr("accounts.addAccountTo", label)} title={tr("accounts.addAccountTo", label)} onClick={() => setAdding(!adding)}><AppIcon name="plus" size={16}/></button>}
    </div>
    {adding && addForm?.(close)}
    {children}
    {empty}
  </div>;
}

/** "Weekly: 64% left", one part per window that was read. */
export const quotaText = (quota) => (quota || []).filter((window) => Number.isFinite(window.remainingPercent)).map((window) => tr("common.left2", window.label, window.remainingPercent)).join(" · ");

// One status pill for every engine: tone is ok, warn, danger or "" (neutral).
export function AccountStatus({ tone = "", children }) {
  return <Chip ok={tone === "ok"} warn={tone === "warn"} danger={tone === "danger"}>{children}</Chip>;
}

// Folded list (engines not installed): a plain disclosure row, same look as the other settings rows.
export function FoldedList({ label, children }) {
  const [open, setOpen] = useState(false);
  return <div className="nyaccts-fold" data-open={open}>
    <button type="button" className="ghost nyaccts-fold-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><AppIcon name="chevron" size={16}/><span>{label}</span></button>
    {open && children}
  </div>;
}

export function RemoveAccountButton({ name, disabled, onClick }) {
  const label = tr("accounts.removeAccountNamed", name);
  return <button type="button" className="ghost nyaccts-icon nyaccts-remove" aria-label={label} title={label} disabled={disabled} onClick={onClick}><AppIcon name="minus" size={16}/></button>;
}
