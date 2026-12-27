// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { knownServers } from "../known-servers.js";

const MAX_ROWS = 3;
const host = (origin) => origin.replace(/^https:\/\//, "");

// The computers one tap away: those announcing Noyau on this Wi-Fi first, then those used before.
export function ComputerList({ pairing, current, onPick }) {
  const [found, setFound] = useState([]);
  const [searching, setSearching] = useState(Boolean(pairing));
  const [failed, setFailed] = useState(false);
  const search = useCallback(async () => {
    if (!pairing) return;
    setSearching(true); setFailed(false);
    try { setFound(await pairing.discover()); } catch { setFailed(true); setFound([]); } finally { setSearching(false); }
  }, [pairing]);
  useEffect(() => { void search(); }, [search]);
  const nearby = new Set(found.map((server) => server.origin));
  const rows = [...found, ...knownServers().filter((server) => !nearby.has(server.origin) && server.origin !== current)].slice(0, MAX_ROWS);

  return <section className="native-computers" aria-label={tr("mobile.computers")} aria-busy={searching}>
    {rows.length > 0 && <ul>{rows.map((server) => <li key={server.origin}>
      <button type="button" className="native-computers__row" onClick={() => onPick(server)}>
        <AppIcon name="screen" size={20} />
        <span><strong>{server.name}</strong><small>{host(server.origin)}{nearby.has(server.origin) && ` · ${tr("mobile.wiFi")}`}</small></span>
        <AppIcon name="chevron" size={16} />
      </button>
    </li>)}</ul>}
    {pairing && searching && <p className="native-computers__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("mobile.lookingNoyauWiFi")}</p>}
    {pairing && !searching && found.length === 0 && <p className="native-computers__status">
      <span>{failed ? tr("mobile.searchFailedAllowLocalNetwork") : tr("mobile.noNoyauFoundWiFi")}</span>
      <button type="button" className="native-welcome__inline" onClick={search}>{tr("mobile.searchAgain")}</button>
    </p>}
  </section>;
}
