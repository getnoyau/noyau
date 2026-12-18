// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Markdown } from "./lazy-markdown.jsx";
import "./project-chat.css";
import { AppIcon } from "./app-icon.jsx";
import { EngineMark, EngineTile } from "./engine-mark.jsx";
import { tr, LOCALE, trKey } from "./i18n.js";
import { Modal, useDirty } from "./ui/modal.jsx";

const BACKENDS = [["auto", "Auto"], ["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"], ["local", "Local"]];
const backendLabel = (value) => String(value || "").split(":")[0];

// Free discussion about the project, without launching an agent: llm-proxy picks the engine that has quota.
export function ProjectChat({ project, api }) {
  const [messages, setMessages] = useState([]);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState("");
  const [backend, setBackend] = useState(() => { try { return localStorage.getItem("noyau:project-chat-backend") || "auto"; } catch { return "auto"; } });
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const list = useRef(null);
  const box = useRef(null);
  const input = useRef(null);
  const url = `/api/projects/${encodeURIComponent(project.id)}/chat`;

  const load = useCallback(async () => {
    const result = await api(url);
    setMessages(result.messages || []); setPending(Boolean(result.pending)); setLoaded(true);
  }, [api, url]);

  useEffect(() => { void load().catch((failure) => { setError(failure.message); setLoaded(true); }); }, [load]);
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(() => { void load().catch(() => {}); }, 2500);
    return () => clearInterval(timer);
  }, [pending, load]);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [messages.length, pending]);
  // One line at rest, grows with the text up to the CSS max-height, like the agent composer.
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  }, [draft]);
  // Height = space actually visible under the header, minus the fixed bottom tab bar and the keyboard.
  useLayoutEffect(() => {
    const fit = () => {
      const element = box.current;
      if (!element) return;
      const viewport = window.visualViewport?.height || window.innerHeight;
      const nav = document.querySelector(".workspace-dock");
      const navRect = nav && getComputedStyle(nav).position === "fixed" ? nav.getBoundingClientRect() : null;
      const bottom = navRect && navRect.top > viewport / 2 ? Math.min(viewport, navRect.top) : viewport;
      const top = element.getBoundingClientRect().top + window.scrollY - (window.visualViewport?.offsetTop || 0);
      element.style.height = `${Math.max(320, Math.round(bottom - Math.min(top, viewport * 0.6) - 12))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    return () => { window.removeEventListener("resize", fit); window.visualViewport?.removeEventListener("resize", fit); };
  }, []);

  const send = async (event) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || pending) return;
    setError(""); setDraft("");
    setMessages((current) => [...current, { id: `local-${Date.now()}`, role: "user", text, at: new Date().toISOString() }]);
    setPending(true);
    try { const result = await api(url, { method: "POST", body: JSON.stringify({ text, backend }) }); setMessages(result.messages || []); setPending(Boolean(result.pending)); }
    catch (failure) { setError(failure.message); setDraft(text); setPending(false); void load().catch(() => {}); }
  };
  const clear = async () => {
    setError("");
    try { await api(url, { method: "DELETE" }); setMessages([]); } catch (failure) { setError(failure.message); }
  };
  const chooseBackend = (value) => { setBackend(value); try { localStorage.setItem("noyau:project-chat-backend", value); } catch { /* local preference only */ } };

  // Read only: the server refuses sending (403), so composing is not offered.
  const readOnly = project.access === "read";
  return <section className="project-chat" ref={box}>
    <header className="project-chat-head">
      <span><strong>{tr("projects.chat")}</strong><small>{tr("projects.answersThroughLlmProxyNo")}</small></span>
      {!readOnly && <select value={backend} onChange={(event) => chooseBackend(event.target.value)} aria-label={tr("common.engine")}>{BACKENDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>}
      {messages.length > 0 && !readOnly && <button type="button" className="ghost" disabled={pending} onClick={clear}>{tr("common.clear")}</button>}
    </header>
    <div className="project-chat-list" ref={list}>
      {loaded && !messages.length && !pending && !readOnly && <p className="project-empty">{tr("projects.askAnythingAboutIdeasStrategy", project.name)}</p>}
      {messages.map((message) => <article key={message.id} className={`project-chat-message ${message.role}${message.error ? " error" : ""}`}>
        <div className="project-chat-bubble">{message.role === "assistant" ? <Markdown skipHtml>{message.text}</Markdown> : message.text}</div>
        <small>{new Date(message.at).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}{message.backend ? ` · ${backendLabel(message.backend)}` : ""}</small>
      </article>)}
      {pending && <article className="project-chat-message assistant pending"><div className="project-chat-bubble">{tr("projects.answering")}</div></article>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {readOnly ? <p className="project-chat-readonly">{tr("projects.sharedReadOnlyOnlyPeople")}</p> : <>
    <form className="project-chat-compose" onSubmit={send}>
      <textarea ref={input} value={draft} rows={1} aria-label={tr("common.message")} placeholder={tr("common.message")} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }}/>
      <button type="submit" className="primary" disabled={!draft.trim() || pending}>{tr("common.send")}</button>
    </form>
    </>}
  </section>;
}

const ENGINES = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];
const ROLES = [
  [trKey("demo.front"), trKey("demo.uiIntegrationPagesComponentsResponsive")],
  [trKey("projects.roleBack"), trKey("misc.apiDataServer")],
  [trKey("demo.tests"), trKey("demo.writesRunsTestsHuntsRegressions")],
  [trKey("demo.review"), trKey("demo.reviewsTeammatesWorkReportsBugs")],
  [trKey("api.design"), trKey("misc.uxMockupsVisualConsistency")],
  [trKey("api.perf"), trKey("misc.performancePageWeight")],
  [trKey("api.seo"), trKey("misc.seoContent")],
  [trKey("api.docs"), trKey("misc.docsReleaseNotes")],
];
const CAPS = [["", trKey("projects.managerNone")], ["5", "5 %"], ["10", "10 %"], ["20", "20 %"]];
let memberSeq = 0;
const engineLabel = (id) => ENGINES.find(([value]) => value === id)?.[1] || id;
const newMember = (name = "", task = "", assistant = null) => ({ key: ++memberSeq, name, task, assistant });

// Unique free-form name: "Front", then "Front 2"...
function uniqueName(base, members) {
  const taken = new Set(members.map((member) => member.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let index = 2; ; index += 1) if (!taken.has(`${base} ${index}`.toLowerCase())) return `${base} ${index}`;
}

// Launches 2 to 8 agents at once on a shared topic: roles to drag or click, engine adjustable per agent.
export function TeamLaunchDialog({ project: initialProject, projects = [], api, onClose, onCreated, renderProjectIcon, engineStatus = null }) {
  const [projectId, setProjectId] = useState(initialProject?.id || projects[0]?.id || "");
  // Opened before the project list loaded: fall back to its first project once it arrives.
  const project = projects.find((item) => item.id === projectId) || initialProject || projects[0] || {};
  const [topic, setTopic] = useState("");
  const [members, setMembers] = useState([]);
  const [assistant, setAssistant] = useState("claude");
  // Pre-selected engine: Noyau may move it to one with quota. A tile the user clicked is kept (strict).
  const [engineChosen, setEngineChosen] = useState(false);
  const [fallbacks, setFallbacks] = useState(null);
  const fallbackRef = useRef(null);
  useEffect(() => { if (fallbacks) fallbackRef.current?.scrollIntoView({ block: "nearest" }); }, [fallbacks]);
  const [worktree, setWorktree] = useState(Boolean(project.rootPath));
  useEffect(() => { setWorktree(Boolean(project.rootPath)); }, [project.rootPath]);
  const [planFirst, setPlanFirst] = useState(false);
  const [cap, setCap] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(null);
  const drag = useRef(null);
  const update = (key, field, value) => setMembers((current) => current.map((member) => member.key === key ? { ...member, [field]: value } : member));
  const addRole = (role, at = null) => setMembers((current) => {
    if (current.length >= 8) return current;
    const [label, task] = role || [trKey("common.agent"), ""];
    const member = newMember(uniqueName(tr(label), current), role ? tr(task) : "");
    const next = [...current];
    next.splice(at ?? next.length, 0, member);
    return next;
  });
  const move = (key, at) => setMembers((current) => {
    const from = current.findIndex((member) => member.key === key);
    if (from < 0) return current;
    const next = [...current];
    const [item] = next.splice(from, 1);
    next.splice(at > from ? at - 1 : at, 0, item);
    return next;
  });
  const onDrop = (event, at) => {
    event.preventDefault(); event.stopPropagation();
    const payload = drag.current; drag.current = null; setDragOver(null);
    if (!payload) return;
    if (payload.type === "role") addRole(payload.role, at);
    else move(payload.key, at);
  };
  const ready = members.filter((member) => member.name.trim());
  const names = ready.map((member) => member.name.trim().toLowerCase());
  const duplicate = names.length !== new Set(names).size;
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const result = await api("/api/agent-tools/team", { method: "POST", body: JSON.stringify({ topic, members: ready.map(({ name, task, assistant: engine }) => ({ name: name.trim(), task, assistant: engine || assistant, engineStrict: Boolean(engine) || engineChosen })), assistant, projectId: project.id, worktree, planFirst, capPercent: cap.trim() ? Number(cap.replace(",", ".")) : null }) });
      onCreated?.(result.agents || []);
      window.dispatchEvent(new Event("noyau:teams-changed"));
      const moved = (result.agents || []).filter((agent) => agent.engineFallback);
      // Keep the window open so the user sees which agents started on another engine.
      if (moved.length) setFallbacks(moved); else onClose();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const dirty = useDirty({ topic: topic.trim(), members: members.map((member) => [member.name, member.task, member.assistant]) });
  const missing = !project.id ? tr("projects.pickProject") : !topic.trim() ? tr("projects.describeTopic") : ready.length < 2 ? tr("projects.addLeast2Agents") : duplicate ? tr("projects.twoAgentsShareName") : "";
  const slot = (at) => <div className={`team-slot${dragOver === at ? " over" : ""}`} onDragOver={(event) => { if (drag.current) { event.preventDefault(); setDragOver(at); } }} onDragLeave={() => setDragOver((value) => value === at ? null : value)} onDrop={(event) => onDrop(event, at)} />;
  return <Modal onClose={onClose} size="md" phone="full" as="form" onSubmit={submit} className="team-launch ny-create-modal" title={tr("projects.newTeam")} dismissible={!busy} dirty={dirty && !fallbacks}
    footStart={missing && missing !== tr("projects.describeTopic") && <small className="team-missing">{missing}</small>}
    actions={fallbacks ? [{ key: "done", variant: "primary", label: tr("common.done"), dismiss: true }] : [
      { key: "cancel", label: tr("common.cancel"), dismiss: true, disabled: busy },
      { key: "go", type: "submit", variant: "primary", disabled: busy || Boolean(missing), busy, label: busy ? tr("common.starting") : ready.length >= 2 ? tr("projects.launchAgents", ready.length) : tr("projects.launchTeam") },
    ]}>
    {fallbacks && <div className="team-fallback" role="status" ref={fallbackRef}>
      <strong>{tr("projects.teamStartedOtherEngine")}</strong>
      <ul>{fallbacks.map((agent) => <li key={agent.id || agent.name}>{tr("projects.engineFallbackLine", agent.name, engineLabel(agent.engineFallback.to), engineLabel(agent.engineFallback.from))}</li>)}</ul>
    </div>}
    {projects.length > 1 && <div className="team-step">
      <span className="team-step-label">{tr("common.project")}</span>
      <div className="team-projects" role="radiogroup" aria-label={tr("common.project")}>
        {projects.map((item) => <button type="button" role="radio" aria-checked={item.id === project.id} key={item.id} className={`team-project${item.id === project.id ? " on" : ""}`} onClick={() => setProjectId(item.id)}>{renderProjectIcon?.(item)}<span>{item.name}</span></button>)}
      </div>
    </div>}
    <div className="team-step">
      <label className="team-step-label" htmlFor="team-topic">{tr("projects.sharedTopic")}</label>
      <textarea id="team-topic" rows={2} value={topic} onChange={(event) => setTopic(event.target.value)} placeholder={tr("projects.eGHomepageRedesign")} aria-describedby={!topic.trim() ? "team-topic-hint" : undefined} autoFocus/>
      {!topic.trim() && <small id="team-topic-hint" className="team-field-hint">{tr("projects.describeTopic")}</small>}
    </div>
    <div className="team-step">
      <span className="team-step-label" id="team-default-engine">{tr("projects.defaultEngine")} <small>{tr("projects.canChangedPerAgent")}</small></span>
      <div className="ny-engine-tiles team-engine-tiles" role="radiogroup" aria-labelledby="team-default-engine">
        {ENGINES.map(([value, label]) => { const state = engineStatus?.(value) || {}; return <EngineTile key={value} id={value} label={label} role="radio" selected={assistant === value} status={state.status} tone={state.tone} disabled={state.tone === "off"} onClick={() => { setAssistant(value); setEngineChosen(true); }} />; })}
      </div>
    </div>
    <div className="team-step">
      <span className="team-step-label">{tr("projects.roles")} <small>{tr("projects.clickDragIntoTeam")}</small></span>
      <div className="team-roles">
        {ROLES.map((role) => <button type="button" key={role[0]} draggable className="team-role" title={tr(role[1])} disabled={members.length >= 8} onDragStart={(event) => { drag.current = { type: "role", role }; event.dataTransfer.effectAllowed = "copy"; event.dataTransfer.setData("text/plain", role[0]); }} onDragEnd={() => { drag.current = null; setDragOver(null); }} onClick={() => addRole(role)}>+ {tr(role[0])}</button>)}
        <button type="button" className="team-role free" disabled={members.length >= 8} onClick={() => addRole(null)}>+ {tr("projects.freeAgent")}</button>
      </div>
    </div>
    <div className="team-step">
      <span className="team-step-label">{tr("common.team")} <small>{members.length}/8</small></span>
      <div className={`team-board${members.length ? "" : " empty"}${dragOver !== null && !members.length ? " over" : ""}`} onDragOver={(event) => { if (drag.current) { event.preventDefault(); if (!members.length) setDragOver(0); } }} onDrop={(event) => onDrop(event, members.length)}>
        {!members.length && <p>{tr("projects.dragRolesHereClickThem")}</p>}
        {members.map((member, index) => <React.Fragment key={member.key}>
          {slot(index)}
          <div className="team-card" draggable onDragStart={(event) => { if (event.target.closest("input, textarea, select")) { event.preventDefault(); return; } drag.current = { type: "member", key: member.key }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", member.name); }} onDragEnd={() => { drag.current = null; setDragOver(null); }}>
            <span className="team-card-grip" aria-hidden="true">⠿</span>
            <input className="team-card-name" value={member.name} maxLength={60} placeholder={tr("common.name")} aria-label={tr("projects.agentName", index + 1)} onChange={(event) => update(member.key, "name", event.target.value)}/>
            <div className="team-engines" role="radiogroup" aria-label={tr("common.engine")}>
              {ENGINES.map(([value, label]) => <button type="button" role="radio" key={value} aria-checked={(member.assistant || assistant) === value} className={`${value}${(member.assistant || assistant) === value ? " on" : ""}`} title={label} aria-label={label} onClick={() => update(member.key, "assistant", value === assistant ? null : value)}><EngineMark id={value} label={label} className="small"/></button>)}
            </div>
            <button type="button" className="ghost icon-button team-card-remove" aria-label={tr("common.remove2", member.name || tr("projects.agent"))} title={tr("common.remove")} onClick={() => setMembers((current) => current.filter((item) => item.key !== member.key))}><AppIcon name="close" size={14}/></button>
            <input className="team-card-task" value={member.task} placeholder={tr("projects.theirRoleOneSentence")} onChange={(event) => update(member.key, "task", event.target.value)}/>
          </div>
        </React.Fragment>)}
        {members.length > 0 && slot(members.length)}
      </div>
    </div>
    <details className="team-advanced">
      <summary>{tr("common.options")} <small>{[worktree && tr("projects.separateFolders"), planFirst && tr("projects.planFirst"), cap && tr("projects.cap2", cap)].filter(Boolean).join(" · ") || tr("projects.noneFeminine")}</small></summary>
      <label className="checkbox-option"><input type="checkbox" checked={worktree} onChange={(event) => setWorktree(event.target.checked)}/>{tr("projects.separateGitFolderPerAgent")}</label>
      <label className="checkbox-option" title={tr("projects.eachAgentProposesPlanWaits")}><input type="checkbox" checked={planFirst} onChange={(event) => setPlanFirst(event.target.checked)}/>{tr("projects.planApproveFirst")}</label>
      <div className="team-cap-row"><span>{tr("projects.cap")}</span>
        <div className="team-segment">{CAPS.map(([value, label]) => <button type="button" key={value || "none"} className={cap === value ? "on" : ""} onClick={() => setCap(value)}>{tr(label)}</button>)}</div>
        <input type="text" inputMode="decimal" value={CAPS.some(([value]) => value === cap) ? "" : cap} onChange={(event) => setCap(event.target.value)} placeholder={tr("projects.other")} aria-label={tr("projects.spendingCapWeeklyLimit")}/>
      </div>
      <small className="team-cap-hint">{tr("projects.whenCapReachedNoyauStops")}</small>
    </details>
    {error && <p className="form-error" role="alert">{error}</p>}
  </Modal>;
}

const MEASURE_REASONS = {
  pending: trKey("misc.measurementPending"),
  "low-usage": trKey("misc.notMeasurableYetTooLittle"),
  "window-young": trKey("misc.notMeasurableYetWeekJust"),
  "stale-quota": trKey("misc.accountQuotaNotReadRecently"),
  "no-quota": trKey("misc.accountQuotaUnknown"),
  "no-tokens": trKey("misc.noUsageRecorded"),
};

// Project teams and their spend: the cap is raised or removed here.
export function ProjectTeams({ project, api }) {
  const [teams, setTeams] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState("");
  const load = useCallback(() => api(`/api/teams?projectId=${encodeURIComponent(project.id)}`).then((result) => setTeams(result.teams || [])).catch(() => {}), [api, project.id]);
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener("noyau:teams-changed", refresh);
    const timer = setInterval(refresh, 60_000);
    return () => { clearInterval(timer); window.removeEventListener("noyau:teams-changed", refresh); };
  }, [load]);
  const patch = async (team, change) => {
    setError("");
    try { await api(`/api/teams/${encodeURIComponent(team.id)}`, { method: "PATCH", body: JSON.stringify(change) }); await load(); }
    catch (failure) { setError(failure.message); }
  };
  const shown = teams.filter((team) => team.state !== "closed");
  if (!shown.length) return null;
  return <section className="pw-overview-box project-teams">
    <header><h3>{tr("projects.teams")}</h3></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    {shown.map((team) => {
      const measure = team.measure;
      const percent = measure?.status === "ok" ? measure.percent : null;
      const ratio = team.capPercent && percent !== null ? Math.min(100, (percent / team.capPercent) * 100) : 0;
      const draft = drafts[team.id] ?? (team.capPercent ? String(team.capPercent) : "");
      return <article key={team.id} className={`project-team ${team.state}`}>
        <div className="project-team-head"><strong>{team.topic}</strong>{team.state === "capped" && <b className="bad">{tr("common.capReached")}</b>}</div>
        <small>{team.members.map((member) => member.name).join(", ")}</small>
        {team.capPercent ? <>
          <div className="project-team-bar" aria-hidden="true"><i style={{ width: `${ratio}%` }} /></div>
          <small>{percent !== null ? tr("projects.usedAllowed", percent.toLocaleString(LOCALE), team.capPercent.toLocaleString(LOCALE)) : tr(MEASURE_REASONS[measure?.reason] || trKey("misc.measurementPending"))}{measure?.partial ? ` · ${tr("projects.partialMeasure")}` : ""}</small>
        </> : <small>{tr("projects.noCap")}</small>}
        <div className="project-team-actions">
          <input type="text" inputMode="decimal" value={draft} placeholder={tr("common.none")} aria-label={tr("projects.spendingCapWeeklyLimit")} onChange={(event) => setDrafts((current) => ({ ...current, [team.id]: event.target.value }))}/>
          <span>%</span>
          <button type="button" className="ghost" onClick={() => patch(team, { capPercent: draft.trim() ? Number(draft.replace(",", ".")) : null })}>{tr("common.apply")}</button>
          <button type="button" className="ghost" onClick={() => patch(team, { state: "closed" })}>{tr("projects.closeConclude")}</button>
        </div>
      </article>;
    })}
  </section>;
}
