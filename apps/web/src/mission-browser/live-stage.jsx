// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { tr } from "../i18n.js";

const TYPE_FLUSH_MS = 300;
const SCROLL_FLUSH_MS = 120;
// A drag forwarded to the screen sends at most this many pointer moves a second, real points along the path.
const DRAG_MOVE_MS = 33;
const MIN_BOX_PX = 6;
const TAP_SLOP_PX = 8;
const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const ZOOM_STEP = 1.5;
// Typing on a phone: zoom at least this much on the tapped field so the text is readable above the keyboard.
const TYPING_ZOOM = 2;
const MODIFIER_KEYS = new Set(["Control", "Meta", "Alt", "Shift"]);
// Ctrl/Cmd+V with no paste event (some browsers skip it outside a field): the clipboard is read instead.
const PASTE_FALLBACK_MS = 120;
const NAMED_KEYS = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

function keyCombo(event) {
  const named = NAMED_KEYS.has(event.key) || /^F\d{1,2}$/.test(event.key);
  const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
  if (!named && !(hasModifier && /^[a-z0-9]$/i.test(event.key))) return null;
  const modifiers = [event.ctrlKey && "Control", event.metaKey && "Meta", event.altKey && "Alt", event.shiftKey && named && "Shift"].filter(Boolean);
  return [...modifiers, event.key].join("+");
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Keeps the zoomed screen covering the stage: no empty gap on a side once zoomed in.
function clampPan(pan, zoom, fit) {
  return { x: clamp(pan.x, fit.widthPx - fit.widthPx * zoom, 0), y: clamp(pan.y, fit.heightPx - fit.heightPx * zoom, 0) };
}

// The page as the server renders it. When the user drives: tap = click, drag = scroll (or pan once zoomed; with forwardDrag a drag is a real press-drag-release on the screen and only the Move-the-view tool pans),
// pinch or ctrl+wheel = zoom, hardware keys go to the page. The point and box tools annotate whoever drives.
const NOTE_GAP_PX = 24;
export const LiveStage = React.forwardRef(function LiveStage({ frame, viewport, tool, canInteract, forwardDrag = false, panning = false, isTyping = false, keepFocus = false, label = tr("missionBrowser.livePage"), waitingText = tr("missionBrowser.waitingFirstFrame"), onAct, onPoint, onBox, onZoomChange, region = null, note = "" }, ref) {
  const stageRef = useRef(null);
  const screenRef = useRef(null);
  const typedRef = useRef({ text: "", timer: null });
  // Keys held on this device: let go of on blur, hidden page, pointer leaving and paste, so none stays pressed.
  const heldRef = useRef(new Set());
  const pasteRef = useRef({ timer: null, done: false });
  const scrollRef = useRef({ deltaY: 0, timer: null });
  const pointersRef = useRef(new Map());
  // Where the last tap landed, as the side of the stage the note hangs from.
  const [noteAt, setNoteAt] = useState(null);
  const gestureRef = useRef(null);
  const dragRef = useRef({ latest: null, timer: null, inFlight: false });
  const lastTapRef = useRef(null);
  const [fit, setFit] = useState({ widthPx: 0, heightPx: 0, scale: 1, left: 0, top: 0 });
  const [view, setView] = useState({ zoom: 1, pan: { x: 0, y: 0 } });
  const [draft, setDraft] = useState(null);
  const pageWidthPx = frame?.widthPx || viewport?.widthPx || 1280;
  const pageHeightPx = frame?.heightPx || viewport?.heightPx || 800;

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return undefined;
    const measure = () => {
      const scale = Math.min(node.clientWidth / pageWidthPx, node.clientHeight / pageHeightPx) || 1;
      const widthPx = Math.floor(pageWidthPx * scale);
      const heightPx = Math.floor(pageHeightPx * scale);
      setFit({ widthPx, heightPx, scale, left: Math.max(0, Math.floor((node.clientWidth - widthPx) / 2)), top: 0 });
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

  useEffect(() => { onZoomChange?.(view.zoom); }, [view.zoom, onZoomChange]);
  useEffect(() => { setView((current) => ({ ...current, pan: clampPan(current.pan, current.zoom, fit) })); }, [fit]);

  // Zoom so that the stage point (relative to the screen's resting place) stays under the finger.
  function zoomAt(nextZoom, anchor, from = view) {
    const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    const content = { x: (anchor.x - from.pan.x) / from.zoom, y: (anchor.y - from.pan.y) / from.zoom };
    return { zoom, pan: clampPan({ x: anchor.x - content.x * zoom, y: anchor.y - content.y * zoom }, zoom, fit) };
  }

  // Brings a page point to the middle of the visible stage, zoomed in at least to minZoom.
  function reveal(point, minZoom) {
    if (!point) return;
    setView((current) => {
      const zoom = Math.max(current.zoom, minZoom);
      const stage = stageRef.current;
      const visibleWidth = stage?.clientWidth || fit.widthPx;
      const visibleHeight = stage?.clientHeight || fit.heightPx;
      const at = { x: point.x * fit.scale * zoom, y: point.y * fit.scale * zoom };
      return { zoom, pan: clampPan({ x: visibleWidth / 2 - fit.left - at.x, y: visibleHeight / 2 - fit.top - at.y }, zoom, fit) };
    });
  }

  // A region of the page to show first (a captcha): zoomed to fill the stage; zooming out shows it all again.
  const regionKey = region ? `${region.x},${region.y},${region.width},${region.height}` : "";
  const regionFit = () => {
    if (!region?.width || !region.height || !fit.widthPx) return;
    const stage = stageRef.current;
    const zoom = clamp(Math.min((stage?.clientWidth || fit.widthPx) / (region.width * fit.scale), (stage?.clientHeight || fit.heightPx) / (region.height * fit.scale)) * 0.95, MIN_ZOOM, MAX_ZOOM);
    const at = { x: (region.x + region.width / 2) * fit.scale * zoom, y: (region.y + region.height / 2) * fit.scale * zoom };
    setView({ zoom, pan: clampPan({ x: (stage?.clientWidth || fit.widthPx) / 2 - fit.left - at.x, y: (stage?.clientHeight || fit.heightPx) / 2 - fit.top - at.y }, zoom, fit) });
  };
  useEffect(regionFit, [regionKey, fit.widthPx]); // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    showRegion: regionFit,
    zoomBy: (factor) => setView((current) => zoomAt(current.zoom * factor, { x: fit.widthPx / 2, y: fit.heightPx / 2 }, current)),
    resetZoom: () => setView({ zoom: 1, pan: { x: 0, y: 0 } }),
  }));

  // The keyboard took half of the screen: keep the field the user tapped in sight and big enough to read.
  useEffect(() => {
    if (!isTyping || !lastTapRef.current) return;
    const zoomNeeded = pageWidthPx * fit.scale < (stageRef.current?.clientWidth || 0) * 0.9 ? 1 : TYPING_ZOOM;
    reveal(lastTapRef.current, zoomNeeded);
  }, [isTyping, fit.heightPx]); // eslint-disable-line react-hooks/exhaustive-deps

  // From the finger to the page: the screen's on-screen box already includes zoom, pan and the fit scale.
  const pagePoint = (event) => {
    // The image box, not the bordered frame: a 1 px border would shift every click.
    const rect = (screenRef.current.querySelector("img") || screenRef.current).getBoundingClientRect();
    const ratio = rect.width / pageWidthPx || 1;
    return { x: clamp(Math.round((event.clientX - rect.left) / ratio), 0, pageWidthPx), y: clamp(Math.round((event.clientY - rect.top) / ratio), 0, pageHeightPx) };
  };
  const stagePoint = (event) => {
    const rect = stageRef.current.getBoundingClientRect();
    return { x: event.clientX - rect.left - fit.left, y: event.clientY - rect.top - fit.top };
  };

  const flushTyped = () => {
    const { text } = typedRef.current;
    typedRef.current.text = "";
    if (text) onAct({ type: "type", text });
  };

  function queueScroll(deltaY) {
    scrollRef.current.deltaY += deltaY;
    if (scrollRef.current.timer) return;
    scrollRef.current.timer = setTimeout(() => {
      const total = Math.round(scrollRef.current.deltaY);
      scrollRef.current = { deltaY: 0, timer: null };
      if (total) onAct({ type: "scroll", deltaY: total });
    }, SCROLL_FLUSH_MS);
  }

  // Press-drag-release as the person: pointer down at the start, moves along the path, up at the end (a slider captcha).
  const holdsPointer = (gesture) => gesture?.kind === "hold";
  function sendDragMove() {
    const drag = dragRef.current;
    drag.timer = null;
    if (!drag.latest || drag.inFlight) return;
    const point = drag.latest;
    drag.latest = null;
    drag.inFlight = true;
    Promise.resolve(onAct({ type: "pointer", phase: "move", ...point })).catch(() => null).then(() => {
      drag.inFlight = false;
      if (drag.latest && !drag.timer) drag.timer = setTimeout(sendDragMove, DRAG_MOVE_MS);
    });
  }
  function queueDragMove(point) {
    const drag = dragRef.current;
    drag.latest = point;
    if (!drag.timer && !drag.inFlight) drag.timer = setTimeout(sendDragMove, DRAG_MOVE_MS);
  }
  function endDrag(point) {
    const drag = dragRef.current;
    clearTimeout(drag.timer);
    drag.timer = null;
    drag.latest = null;
    onAct({ type: "pointer", phase: "up", ...point });
  }

  function handlePointerDown(event) {
    // Keeps the typing field focused (and the phone keyboard up) while the user taps the page.
    if (keepFocus) event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const at = { x: event.clientX, y: event.clientY };
    pointersRef.current.set(event.pointerId, at);
    if (tool === "box") {
      const start = pagePoint(event);
      setDraft({ start, end: start });
      return;
    }
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const rect = stageRef.current.getBoundingClientRect();
      if (holdsPointer(gestureRef.current)) endDrag(gestureRef.current.lastPoint);
      gestureRef.current = { kind: "pinch", lastMidY: (a.y + b.y) / 2, startDistance: distance(a, b) || 1, startView: view, anchor: { x: (a.x + b.x) / 2 - rect.left - fit.left, y: (a.y + b.y) / 2 - rect.top - fit.top } };
    } else if (pointersRef.current.size === 1) {
      gestureRef.current = { kind: "tap", start: at, last: at, pointerType: event.pointerType, startPoint: pagePoint(event) };
    }
  }

  function handlePointerMove(event) {
    if (!pointersRef.current.has(event.pointerId)) return;
    const at = { x: event.clientX, y: event.clientY };
    pointersRef.current.set(event.pointerId, at);
    if (tool === "box") {
      if (draft) setDraft({ ...draft, end: pagePoint(event) });
      return;
    }
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (gesture.kind === "pinch" && pointersRef.current.size >= 2) {
      const [a, b] = [...pointersRef.current.values()];
      setView(zoomAt(gesture.startView.zoom * (distance(a, b) / gesture.startDistance), gesture.anchor, gesture.startView));
      // Two fingers also scroll the page when one finger is the drag.
      if (forwardDrag && canInteract && tool === "interact") {
        const midY = (a.y + b.y) / 2;
        queueScroll(-(midY - gesture.lastMidY) / (fit.scale * view.zoom));
        gesture.lastMidY = midY;
      }
      return;
    }
    if (holdsPointer(gesture)) {
      gesture.lastPoint = pagePoint(event);
      queueDragMove(gesture.lastPoint);
      return;
    }
    if (gesture.kind === "tap" && distance(at, gesture.start) < TAP_SLOP_PX) return;
    if (gesture.kind === "tap" && forwardDrag && canInteract && tool === "interact" && !panning) {
      gesture.kind = "hold";
      gesture.lastPoint = pagePoint(event);
      flushTyped();
      onAct({ type: "pointer", phase: "down", ...gesture.startPoint });
      queueDragMove(gesture.lastPoint);
      return;
    }
    if (gesture.kind === "tap") gesture.kind = "drag";
    if (gesture.kind !== "drag") return;
    const dx = at.x - gesture.last.x;
    const dy = at.y - gesture.last.y;
    gesture.last = at;
    // Zoomed: the drag pans first; whatever the edge stops scrolls the page (touch only: a mouse has its wheel).
    const next = clampPan({ x: view.pan.x + dx, y: view.pan.y + dy }, view.zoom, fit);
    const leftoverY = dy - (next.y - view.pan.y);
    if (view.zoom > 1) setView({ zoom: view.zoom, pan: next });
    if (canInteract && tool === "interact" && gesture.pointerType !== "mouse" && Math.abs(leftoverY) > 0) queueScroll(-leftoverY / (fit.scale * view.zoom));
  }

  function handlePointerUp(event) {
    const known = pointersRef.current.delete(event.pointerId);
    if (tool === "box" && draft) {
      const point = pagePoint(event);
      const rect = { x: Math.min(draft.start.x, point.x), y: Math.min(draft.start.y, point.y), width: Math.abs(point.x - draft.start.x), height: Math.abs(point.y - draft.start.y) };
      setDraft(null);
      if (rect.width >= MIN_BOX_PX && rect.height >= MIN_BOX_PX) onBox(rect);
      return;
    }
    const gesture = gestureRef.current;
    if (pointersRef.current.size) {
      // One finger of a pinch lifted: the other continues as a drag, never as a tap.
      if (gesture?.kind === "pinch") {
        const [rest] = pointersRef.current.values();
        gestureRef.current = { kind: "drag", start: rest, last: rest, pointerType: event.pointerType };
      }
      return;
    }
    gestureRef.current = null;
    if (holdsPointer(gesture)) return endDrag(pagePoint(event));
    if (!known || gesture?.kind !== "tap") return;
    const point = pagePoint(event);
    if (tool === "point") return onPoint(point);
    if (!canInteract) return;
    lastTapRef.current = point;
    const stage = stageRef.current.getBoundingClientRect();
    const tapY = event.clientY - stage.top;
    setNoteAt(tapY > stage.height / 2 ? { bottom: `${stage.height - tapY + NOTE_GAP_PX}px` } : { top: `${tapY + NOTE_GAP_PX}px` });
    if (!keepFocus) stageRef.current?.focus({ preventScroll: true });
    flushTyped();
    onAct({ type: "click", ...point });
  }

  function handlePointerCancel(event) {
    pointersRef.current.delete(event.pointerId);
    if (holdsPointer(gestureRef.current)) endDrag(gestureRef.current.lastPoint);
    if (!pointersRef.current.size) gestureRef.current = null;
    setDraft(null);
  }

  function handleWheel(event) {
    if (event.ctrlKey) {
      setView(zoomAt(view.zoom * Math.exp(-event.deltaY / 200), stagePoint(event)));
      return;
    }
    if (!canInteract || tool !== "interact") return;
    queueScroll(event.deltaY);
  }

  function releaseKeys() {
    const hadModifier = [...heldRef.current].some((key) => MODIFIER_KEYS.has(key));
    heldRef.current.clear();
    if (hadModifier && canInteract) onAct({ type: "release" });
  }
  const releaseRef = useRef(releaseKeys);
  releaseRef.current = releaseKeys;
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === "hidden") releaseRef.current(); };
    const onBlur = () => releaseRef.current();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("blur", onBlur);
    return () => { document.removeEventListener("visibilitychange", onHidden); window.removeEventListener("blur", onBlur); clearTimeout(pasteRef.current.timer); };
  }, []);

  function sendPaste(text) {
    clearTimeout(pasteRef.current.timer);
    pasteRef.current.done = true;
    releaseKeys();
    if (!text) return;
    flushTyped();
    onAct({ type: "type", text, paste: true });
  }

  function handleKeyUp(event) {
    heldRef.current.delete(event.key);
    if (MODIFIER_KEYS.has(event.key)) heldRef.current.clear();
  }

  function handleKeyDown(event) {
    if (!canInteract || tool !== "interact") return;
    if (MODIFIER_KEYS.has(event.key)) { heldRef.current.add(event.key); return; }
    const combo = keyCombo(event);
    // A held shortcut repeats: only its first press goes, never a stream of them.
    if (event.repeat && combo && (event.ctrlKey || event.metaKey || event.altKey)) { event.preventDefault(); return; }
    // Ctrl/Cmd+V pastes this device's clipboard as text (the paste event, else the clipboard API), never as keys.
    if (/^(Control|Meta)\+v$/i.test(combo || "")) {
      pasteRef.current.done = false;
      clearTimeout(pasteRef.current.timer);
      pasteRef.current.timer = setTimeout(() => {
        if (pasteRef.current.done) return;
        Promise.resolve(navigator.clipboard?.readText?.()).then((text) => { if (!pasteRef.current.done) sendPaste(text || ""); }, () => releaseKeys());
      }, PASTE_FALLBACK_MS);
      return;
    }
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

  // The text goes in one piece (Input.insertText in Chrome) and is never logged.
  function handlePaste(event) {
    if (!canInteract || tool !== "interact") return;
    const text = event.clipboardData?.getData("text/plain") || "";
    event.preventDefault();
    sendPaste(text);
  }

  const shown = fit.scale * view.zoom;
  const box = draft && { left: Math.min(draft.start.x, draft.end.x) * shown, top: Math.min(draft.start.y, draft.end.y) * shown, width: Math.abs(draft.end.x - draft.start.x) * shown, height: Math.abs(draft.end.y - draft.start.y) * shown };
  return (
    <div className="mission-browser-stage" ref={stageRef} tabIndex={canInteract ? 0 : -1} onKeyDown={handleKeyDown} onKeyUp={handleKeyUp} onBlur={releaseKeys} onPointerLeave={releaseKeys} onPaste={handlePaste} aria-label={label} data-zoom={view.zoom.toFixed(2)}>
      <div
        ref={screenRef}
        className={`mission-browser-screen tool-${tool}${canInteract ? " is-interactive" : ""}${view.zoom > 1 ? " is-zoomed" : ""}`}
        style={{ left: `${fit.left}px`, top: `${fit.top}px`, width: `${fit.widthPx}px`, height: `${fit.heightPx}px`, transform: `translate(${view.pan.x}px, ${view.pan.y}px) scale(${view.zoom})` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onWheel={handleWheel}
        data-testid="mission-browser-screen"
      >
        {frame ? <img src={frame.src} alt={label} draggable={false} /> : <span className="mission-browser-waiting">{waitingText}</span>}
        {box && <span className="mission-browser-box" style={{ left: `${box.left / view.zoom}px`, top: `${box.top / view.zoom}px`, width: `${box.width / view.zoom}px`, height: `${box.height / view.zoom}px` }} />}
      </div>
      {note && <p className="mission-browser-tapnote" role="alert" style={noteAt || { top: "var(--ny-space-3)" }}>{note}</p>}
    </div>
  );
});

export const ZOOM_FACTOR = ZOOM_STEP;
