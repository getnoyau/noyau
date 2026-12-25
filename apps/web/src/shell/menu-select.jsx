// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Token-styled choice list replacing the native <select>: button + option list (keyboard: arrows, Enter, Escape).
// icon precedes the button label, trigger replaces it (e.g. "FR"); option.lang marks an option in another language.
// listClassName styles the list, which is portaled to <body> and so escapes the root's className.
export function MenuSelect({ value, options, onChange, label, className = "", listClassName = "", disabled = false, icon = null, trigger = null }) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [pos, setPos] = useState(null);
  const root = useRef(null);
  const list = useRef(null);
  const anchor = useRef(null);
  const listId = useId();
  const selected = options.find((option) => option.value === value) || options[0];

  // Focus + portal position: fixed on document.body so parent panels with overflow:hidden never shift or clip the menu.
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    setCursor(Math.max(0, options.findIndex((option) => option.value === value)));
    const rect = root.current?.getBoundingClientRect();
    anchor.current = rect ? { top: rect.top, left: rect.left } : null;
    if (rect) {
      const menuWidth = Math.min(Math.max(rect.width, 160), window.innerWidth - 16);
      const estHeight = Math.min(280, options.length * 36 + 12);
      const openUp = rect.bottom + estHeight > window.innerHeight - 12 && rect.top > estHeight;
      setPos({
        position: "fixed",
        left: Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8)),
        width: menuWidth,
        minWidth: 0,
        maxWidth: window.innerWidth - 16,
        // Both set: the stylesheet's top would otherwise stretch an upward menu off the bottom of the screen.
        top: openUp ? "auto" : rect.bottom + 4,
        bottom: openUp ? window.innerHeight - rect.top + 4 : "auto",
        right: "auto",
        zIndex: 9999,
      });
    }
    list.current?.focus({ preventScroll: true });
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => {
      if (!root.current?.contains(event.target) && !list.current?.contains(event.target)) setOpen(false);
    };
    const closeOnScroll = (event) => {
      // A resize comes from the window, which is not a Node: contains() would throw.
      if (event.type === "scroll" && list.current?.contains(event.target)) return;
      // A scroll event is dispatched a frame late: one from a scroll made before opening leaves the trigger where the menu was placed.
      const rect = root.current?.getBoundingClientRect();
      if (event.type === "scroll" && rect && anchor.current && Math.abs(rect.top - anchor.current.top) < 1 && Math.abs(rect.left - anchor.current.left) < 1) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnScroll);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnScroll);
    };
  }, [open]);

  const pick = (option) => {
    setOpen(false);
    root.current?.querySelector("button")?.focus();
    if (option && option.value !== value) onChange(option.value);
  };
  const onListKey = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setCursor(event.key === "Home" ? 0 : options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      pick(options[cursor]);
    } else if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      pick(null);
    }
  };

  const visibleLabel = typeof trigger === "string" ? trigger : (typeof selected?.label === "string" ? selected.label : "");
  const accessibleLabel = label ? (visibleLabel ? `${visibleLabel} · ${label}` : label) : undefined;
  const menu = open ? (
    <ul className={`ny-menu-select-list ${listClassName}`.trim()} role="listbox" id={listId} aria-label={label} tabIndex={-1} ref={list} onKeyDown={onListKey}
      style={pos || undefined}
      aria-activedescendant={`${listId}-${cursor}`}>
      {options.map((option, index) => (
        <li key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === value}
          className={index === cursor ? "active" : ""} onPointerMove={() => setCursor(index)} onClick={() => pick(option)}>
          <span lang={option.lang}>{option.label}</span>
          {option.value === value && <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14"><path d="M3 7.5 5.8 10 11 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>}
        </li>
      ))}
    </ul>
  ) : null;
  return (
    <div className={`ny-menu-select ${className}`.trim()} ref={root}>
      <button type="button" className="ny-menu-select-trigger" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={accessibleLabel} title={label} disabled={disabled}
        onClick={() => setOpen((state) => !state)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); }
          // Escape when focus stayed on the button.
          else if (event.key === "Escape" && open) { event.preventDefault(); setOpen(false); }
        }}>
        {icon}<span lang={trigger ? undefined : selected?.lang}>{trigger ?? selected?.label}</span>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </button>
      {menu && (typeof document !== "undefined" ? createPortal(menu, document.body) : menu)}
    </div>
  );
}
