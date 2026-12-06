// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./command-palette.css";
import { newMenuGroups } from "./new-menu.jsx";
import { AppIcon } from "./app-icon.jsx";
import { tr, LOCALE, trCount } from "./i18n.js";
import { exactDateTime, relativeTime } from "./git-utils.js";
import { moduleEnabled } from "./app-modules.js";
import { runProjectScript, useProjectScriptCatalog } from "./project-script-runner.js";
import { openSettingsSection, openAdminSection, SETTINGS_SECTION_LINKS, ADMIN_SECTION_LINKS } from "./shell/settings-sections.jsx";
import { usePluginNav } from "./plugins/views.jsx";
import { requestThreadFind } from "./thread-find.jsx";

const KIND = {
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
const fold = (value) => String(value || "").toLocaleLowerCase("fr").normalize("NFD").replace(/[̀-ͯ]/g, "");
const itemKey = (item) => `${item.sessionId}|${item.kind}|${item.at || ""}`;
function readSeen() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}"); } catch { return {}; } }
function writeSeen(seen) { try { localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(Object.entries(seen).slice(-300)))); } catch {} }
function readDismissed() { try { return JSON.parse(localStorage.getItem(DISMISSED_KEY) || "{}"); } catch { return {}; } }
function writeDismissed(dismissed) { try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(Object.fromEntries(Object.entries(dismissed).slice(-300)))); } catch {} }

const RULES_KEY = "noyau:inbox-rules";
const RECENT_SEARCHES_KEY = "noyau:palette-recent-searches";
function readRecentSearches() { try { const v = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) || "[]"); return Array.isArray(v) ? v.filter((s) => typeof s === "string" && s.trim()).slice(0, 6) : []; } catch { return []; } }
function saveRecentSearch(q) {
  const clean = String(q || "").trim().slice(0, 80);
  if (clean.length < 2) return readRecentSearches();
  const next = [clean, ...readRecentSearches().filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
  try { localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next)); } catch {}
  return next;
}
// Réglage par agent: tout signaler (défaut), seulement ce qui le bloque, ou jamais.
export const INBOX_RULES = [["all", "Report everything"], ["blocking", "Blockers only"], ["off", "Never report"]];
export function readInboxRules() { try { return JSON.parse(localStorage.getItem(RULES_KEY) || "{}"); } catch { return {}; } }
export function setInboxRule(sessionId, rule) {
  const rules = readInboxRules();
  if (!rule || rule === "all") delete rules[sessionId]; else rules[sessionId] = rule;
  try { localStorage.setItem(RULES_KEY, JSON.stringify(rules)); } catch {}
  window.dispatchEvent(new Event("noyau:inbox-seen"));
}

// Les réponses déjà ouvertes sortent de la boîte; toute notification supprimée reste masquée.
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

