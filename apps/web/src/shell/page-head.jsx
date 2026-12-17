// SPDX-License-Identifier: AGPL-3.0-only
import React, { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { PageHeader } from "../ui/page-header.jsx";
import "./page-head.css";

// The shell owns the title and description of a main page; the view, mounted beside it, sends its page actions
// into the header through <PageActions>. One page is shown at a time, so one slot is enough.
let actionsSlot = null;
const listeners = new Set();
const setActionsSlot = (node) => {
  if (actionsSlot === node) return;
  actionsSlot = node;
  for (const listener of listeners) listener();
};
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const readSlot = () => actionsSlot;

export function PageHead({ title, description }) {
  return <PageHeader className="ny-page-head" title={title} description={description} actions={<div className="ny-page-actions" ref={setActionsSlot} />} />;
}

export function PageActions({ children }) {
  const slot = useSyncExternalStore(subscribe, readSlot, readSlot);
  return slot ? createPortal(children, slot) : null;
}
