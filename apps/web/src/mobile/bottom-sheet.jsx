// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { Modal } from "../ui/modal.jsx";

// Phone bottom sheet (Projets, Plus, Nouveau): the shared Modal as a sheet, list content in .ny-sheet-body.
export function BottomSheet({ open, onClose, title, label, children, className = "", full = false, footer = null }) {
  return <Modal open={open} onClose={onClose} title={title} label={label || title} size="sm" footer={footer} phone={full ? "full" : "sheet"}
    className={`ny-sheet${className ? ` ${className}` : ""}`} bodyClassName="ny-sheet-body">
    {children}
  </Modal>;
}
