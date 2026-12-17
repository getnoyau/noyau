// SPDX-License-Identifier: AGPL-3.0-only
import React, { createContext, useContext } from "react";
import { createPortal } from "react-dom";

// Header slot of the enclosing SettingsSection: null until it mounts, undefined outside any section.
export const SectionSlotContext = createContext(undefined);

// A section's own actions (at most one primary), drawn in the section header next to the title.
// Outside a SettingsSection (setup guide, dialogs) they stay where they are written.
export function SectionActions({ children }) {
  const slot = useContext(SectionSlotContext);
  if (slot === undefined) return <div className="ny-section-actions-inline">{children}</div>;
  return slot ? createPortal(children, slot) : null;
}
