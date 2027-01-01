// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { QuietMenu } from "./quiet-menu.jsx";
import { gridStyle, hueOf, splitViews, useSidebarDisplay, useSidebarFavorites } from "./sidebar-favorites.js";

const loadEdit = () => import("./calm-views-edit.jsx");
const CalmViewsEdit = lazyPart(loadEdit);

const BADGE_MAX = 99;
const Badge = ({ count }) => <b className="nav-badge">{count > BADGE_MAX ? `${BADGE_MAX}+` : count}</b>;
const nameOf = (item) => item.badge ? `${item.label}, ${item.badge.title}` : item.label;

// Views of the calm desktop sidebar: the favourites, then More. Edit replaces the menu in the same floating panel.
export function CalmViews({ items, view, layout, onLayout, onView, storageKey, dockLabel, dockName, onDock }) {
  const [pins, savePins] = useSidebarFavorites(storageKey);
  const [display, saveDisplay] = useSidebarDisplay(`${storageKey}-display`);
  const [isEditing, setIsEditing] = useState(false);
  const nav = useRef(null);
  const split = splitViews(items, { pins, hidden: layout.hidden, view });
  const { favorites, others, more } = split;
  const isIcons = display.layout === "icons";
  const look = [display.layout !== "list" && `is-grid is-${display.layout}`, display.layout === "columns" && display.columns > 2 && "is-tight", isIcons && display.hasNames && "has-names", display.hasColors && "has-colors"].filter(Boolean).join(" ");
  const waiting = more.reduce((sum, item) => sum + (item.badge ? item.badge.count : 0), 0);
  const currentInMore = others.find((item) => item.id === view);
  const moreLabel = [currentInMore ? `${tr("shell.more")}: ${currentInMore.label}` : tr("shell.more"), ...more.map((item) => item.badge?.title)].filter(Boolean).join(", ");

  const edit = (close) => <React.Suspense fallback={<p className="nycl-menu-note" role="status">{tr("common.loading")}</p>}>
    <CalmViewsEdit {...{ nav, items, split, pins, savePins, layout, onLayout, display, saveDisplay, close, dockLabel, dockName, onDock }} />
  </React.Suspense>;
  const menu = (close) => <>
    <div className="nycl-menu-head" role="presentation"><span>{tr("shell.more")}</span><button type="button" role="menuitem" onPointerEnter={loadEdit} onFocus={loadEdit} onClick={() => setIsEditing(true)}>{tr("common.edit")}</button></div>
    {more.map((item, index) => <button type="button" role="menuitem" key={item.id} data-nav-id={item.id} data-menu-first={index === 0 || undefined} aria-current={item.id === view ? "page" : undefined} title={item.badge?.title} onClick={() => { close(); onView(item.id); }}>{item.icon}<span>{item.label}</span>{item.badge && <Badge count={item.badge.count} />}</button>)}
    {more.length === 0 && <p className="nycl-menu-note">{tr("shell.allViewsInSidebar")}</p>}
  </>;
  return <nav ref={nav} className={`nycl-nav ${look}`.trim()} style={gridStyle(display)} aria-label={tr("shell.views")}>
    {favorites.length > 0 && <div className="nycl-favorites">{favorites.map((item) => <button type="button" key={item.id} className="nycl-view" style={display.hasColors ? { "--nycl-hue": `var(--ny-hue-${hueOf(item.id)})` } : undefined} data-nav-id={item.id} data-tour={item.id === "projects" ? "projects" : undefined} aria-current={item.id === view ? "page" : undefined} aria-label={nameOf(item)} title={isIcons ? undefined : nameOf(item)} data-tip={isIcons ? nameOf(item) : undefined} onClick={() => onView(item.id)}>{item.icon}<bdi>{item.label}</bdi>{item.badge && <Badge count={item.badge.count} />}</button>)}</div>}
    <QuietMenu tour={favorites.some((item) => item.id === "projects") ? undefined : "projects"} className={`nycl-view nycl-more${currentInMore ? " is-on" : ""}`} isPanel={isEditing} keep={nav} onClose={() => setIsEditing(false)} menuClassName={isEditing ? "nycl-edit" : ""} title={isEditing ? tr("shell.customizeMenu") : tr("shell.more")} tip={isIcons ? moreLabel : undefined} label={moreLabel}
      trigger={<><span aria-hidden="true"><AppIcon name="more" size={16}/></span><bdi>{tr("shell.more")}</bdi>{currentInMore && <small>{currentInMore.label}</small>}{waiting > 0 && <Badge count={waiting} />}</>}>{isEditing ? edit : menu}</QuietMenu>
  </nav>;
}
