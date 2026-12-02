// SPDX-License-Identifier: AGPL-3.0-only
// Panneau Git d'un fil: diff par tour / non commité / branche / commit, visionneuse, PR, commit+push+PR.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./git-panel.css";
import { tr } from "./i18n.js";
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
        aria-label={tr("Commit")}
        title={tooltip}
        onClick={() => setOpen((prev) => !prev)}
      >
        <code className="git-commit-hash">{selected.short}</code>
        <span className="git-commit-subject">{selected.subject}</span>
        {rel && <span className="git-commit-age">{rel}</span>}
        {!selected.pushed && <span className="git-pill warn">{tr("non poussé")}</span>}
        <Icon d={ICONS.down} size={14} />
      </button>
      {open && (
        <div className="git-commit-menu" role="listbox" aria-label={tr("Commit")}>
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
                  {!commit.pushed && <span className="git-pill warn">{tr("non poussé")}</span>}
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

const SOURCES = [["turn", "Par tour"], ["uncommitted", "Non commité"], ["base", "Branche"], ["commit", "Commits"]];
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
          {commented.has(file.path) && <b className="git-dot" aria-label={tr("Remarques")}/>}
          <i className="add">{file.added || ""}</i><i className="del">{file.removed || ""}</i>
        </button>
      ))}
    </>
  );
}

function Toggle({ checked, onChange, children }) {
  return <label className="git-menu-row"><span>{children}</span><input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)}/></label>;
}

