// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./project-tracking.css";
import { tr, LOCALE, trCount } from "./i18n.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import { noyauPrompt, noyauAlert } from "./dialog-host.jsx";
import { Modal } from "./ui/modal.jsx";

const COLUMNS = [
  { id: "waiting", label: tr("projects.decide") },
  { id: "inProgress", label: tr("common.progress") },
  { id: "planned", label: tr("projects.planned") },
  { id: "done", label: tr("common.doneTaskState") },
];
const REFRESH_MS = 60_000;

function ago(value) {
  if (!value) return tr("projects.never");
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60_000);
  if (minutes < 1) return tr("common.justNow");
  if (minutes < 60) return tr("common.ago", minutes, "min");
  const hours = Math.round(minutes / 60);
  if (hours < 48) return tr("common.ago", hours, "h");
  return tr("common.ago", Math.round(hours / 24), tr("common.d"));
}

function shortDate(value) {
  if (!value) return "";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
  return date.toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
}

function reportKind(report) {
  if (report.url) return "lien";
  const ext = report.file.split(".").pop().toLowerCase();
  return ext === "htm" ? "html" : ["jpg", "jpeg", "png", "webp", "gif"].includes(ext) ? "image" : ext;
}

// Go / No decision: an optional note goes with the notification to the owning agent.
function DecisionButtons({ projectId, boardId, item, api, onDone }) {
  const [busy, setBusy] = useState("");
  async function decide(decision) {
    const label = decision === "go" ? "GO" : "NON";
    const note = await noyauPrompt(tr("projects.noteAgentOptional", label, item.title), { multiline: true, confirmLabel: label });
    if (note === null) return;
    setBusy(decision);
    try {
      await api(`/api/projects/${encodeURIComponent(projectId)}/tracking/${encodeURIComponent(boardId)}/items/${encodeURIComponent(item.id)}/decision`, { method: "POST", body: JSON.stringify({ decision, note }) });
      onDone?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }
  return (
    <span className="tracking-decide">
      <button type="button" className="go" disabled={Boolean(busy)} onClick={() => decide("go")}>{busy === "go" ? "…" : tr("projects.go")}</button>
      <button type="button" className="no" disabled={Boolean(busy)} onClick={() => decide("no")}>{busy === "no" ? "…" : tr("common.no")}</button>
    </span>
  );
}

function ItemCard({ item, projectId, boardId, api, onChanged }) {
  const [open, setOpen] = useState(false);
  return (
    <article className={`tracking-item ${item.column}`}>
      <button type="button" className="tracking-item-head" onClick={() => setOpen((value) => !value)} aria-expanded={open} disabled={!item.detail}>
        <strong>{item.title}</strong>
        <small>
          {item.date && <time>{shortDate(item.date)}</time>}
          {item.decision && <b className={`tracking-verdict ${item.decision.value}`}>{item.decision.value === "go" ? tr("projects.go") : tr("common.no")} · {shortDate(item.decision.at)}</b>}
          <span className="tracking-id">#{item.id}</span>
        </small>
      </button>
      {item.detail && <p className={open ? "open" : ""}>{item.detail}</p>}
      {item.decision?.note && <p className="tracking-note">{tr("projects.note")}{" "}{item.decision.note}</p>}
      {(item.link || item.column === "waiting") && (
        <footer>
          {item.link && <a href={item.link} target="_blank" rel="noreferrer">{tr("projects.open")}</a>}
          {item.column === "waiting" && <DecisionButtons projectId={projectId} boardId={boardId} item={item} api={api} onDone={onChanged} />}
        </footer>
      )}
    </article>
  );
}

function ReportViewer({ report, src, onClose }) {
  const kind = reportKind(report);
  return (
    <Modal onClose={onClose} size="xl" phone="full" className="tracking-report-viewer" bodyClassName="tracking-report-body" title={report.title}
      headExtra={<a className="tracking-report-open" href={src} target="_blank" rel="noreferrer">{tr("projects.newTab")}</a>}>
      {kind === "image" ? <img src={src} alt={report.title} /> : <iframe title={report.title} src={src} sandbox={kind === "html" ? "" : undefined} />}
    </Modal>
  );
}

function BoardModal({ projectId, boardId, api, onClose, onOpenAgent, onChanged }) {
  const [board, setBoard] = useState(null);
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState(null);
  const [mobileColumn, setMobileColumn] = useState("waiting");
  const base = `/api/projects/${encodeURIComponent(projectId)}/tracking/${encodeURIComponent(boardId)}`;
  const load = useCallback(() => api(base).then((next) => { setBoard(next); setError(""); }).catch((reason) => setError(reason.message)), [api, base]);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  const changed = () => { load(); onChanged?.(); };
  const items = board?.items || [];
  const reports = [...(board?.reports || [])].sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0));
  const fileUrl = (report) => report.url || `${base}/files/${encodeURIComponent(report.file)}`;
  return (
    <>
    <Modal onClose={onClose} size="xl" phone="full" className="tracking-modal" bodyClassName="tracking-modal-body" title={board?.title || boardId}
      description={<span className="tracking-modal-meta">
        {board?.agentName && (board.agentId && onOpenAgent ? <button type="button" className="tracking-agent" onClick={() => { onClose(); onOpenAgent(board.agentId); }}>{board.agentName} ›</button> : <span>{board.agentName}</span>)}
        <span>{tr("projects.updated2")}{" "}{ago(board?.updatedAt)}</span>
      </span>}>
      {error && <p className="tracking-empty">{error}</p>}
      {!board && !error && <NoyauLoading size={36} label={tr("common.loading")}/>}
      {board?.objective && <p className="tracking-objective">{board.objective}</p>}
      {board?.kpis?.length > 0 && (
        <div className="tracking-kpis">
          {board.kpis.map((kpi) => <div key={kpi.label} title={kpi.note || undefined}><small>{kpi.label}</small><strong>{kpi.value}</strong>{kpi.note && <em>{kpi.note}</em>}</div>)}
        </div>
      )}
      {board && (
        <>
          <nav className="tracking-tabs" aria-label={tr("projects.columns")}>
            {COLUMNS.map((column) => {
              const count = items.filter((item) => item.column === column.id).length;
              return <button type="button" key={column.id} className={`${mobileColumn === column.id ? "active" : ""} ${column.id}`} onClick={() => setMobileColumn(column.id)}>{column.label}<b>{count}</b></button>;
            })}
          </nav>
          <div className="tracking-columns">
            {COLUMNS.map((column) => {
              const list = items.filter((item) => item.column === column.id)
                .sort((a, b) => (column.id === "done" ? Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0) : String(a.date || "9").localeCompare(String(b.date || "9"))));
              return (
                <section key={column.id} className={`tracking-column ${column.id} ${mobileColumn === column.id ? "mobile-active" : ""}`}>
                  <h4>{column.label}<b>{list.length}</b></h4>
                  {list.map((item) => <ItemCard key={item.id} item={item} projectId={projectId} boardId={boardId} api={api} onChanged={changed} />)}
                  {!list.length && <p className="tracking-empty">{tr("projects.nothingHere")}</p>}
                </section>
              );
            })}
          </div>
          <section className="tracking-reports">
            <h4>{tr("projects.reports")}<b>{reports.length}</b></h4>
            {reports.map((report) => {
              const kind = reportKind(report);
              return report.url
                ? <a key={report.id} className="tracking-report" href={report.url} target="_blank" rel="noreferrer"><span className="kind">{kind}</span><strong>{report.title}</strong><time>{shortDate(report.date)}</time><b>↗</b></a>
                : <button key={report.id} type="button" className="tracking-report" onClick={() => setViewing(report)}><span className="kind">{kind}</span><strong>{report.title}</strong><time>{shortDate(report.date)}</time><b>›</b></button>;
            })}
            {!reports.length && <p className="tracking-empty">{tr("projects.noReports")}</p>}
          </section>
        </>
      )}
    </Modal>
    {viewing && <ReportViewer report={viewing} src={fileUrl(viewing)} onClose={() => setViewing(null)} />}
    </>
  );
}

