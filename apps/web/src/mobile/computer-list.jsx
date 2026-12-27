// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { forgetServer, knownServers } from "../known-servers.js";

const host = (origin) => origin.replace(/^https:\/\//, "");

// The computers one tap away: those announcing Noyau on this Wi-Fi first, then those used before.
// `current` is the one in use; `hidden` leaves it out entirely when the screen is already about it.
export function ComputerList({ pairing, current, hidden, onPick }) {
  const [found, setFound] = useState([]);
  const [searching, setSearching] = useState(Boolean(pairing));
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(() => knownServers());
  const [editing, setEditing] = useState(false);
  const search = useCallback(async () => {
    if (!pairing) return;
    setSearching(true); setFailed(false);
    try { setFound(await pairing.discover()); } catch { setFailed(true); setFound([]); } finally { setSearching(false); }
  }, [pairing]);
  useEffect(() => { void search(); }, [search]);
  const nearby = new Set(found.map((server) => server.origin));
  const forgettable = new Set(saved.filter((server) => server.origin !== current).map((server) => server.origin));
  const rows = [...found, ...saved.filter((server) => !nearby.has(server.origin) && server.origin !== current)].filter((server) => server.origin !== hidden);
  const canEdit = rows.some((server) => forgettable.has(server.origin));
  const forget = (origin) => { forgetServer(origin); setSaved(knownServers()); };

  return <section className="native-computers" aria-label={tr("mobile.computers")} aria-busy={searching}>
    {canEdit && <button type="button" className="native-welcome__inline native-computers__edit" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? tr("mobile.editDone") : tr("mobile.editList")}</button>}
    {rows.length > 0 && <ul>{rows.map((server) => <li key={server.origin}>
      <button type="button" className="native-computers__row" onClick={() => onPick(server)}>
        <AppIcon name="screen" size={20} />
        <span><strong>{server.name}</strong><small>{host(server.origin)}{nearby.has(server.origin) && ` · ${tr("mobile.wiFi")}`}</small></span>
        <AppIcon name="chevron" size={16} />
      </button>
      {editing && forgettable.has(server.origin) && <button type="button" className="native-computers__forget" aria-label={tr("mobile.forgetComputer", server.name)} title={tr("mobile.forgetComputer", server.name)} onClick={() => forget(server.origin)}><AppIcon name="close" size={16} /></button>}
    </li>)}</ul>}
    {pairing && searching && <p className="native-computers__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("mobile.lookingNoyauWiFi")}</p>}
    {pairing && !searching && found.length === 0 && <p className="native-computers__status">
      <span>{failed ? tr("mobile.searchFailedAllowLocalNetwork") : tr("mobile.noNoyauFoundWiFi")}</span>
      <button type="button" className="native-welcome__inline" onClick={search}>{tr("mobile.searchAgain")}</button>
    </p>}
  </section>;
}
