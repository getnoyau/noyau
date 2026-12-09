// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";

const TYPE_FLUSH_MS = 250;
const KEYS = [["Enter", "missionBrowser.keyEnter", "Enter"], ["Tab", "missionBrowser.keyTab", "Tab"], ["Backspace", "missionBrowser.keyBackspace", "⌫"], ["ArrowLeft", "missionBrowser.keyLeft", "←"], ["ArrowRight", "missionBrowser.keyRight", "→"], ["Escape", "missionBrowser.keyEscape", "Esc"]];

const commonPrefix = (a, b) => {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
};

// The phone keyboard for the page: what the user types here is mirrored into the focused field of the page
// (additions typed, deletions sent as Backspace), so autocorrect and dictation work too.
export function TypeBar({ onAct, onClose }) {
  const inputRef = useRef(null);
  const sentRef = useRef("");
  const pendingRef = useRef({ text: "", timer: null });
  const [value, setValue] = useState("");
  const [isSecret, setIsSecret] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    return () => clearTimeout(pendingRef.current.timer);
  }, []);

  const flush = () => {
    clearTimeout(pendingRef.current.timer);
    const { text } = pendingRef.current;
    pendingRef.current = { text: "", timer: null };
    if (text) onAct({ type: "type", text, ...(isSecret ? { secret: true } : {}) });
  };

  function mirror(next) {
    const before = sentRef.current;
    const keep = commonPrefix(before, next);
    const removed = before.length - keep;
    if (removed > 0) {
      // Characters still waiting to be sent are simply dropped; only those already typed need Backspace.
      const pending = pendingRef.current.text;
      const fromPending = Math.min(removed, pending.length);
      pendingRef.current.text = pending.slice(0, pending.length - fromPending);
      flush();
      for (let index = 0; index < removed - fromPending; index += 1) onAct({ type: "press", key: "Backspace" });
    }
    const added = next.slice(keep);
    sentRef.current = next;
    if (!added) return;
    pendingRef.current.text += added;
    clearTimeout(pendingRef.current.timer);
    pendingRef.current.timer = setTimeout(flush, TYPE_FLUSH_MS);
  }

  function press(key) {
    flush();
    onAct({ type: "press", key });
    // A new field (Tab, Enter) starts empty: the mirror starts over without erasing what the page holds.
    if (key === "Enter" || key === "Tab") {
      sentRef.current = "";
      setValue("");
    }
    inputRef.current?.focus({ preventScroll: true });
  }

  // A paste goes to the page whole, right away; the field then starts over, like after Enter.
  function sendPaste(text) {
    if (!text) return;
    flush();
    onAct({ type: "type", text, paste: true, ...(isSecret ? { secret: true } : {}) });
    sentRef.current = "";
    setValue("");
  }

  async function paste() {
    try {
      if (!navigator.clipboard?.readText) throw new Error("no clipboard");
      sendPaste(await navigator.clipboard.readText());
    } catch {
      // iOS and some webviews refuse the clipboard to scripts: the field's own Paste still works.
      setNotice(tr("missionBrowser.pasteBlocked"));
      setTimeout(() => setNotice(""), 4000);
    }
    inputRef.current?.focus({ preventScroll: true });
  }

  function handlePaste(event) {
    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    sendPaste(text);
  }

  function handleKeyDown(event) {
    // An empty field still erases in the page, and Enter submits there instead of here.
    if (event.key === "Backspace" && !value) { event.preventDefault(); press("Backspace"); }
    else if (event.key === "Enter") { event.preventDefault(); press("Enter"); }
    else if (event.key === "Tab") { event.preventDefault(); press("Tab"); }
  }

  // Buttons never take the focus, so the phone keyboard stays up between keys.
  const keep = (event) => event.preventDefault();
  return (
    <div className="mission-browser-typebar" data-testid="mission-browser-typebar">
      <div className="mission-browser-row">
        <input
          ref={inputRef}
          type={isSecret ? "password" : "text"}
          value={value}
          onChange={(event) => { setValue(event.target.value); mirror(event.target.value); }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={tr("missionBrowser.typeHere")}
          aria-label={tr("missionBrowser.typeIntoPage")}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="send"
        />
        <button type="button" className={`mission-browser-icon${isSecret ? " is-active" : ""}`} onPointerDown={keep} onClick={() => { flush(); setIsSecret(!isSecret); }} aria-pressed={isSecret} aria-label={tr("missionBrowser.hideTyping")} title={tr("missionBrowser.hideTyping")}><AppIcon name={isSecret ? "lock" : "eye"} size={16} /></button>
        <button type="button" className="mission-browser-icon" onPointerDown={keep} onClick={() => { flush(); onClose(); }} aria-label={tr("missionBrowser.closeKeyboard")} title={tr("missionBrowser.closeKeyboard")}><AppIcon name="chevron-down" size={16} /></button>
      </div>
      <div className="mission-browser-keys" role="group" aria-label={tr("missionBrowser.keys")}>
        {KEYS.map(([key, label, glyph]) => <button key={key} type="button" className="mission-browser-key" onPointerDown={keep} onClick={() => press(key)} aria-label={tr(label)} title={tr(label)}>{glyph}</button>)}
        <button type="button" className="mission-browser-key wide" onPointerDown={keep} onClick={paste}>{tr("missionBrowser.paste")}</button>
      </div>
      {notice && <p className="mission-browser-muted" role="status">{notice}</p>}
    </div>
  );
}
