// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";

// En-tête de page de 52 px : titre (+ contexte discret), recherche, À traiter, une action principale.
// Équipe et plein écran passent par la palette (Ctrl K) pour garder la barre calme.
export function PageHeader({ title, subtitle, note, onMenu, actionLabel, onAction, actionSlot, inboxSlot, onBack, backLabel }) {
  return (
    <header className="topbar ny-topbar">
      <button type="button" className="icon-button menu-button" onClick={onMenu} aria-label={tr("Menu")}><AppIcon name="list" size={18}/></button>
      {onBack && <button type="button" className="ghost ny-topbar-back" onClick={onBack} aria-label={backLabel || tr("Retour")} title={backLabel || tr("Retour")}><AppIcon name="chevron-left" size={16}/><span>{tr("Retour")}</span></button>}
      <div className="ny-topbar-title">
        <h2>{title}</h2>
        {note ? <p className="native-header-network">{note}</p> : subtitle && <p>{subtitle}</p>}
      </div>
      <div className="top-actions ny-topbar-actions">
        <button type="button" className="ghost palette-open-button ny-topbar-search" data-tour="search" onClick={() => window.dispatchEvent(new Event("noyau:palette"))} title={tr("Chercher ou piloter Noyau avec l'IA · Ctrl+K")} aria-label={tr("Rechercher · Ctrl+K")}><AppIcon name="search" size={15}/><span>{tr("Rechercher")}</span><kbd>Ctrl K</kbd></button>
        {inboxSlot}
        {actionSlot}
        {!actionSlot && onAction && <button type="button" className="primary ny-topbar-primary" onClick={onAction}><AppIcon name="plus" size={15}/><span>{actionLabel}</span></button>}
      </div>
    </header>
  );
}
