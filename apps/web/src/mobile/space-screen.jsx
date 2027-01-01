// SPDX-License-Identifier: AGPL-3.0-only
import React, { useMemo, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { useLongPress } from "./long-press.js";
import { filterTiles } from "./nav-pins.js";
import { ScreenPillSlot } from "../screen-control/pill-slot.jsx";
import "./space.css";

// Noyau logo (heart and two orbits), same drawing as public/icon.svg.
export const NyMark = ({ className = "" }) => <svg className={`ny-mark-glyph ${className}`} viewBox="88 88 336 336" aria-hidden="true"><circle cx="256" cy="256" r="64" /><g transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222" /><path d="M256 404a148 148 0 0 1-128-222" /></g></svg>;

const PATHS = {
  missions: <path d="M5 21V3.5M5 4.5h14l-3 4.5 3 4.5H5" />,
  projects: <path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.6l2.2 2.4h7.8A2.2 2.2 0 0 1 21 9.6v8.2a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 17.8z" />,
  todos: <><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><path d="m8 12.2 2.8 2.8L16.2 9" /></>,
  notes: <><path d="M6.5 3.5h8L19 8v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5" /><path d="M9 12.5h6M9 16h4" /></>,
  files: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>,
  scheduled: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.2 2" /></>,
  plugins: <path d="M8.5 3v4M15.5 3v4M5.5 7h13v3a6.5 6.5 0 0 1-13 0zM12 16.5V21" />,
  shared: <><circle cx="18" cy="5.5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="18.5" r="2.5" /><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1" /></>,
  quotas: <><path d="M5.6 18.4a9 9 0 1 1 12.8 0" /><path d="m12 12 3.6-3.6" /><circle cx="12" cy="12" r="1.4" /></>,
  admin: <><path d="M12 3 4.5 6v5.8c0 4.6 3.2 7.9 7.5 9.2 4.3-1.3 7.5-4.6 7.5-9.2V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></>,
  playbooks: <><path d="M5 4.5h10.5L19 8v11.5H5z" /><path d="M9 10h6M9 13.5h6M9 17h3" /></>,
  skills: <path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />,
  home: <path d="M3.5 10.2 12 3.5l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.2v-5.8H9.2v5.8H5A1.5 1.5 0 0 1 3.5 19z" />,
  space: <><circle cx="7.2" cy="7.2" r="3.4" /><circle cx="16.8" cy="7.2" r="3.4" /><circle cx="7.2" cy="16.8" r="3.4" /><circle cx="16.8" cy="16.8" r="3.4" /></>,
  menu: <path d="M4 8h16M4 16h10" />,
  gear: <><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></>,
  close: <path d="M7 7l10 10M17 7 7 17" />,
  pin: <path d="M9 3.5h6M10 3.5v6L7 13h10l-3-3.5v-6M12 13v7.5" />,
};

export function SpaceGlyph({ name, className = "" }) {
  if (name === "agents") return <NyMark className={className} />;
  return <svg className={`ny-space-glyph ${className}`} viewBox="0 0 24 24" aria-hidden="true">{PATHS[name] || PATHS.space}</svg>;
}

function Tile({ tile, pinned, onPin }) {
  const press = useLongPress(() => onPin(tile));
  const count = tile.count != null && tile.count !== "" && tile.count !== 0 ? tile.count : null;
  return <button type="button" className="ny-space-tile" data-tile={tile.id} data-hue={tile.hue || tile.id} aria-description={pinned ? tr("mobile.pinnedBar") : undefined}
    onClick={tile.onOpen} onPointerDown={press.onPointerDown} onPointerMove={press.onPointerMove} onPointerUp={press.onPointerUp} onPointerCancel={press.onPointerCancel} onClickCapture={press.onClickCapture}
    onContextMenu={(event) => press.onContextMenu(event, (native) => { native.preventDefault(); onPin(tile); })}>
    <span className="ny-space-tile-head"><b>{tile.label}</b>{count != null && <em>{count}</em>}{tile.dot && <i className="ny-update-pin inline" aria-hidden="true" />}</span>
    <span className="ny-space-tile-icon">{tile.glyph || <SpaceGlyph name={tile.icon || tile.id} />}{pinned && <span className="ny-space-tile-pinned"><SpaceGlyph name="pin" /></span>}</span>
  </button>;
}

// Menu entries (Playbooks, Skills, Settings, Help, plugin pages) only show while searching, as rows under the tiles.
export function SpaceScreen({ tiles, entries = [], pins, onPin, onMenu, onSettings }) {
  const [query, setQuery] = useState("");
  const input = useRef(null);
  const visible = useMemo(() => filterTiles(tiles, query), [tiles, query]);
  const found = useMemo(() => (query.trim() ? filterTiles(entries, query) : []), [entries, query]);
  const results = [...visible, ...found];
  return <section className="ny-m-screen ny-space" aria-label={tr("common.space")}>
    <header className="ny-space-top">
      <button type="button" className="ny-round-button" onClick={onMenu} aria-label={tr("common.menu")}><SpaceGlyph name="menu" /></button>
      <ScreenPillSlot />
      <button type="button" className="ny-round-button" onClick={onSettings} aria-label={tr("common.settings")}><SpaceGlyph name="gear" /></button>
    </header>
    <div className="ny-space-grid">
      {visible.map((tile) => <Tile key={tile.id} tile={tile} pinned={pins.includes(tile.id)} onPin={onPin} />)}
    </div>
    {found.length > 0 && <div className="ny-sheet-list ny-space-entries">
      {found.map((entry) => <button type="button" key={entry.id} className="ny-sheet-row" data-entry={entry.id} onClick={entry.onOpen}>
        <span className="ny-sheet-row-icon">{entry.glyph}</span><span className="ny-sheet-row-text"><b>{entry.label}</b></span>
      </button>)}
    </div>}
    {!results.length && <p className="ny-m-empty">{tr("mobile.noModuleMatches")}</p>}
    {!query.trim() && <p className="ny-space-hint">{tr("mobile.longPressPinBar")}</p>}
    <form className="ny-space-search ny-float-field" role="search" onSubmit={(event) => { event.preventDefault(); if (results.length === 1) results[0].onOpen(); }}>
      <SpaceGlyph name="search" />
      <input ref={input} type="text" inputMode="search" autoComplete="off" autoCorrect="off" spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("common.search")} aria-label={tr("mobile.searchModule")} enterKeyHint="go" />
      {query && <button type="button" className="ny-round-button ghost" onClick={() => { setQuery(""); input.current?.focus(); }} aria-label={tr("common.clearSearch")}><SpaceGlyph name="close" /></button>}
    </form>
  </section>;
}