// Ctrl+K: aller à un agent, un projet ou une vue, traiter ce qui attend, chercher dans les conversations ou piloter Noyau par IA.
export function CommandPalette({ api, activeSessionId = null, sessions = [], projects = [], renderProjectIcon, onOpenAgent, onOpenProject, onView, onCreate, isAdmin = false }) {
  const [newMode, setNewMode] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recentSearches, setRecentSearches] = useState(() => readRecentSearches());
  const [cursor, setCursor] = useState(0);
  const [hits, setHits] = useState({ query: "", items: [], loading: false });
  const [copilotOn, setCopilotOn] = useState(() => isCopilotEnabled());
  const [autoDictate, setAutoDictate] = useState(() => isCopilotAutoDictate());
  const [copilotPlan, setCopilotPlan] = useState(null);
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilotNotice, setCopilotNotice] = useState("");
  const [dictating, setDictating] = useState(false);
  const [aiMode, setAiMode] = useState(false);
  const pluginNav = usePluginNav();
  const input = useRef(null);
  const list = useRef(null);
  const inbox = useInbox(api, { interval: 8000, enabled: open });
  const [scriptsTick, setScriptsTick] = useState(0);
  useEffect(() => { if (open) setScriptsTick((value) => value + 1); }, [open]);
  const scriptCatalog = useProjectScriptCatalog(api, { refreshKey: scriptsTick });

  useEffect(() => {
    const onKey = (event) => {
      // Dans un terminal, Ctrl+K reste « effacer la fin de ligne » du shell.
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
  useEffect(() => {
    if (open) {
      setQuery(""); setCursor(0); setCopilotPlan(null); setCopilotNotice(""); setNewMode(false); setRecentSearches(readRecentSearches());
      setTimeout(() => input.current?.focus(), 0);
      if (copilotOn && autoDictate) setTimeout(() => toggleVoicePalette(), 80);
    }
  }, [open]);

  async function askCopilot(promptText = query) {
    const trimmed = String(promptText || "").trim();
    if (!trimmed || !copilotOn) return;
    setCopilotBusy(true);
    setCopilotNotice("");
    try {
      const plan = await api("/api/copilot/plan", { method: "POST", body: JSON.stringify({ prompt: trimmed, activeSessionId }) });
      setCopilotPlan(plan);
    } catch (err) {
      setCopilotNotice(err.message);
    } finally {
      setCopilotBusy(false);
    }
  }

  async function runCopilotPlan() {
    if (!copilotPlan?.actions?.length) return;
    setCopilotBusy(true);
    try {
      const result = await api("/api/copilot/execute", { method: "POST", body: JSON.stringify({ actions: copilotPlan.actions }) });
      for (const item of result?.results || []) {
        if (item.type === "navigate" && item.view) onView(item.view);
        if (item.type === "emit_event" && item.event) window.dispatchEvent(new CustomEvent(item.event));
      }
      window.dispatchEvent(new CustomEvent("noyau:refresh"));
      setOpen(false);
    } catch (err) {
      setCopilotNotice(err.message);
    } finally {
      setCopilotBusy(false);
    }
  }

  function toggleVoicePalette() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setCopilotNotice(tr("command.browserDictationUnavailableDevice")); return; }
    if (dictating) { setDictating(false); return; }
    const rec = new SR();
    rec.lang = LOCALE === "en" ? "en-US" : "fr-FR";
    rec.interimResults = false;
    setDictating(true);
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || "";
      setDictating(false);
      if (transcript) {
        setQuery(transcript);
        if (copilotOn) void askCopilot(transcript);
      }
    };
    rec.onerror = () => setDictating(false);
    rec.onend = () => setDictating(false);
    rec.start();
  }

  const text = query.trim();
  useEffect(() => {
    if (!open || text.length < 3) { setHits({ query: text, items: [], loading: false }); return undefined; }
    setHits((value) => ({ ...value, loading: true }));
    const timer = setTimeout(() => {
      api(`/api/search/conversations?q=${encodeURIComponent(text)}`).then((value) => setHits({ query: text, items: value.hits || [], loading: false })).catch(() => setHits({ query: text, items: [], loading: false }));
    }, 300);
    return () => clearTimeout(timer);
  }, [api, open, text]);

  const names = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const projectOf = (id) => projects.find((project) => project.id === id) || null;
  const projectName = (id) => projectOf(id)?.name || "";
  const rows = useMemo(() => {
    const words = fold(text).split(/\s+/).filter(Boolean);
    const match = (value) => words.every((word) => fold(value).includes(word));
    const out = [];
    const close = () => setOpen(false);
    const newRows = newMenuGroups().flatMap((group) => group.items.map((item) => ({ section: newMode ? group.label : tr("common.new"), key: `new-${item.id}`, icon: item.icon, title: item.label, detail: item.hint, run: () => { close(); onCreate(item.id); } })));
    if (newMode) return newRows.filter((row) => !words.length || match(`${row.title} ${row.detail}`));
    const inboxRows = inbox.filter((item) => !words.length || match(`${item.name} ${item.text} ${projectName(item.projectId)}`));
    for (const item of inboxRows.slice(0, words.length ? 5 : 30)) out.push({ section: tr("common.handle"), key: `inbox-${itemKey(item)}`, icon: KIND[item.kind].icon, title: item.name, sessionId: item.sessionId, inboxItem: item, project: projectOf(item.projectId), badge: tr(KIND[item.kind].label), kind: item.kind, detail: item.text, at: item.at, run: () => { markInboxSeen([item]); onOpenAgent(item.sessionId); close(); } });
    if (!words.length && inboxRows.some((item) => item.kind === "reply")) out.push({ section: tr("common.handle"), key: "inbox-clear", icon: "eye", title: tr("common.markAllRead"), detail: tr("command.removesRepliesAlreadySeenAnything"), run: () => markInboxSeen(inboxRows.filter((item) => item.kind === "reply")) });
    const agentRow = (session, section) => ({ section, key: `${section}-${session.id}`, icon: "robot", project: projectOf(session.projectId), title: session.name, detail: [session.project?.name, tr(session.agentStatus?.label || "")].filter(Boolean).join(" · "), run: () => { onOpenAgent(session.id); close(); } });
    const toggleFullscreen = () => { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch?.(() => {}); };
    const actions = [
      [tr("command.new"), "plus", () => { setNewMode(true); setQuery(""); setCursor(0); }, { keep: true, detail: tr("command.agentTeamPlaybookAutomationSkill") }],
      [tr("command.launchTeam"), "people", () => window.dispatchEvent(new CustomEvent("noyau:team-launch"))],
      [tr("common.durableWorkflows"), "code", () => window.dispatchEvent(new CustomEvent("noyau:open-workflows"))],
      ...(document.fullscreenEnabled ? [[document.fullscreenElement ? tr("common.exitFullscreen") : tr("common.fullScreen"), "external", toggleFullscreen]] : []),
    ];
    // Mode aide : proposé à la recherche (« aide », « visite », « installation »), pas dans la liste par défaut.
    const guideActions = [
      [tr("common.guidedTour"), "play", () => window.dispatchEvent(new CustomEvent("noyau:tour", { detail: { id: "welcome" } }))],
      [tr("common.helpCentre"), "help", () => window.dispatchEvent(new Event("noyau:help"))],
      [tr("common.setupAssistant"), "settings", () => window.dispatchEvent(new CustomEvent("noyau:open-setup", { detail: { step: null } }))],
    ];
    const views = [
      [tr("common.home"), "home", "dashboard"],
      moduleEnabled("projects") && [tr("common.projects"), "folder", "projects"],
      moduleEnabled("todos") && [tr("common.tasks"), "task", "todos"],
      moduleEnabled("notes") && [tr("common.notes"), "note", "notes"],
      [tr("common.skills"), "code", "skills"],
      [tr("common.settings"), "settings", "settings"],
      isAdmin && [tr("common.administration"), "settings", "admin"],
      ...pluginNav.map((item) => [item.title, "grid", item.id]),
    ].filter(Boolean);
    const actionRow = ([title, icon, run, extra = {}]) => ({ section: tr("common.actions"), key: `action-${title}`, icon, title, detail: extra.detail, run: () => { run(); if (!extra.keep) close(); } });
    const viewRow = ([title, icon, view]) => ({ section: tr("command.go"), key: `view-${view}`, icon, title, run: () => { onView(view); close(); } });
    if (words.length) {
      for (const session of sessions.filter((item) => match(`${item.name} ${item.project?.name || ""} ${item.assistant}`)).slice(0, 8)) out.push(agentRow(session, tr("common.agents")));
      for (const project of projects.filter((item) => match(item.name)).slice(0, 5)) out.push({ section: tr("common.projects"), key: `project-${project.id}`, icon: "folder", title: project.name, run: () => { onOpenProject(project.id); close(); } });
      out.push(...newRows.filter((row) => match(`${row.title} ${tr("common.new")} ${row.detail}`)).slice(0, 4), ...actions.filter(([title]) => match(title)).map(actionRow), ...guideActions.filter(([title]) => match(`${title} ${tr("common.help")} help guide tour`)).map(actionRow), ...views.filter(([title]) => match(title)).map(viewRow));
      for (const [id, label] of SETTINGS_SECTION_LINKS.filter(([, label]) => match(`${tr(label)} ${tr("common.settings")}`)).slice(0, 6)) {
        out.push({ section: tr("common.settings"), key: `settings-${id}`, icon: "settings", title: tr(label), run: () => { openSettingsSection(id); onView("settings"); close(); } });
      }
      if (isAdmin) for (const [id, label] of ADMIN_SECTION_LINKS.filter(([, label]) => match(`${tr(label)} ${tr("common.administration")} admin`)).slice(0, 6)) {
        out.push({ section: tr("common.administration"), key: `admin-${id}`, icon: "settings", title: tr(label), run: () => { openAdminSection(id); onView("admin"); close(); } });
      }
      for (const entry of scriptCatalog) {
        for (const script of entry.scripts.filter((item) => match(`${item.name} ${item.id} script ${entry.projectName}`)).slice(0, 6)) {
          out.push({ section: tr("common.scripts"), key: `script-${entry.projectId}-${script.id}`, icon: "code", title: script.name, project: projectOf(entry.projectId), detail: [entry.projectName, script.shortcut].filter(Boolean).join(" · "), run: () => { runProjectScript(api, entry.projectId, script.id, { openPreview: script.autoOpenPreview }).catch(() => {}); close(); } });
        }
      }
      for (const hit of hits.query === text ? hits.items : []) out.push({ section: tr("command.conversations"), key: `hit-${hit.sessionId}-${hit.at}-${hit.snippet.slice(0, 20)}`, icon: hit.direction === "in" ? "edit" : "chat", title: `${hit.name}${hit.direction === "in" ? ` · ${tr("common.youInformal")}` : ""}`, detail: hit.snippet, at: hit.at, run: () => { requestThreadFind({ sessionId: hit.sessionId, query: text, snippet: hit.snippet }); onOpenAgent(hit.sessionId); close(); } });
    } else {
      // Au repos : de quoi agir sans rien taper.
      const blocking = new Set(inboxRows.map((item) => item.sessionId));
      const recent = [...sessions].filter((item) => !blocking.has(item.id)).sort((a, b) => (Date.parse(b.activityAt || "") || 0) - (Date.parse(a.activityAt || "") || 0)).slice(0, 5);
      out.push(...actions.map(actionRow), ...recent.map((session) => agentRow(session, tr("common.recent"))), ...views.map(viewRow));
    }
    return out;
  }, [text, inbox, sessions, projects, hits, scriptCatalog, api, onOpenAgent, onOpenProject, onView, onCreate, isAdmin, pluginNav, newMode]);

  useEffect(() => { setCursor(0); }, [text]);
  useEffect(() => { list.current?.querySelector(".palette-row.active")?.scrollIntoView({ block: "nearest" }); }, [cursor]);
  if (!open) return null;
  const filtered = Object.keys(readInboxRules()).length;
  const onKeyDown = (event) => {
    if (event.key === "Escape") { event.preventDefault(); if (newMode) { setNewMode(false); setQuery(""); } else setOpen(false); }
    else if (event.key === "Backspace" && newMode && !query) { event.preventDefault(); setNewMode(false); }
    else if (event.key === "ArrowDown") { event.preventDefault(); setCursor((value) => Math.min(rows.length - 1, value + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setCursor((value) => Math.max(0, value - 1)); }
    else if (event.key === "Enter" && !event.nativeEvent?.isComposing) { event.preventDefault(); if (text.length >= 2) setRecentSearches(saveRecentSearch(text)); rows[cursor]?.run(); }
  };
  let section = null;
  return (
    <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="palette" role="dialog" aria-modal="true" aria-label={tr("command.commandPalette")} onKeyDown={(event) => { if (event.key === "Escape" && event.target !== input.current) { event.preventDefault(); setOpen(false); } }}>
        <div className="palette-input"><AppIcon name={aiMode || (copilotOn && query.trim().includes(" ")) ? "robot" : "search"} size={18}/><input ref={input} value={query} onChange={(event) => { setQuery(event.target.value); setCopilotPlan(null); }} onKeyDown={onKeyDown} placeholder={newMode ? tr("command.whatDoWantCreate") : copilotOn ? (TOUCH ? tr("command.askNoyauAiSearch") : tr("command.askNoyauAiCtrlJ")) : tr("command.agentProjectActionTextConversation")} aria-label={tr("common.search")}/>{copilotOn && <button type="button" className={`palette-mic${dictating ? " active" : ""}`} title={tr("command.dictateNoyauAiCommand")} aria-label={tr("command.dictateCommand")} onClick={toggleVoicePalette}><AppIcon name="microphone" size={16}/></button>}{copilotOn && query.trim().includes(" ") && <button type="button" className="palette-ai-ask" disabled={copilotBusy} onClick={() => void askCopilot()}>{copilotBusy ? "…" : tr("common.ai")}</button>}<kbd>Esc</kbd><button type="button" className="palette-cancel" onClick={() => setOpen(false)}>{tr("common.cancel")}</button></div>
        {!newMode && !text && recentSearches.length > 0 && (
          <div className="palette-recent" aria-label={tr("command.recentSearches")}>
            {recentSearches.map((item) => (
              <button key={item} type="button" className="palette-recent-chip" onClick={() => { setQuery(item); input.current?.focus(); }}>{item}</button>
            ))}
            <button type="button" className="palette-recent-clear" onClick={() => { try { localStorage.removeItem(RECENT_SEARCHES_KEY); } catch {} setRecentSearches([]); }}>{tr("common.clear")}</button>
          </div>
        )}
        {copilotPlan && (
          <div className="palette-copilot-card" role="region" aria-label={tr("command.noyauAiPlan")}>
            <div className="palette-copilot-head">
              <strong><AppIcon name="robot" size={15}/> {tr("command.noyauAssistant")}</strong>
              {copilotPlan.actions?.length > 0 && (
                <button type="button" className="primary" disabled={copilotBusy} onClick={runCopilotPlan}>
                  {copilotBusy ? "…" : copilotPlan.requiresConfirm ? tr("command.confirmRun") : tr("command.run")}
                </button>
              )}
            </div>
            <p>{copilotPlan.summary}</p>
          </div>
        )}
        {copilotNotice && <p className="palette-empty" style={{ color: "var(--ny-state-danger, #e5736b)" }}>{copilotNotice}</p>}
        <div className="palette-list" ref={list} role="listbox">
          {rows.length === 0 && <p className="palette-empty">{text ? (hits.loading ? tr("command.searchingConversations") : tr("command.nothingFound")) : tr("command.nothingHandleTypeFindAgent")}</p>}
          {rows.map((row, index) => {
            const head = row.section !== section ? (section = row.section) : null;
            return (
              <React.Fragment key={row.key}>
                {head && <h3>{head}</h3>}
                <button type="button" role="option" aria-selected={index === cursor} className={`palette-row${index === cursor ? " active" : ""}${row.kind ? ` kind-${row.kind}` : ""}`} onMouseMove={() => setCursor(index)} onClick={() => { if (text.length >= 2) setRecentSearches(saveRecentSearch(text)); row.run(); }}>
                  {row.project && renderProjectIcon ? <span className="palette-project">{renderProjectIcon(row.project)}</span> : <AppIcon name={row.icon} size={16}/>}
                  <span><strong><span className="palette-title">{row.title}</span>{row.badge && <em>{row.badge}</em>}</strong>{(row.detail || row.badge) && <small>{row.badge && <em className="palette-badge-line">{row.badge}</em>}{row.detail}</small>}</span>
                  <span className="palette-row-end">
                    {row.sessionId && <InboxRule sessionId={row.sessionId}/>}
                    {row.at && <time dateTime={new Date(row.at).toISOString()} title={new Date(row.at).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}>{shortWhen(row.at)}</time>}
                    {row.inboxItem && <span role="button" tabIndex={0} className="palette-dismiss" aria-label={tr("command.deleteNotification")} title={tr("command.deleteNotification")} onClick={(event) => { event.stopPropagation(); dismissInboxItem(row.inboxItem); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); dismissInboxItem(row.inboxItem); } }}>×</span>}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
          {text.length >= 3 && hits.loading && rows.length > 0 && <p className="palette-empty">{tr("command.searchingConversations")}</p>}
        </div>
        <footer className="palette-foot"><span>↑↓ {tr("command.select")} · ↵ {tr("command.open")} · Ctrl+J {tr("common.ai")}</span><span style={{ display: "inline-flex", gap: 10, flexWrap: "wrap" }}><button type="button" className="palette-rules-reset" onClick={() => { const next = !copilotOn; setCopilotOn(next); setCopilotEnabled(next); setCopilotPlan(null); }}>{copilotOn ? tr("command.aiCopilot") : tr("command.aiCopilotOff")}</button>{copilotOn && <button type="button" className="palette-rules-reset" onClick={() => { const next = !autoDictate; setAutoDictate(next); setCopilotAutoDictate(next); }}>{autoDictate ? tr("command.autoDictation") : tr("command.autoDictationOff")}</button>}</span>{filtered > 0 ? <button type="button" className="palette-rules-reset" onClick={() => { try { localStorage.removeItem(RULES_KEY); } catch {} window.dispatchEvent(new Event("noyau:inbox-seen")); }}>{trCount(filtered, "command.filteredAgentShowAll", "command.filteredAgentsShowAll")}</button> : <span>{names.size} {tr("common.agents2")}</span>}</footer>
      </section>
    </div>
  );
}

const TOUCH = typeof window !== "undefined" && Boolean(window.matchMedia?.("(hover: none)").matches);
// Heure si c'est aujourd'hui, sinon le jour : la ligne garde sa place pour le nom de l'agent.
function shortWhen(at) {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
}

// Choix discret, sans ouvrir l'agent: cliquer n'active pas la ligne.
function InboxRule({ sessionId }) {
  const [rule, setRule] = useState(() => readInboxRules()[sessionId] || "all");
  return (
    <span className={`palette-rule-wrap${rule !== "all" ? " set" : ""}`}><AppIcon name="bell" size={17}/><select className={`palette-rule${rule !== "all" ? " set" : ""}`} value={rule} title={tr("command.whatAgentReportsHandle")} aria-label={tr("command.whatAgentReportsHandle")} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key !== "Escape") event.stopPropagation(); }} onChange={(event) => { setRule(event.target.value); setInboxRule(sessionId, event.target.value); }}>
      {INBOX_RULES.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
    </select></span>
  );
}

// Barre d'un agent: ce qui attend dans son projet, sans repasser par l'accueil.
export function useProjectInbox(api, projectId, currentId) {
  return useInbox(api, { interval: 15000, enabled: Boolean(projectId) }).filter((item) => item.projectId === projectId && item.sessionId !== currentId);
}

// Liste « À traiter » : sous le bouton du bureau, sous-page du menu « ••• » au téléphone.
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
