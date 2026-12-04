// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { hapticTick } from "../mobile/haptics.js";
import { BottomSheet } from "../mobile/bottom-sheet.jsx";

// Modifier cycle on the phone row: one tap arms it for the next key, a second tap locks it, a third releases it.
export function nextModifier(state) {
  return state === "off" ? "once" : state === "once" ? "lock" : "off";
}

const REPEAT_DELAY = 380;
const REPEAT_EVERY = 70;
const SLOP = 10;

// Fires on release so a horizontal swipe scrolls the row instead of typing; with `repeat`, holding keeps firing.
function Key({ onPress, repeat = false, className = "", label, children, pressed }) {
  const state = useRef(null);
  const skipClick = useRef(false);
  const stop = () => {
    const current = state.current;
    if (current) { clearTimeout(current.delay); clearInterval(current.interval); current.el?.classList.remove("is-down"); }
    state.current = null;
  };
  useEffect(() => stop, []);
  const press = (first) => { if (first) hapticTick(); onPress(); };
  return <button type="button" className={`ny-pk-key ${className}`.trim()} aria-label={label} title={label} aria-pressed={pressed}
    onPointerDown={(event) => {
      // Keeps the terminal's hidden field focused, so the iOS keyboard stays up.
      event.preventDefault();
      stop();
      // A class instead of :active, which sticks on touch screens after the finger lifts.
      const current = { x: event.clientX, y: event.clientY, id: event.pointerId, fired: false, moved: false, el: event.currentTarget };
      current.el.classList.add("is-down");
      if (repeat) current.delay = setTimeout(() => {
        current.fired = true; press(true);
        current.interval = setInterval(() => press(false), REPEAT_EVERY);
      }, REPEAT_DELAY);
      state.current = current;
    }}
    onPointerMove={(event) => {
      const current = state.current;
      if (!current || current.id !== event.pointerId || current.fired) return;
      if (Math.abs(event.clientX - current.x) > SLOP || Math.abs(event.clientY - current.y) > SLOP) { current.moved = true; clearTimeout(current.delay); current.el.classList.remove("is-down"); }
    }}
    onPointerUp={(event) => {
      const current = state.current;
      stop();
      if (!current || current.id !== event.pointerId) return;
      skipClick.current = true;
      setTimeout(() => { skipClick.current = false; }, 400);
      if (!current.fired && !current.moved) press(true);
    }}
    onPointerCancel={stop}
    onClick={() => { if (!skipClick.current) press(true); }}>
    {children}
  </button>;
}

// iOS only raises the keyboard when focus happens inside a native click, so this key acts on click, not pointerup.
// While the keyboard is up, pointerdown keeps the hidden field focused until the click hides it.
function KeyboardKey({ isOpen, onToggle }) {
  const label = isOpen ? tr("terminal.hideKeyboard") : tr("terminal.showKeyboard");
  return <button type="button" className="ny-pk-key ny-pk-kbd" aria-label={label} title={label}
    onPointerDown={(event) => { if (isOpen) event.preventDefault(); }}
    onClick={() => { hapticTick(); onToggle(); }}>
    <Icon d={isOpen ? KEYBOARD_DOWN : KEYBOARD}/>
  </button>;
}

function Icon({ d, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d}/></svg>;
}

const KEYBOARD = "M3 6.5h18v11H3zM6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9";
const KEYBOARD_DOWN = "M3 3.5h18v10H3zM6.5 7h.01M10 7h.01M13.5 7h.01M17 7h.01M7.5 10.5h9M9 18l3 3 3-3";

const GROUPS = [["screen", "Screen"], ["agent", "Agent"], ["create", "Create"]];

// One sheet entry, as a big tile (top row) or a 44 px list row; file entries wrap a hidden input.
function ActionItem({ action, tile = false, close }) {
  const className = `${tile ? "ny-pk-tile" : "ny-pk-action"}${action.selected ? " is-selected" : ""}${action.disabled ? " is-disabled" : ""}`;
  const body = <>
    <span className={tile ? "ny-pk-tile-icon" : "ny-pk-action-icon"}>{action.icon}</span>
    {tile ? <span>{action.short || action.label}</span> : <span className="ny-pk-action-text">{action.label}{action.hint && <small>{action.hint}</small>}</span>}
  </>;
  if (action.file) return <label className={className} aria-label={tile ? action.label : undefined}>
    {body}<input type="file" disabled={action.disabled} aria-label={action.label} onChange={(event) => { close(); action.file(event); }}/>
  </label>;
  return <button type="button" className={className} disabled={action.disabled} aria-label={tile ? action.label : undefined}
    aria-pressed={action.selected === undefined ? undefined : action.selected} onClick={() => { close(); action.onSelect(); }}>{body}</button>;
}

