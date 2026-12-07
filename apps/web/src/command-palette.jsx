// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./command-palette.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { exactDateTime, relativeTime } from "./git-utils.js";

export const KIND = {
  prompt: { label: "Waiting for you", icon: "alert" },
  plan: { label: "Plan to approve", icon: "list" },
  question: { label: "Question", icon: "chat" },
  limit: { label: "Limit reached", icon: "lock" },
  reply: { label: "misc.repliedHasReplied", icon: "chat" },
};
const SEEN_KEY = "noyau:inbox-seen";
const DISMISSED_KEY = "noyau:inbox-dismissed";
const INBOX_HIDDEN_KEY = "noyau:hide-inbox";
const COPILOT_KEY = "noyau:copilot-enabled";
const COPILOT_AUTODICTATE_KEY = "noyau:copilot-autodictate";
export function isCopilotEnabled() { try { return localStorage.getItem(COPILOT_KEY) !== "0"; } catch { return true; } }
export function setCopilotEnabled(on) { try { localStorage.setItem(COPILOT_KEY, on ? "1" : "0"); } catch {} }
export function isCopilotAutoDictate() { try { return localStorage.getItem(COPILOT_AUTODICTATE_KEY) === "1"; } catch { return false; } }
export function setCopilotAutoDictate(on) { try { localStorage.setItem(COPILOT_AUTODICTATE_KEY, on ? "1" : "0"); } catch {} }
export function isInboxHidden() { try { return localStorage.getItem(INBOX_HIDDEN_KEY) === "1"; } catch { return false; } }
export function setInboxHidden(hidden) { try { if (hidden) localStorage.setItem(INBOX_HIDDEN_KEY, "1"); else localStorage.removeItem(INBOX_HIDDEN_KEY); } catch {} window.dispatchEvent(new Event("noyau:inbox-seen")); }
export const fold = (value) => String(value || "").toLocaleLowerCase("fr").normalize("NFD").replace(/[̀-ͯ]/g, "");
export const itemKey = (item) => `${item.sessionId}|${item.kind}|${item.at || ""}`;
function readSeen() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}"); } catch { return {}; } }
function writeSeen(seen) { try { localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(Object.entries(seen).slice(-300)))); } catch {} }
function readDismissed() { try { return JSON.parse(localStorage.getItem(DISMISSED_KEY) || "{}"); } catch { return {}; } }
function writeDismissed(dismissed) { try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(Object.fromEntries(Object.entries(dismissed).slice(-300)))); } catch {} }

export const RULES_KEY = "noyau:inbox-rules";
const RECENT_SEARCHES_KEY = "noyau:palette-recent-searches";
export function readRecentSearches() { try { const v = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) || "[]"); return Array.isArray(v) ? v.filter((s) => typeof s === "string" && s.trim()).slice(0, 6) : []; } catch { return []; } }
export function saveRecentSearch(q) {
  const clean = String(q || "").trim().slice(0, 80);
  if (clean.length < 2) return readRecentSearches();
  const next = [clean, ...readRecentSearches().filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
  try { localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next)); } catch {}
  return next;
}
// Per-agent setting: report everything (default), only what blocks it, or never.
export const INBOX_RULES = [["all", "Report everything"], ["blocking", "Blockers only"], ["off", "Never report"]];
export function readInboxRules() { try { return JSON.parse(localStorage.getItem(RULES_KEY) || "{}"); } catch { return {}; } }
export function setInboxRule(sessionId, rule) {
  const rules = readInboxRules();
  if (!rule || rule === "all") delete rules[sessionId]; else rules[sessionId] = rule;
  try { localStorage.setItem(RULES_KEY, JSON.stringify(rules)); } catch {}
  window.dispatchEvent(new Event("noyau:inbox-seen"));
}

// Replies already opened leave the inbox; any deleted notification stays hidden.
export function unseenInbox(items, seen = readSeen(), rules = readInboxRules(), dismissed = readDismissed()) {
  return items.filter((item) => {
    const key = itemKey(item);
    if (dismissed[key]) return false;
    const rule = rules[item.sessionId];
    if (rule === "off") return false;
    if (item.kind === "reply") return rule !== "blocking" && !seen[key];
    if (item.kind === "question") return rule !== "blocking";
    return true;
  });
}

export function markInboxSeen(items) {
  const seen = readSeen();
  for (const item of items) seen[itemKey(item)] = 1;
  writeSeen(seen);
  window.dispatchEvent(new Event("noyau:inbox-seen"));
}

export function dismissInboxItem(items) {
  const list = Array.isArray(items) ? items : [items];
  const dismissed = readDismissed();
  const seen = readSeen();
  for (const item of list) {
    const key = itemKey(item);
    dismissed[key] = 1;
    seen[key] = 1;
  }
  writeDismissed(dismissed);
  writeSeen(seen);
  window.dispatchEvent(new Event("noyau:inbox-seen"));
}

export function useInbox(api, { interval = 20000, enabled = true } = {}) {
  const [items, setItems] = useState([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled || isInboxHidden()) { setItems([]); return undefined; }
    let alive = true;
    const load = () => { if (document.visibilityState !== "hidden" && !isInboxHidden()) api("/api/inbox").then((value) => { if (alive) setItems(value.items || []); }).catch(() => {}); };
    load();
    const timer = setInterval(load, interval);
    const refresh = () => load();
    const seen = () => setTick((value) => value + 1);
    window.addEventListener("noyau:inbox-refresh", refresh);
    window.addEventListener("noyau:inbox-seen", seen);
    return () => { alive = false; clearInterval(timer); window.removeEventListener("noyau:inbox-refresh", refresh); window.removeEventListener("noyau:inbox-seen", seen); };
  }, [api, interval, enabled, tick]);
  return useMemo(() => (isInboxHidden() ? [] : unseenInbox(items)), [items, tick]);
}

