// SPDX-License-Identifier: AGPL-3.0-only
import { TOUCH_MODE, oskMode } from "../../app/preferences.js";

const SCROLL_FLUSH_MS = 16;
const MOVE_THRESHOLD_PX = 6;
const MIN_MOMENTUM_VELOCITY = 0.2;
const STOP_MOMENTUM_VELOCITY = 0.04;

// Attaches touch scrolling with momentum, wheel scrollback and tap-to-focus keyboard to the xterm container.
export function attachTerminalTouchScroll({
  node,
  terminal,
  socketRef,
  touchRef,
  momentumRafRef,
  cancelScrollRef,
  oskEnabledRef,
  isTouchDevice,
  captureMode,
  setOskEnabled,
  focusKeyboard,
}) {
  const scrollQueue = { up: 0, down: 0 };
  let scrollFlushTimer = null;

  const flushScroll = () => {
    scrollFlushTimer = null;
    if (socketRef.current?.readyState !== WebSocket.OPEN) return;
    if (scrollQueue.up > 0) {
      socketRef.current.send(JSON.stringify({ type: "scroll", direction: "up", count: scrollQueue.up }));
      scrollQueue.up = 0;
    } else if (scrollQueue.down > 0) {
      socketRef.current.send(JSON.stringify({ type: "scroll", direction: "down", count: scrollQueue.down }));
      scrollQueue.down = 0;
    }
  };

  const queueScroll = (direction, count) => {
    if (count <= 0) return;
    if (direction === "up") { scrollQueue.up += count; scrollQueue.down = 0; }
    else { scrollQueue.down += count; scrollQueue.up = 0; }
    if (!scrollFlushTimer) scrollFlushTimer = setTimeout(flushScroll, SCROLL_FLUSH_MS);
  };

  const stopMomentum = () => {
    if (momentumRafRef.current) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
    }
  };

  cancelScrollRef.current = () => {
    stopMomentum();
    clearTimeout(scrollFlushTimer);
    scrollFlushTimer = null;
    scrollQueue.up = 0;
    scrollQueue.down = 0;
  };

  const getCellHeight = () => {
    try {
      const height = terminal._core?._renderService?.dimensions?.actualCellHeight;
      if (height && height > 8 && height < 50) return height;
    } catch {}
    return 18;
  };

  const beginTouchScroll = (x, y, pointerId = null) => {
    stopMomentum();
    terminal.clearSelection();
    touchRef.current = { startX: x, startY: y, lastY: y, lastTime: performance.now(), velocity: 0, remainderY: 0, pointerId, moved: false, scrolling: false };
  };

  const continueTouchScroll = (x, y) => {
    const touch = touchRef.current;
    if (!touch) return;
    const now = performance.now();
    const dt = Math.max(1, now - touch.lastTime);
    const dy = y - touch.lastY;
    touch.velocity = touch.velocity * 0.3 + (dy / dt) * 0.7;
    touch.lastTime = now;
    touch.lastY = y;

    const deltaX = x - touch.startX;
    const deltaY = y - touch.startY;
    if (!touch.moved && Math.hypot(deltaX, deltaY) > MOVE_THRESHOLD_PX) {
      touch.moved = true;
      touch.scrolling = Math.abs(deltaY) > Math.abs(deltaX);
    }

    if (touch.scrolling) {
      touch.remainderY += dy;
      const cellHeight = getCellHeight();
      if (Math.abs(touch.remainderY) >= cellHeight) {
        const lines = Math.trunc(touch.remainderY / cellHeight);
        touch.remainderY -= lines * cellHeight;
        if (lines !== 0) queueScroll(lines > 0 ? "up" : "down", Math.min(25, Math.abs(lines)));
      }
    }
  };

  const focusTouchKeyboard = () => {
    const autoTouch = captureMode && !TOUCH_MODE && oskMode() === "auto";
    if (oskEnabledRef.current || autoTouch) {
      if (!oskEnabledRef.current) setOskEnabled(true);
      focusKeyboard(true);
    } else focusKeyboard();
  };

  const finishTouchScroll = (y) => {
    const touch = touchRef.current;
    if (!touch) return;
    if (touch.scrolling) {
      if (typeof y === "number") continueTouchScroll(touch.startX, y);
      let velocity = touch.velocity;
      if (Math.abs(velocity) > MIN_MOMENTUM_VELOCITY) {
        let remainder = touch.remainderY;
        const cellHeight = getCellHeight();
        let lastFrame = performance.now();
        const step = (now) => {
          const frameDt = Math.min(32, Math.max(8, now - lastFrame));
          lastFrame = now;
          velocity *= Math.pow(0.92, frameDt / 16);
          if (Math.abs(velocity) < STOP_MOMENTUM_VELOCITY) { momentumRafRef.current = null; return; }
          remainder += velocity * frameDt;
          if (Math.abs(remainder) >= cellHeight) {
            const lines = Math.trunc(remainder / cellHeight);
            remainder -= lines * cellHeight;
            if (lines !== 0) queueScroll(lines > 0 ? "up" : "down", Math.min(12, Math.abs(lines)));
          }
          momentumRafRef.current = requestAnimationFrame(step);
        };
        momentumRafRef.current = requestAnimationFrame(step);
      }
    } else if (!touch.moved) focusTouchKeyboard();
    touchRef.current = null;
  };

  const cancelTouchScroll = () => { stopMomentum(); touchRef.current = null; };
  const stopPointerEvent = (event) => { event.preventDefault(); event.stopPropagation(); };

  const pointerStart = (event) => {
    if (event.pointerType !== "touch") return;
    // Full-screen TUIs can focus xterm's hidden helper on the synthetic mouse event, stealing focus from the iPhone input.
    if (oskEnabledRef.current || (!TOUCH_MODE && oskMode() === "auto")) stopPointerEvent(event);
    node.setPointerCapture?.(event.pointerId);
    beginTouchScroll(event.clientX, event.clientY, event.pointerId);
  };
  const pointerMove = (event) => {
    if (touchRef.current?.pointerId !== event.pointerId) return;
    if (touchRef.current?.scrolling) stopPointerEvent(event);
    continueTouchScroll(event.clientX, event.clientY);
  };
  const pointerEnd = (event) => {
    if (touchRef.current?.pointerId !== event.pointerId) return;
    node.releasePointerCapture?.(event.pointerId);
    if (touchRef.current?.scrolling || (!touchRef.current?.moved && (oskEnabledRef.current || (!TOUCH_MODE && oskMode() === "auto")))) stopPointerEvent(event);
    finishTouchScroll(event.clientY);
  };
  const pointerCancel = (event) => {
    if (touchRef.current?.pointerId !== event.pointerId) return;
    cancelTouchScroll();
  };

  const touchStart = (event) => {
    if (touchRef.current?.pointerId != null || !event.touches[0]) return;
    beginTouchScroll(event.touches[0].clientX, event.touches[0].clientY);
  };
  const touchMove = (event) => {
    if (!touchRef.current || touchRef.current.pointerId != null || !event.touches[0]) return;
    continueTouchScroll(event.touches[0].clientX, event.touches[0].clientY);
    if (touchRef.current?.scrolling) stopPointerEvent(event);
  };
  const touchEnd = (event) => {
    if (!touchRef.current || touchRef.current.pointerId != null) return;
    if (touchRef.current.scrolling) stopPointerEvent(event);
    finishTouchScroll(event.changedTouches[0]?.clientY);
  };

  // Mouse wheel always scrolls pane history instead of turning into Up/Down arrow keys in alternate screens.
  let wheelRemainder = 0;
  const wheelScroll = (event) => {
    if (socketRef.current?.readyState !== WebSocket.OPEN) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? terminal.rows * 16 : 40;
    wheelRemainder += event.deltaY / step;
    const lines = Math.trunc(wheelRemainder);
    if (!lines) return;
    wheelRemainder -= lines;
    socketRef.current.send(JSON.stringify({ type: "scroll", direction: lines < 0 ? "up" : "down", count: Math.min(20, Math.abs(lines) * 3) }));
  };

  const openKeyboard = (event) => {
    const touchTap = event.pointerType === "touch" || !window.matchMedia("(any-pointer: fine)").matches;
    const autoTouch = captureMode && !TOUCH_MODE && oskMode() === "auto";
    if (isTouchDevice && touchTap && (oskEnabledRef.current || autoTouch)) {
      event.stopPropagation();
      focusTouchKeyboard();
    } else focusKeyboard();
  };

  if ("PointerEvent" in window) {
    node.addEventListener("pointerdown", pointerStart, true);
    node.addEventListener("pointermove", pointerMove, true);
    node.addEventListener("pointerup", pointerEnd, true);
    node.addEventListener("pointercancel", pointerCancel, true);
  }
  node.addEventListener("touchstart", touchStart, { capture: true, passive: true });
  node.addEventListener("touchmove", touchMove, { capture: true, passive: false });
  node.addEventListener("touchend", touchEnd, { capture: true, passive: false });
  node.addEventListener("touchcancel", cancelTouchScroll, { capture: true, passive: true });
  node.addEventListener("wheel", wheelScroll, { capture: true, passive: false });
  // Some full-screen CLIs consume the bubbling click before it reaches us.
  node.addEventListener("click", openKeyboard, true);

  return () => {
    clearTimeout(scrollFlushTimer);
    stopMomentum();
    cancelScrollRef.current = () => {};
    node.removeEventListener("pointerdown", pointerStart, true);
    node.removeEventListener("pointermove", pointerMove, true);
    node.removeEventListener("pointerup", pointerEnd, true);
    node.removeEventListener("pointercancel", pointerCancel, true);
    node.removeEventListener("touchstart", touchStart, true);
    node.removeEventListener("touchmove", touchMove, true);
    node.removeEventListener("touchend", touchEnd, true);
    node.removeEventListener("touchcancel", cancelTouchScroll, true);
    node.removeEventListener("wheel", wheelScroll, true);
    node.removeEventListener("click", openKeyboard, true);
  };
}
