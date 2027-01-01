// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { lazyComponent } from "./lazy-component.jsx";
import { discardShare, listShares, readShareFile, watchShares } from "./share-inbox.js";

// Downloaded when something is shared: ShareHost only runs online.
const ShareSheet = lazyComponent(() => import("./share-sheet.jsx"), "ShareSheet");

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
export function ShareHost({ sessions, projects, recent, api, renderAgentIcon, onOpenAgent }) {
  const [shares, setShares] = useState([]);
  const refresh = useCallback(() => { listShares().then(setShares).catch(() => {}); }, []);

  useEffect(() => { stripShareParam(); refresh(); return watchShares(refresh); }, [refresh]);

  const share = shares[0];
  if (!share) return null;

  const drop = async (item) => { await discardShare(item); setShares((old) => old.filter((entry) => entry.id !== item.id)); };
  const onSent = async (sessionId, text) => {
    await api(`/api/sessions/${encodeURIComponent(sessionId)}/message`, {
      method: "POST",
      body: JSON.stringify({ text, steer: true }),
    });
    onOpenAgent(sessionId);
    await drop(share);
  };

  return <ShareSheet share={share} sessions={sessions} projects={projects} recent={recent} api={api} readFile={readShareFile} renderAgentIcon={renderAgentIcon}
    onSent={onSent} onClose={() => drop(share)} onCancel={() => drop(share)} onLater={() => drop(share)} />;
}
