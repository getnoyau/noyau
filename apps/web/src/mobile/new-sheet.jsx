// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { newMenuGroups } from "../new-menu.jsx";
import { BottomSheet } from "./bottom-sheet.jsx";

const FEATURED = ["agent", "team"];

// Phone « + »: Agent and Team as large tiles, every other choice on one line. Same entries as the desktop menu.
export function NewSheet({ open, onClose, onPick }) {
  const items = newMenuGroups().flatMap((group) => group.items);
  const featured = FEATURED.map((id) => items.find((item) => item.id === id)).filter(Boolean);
  const rest = items.filter((item) => !FEATURED.includes(item.id));
  return <BottomSheet open={open} onClose={onClose} title={tr("common.new")} className="ny-new-sheet">
    <div className="ny-new-tiles">
      {featured.map((item) => <button type="button" key={item.id} className="ny-new-tile" data-new={item.id} onClick={() => onPick(item.id)}>
        <span className="ny-new-tile-icon"><AppIcon name={item.icon} size={24} /></span>
        <b>{item.label}</b>
        <small>{item.id === "agent" ? tr("mobile.oneTaskOneAgent") : tr("mobile.severalAgentsTogether")}</small>
      </button>)}
    </div>
    <div className="ny-sheet-list ny-new-list">
      {rest.map((item) => <button type="button" key={item.id} className="ny-sheet-row" data-new={item.id} onClick={() => onPick(item.id)}>
        <span className="ny-sheet-row-icon"><AppIcon name={item.icon} size={18} /></span><span className="ny-sheet-row-text"><b>{item.label}</b></span>
      </button>)}
    </div>
  </BottomSheet>;
}
