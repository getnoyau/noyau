// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { noyauConfirm } from "../dialog-host.jsx";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";
import { LOCALE, tr } from "../i18n.js";
import { compactRelativeTime } from "../shell/relative-time.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { EmptyState } from "../ui/empty-state.jsx";
import { IconButton } from "../ui/icon-button.jsx";
import { Modal } from "../ui/modal.jsx";
import { SearchField } from "../ui/search-field.jsx";
import { Segmented } from "../ui/segmented.jsx";
import { Select } from "../ui/select.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { api } from "../app/api.js";
import { assistantMeta } from "../app/engines.js";
import { profileCacheKey } from "../app/profile.js";
import { ProjectIcon } from "../app/project-icons.jsx";
import { drawnGroups, findArchives, groupArchives, projectOf } from "./archive-list.js";
import "./archived-agents.css";

const REFRESH_MS = 20_000;
const SHOWN_STEP = 300;
const UNITS = { now: tr("common.now"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") };
const PERIODS = { today: tr("app.archivesToday"), week: tr("app.archivesThisWeek"), older: tr("app.archivesOlder") };

const engineLabel = (id) => assistantMeta[id]?.label || id;
const fullDate = (value) => (Date.parse(value || "") ? new Date(value).toLocaleString(LOCALE, { dateStyle: "long", timeStyle: "short" }) : "");

function reasonOf(archive) {
  if (archive.reason === "inactive") return archive.inactiveDays > 1 ? tr("app.archivedInactiveDays", archive.inactiveDays) : tr("app.archivedInactiveDay");
  if (archive.reason === "reaped") return tr("app.archivedOnItsOwn");
  return archive.closedBy ? tr("app.archivedClosedBy", archive.closedBy) : tr("app.archivedByHand");
}

function readView(key) {
  try { return localStorage.getItem(key) === "date" ? "date" : "project"; } catch { return "project"; }
}

function Details({ archive, project, isBusy, onRestore, onForget }) {
  const facts = [
    [tr("common.project"), project?.name || tr("common.noProject")],
    [tr("common.engine"), engineLabel(archive.assistant)],
    [tr("common.folder"), archive.cwd],
    [tr("app.archiveCreatedOn"), fullDate(archive.createdAt)],
    [tr("app.archiveArchivedOn"), fullDate(archive.archivedAt)],
    [tr("app.archiveReason"), reasonOf(archive)],
  ].filter(([, value]) => value);
  return <div className="nyar-details" id={`nyar-${archive.id}`}>
    {archive.description && <p>{archive.description}</p>}
    <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {!archive.hasConversation && <p className="nyar-note"><AppIcon name="info" size={14} />{tr("app.archiveNoConversationLong")}</p>}
    <div className="nyar-details-actions">
      <Button variant="danger" disabled={isBusy} onClick={onForget}>{tr("app.archiveDeleteForever")}</Button>
      <Button variant="primary" busy={isBusy} onClick={onRestore}>{tr("common.restore")}</Button>
    </div>
  </div>;
}

function Row({ archive, project, isByProject, isOpen, isBusy, now, onToggle, onRestore, onForget }) {
  // First, as a phone cuts the end of the line: what a restore will not bring back.
  const quiet = [!archive.hasConversation && tr("app.archiveNoConversation"), !isByProject && (project?.name || tr("common.noProject")), reasonOf(archive)].filter(Boolean).join(" · ");
  const onKeyDown = (event) => { if (event.key !== "Enter" || !isOpen) return; event.preventDefault(); if (!event.repeat) onRestore(); };
  return <li className={`nyar-row${isOpen ? " is-open" : ""}`} data-archive={archive.id}>
    <div className="nyar-line">
      <button type="button" className="nyar-main" data-nyar-item aria-expanded={isOpen} aria-controls={isOpen ? `nyar-${archive.id}` : undefined} onClick={onToggle} onKeyDown={onKeyDown}>
        {!isByProject && (project ? <ProjectIcon project={project} small /> : <span className="nyar-folder" aria-hidden="true"><AppIcon name="folder" size={16} /></span>)}
        <span className="nyar-text"><strong>{archive.name}</strong><small>{quiet}</small></span>
        <span className="nyar-engine" role="img" aria-label={engineLabel(archive.assistant)} title={engineLabel(archive.assistant)}>{hasEngineLogo(archive.assistant) ? <EngineLogo id={archive.assistant} size={14} /> : <AppIcon name="terminal" size={14} />}</span>
        <time dateTime={archive.archivedAt} title={fullDate(archive.archivedAt)}>{compactRelativeTime(archive.archivedAt, now, LOCALE, UNITS)}</time>
      </button>
      <div className="nyar-actions"><IconButton className="nyar-forget" label={tr("app.archiveDeleteNamed", archive.name)} disabled={isBusy} onClick={onForget}><AppIcon name="trash" size={15} /></IconButton>
      <Button className="nyar-restore" busy={isBusy} aria-label={tr("app.archiveRestoreNamed", archive.name)} onClick={onRestore}>{tr("common.restore")}</Button></div>
    </div>
    {isOpen && <Details archive={archive} project={project} isBusy={isBusy} onRestore={onRestore} onForget={onForget} />}
  </li>;
}

// The window of the archived agents: search, filters, groups, and what each one was.
export function ArchivedAgents({ projects = [], onOpen, onClose }) {
  const [archives, setArchives] = useState(null);
  const [limit, setLimit] = useState(0);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [engine, setEngine] = useState("");
  const [by, setBy] = useState(() => readView(profileCacheKey("archives-view")));
  const [folded, setFolded] = useState({});
  const [openId, setOpenId] = useState("");
  const [busyId, setBusyId] = useState("");
  const [shown, setShown] = useState(SHOWN_STEP);
  const [now, setNow] = useState(() => Date.now());
  const search = useRef(null);
  const list = useRef(null);

  const load = useCallback(async () => {
    try {
      const result = await api("/api/agents/archives");
      setLimit(result.limit || 0);
      setArchives(result.archives || []);
      setNow(Date.now());
      setLoadError("");
    } catch (reason) {
      setLoadError(reason.message);
    }
  }, []);
  useEffect(() => {
    load();
    window.addEventListener("noyau:archives", load);
    const timer = setInterval(load, REFRESH_MS);
    return () => { window.removeEventListener("noyau:archives", load); clearInterval(timer); };
  }, [load]);

  const projectsById = useMemo(() => new Map(projects.map((item) => [item.id, item])), [projects]);
  const all = archives || [];
  const projectChoices = useMemo(() => {
    const used = new Map(all.map((archive) => projectOf(archive, projectsById)).map((item) => [item?.id || "none", item?.name || tr("common.noProject")]));
    return [...used].map(([value, label]) => ({ value, label })).sort((a, b) => (a.value === "none") - (b.value === "none") || a.label.localeCompare(b.label, LOCALE));
  }, [archives, projectsById]);
  const engineChoices = useMemo(() => [...new Set(all.map((archive) => archive.assistant))].map((value) => ({ value, label: engineLabel(value) })).sort((a, b) => a.label.localeCompare(b.label, LOCALE)), [archives]);
  // A filter whose last archive has gone no longer shows its menu: it must not go on hiding the rest.
  const activeProject = projectChoices.length > 1 && projectChoices.some((item) => item.value === project) ? project : "";
  const activeEngine = engineChoices.length > 1 && engineChoices.some((item) => item.value === engine) ? engine : "";
  const found = useMemo(() => findArchives(all, { query, project: activeProject, engine: activeEngine, projects: projectsById, engineLabel }), [archives, query, activeProject, activeEngine, projectsById]);
  const isFiltering = Boolean(query.trim() || activeProject || activeEngine);
  const groups = useMemo(() => groupArchives(found, by, projectsById, now), [found, by, projectsById, now]);
  // A search opens every group: a match must never stay folded.
  const isGroupOpen = (id) => isFiltering || !folded[`${by}:${id}`];
  const { drawn, hidden } = drawnGroups(groups, isGroupOpen, shown);
  // The one the next closed agent will delete by itself: only a full archive, only one without a conversation.
  const next = limit > 0 && all.length >= limit ? all.findLast((archive) => !archive.hasConversation) : null;

  const chooseView = (value) => { setBy(value); try { localStorage.setItem(profileCacheKey("archives-view"), value); } catch { /* storage full or refused */ } };
  const clear = () => { setQuery(""); setProject(""); setEngine(""); search.current?.focus(); };
  const items = () => [...(list.current?.querySelectorAll("[data-nyar-item]") || [])];

  async function act(archive, path, method) {
    setBusyId(archive.id);
    try {
      const result = await api(`/api/agents/archives/${encodeURIComponent(archive.id)}${path}`, { method });
      // The line goes away: the keyboard goes to its neighbour.
      const lines = items();
      const at = lines.findIndex((item) => item.closest("[data-archive]")?.dataset.archive === archive.id);
      (lines[at + 1] || lines[at - 1] || search.current)?.focus({ preventScroll: true });
      setArchives(result.archives || []);
      setError("");
      return result;
    } catch (reason) {
      setError(reason.message);
      return null;
    } finally {
      setBusyId("");
    }
  }
  async function restore(archive) {
    if (busyId) return;
    const result = await act(archive, "/restore", "POST");
    if (result) window.dispatchEvent(new Event("noyau:archives"));
    if (result?.session?.id) { onClose(); onOpen?.(result.session.id); }
  }
  async function forget(archive) {
    if (!await noyauConfirm(tr(archive.hasConversation ? "app.permanentlyForgetArchiveWithConversation" : "app.permanentlyForgetArchive", archive.name), { tone: "danger", confirmLabel: tr("common.delete") })) return;
    if (await act(archive, "", "DELETE")) window.dispatchEvent(new Event("noyau:archives"));
  }

  const onKeyDown = (event) => {
    const isInSearch = event.target === search.current;
    if (!isInSearch && !list.current?.contains(event.target)) return;
    const lines = items();
    const at = lines.indexOf(event.target.closest("[data-archive]")?.querySelector("[data-nyar-item]") || event.target);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, ...(isInSearch ? {} : { Home: 0, End: lines.length - 1 }) }[event.key];
    if (to === undefined || (isInSearch && event.key === "ArrowUp")) return;
    event.preventDefault();
    if (to < 0) search.current?.focus(); else lines[Math.min(to, lines.length - 1)]?.focus();
  };
  const onEscape = () => { if (!query) return false; setQuery(""); return true; };

  const body = () => {
    if (!archives) return loadError ? null : <Skeleton kind="list" count={6} />;
    if (!all.length) return <EmptyState icon={<AppIcon name="archive" size={20} />} title={tr("app.noArchivedAgentsYet")} description={tr("app.archivesEmptyHint")} />;
    if (!found.length) return <EmptyState icon={<AppIcon name="search" size={20} />} title={query.trim() ? tr("app.archivesNoResultFor", query.trim()) : tr("app.archivesNoResult")} description={tr("app.archivesNoResultHint")} action={<Button onClick={clear}>{isFiltering && query.trim() && !activeProject && !activeEngine ? tr("common.clearSearch") : tr("app.archivesClearAll")}</Button>} />;
    return <>
      {drawn.map((group) => {
        const isOpen = isGroupOpen(group.id);
        const name = by === "project" ? group.project?.name || tr("common.noProject") : PERIODS[group.id];
        return <section className={`nyar-group is-by-${by}`} key={`${by}:${group.id}`} aria-label={name}>
          <h3><button type="button" data-nyar-item aria-expanded={isOpen} disabled={isFiltering} onClick={() => setFolded((old) => ({ ...old, [`${by}:${group.id}`]: isOpen }))}>
            {by === "project" && (group.project ? <ProjectIcon project={group.project} small /> : <span className="nyar-folder" aria-hidden="true"><AppIcon name="folder" size={16} /></span>)}
            <span className="nyar-group-name">{name}</span>
            <small>{group.archives.length}</small>
            {!isFiltering && <span className="nyar-chevron" aria-hidden="true"><AppIcon name="chevron-down" size={14} /></span>}
          </button></h3>
          {group.rows.length > 0 && <ul>{group.rows.map((archive) => <Row key={archive.id} archive={archive} project={projectOf(archive, projectsById)} isByProject={by === "project"} isOpen={openId === archive.id} isBusy={busyId === archive.id} now={now}
            onToggle={() => setOpenId(openId === archive.id ? "" : archive.id)} onRestore={() => restore(archive)} onForget={() => forget(archive)} />)}</ul>}
        </section>;
      })}
      {hidden > 0 && <Button className="nyar-more" onClick={() => setShown((count) => count + SHOWN_STEP)}>{tr("app.archivesShowMore", hidden)}</Button>}
    </>;
  };

  return <Modal title={tr("app.archivedAgents")} size="lg" phone="full" className="nyar" noBody onClose={onClose} onEscape={onEscape}
    initialFocus={window.matchMedia("(max-width: 759px)").matches ? undefined : search}>
    <div className="nyar-keys" onKeyDown={onKeyDown}>
      <div className="nyar-bar">
        <SearchField inputRef={search} className="nyar-search" value={query} onChange={setQuery} label={tr("app.archivesSearch")} />
        {projectChoices.length > 1 && <Select label={tr("common.project")} value={activeProject} onChange={setProject} options={[{ value: "", label: tr("app.archivesAllProjects") }, ...projectChoices]} />}
        {engineChoices.length > 1 && <Select label={tr("common.engine")} value={activeEngine} onChange={setEngine} options={[{ value: "", label: tr("app.archivesAllEngines") }, ...engineChoices]} />}
        <span className="nyar-count" role="status">{archives && (isFiltering ? tr(found.length === 1 ? "app.archivesResult" : "app.archivesResults", found.length) : tr(all.length === 1 ? "app.archivesAgent" : "app.archivesAgents", all.length))}</span>
        <Segmented className="nyar-view" label={tr("app.archivesView")} value={by} onChange={chooseView} options={[{ value: "project", label: tr("app.archivesByProject") }, { value: "date", label: tr("app.archivesByDate") }]} />
      </div>
      {(error || loadError || next) && <div className="nyar-notices">
        {(error || loadError) && <Banner tone="error">{error || loadError}</Banner>}
        {next && <Banner tone="warning">{tr("app.archiveFullNext", next.name)}</Banner>}
      </div>}
      <div className="nyar-list" ref={list}>{body()}</div>
    </div>
  </Modal>;
}
