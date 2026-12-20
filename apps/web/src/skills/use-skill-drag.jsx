// SPDX-License-Identifier: AGPL-3.0-only
// Carries a skill from the list onto a scope of the sidebar: at once with a mouse or pen, after a long press with a finger.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import "./skill-transfer.css";

const LIFT_DISTANCE_PX = 6;
const HOLD_MS = 350;
const HOLD_SLOP_PX = 8;
const GHOST_OFFSET_PX = 12;
const EDGE_ZONE_PX = 48;
const EDGE_SPEED_PX = 10;
// A folded group of scopes opens when the skill rests on it this long.
const UNFOLD_MS = 500;

// A drag that ends on its own row must not also open it. Keyboard clicks (detail 0) always pass.
function swallowNextClick() {
  const stop = () => { window.removeEventListener("click", swallow, true); window.removeEventListener("pointerdown", stop, true); };
  const swallow = (event) => { stop(); if (event.detail > 0) { event.preventDefault(); event.stopPropagation(); } };
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerdown", stop, true);
}

function edgeSpeed(y, box) {
  if (y < box.top + EDGE_ZONE_PX) return -EDGE_SPEED_PX;
  return y > box.bottom - EDGE_ZONE_PX ? EDGE_SPEED_PX : 0;
}

// Scope rows carry data-skill-scope; the button of a folded group carries data-skill-unfold.
// skill: { ref, linked }. canDrop(skill, scopeId) says which scopes take it; onDrop(skill, scopeId) asks what to do.
export function useSkillDrag({ isEnabled, sidebarRef, canDrop, onDrop }) {
  const [carried, setCarried] = useState(null);
  const [overId, setOverId] = useState(null);
  const ghostRef = useRef(null);
  const press = useRef(null);
  const live = useRef({});

  function place() {
    if (ghostRef.current && press.current) ghostRef.current.style.transform = `translate3d(${press.current.x + GHOST_OFFSET_PX}px, ${press.current.y + GHOST_OFFSET_PX}px, 0)`;
  }

  function lift() {
    press.current.isLifted = true;
    setCarried(press.current.skill);
  }

  function track(x, y) {
    const state = press.current;
    Object.assign(state, { x, y });
    place();
    const node = document.elementFromPoint(x, y);
    const scopeId = node?.closest("[data-skill-scope]")?.dataset.skillScope;
    state.overId = scopeId && canDrop(state.skill, scopeId) ? scopeId : null;
    setOverId(state.overId);
    const fold = node?.closest("[data-skill-unfold]") || null;
    if (fold === state.fold) return;
    clearTimeout(state.unfoldTimer);
    state.fold = fold;
    if (fold) state.unfoldTimer = setTimeout(() => fold.click(), UNFOLD_MS);
  }

  function end({ isDropped }) {
    const state = press.current;
    if (!state) return;
    press.current = null;
    clearTimeout(state.holdTimer);
    clearTimeout(state.unfoldTimer);
    if (!state.isLifted) return;
    setCarried(null);
    setOverId(null);
    if (state.touchId === undefined) swallowNextClick();
    if (isDropped && state.overId) onDrop(state.skill, state.overId);
  }

  live.current = { track, lift, end };

  // Listeners stay put: iOS decides at touchstart which ones may block scrolling.
  useEffect(() => {
    const handlePointerMove = (event) => {
      const state = press.current;
      if (!state || state.pointerId !== event.pointerId) return;
      if (!state.isLifted) {
        const across = Math.abs(event.clientX - state.startX), down = Math.abs(event.clientY - state.startY);
        if (Math.hypot(across, down) < LIFT_DISTANCE_PX) return;
        // A pen that goes up or down scrolls the list.
        if (event.pointerType === "pen" && down > across) { press.current = null; return; }
        live.current.lift();
      }
      live.current.track(event.clientX, event.clientY);
    };
    const handlePointerEnd = (event) => {
      if (press.current?.pointerId === event.pointerId) live.current.end({ isDropped: event.type === "pointerup" });
    };
    const touchOf = (event) => [...event.changedTouches].find((touch) => touch.identifier === press.current?.touchId);
    const handleTouchMove = (event) => {
      const state = press.current;
      if (!state) return;
      if (state.isLifted) event.preventDefault();
      const touch = touchOf(event);
      if (!touch) return;
      if (state.isLifted) live.current.track(touch.clientX, touch.clientY);
      else if (Math.hypot(touch.clientX - state.startX, touch.clientY - state.startY) > HOLD_SLOP_PX) live.current.end({ isDropped: false });
    };
    const handleTouchEnd = (event) => {
      if (!touchOf(event)) return;
      // Keeps the browser from turning the end of the drag into a tap.
      if (press.current.isLifted) event.preventDefault();
      live.current.end({ isDropped: event.type === "touchend" });
    };
    const cancel = () => live.current.end({ isDropped: false });
    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerEnd);
    document.addEventListener("pointercancel", handlePointerEnd);
    document.addEventListener("touchmove", handleTouchMove, { passive: false });
    document.addEventListener("touchend", handleTouchEnd, { passive: false });
    document.addEventListener("touchcancel", handleTouchEnd);
    window.addEventListener("blur", cancel);
    return () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerEnd);
      document.removeEventListener("pointercancel", handlePointerEnd);
      document.removeEventListener("touchmove", handleTouchMove);
      document.removeEventListener("touchend", handleTouchEnd);
      document.removeEventListener("touchcancel", handleTouchEnd);
      window.removeEventListener("blur", cancel);
      clearTimeout(press.current?.holdTimer);
      clearTimeout(press.current?.unfoldTimer);
    };
  }, []);

  useLayoutEffect(place, [carried]);
  useEffect(() => {
    if (!carried) return undefined;
    const cancelOnEscape = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      live.current.end({ isDropped: false });
    };
    let frame = 0;
    const scroll = () => {
      const state = press.current, sidebar = sidebarRef.current;
      const box = sidebar?.getBoundingClientRect();
      const speed = state && box && state.x >= box.left && state.x <= box.right ? edgeSpeed(state.y, box) : 0;
      if (speed) {
        const before = sidebar.scrollTop;
        sidebar.scrollTop += speed;
        if (sidebar.scrollTop !== before) live.current.track(state.x, state.y);
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    window.addEventListener("keydown", cancelOnEscape, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("keydown", cancelOnEscape, true); };
  }, [carried, sidebarRef]);

  function handlePointerDown(event, skill) {
    if (!isEnabled || press.current || event.pointerType === "touch" || event.button !== 0) return;
    press.current = { skill, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, isLifted: false };
  }

  function handleTouchStart(event, skill) {
    if (!isEnabled || press.current || event.touches.length > 1) return;
    const touch = event.changedTouches[0];
    const point = { x: touch.clientX, y: touch.clientY };
    press.current = {
      skill, touchId: touch.identifier, startX: point.x, startY: point.y, ...point, isLifted: false,
      holdTimer: setTimeout(() => { live.current.lift(); live.current.track(point.x, point.y); try { navigator.vibrate?.(12); } catch { /* optional */ } }, HOLD_MS),
    };
  }

  const rowProps = (skill) => (isEnabled ? {
    onPointerDown: (event) => handlePointerDown(event, skill),
    onTouchStart: (event) => handleTouchStart(event, skill),
    onContextMenu: (event) => { if (press.current?.touchId !== undefined) event.preventDefault(); },
  } : {});
  const scopeClass = (scopeId) => {
    if (!carried) return "";
    if (overId === scopeId) return " is-drop-over";
    return canDrop(carried, scopeId) ? " is-drop" : " is-drop-off";
  };
  const ghost = carried && createPortal(
    <div ref={ghostRef} className="skills-drag-ghost" aria-hidden="true"><AppIcon name="swap" size={14} /><span>{carried.ref.name}</span></div>,
    document.body,
  );
  return { carried, ghost, rowProps, scopeClass };
}
