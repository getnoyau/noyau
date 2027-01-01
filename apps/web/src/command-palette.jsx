// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import "./command-palette.css";
import { lazyPart } from "./lazy-component.jsx";
import { AGENT_ASKS, agentKey, dismissInboxItem, forgetEnded, readDismissed } from "./inbox-model.js";

const COPILOT_KEY = "noyau:copilot-enabled";
const COPILOT_AUTODICTATE_KEY = "noyau:copilot-autodictate";
export function isCopilotEnabled() { try { return localStorage.getItem(COPILOT_KEY) !== "0"; } catch { return true; } }
export function setCopilotEnabled(on) { try { localStorage.setItem(COPILOT_KEY, on ? "1" : "0"); } catch {} }
export function isCopilotAutoDictate() { try { return localStorage.getItem(COPILOT_AUTODICTATE_KEY) === "1"; } catch { return false; } }
export function setCopilotAutoDictate(on) { try { localStorage.setItem(COPILOT_AUTODICTATE_KEY, on ? "1" : "0"); } catch {} }
export const fold = (value) => String(value || "").toLocaleLowerCase("fr").normalize("NFD").replace(/[̀-ͯ]/g, "");
export { agentKey as itemKey, dismissInboxItem };

const RECENT_SEARCHES_KEY = "noyau:palette-recent-searches";
export function clearRecentSearches() { try { localStorage.removeItem(RECENT_SEARCHES_KEY); } catch {} }
export function readRecentSearches() { try { const v = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) || "[]"); return Array.isArray(v) ? v.filter((s) => typeof s === "string" && s.trim()).slice(0, 6) : []; } catch { return []; } }
export function saveRecentSearch(q) {
  const clean = String(q || "").trim().slice(0, 80);
  if (clean.length < 2) return readRecentSearches();
  const next = [clean, ...readRecentSearches().filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
  try { localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next)); } catch {}
  return next;
}

// What agents expect from the founder right now (questions, approvals, plans, limits), all projects combined.
export function useInbox(api, { interval = 20000, enabled = true } = {}) {
  const [items, setItems] = useState([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) { setItems([]); return undefined; }
    let alive = true;
    const load = () => { if (document.visibilityState !== "hidden") api("/api/inbox").then((value) => { if (!alive) return; forgetEnded(value.items || []); setItems(value.items || []); }).catch(() => {}); };
    load();
    const timer = setInterval(load, interval);
    const seen = () => setTick((value) => value + 1);
    window.addEventListener("noyau:inbox-refresh", load);
    window.addEventListener("noyau:inbox-seen", seen);
    return () => { alive = false; clearInterval(timer); window.removeEventListener("noyau:inbox-refresh", load); window.removeEventListener("noyau:inbox-seen", seen); };
  }, [api, interval, enabled]);
  return useMemo(() => { const dismissed = readDismissed(); return items.filter((item) => AGENT_ASKS[item.kind] && !dismissed[agentKey(item)]); }, [items, tick]);
}

// Ctrl+K: go to an agent, a project or a view, handle what is waiting, search conversations or drive Noyau with AI.
const CommandPalettePanel = lazyPart(() => import("./command-palette-panel.jsx"));

// The palette itself loads on first use (or when idle): only the shortcut listener is in the first bundle.
export function CommandPalette(props) {
  const [open, setOpen] = useState(false);
  const [aiMode, setAiMode] = useState(false);
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    const onKey = (event) => {
      // In a terminal, Ctrl+K stays the shell's "kill to end of line".
      if (event.ctrlKey && !event.metaKey && event.target?.closest?.(".xterm")) return;
      const key = event.key?.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && key === "k") {
        event.preventDefault(); event.stopPropagation();
        setAiMode(false);
        setOpen((value) => !value);
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && key === "j") {
        event.preventDefault(); event.stopPropagation();
        setAiMode(true);
        setOpen(true);
      }
    };
    const onOpen = (event) => {
      setAiMode(Boolean(event?.detail?.ai));
      setOpen(true);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("noyau:palette", onOpen);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("noyau:palette", onOpen); };
  }, []);
  useEffect(() => { if (open) setWanted(true); }, [open]);
  useEffect(() => {
    const id = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(CommandPalettePanel.preload, { timeout: 10000 }) : setTimeout(CommandPalettePanel.preload, 5000);
    return () => { if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(id); else clearTimeout(id); };
  }, []);
  if (!wanted) return null;
  return <React.Suspense fallback={null}><CommandPalettePanel {...props} open={open} setOpen={setOpen} onClose={() => setOpen(false)} aiMode={aiMode} setAiMode={setAiMode}/></React.Suspense>;
}
