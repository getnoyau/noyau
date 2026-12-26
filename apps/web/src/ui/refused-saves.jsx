// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Banner } from "./banner.jsx";
import { IconButton } from "./icon-button.jsx";
import "./refused-saves.css";

const HIDDEN = "•••";

/** The reason with every typed secret taken out: a server may repeat what it refused. */
export const withoutSecrets = (reason, secrets = []) => secrets.filter(Boolean).sort((a, b) => b.length - a.length)
  .reduce((text, secret) => text.replaceAll(secret, HIDDEN), String(reason || ""));

/** Saves refused once their form is gone. They stay until the item is saved or the message is dismissed. */
export function useRefusedSaves() {
  const [items, setItems] = useState([]);
  const settle = useCallback((id) => setItems((current) => (current.some((item) => item.id === id) ? current.filter((item) => item.id !== id) : current)), []);
  const add = useCallback(({ id, name, reason, secrets }) => setItems((current) => [...current.filter((item) => item.id !== id), { id, name, reason: withoutSecrets(reason, secrets) }]), []);
  return useMemo(() => ({ items, add, settle }), [items, add, settle]);
}

/** Ref that turns false once the form has left the screen: its own error message would not be seen. */
export function useStillOpen() {
  const isOpen = useRef(true);
  useEffect(() => { isOpen.current = true; return () => { isOpen.current = false; }; }, []);
  return isOpen;
}

export function RefusedSaves({ saves }) {
  if (!saves.items.length) return null;
  return <div className="ny-refused-saves">
    {saves.items.map((item) => <Banner key={item.id} tone="error" title={tr("common.itemNotSaved", item.name)}
      action={<IconButton size="sm" label={tr("common.dismiss")} onClick={() => saves.settle(item.id)}><AppIcon name="close" size={14} /></IconButton>}>{item.reason}</Banner>)}
  </div>;
}
