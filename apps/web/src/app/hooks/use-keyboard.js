// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { markPhysicalKeyboard } from "../preferences.js";

const HARDWARE_ONLY_KEYS = new Set(["Tab", "Escape", "Control", "Alt", "Meta", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Insert", "Delete"]);

// A key typed outside a text field can only come from a real keyboard: remember it.
export function usePhysicalKeyboardDetection() {
  useEffect(() => {
    const detect = (event) => {
      if (!event.isTrusted || event.key === "Unidentified") return;
      const target = event.target;
      const isInField = target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(target.tagName);
      if (isInField && !HARDWARE_ONLY_KEYS.has(event.key) && !/^F\d{1,2}$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) return;
      markPhysicalKeyboard();
    };
    window.addEventListener("keydown", detect);
    return () => window.removeEventListener("keydown", detect);
  }, []);
}

// Requests to open the usage panel on the home page; mod+Shift+U is one of them.
export function useUsageRequest({ setActiveId, setView }) {
  const [usageRequest, setUsageRequest] = useState(0);
  const usageHandled = useCallback(() => setUsageRequest(0), []);
  const requestUsage = useCallback(() => {
    setActiveId(null);
    setView("dashboard");
    setUsageRequest((value) => value + 1);
  }, []);
  // mod+Shift+U: Ctrl+U alone shows the page source in a browser and clears the line in a terminal.
  useEffect(() => {
    const openUsage = (event) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.code !== "KeyU") return;
      event.preventDefault();
      requestUsage();
    };
    window.addEventListener("keydown", openUsage);
    return () => window.removeEventListener("keydown", openUsage);
  }, [requestUsage]);
  return { usageRequest, usageHandled, requestUsage };
}