function readOpen(key) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}

export default function ProjectTracking({ project, api, onOpenAgent, storageKey, publications = null }) {
  const [data, setData] = useState(null);
  // Collapsed by default; the open/closed state is remembered per profile and per project.
  const [open, setOpen] = useState(() => (storageKey ? readOpen(storageKey) : false));
  const toggle = (event) => {
    const next = event.currentTarget.open;
    setOpen(next);
    try { if (storageKey) localStorage.setItem(storageKey, next ? "1" : "0"); } catch {}
  };
  const [error, setError] = useState("");
  const [openBoard, setOpenBoard] = useState(null);
  const load = useCallback(() => api(`/api/projects/${encodeURIComponent(project.id)}/tracking`)
    .then((next) => { setData(next); setError(""); })
    .catch((reason) => setError(reason.message)), [api, project.id]);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  const boards = data?.boards || [];
  const waiting = data?.waiting || [];
  if (!boards.length && !publications && !error) return data ? <div className="pw-section-empty"><strong>{tr("projects.noTrackingBoard")}</strong><p>{tr("projects.whenGiveMissionAutonomousAgent")}</p></div> : null;
  const parts = [boards.length ? `${boards.length} tableau${boards.length > 1 ? "x" : ""}` : null, publications ? "publications" : null].filter(Boolean).join(" · ");
  return (
    <details className="project-modules project-tracking" open={open} onToggle={toggle}>
      <summary>
        <span>{tr("projects.planning")}</span>
        <small>{waiting.length > 0 && <em className="tracking-pending">{trCount(waiting.length, "projects.decisionMake", "projects.decisionsMake")}</em>}{parts}</small>
        <b>›</b>
      </summary>
      <div className="tracking-body">
        {error && <p className="tracking-empty">{error}</p>}
        {waiting.length > 0 && (
          <section className="tracking-waiting">
            <h4>{tr("projects.pendingDecisions")}<b>{waiting.length}</b></h4>
            {waiting.map((item) => (
              <article key={`${item.boardId}-${item.id}`} className="tracking-waiting-item">
                <div>
                  <button type="button" className="tracking-waiting-board" onClick={() => setOpenBoard(item.boardId)}>{item.boardTitle}{item.agentName ? ` · ${item.agentName}` : ""}</button>
                  <strong>{item.title}</strong>
                  {item.detail && <p title={tr("projects.showAll")} onClick={(event) => event.currentTarget.classList.toggle("open")}>{item.detail}</p>}
                  {item.link && <a href={item.link} target="_blank" rel="noreferrer">{tr("projects.open")}</a>}
                </div>
                <DecisionButtons projectId={project.id} boardId={item.boardId} item={item} api={api} onDone={load} />
              </article>
            ))}
          </section>
        )}
        <section className="tracking-boards">
          {publications}
          {boards.map((board) => (
            <button type="button" key={board.id} className="tracking-board" onClick={() => setOpenBoard(board.id)}>
              <span className="tracking-board-title"><strong>{board.title}</strong><small>{board.agentName ? `${board.agentName} · ` : ""}{ago(board.updatedAt)}</small></span>
              <span className="tracking-counts">
                {COLUMNS.map((column) => <i key={column.id} className={`${column.id} ${board.counts[column.id] ? "" : "zero"}`} title={column.label}>{board.counts[column.id]}</i>)}
              </span>
              <b>›</b>
            </button>
          ))}
          {boards.length > 0 && <p className="tracking-legend">{COLUMNS.map((column) => <span key={column.id} className={column.id}>{column.label}</span>)}</p>}
        </section>
      </div>
      {openBoard && <BoardModal projectId={project.id} boardId={openBoard} api={api} onOpenAgent={onOpenAgent} onChanged={load} onClose={() => setOpenBoard(null)} />}
    </details>
  );
}
