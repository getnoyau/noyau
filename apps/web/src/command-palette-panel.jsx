// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { newMenuGroups } from "./new-menu.jsx";
import { AppIcon } from "./app-icon.jsx";
import { tr, LOCALE, trCount } from "./i18n.js";
import { moduleEnabled } from "./app-modules.js";
import { runProjectScript, useProjectScriptCatalog } from "./project-script-runner.js";
import { openSettingsSection, openAdminSection, SETTINGS_SECTION_LINKS, ADMIN_SECTION_LINKS } from "./shell/settings-sections.jsx";
import { usePluginNav } from "./plugins/views.jsx";
import { requestThreadFind } from "./thread-find.jsx";
import { KIND, fold, itemKey, RULES_KEY, INBOX_RULES, readRecentSearches, saveRecentSearch, markInboxSeen, dismissInboxItem, useInbox, readInboxRules, setInboxRule, isCopilotEnabled, setCopilotEnabled, isCopilotAutoDictate, setCopilotAutoDictate } from "./command-palette.jsx";

export default function CommandPalettePanel({ open, setOpen, aiMode, setAiMode, api, activeSessionId = null, sessions = [], projects = [], renderProjectIcon, onOpenAgent, onOpenProject, onView, onCreate, isAdmin = false }) {
  const [newMode, setNewMode] = useState(false);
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
  const pluginNav = usePluginNav();
  const input = useRef(null);
  const list = useRef(null);
  const inbox = useInbox(api, { interval: 8000, enabled: open });
  const [scriptsTick, setScriptsTick] = useState(0);
  useEffect(() => { if (open) setScriptsTick((value) => value + 1); }, [open]);
  const scriptCatalog = useProjectScriptCatalog(api, { refreshKey: scriptsTick });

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
    // Help mode: offered when searching ("aide", "visite", "installation"), not in the default list.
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
      // Idle: ways to act without typing anything.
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
// Time if today, otherwise the day: the row keeps its room for the agent name.
function shortWhen(at) {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
}

// Discreet choice, without opening the agent: clicking does not activate the row.
function InboxRule({ sessionId }) {
  const [rule, setRule] = useState(() => readInboxRules()[sessionId] || "all");
  return (
    <span className={`palette-rule-wrap${rule !== "all" ? " set" : ""}`}><AppIcon name="bell" size={17}/><select className={`palette-rule${rule !== "all" ? " set" : ""}`} value={rule} title={tr("command.whatAgentReportsHandle")} aria-label={tr("command.whatAgentReportsHandle")} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key !== "Escape") event.stopPropagation(); }} onChange={(event) => { setRule(event.target.value); setInboxRule(sessionId, event.target.value); }}>
      {INBOX_RULES.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
    </select></span>
  );
}
