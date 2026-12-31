// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";
import "./asked-frame.css";

// What a permission is about, the same on every screen that can answer it: the exact command, file or address, or the
// terminal's own text. Nothing is cut without saying so, and the agent's words stay apart, marked as such.
export function AskedFrame({ asked, onTerminal = null }) {
  const [isOpen, setOpen] = useState(false);
  const [isLonger, setLonger] = useState(false);
  const frame = useRef(null);
  useEffect(() => setOpen(false), [asked.key]);
  useEffect(() => {
    const node = frame.current;
    if (!node) return undefined;
    const measure = () => { if (!isOpen) setLonger(node.scrollHeight > node.clientHeight + 1); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [asked.text, isOpen]);
  return <div className="nyak">
    {asked.source === "terminal" && <span className="nyak-note">{tr("pane.fromTerminal")}</span>}
    <pre ref={frame} className={`nyak-text${isOpen ? " is-open" : ""}`} dir="ltr" tabIndex={isLonger ? 0 : undefined}>{asked.text}</pre>
    {isLonger && <button type="button" className="nyak-button" aria-expanded={isOpen} onClick={() => setOpen((value) => !value)}>{tr(isOpen ? "pane.askedLess" : "pane.askedAll")}</button>}
    {asked.isShortened && <p className="nyak-warning" role="note">{tr("pane.askedPart")}</p>}
    {asked.isShortened && onTerminal && <button type="button" className="nyak-button" onClick={onTerminal}>{tr("terminal.showTerminal")}</button>}
    {asked.purpose && <p className="nyak-purpose"><span className="nyak-note">{tr("pane.agentWords")}</span> {asked.purpose}</p>}
  </div>;
}

/** Without a reading of the transcript, only the terminal's text is known. */
export const askedOf = (prompt, card) => prompt?.asked || { source: "terminal", key: prompt?.fingerprint, text: card.context || card.title, purpose: "", isShortened: false };
