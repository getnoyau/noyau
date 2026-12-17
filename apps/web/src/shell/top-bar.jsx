// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";

// 52 px top bar: title (+ subtle context), search, To handle, one main action. Main pages leave the title to PageHead.
// Team and fullscreen go through the palette (Ctrl K) to keep the bar calm.
export function TopBar({ title, subtitle, note, onMenu, actionLabel, onAction, actionSlot, inboxSlot, onBack, backLabel }) {
  return (
    <header className="topbar ny-topbar">
      <button type="button" className="icon-button menu-button" onClick={onMenu} aria-label={tr("common.menu")}><AppIcon name="list" size={18}/></button>
      {onBack && <button type="button" className="ghost ny-topbar-back" onClick={onBack} aria-label={backLabel || tr("common.back")} title={backLabel || tr("common.back")}><AppIcon name="chevron-left" size={16}/><span>{tr("common.back")}</span></button>}
      {(title || note) && <div className="ny-topbar-title">
        {title && <h2>{title}</h2>}
        {note ? <p className="native-header-network">{note}</p> : subtitle && <p>{subtitle}</p>}
      </div>}
      <div className="top-actions ny-topbar-actions">
        <button type="button" className="ghost palette-open-button ny-topbar-search" data-tour="search" onClick={() => window.dispatchEvent(new Event("noyau:palette"))} title={tr("common.searchControlNoyauAiCtrl")}><AppIcon name="search" size={15}/><span>{tr("common.search")}</span><kbd>Ctrl K</kbd></button>
        {inboxSlot}
        {actionSlot}
        {!actionSlot && onAction && <button type="button" className="primary ny-topbar-primary" onClick={onAction}><AppIcon name="plus" size={15}/><span>{actionLabel}</span></button>}
      </div>
    </header>
  );
}
