// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from "react";

const KEYBOARD_HEIGHT_THRESHOLD_PX = 100;
const VIEWPORT_DEBOUNCE_MS = 90;

// Tracks mobile visualViewport height while the hidden terminal keyboard input is focused.
export function useTerminalViewport({ keyboardRef, viewportRefreshRef, setKeyboardActive }) {
  useEffect(() => {
    const viewport = window.visualViewport;
    document.documentElement.classList.add("terminal-open");
    document.body.classList.add("terminal-open");
    let timer = null;
    let baseHeight = Math.max(Math.floor(window.innerHeight), Math.floor(viewport?.height || 0));

    const applyHeight = () => {
      const rootStyle = document.documentElement.style;
      const inputFocused = document.activeElement === keyboardRef.current;
      const layoutHeight = Math.floor(window.innerHeight);
      const visibleHeight = Math.floor(viewport?.height || layoutHeight);
      if (!inputFocused) {
        baseHeight = Math.max(layoutHeight, visibleHeight);
        rootStyle.removeProperty("--terminal-height");
        rootStyle.removeProperty("--terminal-top");
        return;
      }
      if (baseHeight - visibleHeight <= KEYBOARD_HEIGHT_THRESHOLD_PX) {
        rootStyle.removeProperty("--terminal-height");
        rootStyle.removeProperty("--terminal-top");
        return;
      }
      rootStyle.setProperty("--terminal-height", `${visibleHeight}px`);
      rootStyle.setProperty("--terminal-top", `${Math.max(0, Math.floor(viewport?.offsetTop || 0))}px`);
    };

    const updateHeight = (immediate = false) => {
      clearTimeout(timer);
      if (immediate === true) applyHeight();
      else timer = setTimeout(applyHeight, VIEWPORT_DEBOUNCE_MS);
    };

    viewportRefreshRef.current = updateHeight;

    const restoreViewport = () => {
      if (document.visibilityState === "hidden") return;
      keyboardRef.current?.blur();
      setKeyboardActive(false);
      document.documentElement.style.removeProperty("--terminal-height");
      document.documentElement.style.removeProperty("--terminal-top");
      baseHeight = Math.max(Math.floor(window.innerHeight), Math.floor(viewport?.height || 0));
      window.scrollTo(0, 0);
      requestAnimationFrame(() => updateHeight(true));
    };

    applyHeight();
    viewport?.addEventListener("resize", updateHeight);
    viewport?.addEventListener("scroll", updateHeight);
    window.addEventListener("resize", updateHeight);
    window.addEventListener("pageshow", restoreViewport);
    document.addEventListener("visibilitychange", restoreViewport);
    return () => {
      viewport?.removeEventListener("resize", updateHeight);
      viewport?.removeEventListener("scroll", updateHeight);
      window.removeEventListener("resize", updateHeight);
      window.removeEventListener("pageshow", restoreViewport);
      document.removeEventListener("visibilitychange", restoreViewport);
      clearTimeout(timer);
      viewportRefreshRef.current = () => {};
      document.documentElement.style.removeProperty("--terminal-height");
      document.documentElement.style.removeProperty("--terminal-top");
      document.documentElement.classList.remove("terminal-open");
      document.body.classList.remove("terminal-open");
    };
  }, []);
}