export function InboxButton({ api }) {
  const [hidden, setHidden] = useState(() => isInboxHidden());
  useEffect(() => {
    const sync = () => setHidden(isInboxHidden());
    window.addEventListener("noyau:inbox-seen", sync);
    return () => window.removeEventListener("noyau:inbox-seen", sync);
  }, []);
  const items = useInbox(api, { enabled: !hidden });
  if (hidden) return null;
  const urgent = items.filter((item) => item.kind !== "reply").length;
  return (
    <button type="button" className={`ghost inbox-button${urgent ? " urgent" : ""}`} title={tr("command.handleCtrlK")} onClick={() => window.dispatchEvent(new CustomEvent("noyau:palette", { detail: { inbox: true } }))}>
      <AppIcon name="inbox" size={17}/><span>{tr("common.handle")}</span><b>{items.length}</b>
    </button>
  );
}

// Ctrl+K: go to an agent, a project or a view, handle what is waiting, search conversations or drive Noyau with AI.
const CommandPalettePanel = React.lazy(() => import("./command-palette-panel.jsx"));
const loadPanel = () => import("./command-palette-panel.jsx");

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
    const id = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(() => loadPanel().catch(() => {}), { timeout: 10000 }) : setTimeout(() => loadPanel().catch(() => {}), 5000);
    return () => { if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(id); else clearTimeout(id); };
  }, []);
  if (!wanted) return null;
  return <React.Suspense fallback={null}><CommandPalettePanel {...props} open={open} setOpen={setOpen} aiMode={aiMode} setAiMode={setAiMode}/></React.Suspense>;
}


// Barre d'un agent: ce qui attend dans son projet, sans repasser par l'accueil.
export function useProjectInbox(api, projectId, currentId) {
  return useInbox(api, { interval: 15000, enabled: Boolean(projectId) }).filter((item) => item.projectId === projectId && item.sessionId !== currentId);
}

// "To handle" list: under the desktop button, sub-page of the "•••" menu on phone.
export function ProjectInboxList({ items, projectName, projectLogoUrl = null, onOpenAgent, onDone, role = "menu" }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <p className="project-inbox-head">
        {projectLogoUrl && <img className="project-inbox-logo" src={projectLogoUrl} alt="" />}
        <span>{tr("command.handle", projectName || tr("command.project"))}</span>
      </p>
      {!items.length && <small className="project-inbox-none">{tr("command.nothingWaitingProject")}</small>}
      {items.map((item) => {
        const age = item.at ? relativeTime(item.at, now, { showSeconds: true }) : "";
        return (
          <div key={itemKey(item)} className="project-inbox-row">
            <button type="button" role={role === "menu" ? "menuitem" : undefined} className={item.kind === "reply" ? "" : "urgent"} onClick={() => { markInboxSeen([item]); onDone?.(); onOpenAgent(item.sessionId); }}>
              <AppIcon name={KIND[item.kind]?.icon || "alert"} size={15}/>
              <span className="project-inbox-body">
                <strong>
                  <span className="project-inbox-name">{item.name}</span>
                  <em>{tr(KIND[item.kind]?.label || "")}</em>
                  {age && <time className="project-inbox-age" dateTime={item.at} title={exactDateTime(item.at)}>{age}</time>}
                </strong>
                {item.text && <small>{item.text}</small>}
              </span>
            </button>
            <button type="button" className="project-inbox-dismiss" aria-label={tr("command.deleteNotification")} title={tr("command.deleteNotification")} onClick={(event) => { event.stopPropagation(); dismissInboxItem(item); }}>×</button>
          </div>
        );
      })}
      {items.some((item) => item.kind === "reply") && <button type="button" className="project-inbox-clear" onClick={() => markInboxSeen(items.filter((item) => item.kind === "reply"))}>{tr("common.markAllRead")}</button>}
    </>
  );
}

export function ProjectInbox({ api, projectId, currentId, projectName, projectLogoUrl = null, onOpenAgent }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => isInboxHidden());
  useEffect(() => {
    const sync = () => setHidden(isInboxHidden());
    window.addEventListener("noyau:inbox-seen", sync);
    return () => window.removeEventListener("noyau:inbox-seen", sync);
  }, []);
  const box = useRef(null);
  const items = useProjectInbox(api, hidden ? null : projectId, currentId);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => { if (!box.current?.contains(event.target)) setOpen(false); };
    const esc = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!projectId || hidden) return null;
  const urgent = items.filter((item) => item.kind !== "reply").length;
  return (
    <span className="project-inbox" ref={box}>
      <button type="button" className={`ghost project-inbox-toggle${urgent ? " urgent" : ""}${items.length ? "" : " empty"}`} aria-expanded={open} aria-label={tr("command.handle2", projectName || tr("command.project"), items.length)} title={tr("command.handle", projectName || tr("command.project"))} onClick={() => setOpen((value) => !value)}>
        <AppIcon name="inbox" size={17}/><span>{tr("common.handle")}</span><b>{items.length}</b>
      </button>
      {open && <div className="project-inbox-menu" role="menu"><ProjectInboxList items={items} projectName={projectName} projectLogoUrl={projectLogoUrl} onOpenAgent={onOpenAgent} onDone={() => setOpen(false)} /></div>}
    </span>
  );
}
