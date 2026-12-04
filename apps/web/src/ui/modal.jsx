// SPDX-License-Identifier: AGPL-3.0-only
import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { topLayer } from "../overlay-layers.js";
import "./modal.css";

// The one modal of Noyau: centred window on desktop, bottom sheet (or full screen) on the phone.
// Header (title, description, close), scrolling body, footer of actions; focus trap, Escape, focus return,
// background scroll lock, keyboard-aware sheet on iOS. See docs/audits/modales-2026-12.md.

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']), [contenteditable=true]";
const PHONE = "(max-width: 759px)";
const isPhone = () => typeof window !== "undefined" && window.matchMedia?.(PHONE).matches;

// Last focused control outside menus and windows: where focus goes back when the opener was a menu item now gone.
let stableFocus = null;
if (typeof document !== "undefined") {
  document.addEventListener("focusin", (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && !target.closest("[role=menu], [role=listbox], [role=dialog], [role=alertdialog], .ny-modal-layer")) stableFocus = target;
  }, true);
}

let locks = 0;
function lockScroll() {
  locks += 1;
  if (locks === 1) document.documentElement.classList.add("ny-modal-open");
  return () => { locks = Math.max(0, locks - 1); if (!locks) document.documentElement.classList.remove("ny-modal-open"); };
}

// Height the on-screen keyboard takes from the layout viewport (iOS keeps innerHeight, shrinks visualViewport).
function useKeyboardInset(layer, active) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv || !layer.current) return undefined;
    const node = layer.current;
    let shown = false;
    const sync = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const open = inset > 60;
      // --ny-vvh: visible height; the phone window ends at the screen bottom and pads the keyboard with its own opaque background.
      node.style.setProperty("--ny-kb", `${open ? inset : 0}px`);
      node.style.setProperty("--ny-vvh", `${Math.round(open ? vv.height : window.innerHeight)}px`);
      if (open) node.dataset.kb = ""; else delete node.dataset.kb;
      // The field being typed in stays in view once the window has shrunk above the keyboard.
      const field = document.activeElement;
      if (open && !shown && node.contains(field) && field.matches?.("input, textarea, select, [contenteditable=true]")) requestAnimationFrame(() => field.scrollIntoView?.({ block: "nearest" }));
      shown = open;
    };
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => { vv.removeEventListener("resize", sync); vv.removeEventListener("scroll", sync); };
  }, [layer, active]);
}

// requestClose() from inside a window: closes it, asking first when it has unsaved changes (dirty).
const ModalContext = createContext({ requestClose: () => {} });
export const useModalClose = () => useContext(ModalContext).requestClose;

export function ModalButton({ variant = "secondary", className = "", children, ...props }) {
  return <button type="button" className={`ny-btn ny-btn--${variant}${className ? ` ${className}` : ""}`} {...props}>{children}</button>;
}

/**
 * <Modal open onClose title description size actions footStart …>body</Modal>
 * size: "sm" (confirmation, 420) | "md" (form, 560) | "lg" (760) | "xl" (960).
 * phone: "sheet" (fits its content, handle, swipe down) | "full" (whole screen).
 * actions: [{ label, onClick, variant: "primary" | "danger" | "secondary" | "ghost", disabled, type, form, autoFocus, busy }]
 *   in reading order; the primary/danger one goes last (right on desktop, full width at the bottom on the phone).
 * dismissible=false: no close on backdrop/Escape (busy work). as="form" + onSubmit: the panel is a <form>.
 * dirty: unsaved changes; backdrop, Escape, ×, swipe and actions marked { dismiss: true } ask « Abandonner les modifications ? » first.
 * onEscape(event): return true when it handled Escape itself (closed a search, a menu…); the window then stays.
 * variant="drawer": full-height panel docked on the right on desktop (sizes = widths); phone keeps `phone`.
 */
