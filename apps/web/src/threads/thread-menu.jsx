// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import "./thread-menu.css";

// Thread "•••" menu: anchored popover on desktop, bottom sheet on phone (< 760 px, thread-menu.css).
// groups : [{ id, label, tiles, items: [{ id, icon, label, detail, badge, tone, phoneOnly, onSelect | panel | choice }] }]
// tiles : big shortcut buttons in a row (the actions used most), above the regular list.
// choice: { label, value, options: [{ value, label, detail, disabled }], onChange }: native list on phone, sub-page on desktop.

// Five or six tiles wrap as 3 + 2 or 3 + 3, never one lone tile under a row of four.
const tileColumns = (count) => (count === 5 || count === 6 ? 3 : Math.min(count, 4));
export function ThreadMenu({ open, anchor, onClose, label, title, subtitle, groups, panels = {} }) {
  const [view, setView] = useState(null);
  const [pos, setPos] = useState(null);
  const box = useRef(null);

  useEffect(() => { if (!open) setView(null); }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const rect = anchor?.getBoundingClientRect?.();
      // Placed under the button, right edges aligned, never leaving the screen (300 px wide, 8 px margin).
      const right = rect && Math.min(Math.max(8, Math.round(window.innerWidth - rect.right)), Math.max(8, window.innerWidth - 308));
      setPos(rect && rect.width ? { top: Math.round(Math.min(rect.bottom + 6, window.innerHeight - 160)), right } : null);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, anchor]);

  // Focus the first row on open and on each page change.
  useLayoutEffect(() => {
    if (open) [...(box.current?.querySelectorAll(".ny-tmenu-row:not(:disabled)") || [])].find((row) => row.offsetParent)?.focus({ preventScroll: true });
  }, [open, view]);

  if (!open) return null;

  const close = () => { onClose(); anchor?.focus?.({ preventScroll: true }); };
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (view) setView(null); else close();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [...box.current.querySelectorAll(".ny-tmenu-row:not(:disabled)")].filter((row) => row.offsetParent);
    if (!rows.length) return;
    event.preventDefault();
    const index = rows.indexOf(document.activeElement);
    rows[(index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus();
  };
  const pick = (item) => {
    if (item.panel) { setView(item.panel); return; }
    if (item.choice) { setView(`choice:${item.id}`); return; }
    onClose();
    item.onSelect?.();
  };

  const visibleGroups = groups.map((group) => ({ ...group, items: group.items.filter(Boolean) })).filter((group) => group.items.length);
  const choiceItem = view?.startsWith("choice:") ? visibleGroups.flatMap((group) => group.items).find((item) => `choice:${item.id}` === view) : null;
  const panel = !choiceItem && view ? panels[view] : null;
  const phoneOnlyGroup = (group) => group.items.every((item) => item.phoneOnly);

  return createPortal(
    <div className="ny-tmenu-layer">
      <div className="ny-tmenu-backdrop" onClick={close} />
      <div ref={box} className="ny-tmenu" role="dialog" aria-label={label} onKeyDown={onKey} style={pos ? { "--tm-top": `${pos.top}px`, "--tm-right": `${pos.right}px` } : undefined}>
        <span className="ny-tmenu-grip" aria-hidden="true" />
        {choiceItem || panel ? (
          <>
            <div className="ny-tmenu-subhead">
              <button type="button" className="ny-tmenu-back" onClick={() => setView(null)} aria-label={tr("common.back")}><AppIcon name="chevron-left" size={18}/></button>
              <strong>{choiceItem ? choiceItem.choice.label : panel.title}</strong>
            </div>
            <div className="ny-tmenu-body">
              {choiceItem ? (
                <div className="ny-tmenu-group" role="radiogroup" aria-label={choiceItem.choice.label}>
                  {choiceItem.choice.options.map((option) => (
                    <button key={option.value} type="button" role="radio" aria-checked={option.value === choiceItem.choice.value} className={`ny-tmenu-row${option.value === choiceItem.choice.value ? " is-current" : ""}`} disabled={option.disabled} onClick={() => { onClose(); if (option.value !== choiceItem.choice.value) choiceItem.choice.onChange(option.value); }}>
                      <span className="ny-tmenu-icon">{option.value === choiceItem.choice.value && <AppIcon name="check" size={18}/>}</span>
                      <span className="ny-tmenu-text"><span className="ny-tmenu-label">{option.label}</span>{option.detail && <small>{option.detail}</small>}</span>
                    </button>
                  ))}
                </div>
              ) : panel.render({ close: onClose, back: () => setView(null) })}
            </div>
          </>
        ) : (
          <>
            {(title || subtitle) && <div className="ny-tmenu-head"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</div>}
            <div className="ny-tmenu-body">
              {visibleGroups.map((group) => (
                group.tiles ? (
                  <div key={group.id} className={`ny-tmenu-tiles${phoneOnlyGroup(group) ? " ny-tmenu-phone" : ""}`} role="group" aria-label={group.label} style={{ "--tm-tiles": tileColumns(group.items.length), "--tm-tiles-wide": tileColumns(group.items.filter((item) => !item.phoneOnly).length) }}>
                    {group.items.map((item) => <button key={item.id} type="button" className={`ny-tmenu-row ny-tmenu-tile${item.phoneOnly ? " ny-tmenu-phone" : ""}`} disabled={item.disabled} aria-label={item.ariaLabel} title={item.title} onClick={() => pick(item)}>
                      <span className="ny-tmenu-icon">{item.icon && <AppIcon name={item.icon} size={20}/>}{item.badge != null && item.badge !== "" && <b className={`ny-tmenu-badge${item.badgeTone ? ` ${item.badgeTone}` : ""}`}>{item.badge}</b>}</span>
                      <span className="ny-tmenu-label">{item.label}</span>
                    </button>)}
                  </div>
                ) : <div key={group.id} className={`ny-tmenu-group${phoneOnlyGroup(group) ? " ny-tmenu-phone" : ""}`} role="group" aria-label={group.label}>
                  {group.label && <p className="ny-tmenu-group-label" aria-hidden="true">{group.label}</p>}
                  {group.items.map((item) => <MenuRow key={item.id} item={item} onPick={pick} onChoose={(value) => { onClose(); if (value !== item.choice.value) item.choice.onChange(value); }} />)}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

function RowContent({ item, trailing }) {
  return (
    <>
      <span className="ny-tmenu-icon">{item.icon && <AppIcon name={item.icon} size={18}/>}</span>
      <span className="ny-tmenu-text"><span className="ny-tmenu-label">{item.label}</span>{item.detail && <small>{item.detail}</small>}</span>
      {item.badge != null && item.badge !== "" && <b className={`ny-tmenu-badge${item.badgeTone ? ` ${item.badgeTone}` : ""}`}>{item.badge}</b>}
      {trailing && <span className="ny-tmenu-chevron"><AppIcon name="chevron" size={16}/></span>}
    </>
  );
}

function MenuRow({ item, onPick, onChoose }) {
  const cls = `ny-tmenu-row${item.tone ? ` ${item.tone}` : ""}${item.phoneOnly ? " ny-tmenu-phone" : ""}`;
  if (item.choice) {
    const { choice } = item;
    return (
      <>
        <button type="button" className={`${cls} ny-tmenu-desk`} disabled={item.disabled} onClick={() => onPick(item)}><RowContent item={item} trailing /></button>
        {/* Phone: the system's native list opens as a sheet; the transparent <select> covers the whole row. */}
        <label className={`${cls} ny-tmenu-native ny-tmenu-phone`}>
          <RowContent item={item} trailing />
          <select value={choice.value} disabled={item.disabled} aria-label={choice.ariaLabel || choice.label} onChange={(event) => onChoose(event.target.value)}>
            {choice.options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.detail ? `${option.label} · ${option.detail}` : option.label}</option>)}
          </select>
        </label>
      </>
    );
  }
  return (
    <button type="button" className={cls} disabled={item.disabled} aria-label={item.ariaLabel} title={item.title} onClick={() => onPick(item)}>
      <RowContent item={item} trailing={Boolean(item.panel)} />
    </button>
  );
}
