// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import "./engine-mark.css";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";

// Fallback pictograms for engines without an official mark in engine-logo.jsx.
const MARKS = {
  codex: <><path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M10 9.5L7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/></>,
  claude: <path d="M12 3c.8 5 4 8.2 9 9-5 .8-8.2 4-9 9-.8-5-4-8.2-9-9 5-.8 8.2-4 9-9z" fill="currentColor" stroke="none"/>,
  antigravity: <><ellipse cx="12" cy="13" rx="9" ry="3.6"/><path d="M12 15V5M8.5 8.5L12 5l3.5 3.5"/></>,
  shell: <><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7 10l3 2.2L7 14.4M12.5 15h4.5"/></>,
};
const COLORS = { codex: "green", claude: "orange", antigravity: "violet", shell: "blue" };

export function EngineMark({ id, label = "", size = 20, className = "" }) {
  const mark = MARKS[id];
  return <span className={`ny-engine-mark ${COLORS[id] || "slate"} ${className}`.trim()} aria-hidden="true">
    {hasEngineLogo(id) ? <EngineLogo id={id} size={size} /> : mark ? <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{mark}</svg> : <b>{(label || id || "?").trim()[0].toUpperCase()}</b>}
  </span>;
}

// Carte de moteur : pictogramme, nom, état (prêt, quota, déconnecté, absent) et coche quand il est choisi.
export function EngineTile({ id, label, status, tone = "ok", selected = false, disabled = false, role = null, onClick, title }) {
  const pressed = role ? { role, "aria-checked": selected } : { "aria-pressed": selected };
  return <button type="button" className={`ny-engine-tile${selected ? " selected" : ""}${disabled ? " missing" : ""}`} {...pressed} disabled={disabled} onClick={onClick} title={title}>
    <span className="ny-engine-tile-top"><EngineMark id={id} label={label} /><span className="ny-engine-check">{selected && <AppIcon name="check" size={12}/>}</span></span>
    <b className="ny-engine-name">{label}</b>
    {status && <small className={`ny-engine-state ${tone}`}><i aria-hidden="true"/>{status}</small>}
  </button>;
}
