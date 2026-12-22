// SPDX-License-Identifier: AGPL-3.0-only
// Thread Git panel: diff per turn / uncommitted / branch / commit, viewer, PR, commit+push+PR.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./git-panel.css";
import { tr, trKey } from "./i18n.js";
import { exactDateTime, fileTree, isNoise, loadSettings, relativeTime, repoRelative, reviewText, saveSettings, sortFiles, viewedStore } from "./git-utils.js";
import { DiffFile, StatusMark } from "./git-diff.jsx";
import { FileViewer } from "./git-files.jsx";
import { ChecksDot, PrTab } from "./git-pr.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { ShipDialog } from "./git-ship.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { Modal } from "./ui/modal.jsx";

function CommitDropdown({ commits, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef(null);
  const selected = commits.find((commit) => commit.hash === value) || commits[0] || null;

  useEffect(() => {
    if (!open) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    const onPointer = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); setOpen(false); } };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      clearInterval(timer);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!selected) return null;
  const rel = relativeTime(selected.date, now, { showSeconds: true });
  const exact = exactDateTime(selected.date);
  const tooltip = [selected.subject, selected.author, exact, rel].filter(Boolean).join(" · ");

  return (
    <div className="git-commit-picker" ref={root}>
      <button
        type="button"
        className="git-select git-commit-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={tr("git.commitNoun")}
        title={tooltip}
        onClick={() => setOpen((prev) => !prev)}
      >
        <code className="git-commit-hash">{selected.short}</code>
        <span className="git-commit-subject">{selected.subject}</span>
        {rel && <span className="git-commit-age">{rel}</span>}
        {!selected.pushed && <span className="git-pill warn">{tr("git.notPushed")}</span>}
        <Icon d={ICONS.down} size={14} />
      </button>
      {open && (
        <div className="git-commit-menu" role="listbox" aria-label={tr("git.commitNoun")}>
          {commits.map((commit) => {
            const cRel = relativeTime(commit.date, now, { showSeconds: true });
            const cExact = exactDateTime(commit.date);
            const active = commit.hash === selected.hash;
            return (
              <button
                key={commit.hash}
                type="button"
                role="option"
                aria-selected={active}
                className={`git-commit-option${active ? " selected" : ""}`}
                title={[commit.subject, commit.author, cExact].filter(Boolean).join(" · ")}
                onClick={() => { onChange(commit.hash); setOpen(false); }}
              >
                <div className="git-commit-option-top">
                  <span className="git-commit-option-subject">{commit.subject}</span>
                  {!commit.pushed && <span className="git-pill warn">{tr("git.notPushed")}</span>}
                </div>
                <div className="git-commit-option-meta">
                  <code>{commit.short}</code>
                  {commit.author && <span>{commit.author}</span>}
                  {cRel && <span className="git-commit-option-rel">{cRel}</span>}
                  {cExact && <span className="git-commit-option-date">{cExact}</span>}
                  {(commit.added > 0 || commit.removed > 0) && (
                    <span className="git-commit-option-stats">
                      <i className="add">+{commit.added}</i> <i className="del">−{commit.removed}</i>
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const SOURCES = [["turn", trKey("misc.turn")], ["uncommitted", trKey("api.uncommitted")], ["base", trKey("toast.branch")], ["commit", trKey("git.commits")]];
const memo = new Map();

const Icon = ({ d, size = 16 }) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const ICONS = {
  split: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></>,
  unified: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h10M7 17h6"/></>,
  search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></>,
  refresh: <><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/></>,
  branch: <><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-6 4-11 8"/></>,
  collapse: <path d="m7 15 5-5 5 5"/>,
  expand: <path d="m7 9 5 5 5-5"/>,
  up: <path d="m6 15 6-6 6 6"/>,
  down: <path d="m6 9 6 6 6-6"/>,
};

function Tree({ node, depth = 0, active, onPick, commented }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      {node.name && <button type="button" className="git-tree-dir" style={{ "--git-depth": depth }} aria-expanded={open} onClick={() => setOpen(!open)}><Icon d={open ? ICONS.expand : <path d="m9 6 6 6-6 6"/>} size={12}/>{node.name}</button>}
      {open && node.dirs.map((dir) => <Tree key={dir.path} node={dir} depth={node.name ? depth + 1 : depth} active={active} onPick={onPick} commented={commented}/>)}
      {open && node.files.map((file) => (
        <button key={file.path} type="button" className={`git-tree-file${file.path === active ? " active" : ""}${isNoise(file) ? " noise" : ""}`} style={{ "--git-depth": node.name ? depth + 1 : depth }} onClick={() => onPick(file.path)} title={file.path}>
          <StatusMark status={file.status}/><span>{file.path.split("/").pop()}</span>
          {commented.has(file.path) && <b className="git-dot" aria-label={tr("git.commentsRemarks")}/>}
          <i className="add">{file.added || ""}</i><i className="del">{file.removed || ""}</i>
        </button>
      ))}
    </>
  );
}

function Toggle({ checked, onChange, children }) {
  return <label className="git-menu-row"><span>{children}</span><input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)}/></label>;
}

// Branch tools: live preview, undo / redo, rollback, local merge (existing /changes routes).
function BranchTools({ api, sessionId, state, onDone, onSend }) {
  const url = `/api/sessions/${encodeURIComponent(sessionId)}`;
  const [info, setInfo] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState(null);
  const load = useCallback(() => {
    api(`${url}/changes`).then(setInfo).catch(() => setInfo(null));
    api(`${url}/preview`).then(setPreview).catch(() => setPreview(null));
  }, [api, url]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (preview?.state !== "starting") return undefined;
    const timer = setInterval(() => api(`${url}/preview`).then(setPreview).catch(() => {}), 1500);
    return () => clearInterval(timer);
  }, [api, url, preview?.state]);
  const act = async (name, request, success, question) => {
    if (question && !await noyauConfirm(question)) return;
    setBusy(name); setResult(null);
    try { const value = await request(); setResult({ ok: success(value) }); load(); onDone(); }
    catch (failure) { setResult({ error: failure.message, conflict: /Conflit|avancé/.test(failure.message) }); }
    finally { setBusy(""); }
  };
  const post = (path, body = {}) => api(`${url}/${path}`, { method: "POST", body: JSON.stringify(body) });
  const href = preview?.port ? `http://${window.location.hostname}:${preview.port}/` : "";
  return (
    <div className="git-menu git-branch-tools" role="menu">
      <p className="git-menu-title">{tr("git.livePreview")}</p>
      <div className="git-menu-line">
        {!preview?.running && <button type="button" className="git-button" onClick={() => void act("preview", () => api(`${url}/preview`, { method: "POST", body: "{}" }).then((value) => { setPreview(value); return value; }), () => tr("git.previewStarted"))}>{preview?.state === "exited" ? tr("common.restart") : tr("git.startPreview")}</button>}
        {preview?.state === "starting" && <span className="git-note">{tr("git.startingPort", preview.script, preview.port)}</span>}
        {preview?.state === "ready" && <a className="git-button" href={href} target="_blank" rel="noreferrer">{tr("git.openPreview")} ↗</a>}
        {preview?.running && <button type="button" className="git-link" onClick={() => void api(`${url}/preview`, { method: "DELETE" }).then(setPreview, (failure) => setResult({ error: failure.message }))}>{tr("common.stopVerb")}</button>}
      </div>
      <p className="git-menu-title">{tr("common.branch")}</p>
      {state.dirty > 0 && <button type="button" className="git-menu-item" disabled={Boolean(busy)} onClick={() => void act("discard", () => post("changes/discard"), () => tr("git.uncommittedChangesSetAsideRecoverable"), tr("git.discardAgentsUncommittedChangesThey", state.dirty))}>{tr("git.discardUncommittedChanges")}</button>}
      {info?.undo?.discard && <button type="button" className="git-menu-item" disabled={Boolean(busy)} onClick={() => void act("restore", () => post("changes/discard/restore"), () => tr("git.restored"))}>{tr("git.restoreDiscardedChanges")}</button>}
      {info?.undo?.rewind && <button type="button" className="git-menu-item" disabled={Boolean(busy)} onClick={() => void act("unrewind", () => post("changes/rewind/restore"), () => tr("git.restored"))}>{tr("git.undoRewindBack", info.undo.rewindTo)}</button>}
      {!state.onBase && state.behind > 0 && <button type="button" className="git-menu-item" onClick={() => { onSend(tr("git.updateBranchRebaseMergeResolve", state.branch, state.base)); setResult({ ok: tr("git.requestSentAgent") }); }}>{tr("git.haveUpdatedBehind", state.base, state.behind)}</button>}
      {!state.onBase && state.base && <button type="button" className="git-menu-item" disabled={Boolean(busy) || state.dirty > 0 || !info?.commits?.length} title={state.dirty ? tr("git.agentMustCommitFirst") : ""} onClick={() => void act("merge", () => post("changes/merge"), (value) => tr("git.mergedInto", value.base, value.commit) + (value.pushed ? ` ${tr("git.pushed")}` : value.pushError ? ` ${tr("git.pushFailed", value.pushError)}` : ""), `${tr("git.mergeInto", state.branch, state.base)}\n${tr("git.branchWillThenPushedIf", state.base)}`)}>{tr("git.mergeLocallyInto", state.base)}</button>}
      {result?.ok && <p className="git-ok">{result.ok}</p>}
      {result?.error && <p className="git-error">{result.error}{result.conflict && <> <button type="button" className="git-link" onClick={() => onSend(tr("git.branchConflictsUpdateResolveConflicts", state.branch, state.base))}>{tr("git.askAgent")}</button></>}</p>}
    </div>
  );
}

export function GitPanel({ session, api, onClose, onSend, onInsert, initialPath = null, initialTab = "changes", initialPr = null, initialShip = false, request = null }) {
  const base = `/api/sessions/${encodeURIComponent(session.id)}/git`;
  const cached = memo.get(session.id);
  const [tab, setTab] = useState(initialTab);
  const [state, setState] = useState(cached?.state || null);
  const [source, setSource] = useState(cached?.source || "turn");
  const [ref, setRef] = useState(cached?.ref || "");
  const [diff, setDiff] = useState(cached?.diff || null);
  const [commits, setCommits] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [settings, setSettingsState] = useState(loadSettings);
  const [collapsed, setCollapsed] = useState({});
  const [comments, setComments] = useState([]);
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const [turnInfoOpen, setTurnInfoOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [hit, setHit] = useState(0);
  const [menu, setMenu] = useState(null);
  const [ship, setShip] = useState(false);
  const [filePath, setFilePath] = useState(null);
  const [active, setActive] = useState(null);
  const [flash, setFlash] = useState("");
  const scroller = useRef(null);
  const search = useRef(null);
  const panel = useRef(null);
  const viewed = useMemo(() => viewedStore(`${session.id}:${source}:${ref || ""}`), [session.id, source, ref]);
  const [viewedTick, setViewedTick] = useState(0);
  const setSettings = (patch) => setSettingsState((current) => { const next = { ...current, ...patch }; saveSettings(next); return next; });

  const loadState = useCallback(async () => {
    try { const value = await api(`${base}/state`); setState(value); return value; } catch (failure) { setError(failure.message); return null; }
  }, [api, base]);
  const loadDiff = useCallback(async () => {
    if (source === "commit" && !ref) { setDiff(null); return; }
    setLoading(true); setError("");
    try {
      const value = await api(`${base}/diff?source=${source}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}${settings.hideWhitespace ? "&ws=1" : ""}`);
      setDiff(value);
      memo.set(session.id, { ...(memo.get(session.id) || {}), diff: value, source, ref });
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, [api, base, source, ref, settings.hideWhitespace, session.id]);

  useEffect(() => { void loadState().then((value) => { if (value) memo.set(session.id, { ...(memo.get(session.id) || {}), state: value }); }); }, [loadState, session.id]);
  useEffect(() => { void loadDiff(); }, [loadDiff]);
  useEffect(() => {
    if (source !== "commit" || commits) return;
    api(`${base}/commits`).then((value) => { setCommits(value.commits || []); if (!ref && value.commits?.[0]) setRef(value.commits[0].hash); }).catch((failure) => setError(failure.message));
  }, [api, base, source, commits, ref]);
  // First display: if the current turn has no changed file, show uncommitted then the branch.
  const fellBack = useRef(false);
  useEffect(() => {
    if (fellBack.current || !diff || diff.source !== "turn" || diff.files?.length || !state) return;
    fellBack.current = true;
    if (state.dirty) setSource("uncommitted"); else if (!state.onBase) setSource("base");
  }, [diff, state]);
  // Quiet refresh while the agent is working.
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible" && tab === "changes" && !comments.length) { void loadState(); void loadDiff(); } }, 20_000);
    return () => clearInterval(timer);
  }, [loadState, loadDiff, tab, comments.length]);

  const files = useMemo(() => sortFiles(diff?.files || []), [diff]);
  const tree = useMemo(() => fileTree(files), [files]);
  const commented = useMemo(() => new Set(comments.map((comment) => comment.file)), [comments]);
  const totals = useMemo(() => files.reduce((sum, file) => ({ added: sum.added + (file.added || 0), removed: sum.removed + (file.removed || 0) }), { added: 0, removed: 0 }), [files]);
  const isCollapsed = (file) => {
    if (query && file.patch?.toLowerCase().includes(query.toLowerCase())) return false;
    if (collapsed[file.path] !== undefined) return collapsed[file.path];
    void viewedTick;
    return settings.collapsed || isNoise(file) || viewed.has(file);
  };
  const refLabel = source === "commit" ? diff?.commit?.short : source === "turn" ? (diff?.turn?.all ? tr("git.allTurns2") : diff?.turn ? tr("git.turn3", diff.turn.index) : null) : null;

  const jump = (path) => {
    setActive(path);
    setCollapsed((current) => ({ ...current, [path]: false }));
    requestAnimationFrame(() => scroller.current?.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  // Open requested by the thread (noyau:open-diff), also when the panel is already open.
  const wanted = useMemo(() => repoRelative(initialPath, state?.top), [initialPath, state?.top]);
  const served = useRef(null);
  useEffect(() => { setTab(initialTab); }, [initialTab, initialPath, request]);
  // "Commit and push first" from the Work-on-it dialog: open the ship dialog once the repo state is known.
  const shipServed = useRef(null);
  useEffect(() => {
    if (!initialShip || !state?.repo || shipServed.current === request) return;
    shipServed.current = request;
    setShip(true);
  }, [initialShip, state?.repo, request]);
  useEffect(() => {
    const key = `${request}|${initialPath}`;
    if (!initialPath || !state || served.current === key) return;
    if (!wanted) { served.current = key; if (state.top) { setFlash(tr("git.fileOutsideRepository")); setTimeout(() => setFlash(""), 3500); } return; }
    setFilePath(wanted);
    if (!diff || loading) return;
    served.current = key;
    if (diff.files?.some((file) => file.path === wanted)) jump(wanted);
    else if (initialTab === "changes") setTab("files");
  }, [initialPath, wanted, state, diff, loading, initialTab, request]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl+F search in the diff: matching files open, Enter goes to the next result.
  const goHit = (step) => {
    const marks = [...(scroller.current?.querySelectorAll(".hit") || [])];
    if (!marks.length) return;
    const next = (hit + step + marks.length) % marks.length;
    marks.forEach((mark, index) => mark.classList.toggle("current", index === next));
    marks[next].scrollIntoView({ block: "center" });
    setHit(next);
  };
  const totalHits = useMemo(() => query ? files.reduce((sum, file) => sum + (file.patch || "").split("\n").filter((line) => /^[ +-](?![+-]{2} )/.test(line)).reduce((count, line) => { const hay = line.slice(1).toLowerCase(); const needle = query.toLowerCase(); let found = 0; for (let from = hay.indexOf(needle); from >= 0; from = hay.indexOf(needle, from + needle.length)) found += 1; return count + found; }, 0), 0) : 0, [files, query]);
  useEffect(() => setHit(-1), [query]);

  useEffect(() => {
    const onKey = (event) => {
      if (!panel.current) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f" && tab === "changes") { event.preventDefault(); setSearchOpen(true); requestAnimationFrame(() => search.current?.select()); return; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab]);
  // Escape closes what is open inside the panel first; the base window closes the panel last.
  const onEscape = () => {
    if (menu) { setMenu(null); return true; }
    if (searchOpen) { setSearchOpen(false); setQuery(""); return true; }
    return Boolean(document.activeElement?.closest?.(".git-comment-form, .git-editor"));
  };

  const sendReview = (now) => {
    const text = reviewText(comments, { note, intro: tr("git.diffReview") });
    if (now || !onInsert) onSend(text); else onInsert(text);
    setComments([]); setNote("");
    setFlash(now || !onInsert ? tr("git.commentsSentAgent") : tr("git.commentsAddedComposer"));
    setTimeout(() => setFlash(""), 3500);
  };
  const addComment = (comment) => setComments((list) => [...list, comment]);
  const removeComment = (id) => setComments((list) => list.filter((comment) => comment.id !== id));
  const allCollapsed = files.length > 0 && files.every(isCollapsed);
  const turns = diff?.turns || [];
  const linkedPr = state?.links?.find((link) => link.state === "OPEN" || !link.state) || null;

  const sourceBar = (
    <div className="git-source-bar">
      <div className="git-segmented" role="tablist" aria-label={tr("git.diffSource")}>
        {SOURCES.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={source === value} disabled={value === "base" && state && state.onBase && !state.upstream} onClick={() => { setSource(value); setRef(""); setCollapsed({}); }}>{tr(label)}</button>)}
      </div>
      {source === "turn" && (
        <span className="git-turn-controls">
          {turns.length > 0 && (
            <select className="git-select" value={ref || turns[turns.length - 1].id} onChange={(event) => setRef(event.target.value)} aria-label={tr("git.turn")}>
              <option value="all">{tr("git.allTurns", turns.length)}</option>
              {[...turns].reverse().map((turn) => <option key={turn.id} value={turn.id}>{tr("git.turn2", turn.index)} · {relativeTime(turn.at, Date.now(), { showSeconds: true })}{turn.prompt ? ` · ${turn.prompt.slice(0, 60)}` : ""}</option>)}
            </select>
          )}
          <span className="git-turn-info-wrap">
            <button
              type="button"
              className="git-icon-button git-turn-info-btn"
              aria-expanded={turnInfoOpen}
              aria-label={tr("git.aboutTurns")}
              title={tr("git.turnTracksFileChangesMade")}
              onClick={() => setTurnInfoOpen((open) => !open)}
            >
              i
            </button>
            {turnInfoOpen && (
              <div className="git-turn-popover" role="note">
                {tr("git.turnTracksFileChangesMade")}
              </div>
            )}
          </span>
        </span>
      )}
      {source === "commit" && commits && (
        <CommitDropdown commits={commits} value={ref} onChange={setRef} />
      )}
      <span className="git-spacer"/>
      <span className="git-totals">{files.length === 1 ? tr("git.1File") : tr("common.files2", files.length)} <i className="add">+{totals.added}</i> <i className="del">−{totals.removed}</i></span>
      <div className="git-toolbar">
        <button type="button" className="git-icon-button" aria-pressed={searchOpen} title={tr("git.searchDiffCtrlF")} aria-label={tr("git.searchDiff")} onClick={() => { setSearchOpen(!searchOpen); requestAnimationFrame(() => search.current?.focus()); }}><Icon d={ICONS.search}/></button>
        <button type="button" className="git-icon-button" title={settings.layout === "split" ? tr("git.unifiedView") : tr("git.sideSideView")} aria-label={settings.layout === "split" ? tr("git.unifiedView") : tr("git.sideSideView")} onClick={() => setSettings({ layout: settings.layout === "split" ? "unified" : "split" })}><Icon d={settings.layout === "split" ? ICONS.unified : ICONS.split}/></button>
        <button type="button" className="git-icon-button" title={allCollapsed ? tr("git.expandAll") : tr("git.collapseAll")} aria-label={allCollapsed ? tr("git.expandAll") : tr("git.collapseAll")} onClick={() => setCollapsed(Object.fromEntries(files.map((file) => [file.path, !allCollapsed])))}><Icon d={allCollapsed ? ICONS.expand : ICONS.collapse}/></button>
        <div className="git-menu-anchor">
          <button type="button" className="git-icon-button" aria-haspopup="menu" aria-expanded={menu === "settings"} title={tr("git.diffSettings")} aria-label={tr("git.diffSettings")} onClick={() => setMenu(menu === "settings" ? null : "settings")}><Icon d={ICONS.settings}/></button>
          {menu === "settings" && (
            <div className="git-menu" role="menu">
              <p className="git-menu-title">{tr("common.view")}</p>
              <div className="git-segmented small full">
                <button type="button" aria-pressed={settings.layout === "unified"} onClick={() => setSettings({ layout: "unified" })}>{tr("git.unified")}</button>
                <button type="button" aria-pressed={settings.layout === "split"} onClick={() => setSettings({ layout: "split" })}>{tr("common.sideSide")}</button>
              </div>
              <Toggle checked={settings.hideWhitespace} onChange={(value) => setSettings({ hideWhitespace: value })}>{tr("git.ignoreWhitespace")}</Toggle>
              <Toggle checked={settings.wrap} onChange={(value) => setSettings({ wrap: value })}>{tr("common.wordWrap")}</Toggle>
              <Toggle checked={settings.collapsed} onChange={(value) => { setSettings({ collapsed: value }); setCollapsed({}); }}>{tr("git.collapseFilesDefault")}</Toggle>
              <Toggle checked={settings.palette === "colorblind"} onChange={(value) => setSettings({ palette: value ? "colorblind" : "standard" })}>{tr("git.colorblindFriendlyColours")}</Toggle>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <Modal variant="drawer" size="xl" phone="full" noBody hideClose as="aside" panelRef={panel} className={`git-panel palette-${settings.palette}`} label={tr("git.git", session.name)} onEscape={onEscape} onClose={onClose}>
        <header className="git-head">
          <div className="git-head-title">
            <h2>{tr("common.changes")}</h2>
            {state?.repo && <p>
              <span className="git-branch"><Icon d={ICONS.branch} size={13}/>{state.branch}{!state.onBase && state.base ? <span className="git-muted"> → {state.base}</span> : null}</span>
              {state.ahead > 0 && <span className="git-pill" title={tr("git.unpushedCommits")}>↑{state.ahead}</span>}
              {state.behind > 0 && <span className="git-pill warn" title={tr("git.behindBase")}>↓{state.behind}</span>}
              {state.dirty > 0 && <span className="git-pill accent">{tr("git.uncommitted", state.dirty)}</span>}
              {linkedPr && <button type="button" className="git-pr-chip" onClick={() => setTab("prs")}><ChecksDot checks={linkedPr.snapshot?.checks}/>#{linkedPr.number}{linkedPr.watch && <span className="git-watch-dot" title={tr("git.watched")}/>}</button>}
            </p>}
          </div>
          <div className="git-head-actions">
            <button type="button" className="git-icon-button" title={tr("common.refresh")} aria-label={tr("common.refresh")} onClick={() => { void loadState(); void loadDiff(); setCommits(null); }}><Icon d={ICONS.refresh}/></button>
            {state?.repo && <div className="git-menu-anchor">
              <button type="button" className="git-button" aria-haspopup="menu" aria-expanded={menu === "branch"} onClick={() => setMenu(menu === "branch" ? null : "branch")}>{tr("common.branch")}<Icon d={ICONS.down} size={12}/></button>
              {menu === "branch" && <BranchTools api={api} sessionId={session.id} state={state} onSend={onSend} onDone={() => { void loadState(); void loadDiff(); }}/>}
            </div>}
            {state?.repo && <button type="button" className="git-button primary" disabled={!state.dirty && !state.ahead && (state.onBase || Boolean(state.branchPr))} onClick={() => setShip(true)} title={tr("git.commitPushPrOneClick")}>{state.dirty ? tr("git.commit") : state.ahead ? tr("git.push") : tr("git.publish")}</button>}
            <button type="button" className="git-icon-button" aria-label={tr("common.close")} onClick={onClose}>×</button>
          </div>
        </header>
        <nav className="git-tabs" role="tablist" aria-label={tr("git.gitViews")}>
          {[["changes", tr("git.diff")], ["files", tr("common.files")], ["prs", tr("common.pullRequests")]].map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>{label}{value === "changes" && files.length > 0 && <b>{files.length}</b>}{value === "prs" && state?.links?.length > 0 && <b>{state.links.length}</b>}</button>)}
        </nav>
        {error && <p className="git-error git-pad" role="alert">{error}</p>}
        {!state && !error && <NoyauLoading size={40} label={tr("common.loading")}/>}
        {state && !state.repo && <p className="git-empty">{tr("git.agentsFolderNotGitRepository")}</p>}

        {state?.repo && tab === "changes" && (
          <div className="git-changes">
            {sourceBar}
            {searchOpen && (
              <div className="git-search">
                <Icon d={ICONS.search} size={14}/>
                <input ref={search} type="search" value={query} placeholder={tr("git.searchDiff")} aria-label={tr("git.searchDiff")} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); goHit(event.shiftKey ? -1 : 1); } if (event.key === "Escape") { event.preventDefault(); setSearchOpen(false); setQuery(""); } }}/>
                <span className="git-muted">{query ? (totalHits ? `${hit >= 0 ? hit + 1 : 0}/${totalHits}` : tr("common.noResults")) : ""}</span>
                <button type="button" className="git-icon-button" aria-label={tr("git.previousMatch")} disabled={!totalHits} onClick={() => goHit(-1)}><Icon d={ICONS.up} size={14}/></button>
                <button type="button" className="git-icon-button" aria-label={tr("git.nextMatch")} disabled={!totalHits} onClick={() => goHit(1)}><Icon d={ICONS.down} size={14}/></button>
              </div>
            )}
            {source === "turn" && diff?.turn && <div className="git-context">
              <span>{diff.turn.all ? tr("git.allTurnsSince", diff.turn.prompt?.slice(0, 80) || tr("git.firstMessage")) : <>{tr("git.turn2", diff.turn.index)}{diff.turn.prompt ? <> · <q>{diff.turn.prompt.slice(0, 120)}</q></> : null}</>}</span>
              <span className="git-muted">{relativeTime(diff.turn.at, Date.now(), { showSeconds: true })}{diff.turn.last && !diff.turn.all ? ` · ${tr("common.progress2")}` : ""}</span>
              {diff.turnCommit && (
                <button type="button" className="git-turn-commit" onClick={() => { setSource("commit"); setRef(diff.turnCommit.hash); setCollapsed({}); }}>
                  <code>{diff.turnCommit.short}</code>
                  <span>{diff.turnCommit.subject}</span>
                </button>
              )}
              {diff.excluded?.length > 0 && <span className="git-muted" title={diff.excluded.join("\n")}>{tr("git.filesMergeHidden", diff.excluded.length)}</span>}
            </div>}
            {source === "commit" && diff?.commit && <div className="git-context"><code className="git-mono">{diff.commit.short}</code><span>{diff.commit.subject}</span><span className="git-muted">{diff.commit.author} · {relativeTime(diff.commit.date)}</span></div>}
            <div className="git-body">
              {files.length > 0 && <nav className="git-tree" aria-label={tr("git.changedFiles")}><Tree node={tree} active={active} onPick={jump} commented={commented}/></nav>}
              <div className="git-files" ref={scroller}>
                {loading && !diff && <NoyauLoading size={36} label={tr("common.loading")}/>}
                {diff && !files.length && !loading && (
                  <div className="git-empty">
                    <p>{source === "turn" ? (turns.length ? tr("git.noFileChangedDuringTurn") : tr("git.turnsRecordedEachTimeMessage")) : source === "uncommitted" ? tr("git.nothingUncommitted") : source === "base" ? tr("git.noDifference", state.base || "HEAD") : tr("git.commitChangesNoFiles")}</p>
                    {source !== "uncommitted" && state?.dirty > 0 && <button type="button" className="git-button" onClick={() => { setSource("uncommitted"); setRef(""); }}>{tr("git.uncommitted", state.dirty)}</button>}
                  </div>
                )}
                {files.length > 0 && <select className="git-select git-jump" value={active || ""} onChange={(event) => jump(event.target.value)} aria-label={tr("git.goFile")}><option value="" disabled>{tr("git.goFile2")}</option>{files.map((file) => <option key={file.path} value={file.path}>{file.path}</option>)}</select>}
                {files.map((file, index) => (
                  <React.Fragment key={file.path}>
                    {isNoise(file) && (index === 0 || !isNoise(files[index - 1])) && <p className="git-section-label">{tr("git.generatedFiles")}</p>}
                    <DiffFile file={file} layout={settings.layout} wrap={settings.wrap} query={query} refLabel={refLabel}
                      collapsed={isCollapsed(file)} onToggle={() => setCollapsed((current) => ({ ...current, [file.path]: !isCollapsed(file) }))}
                      viewed={viewed.has(file)} changedSinceViewed={viewed.changed(file)} onViewed={(value) => { viewed.set(file, value); setViewedTick((tick) => tick + 1); setCollapsed((current) => { const next = { ...current }; delete next[file.path]; return next; }); }}
                      comments={comments.filter((comment) => comment.file === file.path)} onComment={addComment} onRemoveComment={removeComment}
                      onOpenFile={(path) => { setFilePath(path); setTab("files"); }}/>
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>
        )}
        {state?.repo && tab === "files" && <FileViewer api={api} base={base} path={filePath} onPath={setFilePath} wrap={settings.wrap} comments={comments} onComment={addComment} onRemoveComment={removeComment}
          refs={[{ value: "HEAD", label: tr("git.lastCommitHead") }, ...(state.base && !state.onBase ? [{ value: state.base, label: tr("git.base", state.base) }] : []), ...(diff?.commit ? [{ value: diff.commit.hash, label: tr("git.commit2", diff.commit.short) }] : [])]}/>}
        {state?.repo && tab === "prs" && <PrTab api={api} base={base} state={state} onSend={onSend} onInsert={onInsert} onRefresh={loadState} settings={settings} initial={initialPr} request={request}/>}

        {(comments.length > 0 || flash) && tab !== "prs" && (
          <footer className="git-review-bar">
            {flash ? <p className="git-ok" role="status">{flash}</p> : <>
              <span className="git-review-count">{comments.length === 1 ? tr("git.1Comment") : tr("git.comments", comments.length)}<button type="button" className="git-link" onClick={() => setComments([])}>{tr("common.clear")}</button></span>
              <input value={note} onChange={(event) => setNote(event.target.value)} placeholder={tr("git.generalCommentOptional")} aria-label={tr("git.generalComment")}/>
              {onInsert && <button type="button" className="git-button" onClick={() => sendReview(false)} title={tr("git.addsCommentsMessageBeingWritten")}>{tr("git.intoComposer")}</button>}
              <button type="button" className="git-button primary" onClick={() => sendReview(true)}>{tr("common.sendAgent")}</button>
            </>}
          </footer>
        )}
        {ship && state && <ShipDialog api={api} base={base} state={state} onClose={() => setShip(false)} onDone={() => { void loadState(); void loadDiff(); setCommits(null); }}/>}
    </Modal>
  );
}
