// SPDX-License-Identifier: AGPL-3.0-only
// Phone header of an agent that works on its own: its state is the second line under the name, and the whole block opens a sheet.
import "./head-line.css";
import React, { useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Button } from "../ui/button.jsx";
import { BottomSheet } from "./bottom-sheet.jsx";

// children receives close(), for what leads back to the conversation. onSwitchAgent: the name no longer opens the agents, the sheet does.
export function HeadLine({ slot, tone, label, title, onSwitchAgent = null, children }) {
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);
  if (!slot) return null;
  return <>
    {createPortal(
      <button type="button" className="ny-head-line" data-tone={tone} aria-haspopup="dialog" aria-expanded={isOpen} aria-label={`${title} · ${label}`} onClick={() => setIsOpen(true)} data-testid="thread-head-line">
        <i aria-hidden="true" /><span role="status">{label}</span>
      </button>, slot)}
    <BottomSheet open={isOpen} onClose={close} title={title} className="ny-head-sheet">
      {children(close)}
      {onSwitchAgent && <Button variant="ghost" block icon={<AppIcon name="swap" size={16} />} onClick={() => { close(); onSwitchAgent(); }}>{tr("terminal.switchAgent")}</Button>}
    </BottomSheet>
  </>;
}