export function Modal({
  open = true, onClose, title, titleId, eyebrow, description, icon, tone = "accent", size = "md", phone = "sheet",
  actions, footStart, footer, children, className = "", bodyClassName = "", label, dismissible = true, hideClose = false,
  as = "section", onSubmit, initialFocus, headExtra, role = "dialog", bodyRef, panelRef, layerClassName = "", noBody = false, describedBy,
  dirty = false, variant = "window", onEscape,
}) {
  const layer = useRef(null);
  const panel = useRef(null);
  const body = useRef(null);
  const drag = useRef(null);
  const autoId = useId();
  const headingId = titleId || `ny-modal-${autoId.replace(/:/g, "")}-title`;
  const descId = description ? `${headingId}-desc` : describedBy;
  const [offset, setOffset] = useState(0);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const latestClose = useRef(onClose); latestClose.current = onClose;
  const latestEscape = useRef(onEscape); latestEscape.current = onEscape;
  const canDismiss = useRef(dismissible); canDismiss.current = dismissible;
  const sheet = phone === "sheet";
  const [asking, setAsking] = useState(false);
  const isDirty = useRef(dirty); isDirty.current = dirty;
  const askingRef = useRef(false); askingRef.current = asking;
  const discardCard = useRef(null);
  // Every way out but a successful submit goes through here.
  const requestClose = useRef(null);
  requestClose.current = () => { if (!canDismiss.current) return; if (isDirty.current) setAsking(true); else latestClose.current?.(); };
  const context = useRef({ requestClose: () => requestClose.current() }).current;
  useEffect(() => { if (asking) discardCard.current?.querySelector(".ny-discard-keep")?.focus({ preventScroll: true }); }, [asking]);

  useKeyboardInset(layer, open);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    const unlock = lockScroll();
    return () => {
      unlock();
      // Hand focus back unless another layer (or the page) already took it.
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        const target = previous?.isConnected && previous !== document.body ? previous : stableFocus?.isConnected ? stableFocus : null;
        target?.focus?.({ preventScroll: true });
      });
    };
  }, [open]);

  // Initial focus: explicit target, [autofocus], first field, else the panel itself (never a destructive button).
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const root = panel.current;
    if (root.contains(document.activeElement)) return;
    const pick = (typeof initialFocus === "string" ? root.querySelector(initialFocus) : initialFocus?.current)
      || root.querySelector("[autofocus], [data-autofocus]")
      || (!isPhone() && root.querySelector(".ny-modal-body :is(input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]))"))
      || root;
    pick.focus?.({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      const root = layer.current;
      if (!root || event.isComposing || topLayer() !== root) return;
      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        // A menu or list open inside the window closes first; the window stays.
        const menu = [...panel.current.querySelectorAll("[role=menu], [aria-haspopup][aria-expanded=true] + [role=listbox]")].find((el) => el.getClientRects().length);
        if (askingRef.current) { event.preventDefault(); event.stopPropagation(); setAsking(false); return; }
        if (latestEscape.current?.(event)) { event.preventDefault(); event.stopPropagation(); return; }
        if (menu) { const details = menu.closest("details[open]"); if (details) { event.preventDefault(); details.open = false; details.querySelector("summary")?.focus(); } return; }
        event.preventDefault(); event.stopPropagation();
        requestClose.current();
        return;
      }
      if (event.key !== "Tab") return;
      const trap = askingRef.current && discardCard.current ? discardCard.current : panel.current;
      const items = [...trap.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length && !el.closest("[inert]"));
      if (!items.length) { event.preventDefault(); panel.current.focus(); return; }
      const first = items[0], last = items[items.length - 1], active = document.activeElement;
      if (!trap.contains(active)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (event.shiftKey && (active === first || active === panel.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
      event.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  // Dividers under the header / above the footer only once the body actually scrolls.
  useEffect(() => {
    const node = body.current;
    if (!open || !node) return undefined;
    const sync = () => setEdges((old) => {
      const top = node.scrollTop > 1, bottom = node.scrollTop + node.clientHeight < node.scrollHeight - 1;
      return old.top === top && old.bottom === bottom ? old : { top, bottom };
    });
    sync();
    node.addEventListener("scroll", sync, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
    ro?.observe(node); if (node.firstElementChild) ro?.observe(node.firstElementChild);
    return () => { node.removeEventListener("scroll", sync); ro?.disconnect(); };
  }, [open, noBody]);

  // iOS: a field focused under the keyboard is brought into view once the keyboard has opened.
  useEffect(() => {
    if (!open || !panel.current) return undefined;
    const root = panel.current;
    const onFocus = (event) => {
      if (!isPhone() || !event.target.matches?.("input, textarea, select, [contenteditable=true]")) return;
      setTimeout(() => event.target.isConnected && event.target.scrollIntoView?.({ block: "nearest" }), 320);
    };
    root.addEventListener("focusin", onFocus);
    return () => root.removeEventListener("focusin", onFocus);
  }, [open]);

  if (!open) return null;

  const onScrimDown = (event) => { layer.current.dataset.down = event.target === event.currentTarget ? "1" : ""; };
  const onScrimUp = (event) => {
    const started = layer.current?.dataset.down === "1";
    if (layer.current) layer.current.dataset.down = "";
    if (started && event.target === event.currentTarget) requestClose.current();
  };

  // Swipe down from the handle or header to close a phone sheet.
  const dragStart = (event) => { if (!sheet || !isPhone() || !canDismiss.current || event.target.closest?.("button, a, input, select, textarea, [contenteditable=true]")) return; drag.current = { y: event.clientY, t: Date.now(), id: event.pointerId }; event.currentTarget.setPointerCapture?.(event.pointerId); };
  const dragMove = (event) => { if (drag.current && event.pointerId === drag.current.id) setOffset(Math.max(0, event.clientY - drag.current.y)); };
  const dragEnd = () => {
    if (!drag.current) return;
    const speed = offset / Math.max(1, Date.now() - drag.current.t);
    drag.current = null;
    setOffset(0);
    if (offset > 110 || (offset > 30 && speed > 0.6)) requestClose.current();
  };
  const dragProps = { onPointerDown: dragStart, onPointerMove: dragMove, onPointerUp: dragEnd, onPointerCancel: dragEnd };

  const Panel = as;
  const list = (actions || []).filter(Boolean);
  const hasBody = React.Children.toArray(children).length > 0;
  const hasFoot = Boolean(footer || footStart || list.length);
  const setPanel = (node) => { panel.current = node; if (typeof panelRef === "function") panelRef(node); else if (panelRef) panelRef.current = node; };
  const setBody = (node) => { body.current = node; if (typeof bodyRef === "function") bodyRef(node); else if (bodyRef) bodyRef.current = node; };

  return createPortal(
    <ModalContext.Provider value={context}>
    <div ref={layer} className={`ny-modal-layer ny-modal-layer--${phone}${variant === "drawer" ? " ny-modal-layer--drawer" : ""}${role === "alertdialog" ? " ny-modal-layer--alert" : ""}${layerClassName ? ` ${layerClassName}` : ""}`} onPointerDown={onScrimDown} onPointerUp={onScrimUp}>
      <Panel ref={setPanel} tabIndex={-1} className={`ny-modal ny-modal--${size} ny-modal--phone-${phone}${variant === "drawer" ? " ny-modal--drawer" : ""} tone-${tone}${className ? ` ${className}` : ""}`}
        role={role} aria-modal="true" aria-labelledby={title ? headingId : undefined} aria-label={title ? undefined : label} aria-describedby={descId}
        onSubmit={onSubmit} noValidate={as === "form" ? true : undefined}
        data-scrolled={edges.top ? "" : undefined} data-more={edges.bottom ? "" : undefined}
        style={offset ? { transform: `translateY(${offset}px)`, transition: "none" } : undefined}>
        {sheet && <div className="ny-modal-handle" aria-hidden="true" {...dragProps}><span /></div>}
        {(title || !hideClose) && <header className="ny-modal-head" {...(sheet ? dragProps : {})}>
          {icon && <span className="ny-modal-icon" aria-hidden="true">{typeof icon === "string" ? <AppIcon name={icon} size={18} /> : icon}</span>}
          <div className="ny-modal-titles">
            {eyebrow && <p className="ny-modal-eyebrow">{eyebrow}</p>}
            {title && <h2 id={headingId} className="ny-modal-title">{title}</h2>}
            {description && <p id={descId} className="ny-modal-desc">{description}</p>}
          </div>
          {headExtra}
          {!hideClose && <button type="button" className="ny-modal-close" aria-label={tr("common.close")} data-layer-close onClick={() => requestClose.current()} disabled={!dismissible}><AppIcon name="close" size={16} /></button>}
        </header>}
        {noBody ? children : hasBody && <div ref={setBody} className={`ny-modal-body${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</div>}
        {hasFoot && <footer className="ny-modal-foot">
          {footStart && <div className="ny-modal-foot-start">{footStart}</div>}
          {footer}
          {list.length > 0 && <div className="ny-modal-actions">
            {orderActions(list).map(({ label: text, variant: look = "secondary", busy, key, dismiss, onClick, ...rest }, index) => (
              <ModalButton key={key || index} variant={look} aria-busy={busy || undefined} data-dismiss={dismiss ? "" : undefined} onClick={dismiss ? () => requestClose.current() : onClick} {...rest}>{text}</ModalButton>
            ))}
          </div>}
        </footer>}
        {asking && <div className="ny-discard" onPointerDown={(event) => event.stopPropagation()} onPointerUp={(event) => event.stopPropagation()}>
          <div ref={discardCard} className="ny-discard-card" role="alertdialog" aria-modal="true" aria-labelledby={`${headingId}-discard`}>
            <p id={`${headingId}-discard`} className="ny-discard-title">{tr("common.discardChanges")}</p>
            <p className="ny-discard-text">{tr("common.whatEnteredWillLost")}</p>
            <div className="ny-discard-actions">
              <ModalButton className="ny-discard-keep" onClick={() => setAsking(false)}>{tr("common.continue")}</ModalButton>
              <ModalButton variant="danger" className="ny-discard-drop" onClick={() => { setAsking(false); latestClose.current?.(); }}>{tr("common.discard")}</ModalButton>
            </div>
          </div>
        </div>}
      </Panel>
    </div>
    </ModalContext.Provider>,
    document.body,
  );
}

// Form state differs from what it was once ready (loaded): feeds <Modal dirty>.
export function useDirty(value, ready = true) {
  const json = JSON.stringify(value);
  const base = useRef(null);
  if (ready && base.current === null) base.current = json;
  return ready && base.current !== json;
}

// Primary (or danger) action last: rightmost on desktop, bottom full width on the phone.
export function orderActions(list) {
  const main = list.filter((a) => a.variant === "primary" || a.variant === "danger");
  return [...list.filter((a) => !main.includes(a)), ...main];
}

// Body section helpers: consistent field spacing inside any modal.
export function ModalField({ label, hint, htmlFor, children, optional }) {
  return <div className="ny-modal-field">
    {label && <label htmlFor={htmlFor}>{label}{optional && <span className="ny-modal-optional"> {optional}</span>}</label>}
    {children}
    {hint && <p className="ny-modal-hint">{hint}</p>}
  </div>;
}
