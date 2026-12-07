// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";

const TYPE_FLUSH_MS = 300;
const SCROLL_FLUSH_MS = 150;
const MIN_BOX_PX = 6;
const NAMED_KEYS = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

function keyCombo(event) {
  const named = NAMED_KEYS.has(event.key) || /^F\d{1,2}$/.test(event.key);
  const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
  if (!named && !(hasModifier && /^[a-z0-9]$/i.test(event.key))) return null;
  const modifiers = [event.ctrlKey && "Control", event.metaKey && "Meta", event.altKey && "Alt", event.shiftKey && named && "Shift"].filter(Boolean);
  return [...modifiers, event.key].join("+");
}

// The page as the server renders it. Clicks, keys and wheel go to the page when the user drives;
// the point and box tools annotate whoever drives.
export function LiveStage({ frame, viewport, tool, canInteract, onAct, onPoint, onBox }) {
  const stageRef = useRef(null);
  const typedRef = useRef({ text: "", timer: null });
  const scrollRef = useRef({ deltaY: 0, timer: null });
  const [fit, setFit] = useState({ widthPx: 0, heightPx: 0, scale: 1 });
  const [draft, setDraft] = useState(null);
  const pageWidthPx = frame?.widthPx || viewport?.widthPx || 1280;
  const pageHeightPx = frame?.heightPx || viewport?.heightPx || 800;

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return undefined;
    const measure = () => {
      const scale = Math.min(node.clientWidth / pageWidthPx, node.clientHeight / pageHeightPx) || 1;
      setFit({ widthPx: Math.floor(pageWidthPx * scale), heightPx: Math.floor(pageHeightPx * scale), scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [pageWidthPx, pageHeightPx]);

  useEffect(() => () => {
    clearTimeout(typedRef.current.timer);
    clearTimeout(scrollRef.current.timer);
  }, []);

  const pagePoint = (event) => {
    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    return { x: Math.round((event.clientX - rect.left - node.clientLeft) / fit.scale), y: Math.round((event.clientY - rect.top - node.clientTop) / fit.scale) };
  };

  const flushTyped = () => {
    const { text } = typedRef.current;
    typedRef.current.text = "";
    if (text) onAct({ type: "type", text });
  };

  function handlePointerDown(event) {
    if (tool !== "box") return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const start = pagePoint(event);
    setDraft({ start, end: start });
  }

  function handlePointerMove(event) {
    if (tool === "box" && draft) setDraft({ ...draft, end: pagePoint(event) });
  }

  function handlePointerUp(event) {
    const point = pagePoint(event);
    if (tool === "box" && draft) {
      const rect = { x: Math.min(draft.start.x, point.x), y: Math.min(draft.start.y, point.y), width: Math.abs(point.x - draft.start.x), height: Math.abs(point.y - draft.start.y) };
      setDraft(null);
      if (rect.width >= MIN_BOX_PX && rect.height >= MIN_BOX_PX) onBox(rect);
      return;
    }
    if (tool === "point") return onPoint(point);
    if (!canInteract) return undefined;
    stageRef.current?.focus({ preventScroll: true });
    flushTyped();
    return onAct({ type: "click", ...point });
  }

  function handleWheel(event) {
    if (!canInteract || tool !== "interact") return;
    scrollRef.current.deltaY += event.deltaY;
    if (scrollRef.current.timer) return;
    scrollRef.current.timer = setTimeout(() => {
      const deltaY = Math.round(scrollRef.current.deltaY);
      scrollRef.current = { deltaY: 0, timer: null };
      if (deltaY) onAct({ type: "scroll", deltaY });
    }, SCROLL_FLUSH_MS);
  }

  function handleKeyDown(event) {
    if (!canInteract || tool !== "interact") return;
    const combo = keyCombo(event);
    if (combo) {
      event.preventDefault();
      flushTyped();
      onAct({ type: "press", key: combo });
      return;
    }
    if (event.key.length !== 1) return;
    event.preventDefault();
    typedRef.current.text += event.key;
    clearTimeout(typedRef.current.timer);
    typedRef.current.timer = setTimeout(flushTyped, TYPE_FLUSH_MS);
  }

  const box = draft && { left: Math.min(draft.start.x, draft.end.x) * fit.scale, top: Math.min(draft.start.y, draft.end.y) * fit.scale, width: Math.abs(draft.end.x - draft.start.x) * fit.scale, height: Math.abs(draft.end.y - draft.start.y) * fit.scale };
  return (
    <div className="mission-browser-stage" ref={stageRef} tabIndex={canInteract ? 0 : -1} onKeyDown={handleKeyDown} aria-label={tr("missionBrowser.livePage")}>
      <div
        className={`mission-browser-screen tool-${tool}${canInteract ? " is-interactive" : ""}`}
        style={{ width: `${fit.widthPx}px`, height: `${fit.heightPx}px` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        data-testid="mission-browser-screen"
      >
        {frame ? <img src={frame.src} alt={tr("missionBrowser.livePage")} draggable={false} /> : <span className="mission-browser-waiting">{tr("missionBrowser.waitingFirstFrame")}</span>}
        {box && <span className="mission-browser-box" style={{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }} />}
      </div>
    </div>
  );
}
