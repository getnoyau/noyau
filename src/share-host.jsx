// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { ShareSheet } from "./share-sheet.jsx";
import { discardShare, listShares, readShareFile, watchShares } from "./share-inbox.js";

// The PWA share target lands on /?share=<id>; the share itself already sits in Cache Storage.
function stripShareParam() {
  try {
    const params = new URLSearchParams(location.search);
    if (!params.has("share")) return;
    params.delete("share");
    const search = params.toString();
    history.replaceState(history.state, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash}`);
  } catch { /* history unavailable */ }
}

// Mounted only once signed in and online: shares wait on the device across login and offline time.
export function ShareHost({ sessions, projects, recent, api, draftStore, renderAgentIcon, onOpenAgent }) {
  const [shares, setShares] = useState([]);
  const [later, setLater] = useState(() => new Set());
  const refresh = useCallback(() => { listShares().then(setShares).catch(() => {}); }, []);

  useEffect(() => { stripShareParam(); refresh(); return watchShares(refresh); }, [refresh]);

  const share = shares.find((item) => !later.has(item.id));
  if (!share) return null;

  const drop = async (item) => { await discardShare(item); setShares((old) => old.filter((entry) => entry.id !== item.id)); };
  const onSent = async (sessionId, text) => {
    const saved = draftStore.get(sessionId) || {};
    draftStore.set(sessionId, { ...saved, queue: [...(saved.queue || []), { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() }] });
    window.dispatchEvent(new CustomEvent("noyau:conversation-queue-changed", { detail: { sessionId } }));
    await drop(share);
    onOpenAgent(sessionId);
  };

  return <ShareSheet share={share} sessions={sessions} projects={projects} recent={recent} api={api} readFile={readShareFile} renderAgentIcon={renderAgentIcon}
    onSent={onSent} onCancel={() => drop(share)} onLater={() => setLater((old) => new Set([...old, share.id]))} />;
}
