// SPDX-License-Identifier: AGPL-3.0-only
// Edit panel of the sidebar views, loaded when it opens: how the favourites are laid out, which ones, and their order.
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Segmented } from "../ui/segmented.jsx";
import { startNavDrag } from "./nav-layout.js";
import { COLUMN_COUNTS, ICON_COLUMN_COUNTS, takePlace, toggleFavorite } from "./sidebar-favorites.js";
import "./calm-views-edit.css";

const FAVORITES = ".nycl-favorites [data-nav-id]";
const numbers = (counts) => counts.map((count) => ({ value: count, label: count ? String(count) : tr("common.auto") }));

export default function CalmViewsEdit({ nav, items, split, pins, savePins, layout, onLayout, display, saveDisplay, close, dockLabel, dockName, onDock }) {
  const { chosen, favorites, others } = split;
  const panel = useRef(null);
  const [dragging, setDragging] = useState(null);
  const star = (id) => {
    savePins(toggleFavorite(chosen, id));
    if (layout.hidden.includes(id)) onLayout({ ...layout, hidden: layout.hidden.filter((other) => other !== id) });
  };
  // A view moves inside its own part: the sidebar, or the rest.
  const place = (id, overId) => {
    const isFavorite = favorites.some((item) => item.id === id);
    if (!overId || isFavorite !== favorites.some((item) => item.id === overId)) return;
    if (isFavorite) savePins(takePlace(chosen, id, overId));
    else onLayout({ ...layout, order: takePlace(items.map((item) => item.id), id, overId) });
  };
  const latestPlace = useRef(place);
  latestPlace.current = place;
  const drag = (event, id) => startNavDrag(event, id, { onStart: () => setDragging(id), onOver: (overId) => latestPlace.current(id, overId), onEnd: () => setDragging(null) });

  // While the panel is open the favourites themselves are moved, not opened: by drag, or by arrows in the two directions of the grid.
  useEffect(() => {
    const bar = nav.current;
    if (!bar) return undefined;
    const buttons = () => [...bar.querySelectorAll(FAVORITES)];
    const controls = () => [...panel.current.querySelectorAll("button")].filter((button) => button.tabIndex >= 0);
    panel.current.querySelector("[aria-checked=true]")?.focus({ preventScroll: true });
    const onPointerDown = (event) => {
      const button = event.target.closest(FAVORITES);
      if (!button) return;
      button.focus({ preventScroll: true });
      drag({ button: event.button, pointerId: event.pointerId, currentTarget: button, preventDefault: () => event.preventDefault() }, button.dataset.navId);
    };
    const onClick = (event) => { if (event.target.closest(FAVORITES)) { event.preventDefault(); event.stopPropagation(); } };
    const onKeyDown = (event) => {
      const list = buttons();
      const at = list.indexOf(event.target.closest(FAVORITES));
      if (at < 0) return;
      if (event.key === "Tab" && at === (event.shiftKey ? 0 : list.length - 1)) { event.preventDefault(); controls().at(event.shiftKey ? -1 : 0)?.focus(); return; }
      const top = list[0].getBoundingClientRect().top;
      const perRow = list.filter((button) => Math.abs(button.getBoundingClientRect().top - top) < 1).length;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -perRow, ArrowDown: perRow }[event.key];
      if (!step) return;
      event.preventDefault();
      const { navId } = list[at].dataset;
      latestPlace.current(navId, list[at + step]?.dataset.navId);
      requestAnimationFrame(() => buttons().find((button) => button.dataset.navId === navId)?.focus());
    };
    const onPanelKeyDown = (event) => {
      if (event.key !== "Tab" || document.activeElement !== controls().at(event.shiftKey ? 0 : -1)) return;
      const next = buttons().at(event.shiftKey ? -1 : 0);
      if (next) { event.preventDefault(); next.focus(); }
    };
    const box = panel.current;
    bar.dataset.moving = "";
    bar.addEventListener("pointerdown", onPointerDown);
    bar.addEventListener("click", onClick, true);
    bar.addEventListener("keydown", onKeyDown);
    box.addEventListener("keydown", onPanelKeyDown);
    return () => {
      delete bar.dataset.moving;
      bar.removeEventListener("pointerdown", onPointerDown);
      bar.removeEventListener("click", onClick, true);
      bar.removeEventListener("keydown", onKeyDown);
      box.removeEventListener("keydown", onPanelKeyDown);
    };
  }, [nav]);

  // A narrow sidebar shows fewer columns than asked: said here, or the choice would seem to do nothing.
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    const asked = display.layout === "columns" ? display.columns : display.layout === "icons" ? display.iconColumns : 0;
    setIsNarrow(Boolean(nav.current) && getComputedStyle(nav.current).gridTemplateColumns.split(" ").length < asked);
  }, [nav, display]);

  const edited = [...favorites, ...others];
  const onGripKey = (event, index) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    place(edited[index].id, edited[index + (event.key === "ArrowUp" ? -1 : 1)]?.id);
  };
  const isChanged = pins !== null || layout.order.length > 0 || layout.hidden.length > 0;
  const set = (change) => saveDisplay({ ...display, ...change });
  const isIcons = display.layout === "icons";
  const option = (label, control) => <div className="nycl-option"><span aria-hidden="true">{label}</span>{control}</div>;
  return <div className="nycl-edit-body" ref={panel}>
    <div className="nycl-edit-bar">
      <Segmented size="sm" label={tr("shell.sidebarDisplay")} value={display.layout} onChange={(next) => set({ layout: next })} options={[{ value: "list", label: tr("common.list") }, { value: "columns", label: tr("shell.columns") }, { value: "icons", label: tr("shell.icons") }]} />
      <button type="button" className="nycl-text" onClick={close}>{tr("common.done")}</button>
    </div>
    <div className="nycl-options">
      {display.layout === "columns" && option(tr("shell.columns"), <Segmented size="sm" label={tr("shell.columnCount")} value={display.columns} onChange={(columns) => set({ columns })} options={numbers(COLUMN_COUNTS)} />)}
      {isIcons && option(tr("shell.columns"), <Segmented size="sm" label={tr("shell.columnCount")} value={display.iconColumns} onChange={(iconColumns) => set({ iconColumns })} options={numbers(ICON_COLUMN_COUNTS)} />)}
      {isIcons && option(tr("shell.namesUnderIcons"), <Segmented size="sm" label={tr("shell.namesUnderIcons")} value={display.hasNames} onChange={(hasNames) => set({ hasNames })} options={[{ value: false, label: tr("common.no") }, { value: true, label: tr("common.yes") }]} />)}
      {option(tr("shell.colour"), <Segmented size="sm" label={tr("shell.colour")} value={display.hasColors} onChange={(hasColors) => set({ hasColors })} options={[{ value: false, label: tr("shell.grey") }, { value: true, label: tr("shell.inColour") }]} />)}
    </div>
    {isNarrow && <p className="nycl-menu-note" role="status">{tr("shell.widenForColumns")}</p>}
    <p className="nycl-menu-note">{tr("shell.starHint")}</p>
    <ul className="ny-nav-edit">{edited.map((item, index) => {
      const isOn = index < favorites.length;
      return <li key={item.id} data-nav-id={item.id} className={`${dragging === item.id ? "is-dragging" : ""}${index > 0 && index === favorites.length ? " is-rest" : ""}`}>
        <button type="button" className="nycl-icon nycl-grip" aria-label={tr("common.move2", item.label)} title={tr("shell.dragUseUpDownArrows")} onPointerDown={(event) => drag(event, item.id)} onKeyDown={(event) => onGripKey(event, index)}><AppIcon name="grip" size={14}/></button>
        {item.icon}<bdi>{item.label}</bdi>
        <button type="button" className="nycl-icon nycl-star" aria-pressed={isOn} aria-label={tr("shell.keepInSidebar", item.label)} title={tr(isOn ? "shell.removeFromSidebar" : "shell.addToSidebar")} onClick={() => star(item.id)}><AppIcon name="star" size={15}/></button>
      </li>;
    })}</ul>
    {(onDock || isChanged) && <div className="nycl-edit-bar">
      {onDock && <button type="button" className="nycl-text" aria-label={dockLabel} onClick={onDock}>{dockName}</button>}
      {isChanged && <button type="button" className="nycl-text" onClick={() => { savePins(null); onLayout({ order: [], hidden: [] }); }}>{tr("shell.reset")}</button>}
    </div>}
  </div>;
}