// Outils de branche: aperçu en direct, annuler / rétablir, retour arrière, fusion locale (routes /changes existantes).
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
      <p className="git-menu-title">{tr("Aperçu en direct")}</p>
      <div className="git-menu-line">
        {!preview?.running && <button type="button" className="git-button" onClick={() => void act("preview", () => api(`${url}/preview`, { method: "POST", body: "{}" }).then((value) => { setPreview(value); return value; }), () => tr("Aperçu lancé."))}>{preview?.state === "exited" ? tr("Relancer") : tr("Lancer l'aperçu")}</button>}
        {preview?.state === "starting" && <span className="git-note">{tr("Démarrage de « {0} » sur le port {1}…", preview.script, preview.port)}</span>}
        {preview?.state === "ready" && <a className="git-button" href={href} target="_blank" rel="noreferrer">{tr("Ouvrir l'aperçu")} ↗</a>}
        {preview?.running && <button type="button" className="git-link" onClick={() => void api(`${url}/preview`, { method: "DELETE" }).then(setPreview)}>{tr("Arrêter")}</button>}
      </div>
      <p className="git-menu-title">{tr("Branche")}</p>
      {state.dirty > 0 && <button type="button" className="git-menu-item" disabled={Boolean(busy)} onClick={() => void act("discard", () => post("changes/discard"), () => tr("Modifications non commitées mises de côté, récupérables."), tr("Annuler les {0} modifications non commitées de l'agent ? Elles sont mises de côté (git stash) et restent récupérables ici.", state.dirty))}>{tr("Annuler les modifications non commitées")}</button>}
      {info?.undo?.discard && <button type="button" className="git-menu-item" disabled={Boolean(busy)} onClick={() => void act("restore", () => post("changes/discard/restore"), () => tr("Rétabli."))}>{tr("Rétablir les modifications annulées")}</button>}
      {info?.undo?.rewind && <button type="button" className="git-menu-item" disabled={Boolean(busy)} onClick={() => void act("unrewind", () => post("changes/rewind/restore"), () => tr("Rétabli."))}>{tr("Annuler le retour arrière (revenir à {0})", info.undo.rewindTo)}</button>}
      {!state.onBase && state.behind > 0 && <button type="button" className="git-menu-item" onClick={() => { onSend(tr("Mets ta branche {0} à jour avec {1} (rebase ou merge), résous les conflits, relance les tests et commite.", state.branch, state.base)); setResult({ ok: tr("Demande envoyée à l'agent.") }); }}>{tr("Faire mettre à jour avec {0} ({1} en retard)", state.base, state.behind)}</button>}
      {!state.onBase && state.base && <button type="button" className="git-menu-item" disabled={Boolean(busy) || state.dirty > 0 || !info?.commits?.length} title={state.dirty ? tr("L'agent doit d'abord commiter") : ""} onClick={() => void act("merge", () => post("changes/merge"), (value) => tr("Fusionné dans {0} ({1}).", value.base, value.commit) + (value.pushed ? ` ${tr("Poussé.")}` : value.pushError ? ` ${tr("Poussée impossible : {0}", value.pushError)}` : ""), `${tr("Fusionner {0} dans {1} ?", state.branch, state.base)}\n${tr("La branche {0} sera ensuite poussée si elle suit un dépôt distant.", state.base)}`)}>{tr("Fusionner localement dans {0}", state.base)}</button>}
      {result?.ok && <p className="git-ok">{result.ok}</p>}
      {result?.error && <p className="git-error">{result.error}{result.conflict && <> <button type="button" className="git-link" onClick={() => onSend(tr("Ta branche {0} entre en conflit avec {1}. Mets-la à jour avec {1}, résous les conflits, relance les tests et commite.", state.branch, state.base))}>{tr("Le demander à l'agent")}</button></>}</p>}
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
  // Premier affichage: si le tour courant n'a aucun fichier modifié, montrer le non commité puis la branche.
  const fellBack = useRef(false);
  useEffect(() => {
    if (fellBack.current || !diff || diff.source !== "turn" || diff.files?.length || !state) return;
    fellBack.current = true;
    if (state.dirty) setSource("uncommitted"); else if (!state.onBase) setSource("base");
  }, [diff, state]);
  // Rafraîchissement discret pendant que l'agent travaille.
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
  const refLabel = source === "commit" ? diff?.commit?.short : source === "turn" ? (diff?.turn?.all ? tr("tous les tours") : diff?.turn ? tr("tour {0}", diff.turn.index) : null) : null;

  const jump = (path) => {
    setActive(path);
    setCollapsed((current) => ({ ...current, [path]: false }));
    requestAnimationFrame(() => scroller.current?.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  // Ouverture demandée par le fil (noyau:open-diff), aussi quand le panneau est déjà ouvert.
  const wanted = useMemo(() => repoRelative(initialPath, state?.top), [initialPath, state?.top]);
  const served = useRef(null);
  useEffect(() => { setTab(initialTab); }, [initialTab, initialPath, request]);
  // "Commiter et pousser d'abord" from the Work-on-it dialog: open the ship dialog once the repo state is known.
  const shipServed = useRef(null);
  useEffect(() => {
    if (!initialShip || !state?.repo || shipServed.current === request) return;
    shipServed.current = request;
    setShip(true);
  }, [initialShip, state?.repo, request]);
  useEffect(() => {
    const key = `${request}|${initialPath}`;
    if (!initialPath || !state || served.current === key) return;
    if (!wanted) { served.current = key; if (state.top) { setFlash(tr("Ce fichier est hors du dépôt.")); setTimeout(() => setFlash(""), 3500); } return; }
    setFilePath(wanted);
    if (!diff || loading) return;
    served.current = key;
    if (diff.files?.some((file) => file.path === wanted)) jump(wanted);
    else if (initialTab === "changes") setTab("files");
  }, [initialPath, wanted, state, diff, loading, initialTab, request]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recherche Ctrl+F dans le diff: les fichiers concernés s'ouvrent, Entrée passe au résultat suivant.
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
    const text = reviewText(comments, { note, intro: tr("Relecture du diff :") });
    if (now || !onInsert) onSend(text); else onInsert(text);
    setComments([]); setNote("");
    setFlash(now || !onInsert ? tr("Remarques envoyées à l'agent.") : tr("Remarques ajoutées au composeur."));
    setTimeout(() => setFlash(""), 3500);
  };
  const addComment = (comment) => setComments((list) => [...list, comment]);
  const removeComment = (id) => setComments((list) => list.filter((comment) => comment.id !== id));
  const allCollapsed = files.length > 0 && files.every(isCollapsed);
  const turns = diff?.turns || [];
  const linkedPr = state?.links?.find((link) => link.state === "OPEN" || !link.state) || null;

  const sourceBar = (
    <div className="git-source-bar">
      <div className="git-segmented" role="tablist" aria-label={tr("Source du diff")}>
        {SOURCES.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={source === value} disabled={value === "base" && state && state.onBase && !state.upstream} onClick={() => { setSource(value); setRef(""); setCollapsed({}); }}>{tr(label)}</button>)}
      </div>
      {source === "turn" && (
        <span className="git-turn-controls">
          {turns.length > 0 && (
            <select className="git-select" value={ref || turns[turns.length - 1].id} onChange={(event) => setRef(event.target.value)} aria-label={tr("Tour")}>
              <option value="all">{tr("Tous les tours ({0})", turns.length)}</option>
              {[...turns].reverse().map((turn) => <option key={turn.id} value={turn.id}>{tr("Tour {0}", turn.index)} · {relativeTime(turn.at, Date.now(), { showSeconds: true })}{turn.prompt ? ` · ${turn.prompt.slice(0, 60)}` : ""}</option>)}
            </select>
          )}
          <span className="git-turn-info-wrap">
            <button
              type="button"
              className="git-icon-button git-turn-info-btn"
              aria-expanded={turnInfoOpen}
              aria-label={tr("À propos des tours")}
              title={tr("Un tour correspond aux modifications faites par l’agent entre un message envoyé depuis Noyau et le suivant (ou l’état actuel).")}
              onClick={() => setTurnInfoOpen((open) => !open)}
            >
              i
            </button>
            {turnInfoOpen && (
              <div className="git-turn-popover" role="note">
                {tr("Un tour correspond aux modifications faites par l’agent entre un message envoyé depuis Noyau et le suivant (ou l’état actuel).")}
              </div>
            )}
          </span>
        </span>
      )}
      {source === "commit" && commits && (
        <CommitDropdown commits={commits} value={ref} onChange={setRef} />
      )}
      <span className="git-spacer"/>
      <span className="git-totals">{files.length === 1 ? tr("1 fichier") : tr("{0} fichiers", files.length)} <i className="add">+{totals.added}</i> <i className="del">−{totals.removed}</i></span>
      <div className="git-toolbar">
        <button type="button" className="git-icon-button" aria-pressed={searchOpen} title={tr("Chercher dans le diff (Ctrl+F)")} aria-label={tr("Chercher dans le diff")} onClick={() => { setSearchOpen(!searchOpen); requestAnimationFrame(() => search.current?.focus()); }}><Icon d={ICONS.search}/></button>
        <button type="button" className="git-icon-button" title={settings.layout === "split" ? tr("Vue unifiée") : tr("Vue côte à côte")} aria-label={settings.layout === "split" ? tr("Vue unifiée") : tr("Vue côte à côte")} onClick={() => setSettings({ layout: settings.layout === "split" ? "unified" : "split" })}><Icon d={settings.layout === "split" ? ICONS.unified : ICONS.split}/></button>
        <button type="button" className="git-icon-button" title={allCollapsed ? tr("Tout déplier") : tr("Tout replier")} aria-label={allCollapsed ? tr("Tout déplier") : tr("Tout replier")} onClick={() => setCollapsed(Object.fromEntries(files.map((file) => [file.path, !allCollapsed])))}><Icon d={allCollapsed ? ICONS.expand : ICONS.collapse}/></button>
        <div className="git-menu-anchor">
          <button type="button" className="git-icon-button" aria-haspopup="menu" aria-expanded={menu === "settings"} title={tr("Réglages du diff")} aria-label={tr("Réglages du diff")} onClick={() => setMenu(menu === "settings" ? null : "settings")}><Icon d={ICONS.settings}/></button>
          {menu === "settings" && (
            <div className="git-menu" role="menu">
              <p className="git-menu-title">{tr("Affichage")}</p>
              <div className="git-segmented small full">
                <button type="button" aria-pressed={settings.layout === "unified"} onClick={() => setSettings({ layout: "unified" })}>{tr("Unifié")}</button>
                <button type="button" aria-pressed={settings.layout === "split"} onClick={() => setSettings({ layout: "split" })}>{tr("Côte à côte")}</button>
              </div>
              <Toggle checked={settings.hideWhitespace} onChange={(value) => setSettings({ hideWhitespace: value })}>{tr("Ignorer les espaces")}</Toggle>
              <Toggle checked={settings.wrap} onChange={(value) => setSettings({ wrap: value })}>{tr("Retour à la ligne")}</Toggle>
              <Toggle checked={settings.collapsed} onChange={(value) => { setSettings({ collapsed: value }); setCollapsed({}); }}>{tr("Fichiers repliés par défaut")}</Toggle>
              <Toggle checked={settings.palette === "colorblind"} onChange={(value) => setSettings({ palette: value ? "colorblind" : "standard" })}>{tr("Couleurs pour daltoniens")}</Toggle>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <Modal variant="drawer" size="xl" phone="full" noBody hideClose as="aside" panelRef={panel} className={`git-panel palette-${settings.palette}`} label={tr("Git de {0}", session.name)} onEscape={onEscape} onClose={onClose}>
        <header className="git-head">
          <div className="git-head-title">
            <h2>{tr("Changements")}</h2>
            {state?.repo && <p>
              <span className="git-branch"><Icon d={ICONS.branch} size={13}/>{state.branch}{!state.onBase && state.base ? <span className="git-muted"> → {state.base}</span> : null}</span>
              {state.ahead > 0 && <span className="git-pill" title={tr("Commits non poussés")}>↑{state.ahead}</span>}
              {state.behind > 0 && <span className="git-pill warn" title={tr("En retard sur la base")}>↓{state.behind}</span>}
              {state.dirty > 0 && <span className="git-pill accent">{tr("{0} non commités", state.dirty)}</span>}
              {linkedPr && <button type="button" className="git-pr-chip" onClick={() => setTab("prs")}><ChecksDot checks={linkedPr.snapshot?.checks}/>#{linkedPr.number}{linkedPr.watch && <span className="git-watch-dot" title={tr("Surveillée")}/>}</button>}
            </p>}
          </div>
          <div className="git-head-actions">
            <button type="button" className="git-icon-button" title={tr("Actualiser")} aria-label={tr("Actualiser")} onClick={() => { void loadState(); void loadDiff(); setCommits(null); }}><Icon d={ICONS.refresh}/></button>
            {state?.repo && <div className="git-menu-anchor">
              <button type="button" className="git-button" aria-haspopup="menu" aria-expanded={menu === "branch"} onClick={() => setMenu(menu === "branch" ? null : "branch")}>{tr("Branche")}<Icon d={ICONS.down} size={12}/></button>
              {menu === "branch" && <BranchTools api={api} sessionId={session.id} state={state} onSend={onSend} onDone={() => { void loadState(); void loadDiff(); }}/>}
            </div>}
            {state?.repo && <button type="button" className="git-button primary" disabled={!state.dirty && !state.ahead && (state.onBase || Boolean(state.branchPr))} onClick={() => setShip(true)} title={tr("Commit, push et PR en un clic")}>{state.dirty ? tr("Commiter") : state.ahead ? tr("Pousser") : tr("Publier")}</button>}
            <button type="button" className="git-icon-button" aria-label={tr("Fermer")} onClick={onClose}>×</button>
          </div>
        </header>
        <nav className="git-tabs" role="tablist" aria-label={tr("Vues Git")}>
          {[["changes", tr("Diff")], ["files", tr("Fichiers")], ["prs", tr("Pull requests")]].map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>{label}{value === "changes" && files.length > 0 && <b>{files.length}</b>}{value === "prs" && state?.links?.length > 0 && <b>{state.links.length}</b>}</button>)}
        </nav>
        {error && <p className="git-error git-pad" role="alert">{error}</p>}
        {!state && !error && <NoyauLoading size={40} label={tr("Chargement…")}/>}
        {state && !state.repo && <p className="git-empty">{tr("Le dossier de cet agent n'est pas un dépôt git.")}</p>}

        {state?.repo && tab === "changes" && (
          <div className="git-changes">
            {sourceBar}
            {searchOpen && (
              <div className="git-search">
                <Icon d={ICONS.search} size={14}/>
                <input ref={search} type="search" value={query} placeholder={tr("Chercher dans le diff")} aria-label={tr("Chercher dans le diff")} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); goHit(event.shiftKey ? -1 : 1); } if (event.key === "Escape") { event.preventDefault(); setSearchOpen(false); setQuery(""); } }}/>
                <span className="git-muted">{query ? (totalHits ? `${hit >= 0 ? hit + 1 : 0}/${totalHits}` : tr("Aucun résultat")) : ""}</span>
                <button type="button" className="git-icon-button" aria-label={tr("Résultat précédent")} disabled={!totalHits} onClick={() => goHit(-1)}><Icon d={ICONS.up} size={14}/></button>
                <button type="button" className="git-icon-button" aria-label={tr("Résultat suivant")} disabled={!totalHits} onClick={() => goHit(1)}><Icon d={ICONS.down} size={14}/></button>
              </div>
            )}
            {source === "turn" && diff?.turn && <div className="git-context">
              <span>{diff.turn.all ? tr("Tous les tours depuis « {0} »", diff.turn.prompt?.slice(0, 80) || tr("le premier message")) : <>{tr("Tour {0}", diff.turn.index)}{diff.turn.prompt ? <> · <q>{diff.turn.prompt.slice(0, 120)}</q></> : null}</>}</span>
              <span className="git-muted">{relativeTime(diff.turn.at, Date.now(), { showSeconds: true })}{diff.turn.last && !diff.turn.all ? ` · ${tr("en cours")}` : ""}</span>
              {diff.turnCommit && (
                <button type="button" className="git-turn-commit" onClick={() => { setSource("commit"); setRef(diff.turnCommit.hash); setCollapsed({}); }}>
                  <code>{diff.turnCommit.short}</code>
                  <span>{diff.turnCommit.subject}</span>
                </button>
              )}
              {diff.excluded?.length > 0 && <span className="git-muted" title={diff.excluded.join("\n")}>{tr("{0} fichiers venus d'une fusion masqués", diff.excluded.length)}</span>}
            </div>}
            {source === "commit" && diff?.commit && <div className="git-context"><code className="git-mono">{diff.commit.short}</code><span>{diff.commit.subject}</span><span className="git-muted">{diff.commit.author} · {relativeTime(diff.commit.date)}</span></div>}
            <div className="git-body">
              {files.length > 0 && <nav className="git-tree" aria-label={tr("Fichiers modifiés")}><Tree node={tree} active={active} onPick={jump} commented={commented}/></nav>}
              <div className="git-files" ref={scroller}>
                {loading && !diff && <NoyauLoading size={36} label={tr("Chargement…")}/>}
                {diff && !files.length && !loading && (
                  <div className="git-empty">
                    <p>{source === "turn" ? (turns.length ? tr("Aucun changement de fichier pendant ce tour.") : tr("Les tours sont enregistrés à chaque message envoyé à l'agent depuis Noyau.")) : source === "uncommitted" ? tr("Rien de non commité.") : source === "base" ? tr("Aucune différence avec {0}.", state.base || "HEAD") : tr("Ce commit ne change aucun fichier.")}</p>
                    {source !== "uncommitted" && state?.dirty > 0 && <button type="button" className="git-button" onClick={() => { setSource("uncommitted"); setRef(""); }}>{tr("{0} non commités", state.dirty)}</button>}
                  </div>
                )}
                {files.length > 0 && <select className="git-select git-jump" value={active || ""} onChange={(event) => jump(event.target.value)} aria-label={tr("Aller au fichier")}><option value="" disabled>{tr("Aller au fichier…")}</option>{files.map((file) => <option key={file.path} value={file.path}>{file.path}</option>)}</select>}
                {files.map((file, index) => (
                  <React.Fragment key={file.path}>
                    {isNoise(file) && (index === 0 || !isNoise(files[index - 1])) && <p className="git-section-label">{tr("Fichiers générés")}</p>}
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
          refs={[{ value: "HEAD", label: tr("Dernier commit (HEAD)") }, ...(state.base && !state.onBase ? [{ value: state.base, label: tr("Base ({0})", state.base) }] : []), ...(diff?.commit ? [{ value: diff.commit.hash, label: tr("Commit {0}", diff.commit.short) }] : [])]}/>}
        {state?.repo && tab === "prs" && <PrTab api={api} base={base} state={state} onSend={onSend} onInsert={onInsert} onRefresh={loadState} settings={settings} initial={initialPr} request={request}/>}

        {(comments.length > 0 || flash) && tab !== "prs" && (
          <footer className="git-review-bar">
            {flash ? <p className="git-ok" role="status">{flash}</p> : <>
              <span className="git-review-count">{comments.length === 1 ? tr("1 remarque") : tr("{0} remarques", comments.length)}<button type="button" className="git-link" onClick={() => setComments([])}>{tr("Effacer")}</button></span>
              <input value={note} onChange={(event) => setNote(event.target.value)} placeholder={tr("Remarque générale (facultatif)")} aria-label={tr("Remarque générale")}/>
              {onInsert && <button type="button" className="git-button" onClick={() => sendReview(false)} title={tr("Ajoute les remarques au message en cours, sans l'envoyer")}>{tr("Dans le composeur")}</button>}
              <button type="button" className="git-button primary" onClick={() => sendReview(true)}>{tr("Envoyer à l'agent")}</button>
            </>}
          </footer>
        )}
        {ship && state && <ShipDialog api={api} base={base} state={state} onClose={() => setShip(false)} onDone={() => { void loadState(); void loadDiff(); setCommits(null); }}/>}
    </Modal>
  );
}
