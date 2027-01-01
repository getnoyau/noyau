// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Segmented } from "../ui/segmented.jsx";
import { startNavDrag } from "./nav-layout.js";
import { QuietMenu } from "./quiet-menu.jsx";
import { splitViews, takePlace, toggleFavorite, useSidebarDisplay, useSidebarFavorites } from "./sidebar-favorites.js";

const BADGE_MAX = 99;
const Badge = ({ count }) => <b className="nav-badge">{count > BADGE_MAX ? `${BADGE_MAX}+` : count}</b>;
const nameOf = (item) => item.badge ? `${item.label}, ${item.badge.title}` : item.label;

// Views of the calm desktop sidebar: the favourites, then More. Edit replaces the menu in the same floating panel.
export function CalmViews({ items, view, layout, onLayout, onView, storageKey, dockLabel, dockName, onDock }) {
  const [pins, savePins] = useSidebarFavorites(storageKey);
  const [display, saveDisplay] = useSidebarDisplay(`${storageKey}-display`);
  const [isEditing, setIsEditing] = useState(false);
  const { chosen, favorites, others, more } = splitViews(items, { pins, hidden: layout.hidden, view });
  const isIcons = display === "icons";
  const waiting = more.reduce((sum, item) => sum + (item.badge ? item.badge.count : 0), 0);
  const currentInMore = others.find((item) => item.id === view);
  const moreLabel = [currentInMore ? `${tr("shell.more")}: ${currentInMore.label}` : tr("shell.more"), ...more.map((item) => item.badge?.title)].filter(Boolean).join(", ");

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
  const [dragging, setDragging] = useState(null);
  const drag = (event, id) => startNavDrag(event, id, { onStart: () => setDragging(id), onOver: (overId) => latestPlace.current(id, overId), onEnd: () => setDragging(null) });
  const edited = [...favorites, ...others];
  const onGripKey = (event, index) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    place(edited[index].id, edited[index + (event.key === "ArrowUp" ? -1 : 1)]?.id);
  };
  const isChanged = pins !== null || layout.order.length > 0 || layout.hidden.length > 0;
  const editRow = (item, index) => {
    const isOn = index < favorites.length;
    return <li key={item.id} data-nav-id={item.id} className={`${dragging === item.id ? "is-dragging" : ""}${index > 0 && index === favorites.length ? " is-rest" : ""}`}>
      <button type="button" className="nycl-icon nycl-grip" aria-label={tr("common.move2", item.label)} title={tr("shell.dragUseUpDownArrows")} onPointerDown={(event) => drag(event, item.id)} onKeyDown={(event) => onGripKey(event, index)}><AppIcon name="grip" size={14}/></button>
      {item.icon}<bdi>{item.label}</bdi>
      <button type="button" className="nycl-icon nycl-star" aria-pressed={isOn} aria-label={tr("shell.keepInSidebar", item.label)} title={tr(isOn ? "shell.removeFromSidebar" : "shell.addToSidebar")} onClick={() => star(item.id)}><AppIcon name="star" size={15}/></button>
    </li>;
  };
  const edit = (close) => <>
    <div className="nycl-edit-bar">
      <Segmented size="sm" label={tr("shell.sidebarDisplay")} value={display} onChange={saveDisplay} options={[{ value: "list", label: tr("common.list") }, { value: "icons", label: tr("shell.icons") }]} />
      <button type="button" className="nycl-text" onClick={close}>{tr("common.done")}</button>
    </div>
    <p className="nycl-menu-note">{tr("shell.starHint")}</p>
    <ul className="ny-nav-edit">{edited.map(editRow)}</ul>
    {(onDock || isChanged) && <div className="nycl-edit-bar">
      {onDock && <button type="button" className="nycl-text" aria-label={dockLabel} onClick={onDock}>{dockName}</button>}
      {isChanged && <button type="button" className="nycl-text" onClick={() => { savePins(null); onLayout({ order: [], hidden: [] }); }}>{tr("shell.reset")}</button>}
    </div>}
  </>;
  const menu = (close) => <>
    <div className="nycl-menu-head" role="presentation"><span>{tr("shell.more")}</span><button type="button" role="menuitem" onClick={() => setIsEditing(true)}>{tr("common.edit")}</button></div>
    {more.map((item, index) => <button type="button" role="menuitem" key={item.id} data-nav-id={item.id} data-menu-first={index === 0 || undefined} aria-current={item.id === view ? "page" : undefined} title={item.badge?.title} onClick={() => { close(); onView(item.id); }}>{item.icon}<span>{item.label}</span>{item.badge && <Badge count={item.badge.count} />}</button>)}
    {more.length === 0 && <p className="nycl-menu-note">{tr("shell.allViewsInSidebar")}</p>}
  </>;
  return <nav className={`nycl-nav${isIcons ? " is-icons" : ""}`} aria-label={tr("shell.views")}>
    {favorites.length > 0 && <div className="nycl-favorites">{favorites.map((item) => <button type="button" key={item.id} className="nycl-view" data-nav-id={item.id} data-tour={item.id === "projects" ? "projects" : undefined} aria-current={item.id === view ? "page" : undefined} aria-label={nameOf(item)} title={isIcons ? undefined : nameOf(item)} data-tip={isIcons ? nameOf(item) : undefined} onClick={() => onView(item.id)}>{item.icon}<bdi>{item.label}</bdi>{item.badge && <Badge count={item.badge.count} />}</button>)}</div>}
    <QuietMenu tour={favorites.some((item) => item.id === "projects") ? undefined : "projects"} className={`nycl-view nycl-more${currentInMore ? " is-on" : ""}`} isPanel={isEditing} onClose={() => setIsEditing(false)} menuClassName={isEditing ? "nycl-edit" : ""} title={isEditing ? tr("shell.customizeMenu") : tr("shell.more")} tip={isIcons ? moreLabel : undefined} label={moreLabel}
      trigger={<><span aria-hidden="true"><AppIcon name="more" size={16}/></span><bdi>{tr("shell.more")}</bdi>{currentInMore && <small>{currentInMore.label}</small>}{waiting > 0 && <Badge count={waiting} />}</>}>{isEditing ? edit : menu}</QuietMenu>
  </nav>;
}