/**
 * Phone terminal key row: thin, scrolls sideways, keys first, Noyau's own actions behind one "+" at the end.
 * actions: [{ id, group: top|screen|agent|create, label, short?, hint?, icon, onSelect?, file?: (event) => void, disabled?, selected? }]
 */
export function PhoneKeyBar({ ctrl, alt, onModifier, onKey, onText, keyboardOpen, onKeyboard, actions }) {
  const [sheet, setSheet] = useState(false);
  const modifier = (kind, value) => <Key className={`ny-pk-mod is-${value}`} label={value === "lock" ? tr("terminal.locked", kind === "ctrl" ? "Ctrl" : "Alt") : kind === "ctrl" ? "Ctrl" : "Alt"}
    pressed={value !== "off"} onPress={() => onModifier(kind)}>{kind === "ctrl" ? "Ctrl" : "Alt"}</Key>;
  return <div className="ny-pk" role="toolbar" aria-label={tr("terminal.terminalKeys")}>
    <div className="ny-pk-scroll">
      <KeyboardKey isOpen={keyboardOpen} onToggle={onKeyboard}/>
      <Key label={tr("terminal.escapeTranslatedKeyName")} onPress={() => onKey("Escape")}>Esc</Key>
      <Key label={tr("terminal.tab")} onPress={() => onKey("Tab")}>Tab</Key>
      {modifier("ctrl", ctrl)}
      {modifier("alt", alt)}
      <span className="ny-pk-sep" aria-hidden="true"/>
      <Key repeat className="ny-pk-arrow" label={tr("terminal.leftArrow")} onPress={() => onKey("ArrowLeft")}><Icon d="M19 12H5M11 6l-6 6 6 6"/></Key>
      <Key repeat className="ny-pk-arrow" label={tr("common.upArrow")} onPress={() => onKey("ArrowUp")}><Icon d="M12 19V5M6 11l6-6 6 6"/></Key>
      <Key repeat className="ny-pk-arrow" label={tr("common.downArrow")} onPress={() => onKey("ArrowDown")}><Icon d="M12 5v14M6 13l6 6 6-6"/></Key>
      <Key repeat className="ny-pk-arrow" label={tr("terminal.rightArrow")} onPress={() => onKey("ArrowRight")}><Icon d="M5 12h14M13 6l6 6-6 6"/></Key>
      <span className="ny-pk-sep" aria-hidden="true"/>
      {["|", "~", "/", "-"].map((char) => <Key key={char} className="ny-pk-sym" label={char} onPress={() => onText(char)}>{char}</Key>)}
      <Key className="ny-pk-enter" label={tr("common.enterTranslatedKeyName")} onPress={() => onKey("Enter")}>{tr("common.enterTranslatedKeyName")}</Key>
    </div>
    <button type="button" className="ny-pk-more" aria-label={tr("terminal.terminalActions")} title={tr("terminal.terminalActions")} aria-haspopup="dialog" aria-expanded={sheet}
      onPointerDown={(event) => event.preventDefault()} onClick={() => { hapticTick(); setSheet(true); }}>
      <Icon d="M12 5v14M5 12h14" size={20}/>
    </button>
    <BottomSheet open={sheet} onClose={() => setSheet(false)} title={tr("terminal.terminalActions")} className="ny-pk-sheet">
      <div className="ny-pk-top">
        {actions.filter((action) => action.group === "top").map((action) => <ActionItem key={action.id} action={action} tile close={() => setSheet(false)}/>)}
      </div>
      {GROUPS.map(([group, title]) => {
        const items = actions.filter((action) => action.group === group);
        if (!items.length) return null;
        return <section key={group} className="ny-pk-group" aria-label={tr(title)}>
          <h3 className="ny-pk-group-title">{tr(title)}</h3>
          <div className="ny-pk-list">{items.map((action) => <ActionItem key={action.id} action={action} close={() => setSheet(false)}/>)}</div>
        </section>;
      })}
    </BottomSheet>
  </div>;
}
