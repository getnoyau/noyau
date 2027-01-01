// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../i18n.js";
import { writeClipboard } from "../copy-text.js";
import { canDecode, openScreenStream } from "./screen-stream.js";
import { buttonName, isAppleDevice, keyMessage, modifiersOf, placeOn, scrollMessage } from "./screen-input.js";
import "./screen-view.css";

const LONG_PRESS_MS = 500;
const TAP_SLOP_PX = 8;
const MAX_WIDTH = 1920;
// Keys a browser or a phone cannot give.
const ESCAPE = { t: "key", combo: "Escape" };
const SWITCH_APP = { t: "key", combo: "Meta+Tab" };

const ENDED = { "stopped": "remoteScreen.endedStopped", "stopped-at-computer": "remoteScreen.endedAtComputer", "idle": "remoteScreen.endedIdle", "taken-over": "remoteScreen.endedTakenOver", "screen-lost": "remoteScreen.endedScreenLost", "unreachable": "remoteScreen.endedUnreachable", "confirm": "remoteScreen.endedConfirm" };

// What the computer shows as "… is controlling this computer".
function deviceName() {
  const agent = navigator.userAgent;
  return /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac/.test(agent) ? "Mac" : "Linux";
}

export default function ScreenView({ api, ticket, onClose }) {
  const canvas = useRef(null);
  const field = useRef(null);
  const root = useRef(null);
  const stream = useRef(null);
  const [status, setStatus] = useState({ state: "connecting" });
  const [notice, setNotice] = useState("");
  const isApple = isAppleDevice(navigator.platform);
  const send = useCallback((message) => stream.current?.send(message), []);

  useEffect(() => {
    if (!canDecode()) { setStatus({ state: "ended", reason: "no-decoder" }); return undefined; }
    let isLive = true;
    openScreenStream({
      canvas: canvas.current, ticket, device: deviceName(), maxWidth: MAX_WIDTH,
      onState: (next) => {
        if (!isLive) return;
        if (next.state === "clipboard") void writeClipboard(next.text).then((ok) => setNotice(ok && next.text ? tr("remoteScreen.copied") : tr("remoteScreen.nothingCopied")));
        else if (next.state === "notice") setNotice(next.message);
        else setStatus(next);
      },
    }).then((opened) => { if (isLive) stream.current = opened; else opened.close(); }).catch((error) => setStatus({ state: "ended", reason: "failed", message: error.message }));
    return () => { isLive = false; stream.current?.close(); stream.current = null; };
  }, [ticket]);

  // Wheel events must be cancelled, which React's passive listener cannot do.
  useEffect(() => {
    const node = canvas.current;
    const wheel = (event) => { event.preventDefault(); send(scrollMessage(event)); };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [send]);

  useEffect(() => { if (status.state === "live") field.current?.focus({ preventScroll: true }); }, [status.state]);

  const touches = useRef(new Map());
  const touch = useRef(null);
  const at = (event) => placeOn(canvas.current.getBoundingClientRect(), event.clientX, event.clientY);
  const press = (button, place, modifiers = []) => { send({ t: "down", button, ...place, modifiers }); send({ t: "up", button, ...place, modifiers }); };

  const down = (event) => {
    event.preventDefault();
    canvas.current.setPointerCapture?.(event.pointerId);
    if (event.pointerType !== "touch") {
      field.current?.focus({ preventScroll: true });
      const button = buttonName(event.button);
      if (button) send({ t: "down", button, ...at(event), modifiers: modifiersOf(event, isApple) });
      return;
    }
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.current.size > 1) { clearTimeout(touch.current?.timer); if (touch.current?.isDragging) send({ t: "up", button: "left", ...at(event) }); touch.current = { isScrolling: true }; return; }
    const place = at(event);
    // Held still: the right button. Moved first: a drag. Else a tap.
    const state = { place, x: event.clientX, y: event.clientY, isDragging: false, isDone: false };
    state.timer = setTimeout(() => { state.isDone = true; press("right", place); }, LONG_PRESS_MS);
    touch.current = state;
  };

  const move = (event) => {
    if (event.pointerType !== "touch") return send({ t: "move", ...at(event) });
    const before = touches.current.get(event.pointerId);
    const state = touch.current;
    if (!before || !state) return undefined;
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // Two fingers scroll, the content following them.
    if (state.isScrolling) return send({ t: "scroll", dx: Math.round((event.clientX - before.x) / touches.current.size * 2), dy: Math.round((event.clientY - before.y) / touches.current.size * 2) });
    if (state.isDone) return undefined;
    if (!state.isDragging && Math.hypot(event.clientX - state.x, event.clientY - state.y) < TAP_SLOP_PX) return undefined;
    if (!state.isDragging) { clearTimeout(state.timer); state.isDragging = true; send({ t: "down", button: "left", ...state.place }); }
    return send({ t: "move", ...at(event) });
  };

  const up = (event) => {
    if (event.pointerType !== "touch") {
      const button = buttonName(event.button);
      if (button) send({ t: "up", button, ...at(event), modifiers: modifiersOf(event, isApple) });
      return;
    }
    touches.current.delete(event.pointerId);
    const state = touch.current;
    if (!state) return;
    clearTimeout(state.timer);
    if (state.isScrolling) { if (!touches.current.size) touch.current = null; return; }
    if (state.isDragging) send({ t: "up", button: "left", ...at(event) });
    else if (!state.isDone && event.type === "pointerup") press("left", state.place);
    touch.current = null;
  };

  const keyDown = (event) => {
    if (event.nativeEvent.isComposing) return;
    // The browser's own paste then hands the text of this device to the field.
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") return;
    const message = keyMessage(event, isApple);
    if (!message) return;
    event.preventDefault();
    send(message);
  };
  const typed = (event) => {
    if (event.nativeEvent.isComposing) return;
    const { value } = event.target;
    if (value) send({ t: "text", text: value });
    event.target.value = "";
  };
  const pasted = (event) => { event.preventDefault(); const text = event.clipboardData.getData("text/plain"); if (text) send({ t: "paste", text }); };
  const paste = async () => {
    const text = await navigator.clipboard?.readText().catch(() => "");
    if (text) send({ t: "paste", text }); else setNotice(tr("remoteScreen.pasteWithKeys"));
  };
  const fullScreen = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void root.current?.requestFullscreen?.(); };
  const stop = () => { api("/api/remote-screen/stop", { method: "POST", body: "{}" }).catch(() => {}); stream.current?.close(); onClose(); };

  const isLive = status.state === "live";
  const button = (label, onClick, extra = "secondary") => <button type="button" className={`ny-btn ny-btn--${extra}`} onClick={onClick} disabled={!isLive}><span className="ny-btn-label">{label}</span></button>;

  return createPortal(
    <div className="ny-screen" ref={root} role="dialog" aria-modal="true" aria-label={tr("remoteControl.title")}>
      <div className="ny-screen-bar">
        {button(tr("remoteScreen.keyboard"), () => field.current?.focus())}
        {button(tr("remoteScreen.escape"), () => send(ESCAPE))}
        {button(tr("remoteScreen.switchApp"), () => send(SWITCH_APP))}
        {button(tr("remoteScreen.paste"), paste)}
        {button(tr("remoteScreen.copy"), () => send({ t: "copy" }))}
        {document.fullscreenEnabled && button(tr("common.fullScreen"), fullScreen)}
        <button type="button" className="ny-btn ny-btn--danger ny-screen-stop" onClick={stop}><span className="ny-btn-label">{tr("remoteScreen.stop")}</span></button>
      </div>
      <div className="ny-screen-stage">
        <canvas ref={canvas} className="ny-screen-picture" width="16" height="9" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(event) => event.preventDefault()} />
        {status.state === "connecting" && <p className="ny-screen-message" role="status">{tr("remoteScreen.connecting")}</p>}
        {status.state === "ended" && <div className="ny-screen-message" role="alert">
          <p>{status.reason === "no-decoder" ? tr("remoteScreen.noDecoder") : status.message || tr(ENDED[status.reason] || "remoteScreen.endedLost")}</p>
          <button type="button" className="ny-btn ny-btn--primary" onClick={onClose}><span className="ny-btn-label">{tr("common.close")}</span></button>
        </div>}
      </div>
      {notice && <p className="ny-screen-notice" role="status">{notice}</p>}
      <textarea ref={field} className="ny-screen-field" aria-label={tr("remoteScreen.typeHere")} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} onKeyDown={keyDown} onInput={typed} onCompositionEnd={typed} onPaste={pasted} />
    </div>, document.body);
}
