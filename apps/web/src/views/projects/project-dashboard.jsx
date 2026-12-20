// SPDX-License-Identifier: AGPL-3.0-only
// Project Dashboard: every figure and report the agents track for the project, grouped by board.
import React, { useCallback, useEffect, useState } from "react";
import "./project-dashboard.css";
import { LOCALE, tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { relativeDate } from "../../relative-date.js";
import { api } from "../../app/api.js";
import { useCachedView } from "../../app/view-cache.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { EmptyState } from "../../ui/empty-state.jsx";
import { Modal } from "../../ui/modal.jsx";
import { Skeleton } from "../../ui/skeleton.jsx";
import { kpiTrend } from "./kpi-trend.js";

const REFRESH_MS = 60_000;
const REPORTS_SHOWN = 8;
// A figure is a number and its unit; agents also write a short phrase, shown smaller so it stays whole.
const LONG_VALUE = 14;
// About two lines of a narrow card: a longer note is cut and opens on click.
const LONG_NOTE = 44;
const IMAGE_TYPES = ["jpg", "jpeg", "png", "webp", "gif"];

// A day without time is read as local noon: midnight UTC would show the day before west of Greenwich.
const reportTime = (date) => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T12:00:00` : date) || 0;

function reportKind(report) {
  if (report.url) return "link";
  const type = report.file.split(".").pop().toLowerCase();
  return type === "htm" ? "html" : IMAGE_TYPES.includes(type) ? "image" : type;
}

function Figure({ kpi }) {
  const [isNoteOpen, setIsNoteOpen] = useState(false);
  const trend = kpiTrend(kpi, LOCALE);
  const changed = kpi.previous ? tr("dashboard.previousValue", kpi.previous, relativeDate(Date.parse(kpi.changedAt))) : undefined;
  return (
    <li className="nykb-figure">
      <h4>{kpi.label}</h4>
      <p className={`nykb-value${kpi.value.length > LONG_VALUE ? " is-long" : ""}`}><strong>{kpi.value || "–"}</strong>{trend && <span className="nykb-trend" title={changed}>{trend}</span>}</p>
      {changed && !trend && <small className="nykb-detail">{changed}</small>}
      {kpi.note && kpi.note.length <= LONG_NOTE && <small className="nykb-detail">{kpi.note}</small>}
      {kpi.note?.length > LONG_NOTE && <button type="button" className={`nykb-note${isNoteOpen ? " is-open" : ""}`} aria-expanded={isNoteOpen} title={isNoteOpen ? undefined : kpi.note} onClick={() => setIsNoteOpen((value) => !value)}><span>{kpi.note}</span></button>}
    </li>
  );
}

function FigureGroup({ board, onOpenAgent }) {
  return (
    <section className="nykb-group" aria-label={board.title}>
      <header>
        <h3>{board.title}</h3>
        <span>
          {board.agentName && (board.agentId && onOpenAgent ? <button type="button" onClick={() => onOpenAgent(board.agentId)}>{board.agentName}</button> : <em>{board.agentName}</em>)}
          {board.updatedAt && <time dateTime={board.updatedAt}>{relativeDate(Date.parse(board.updatedAt))}</time>}
        </span>
      </header>
      <ul className="nykb-figures">{board.kpis.map((kpi) => <Figure key={kpi.label} kpi={kpi} />)}</ul>
    </section>
  );
}

function ReportRow({ report, onView }) {
  const kind = reportKind(report);
  const content = <>
    <span className="nykb-kind">{kind}</span>
    <span className="nykb-report-main"><strong>{report.title}</strong><small>{report.boardTitle}</small></span>
    <time dateTime={report.date}>{new Date(reportTime(report.date)).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" })}</time>
    <AppIcon name={report.url ? "external" : "eye"} size={14} />
  </>;
  return <li>{report.url ? <a href={report.url} target="_blank" rel="noreferrer">{content}</a> : <button type="button" onClick={() => onView(report)}>{content}</button>}</li>;
}

function ReportViewer({ report, src, onClose }) {
  const kind = reportKind(report);
  return (
    <Modal onClose={onClose} size="xl" phone="full" className="nykb-viewer" bodyClassName="nykb-viewer-body" title={report.title}
      headExtra={<Button size="sm" variant="ghost" href={src} target="_blank" rel="noreferrer">{tr("projects.newTab")}</Button>}>
      {kind === "image" ? <img src={src} alt={report.title} /> : <iframe title={report.title} src={src} sandbox={kind === "html" ? "" : undefined} />}
    </Modal>
  );
}

export default function ProjectDashboard({ project, onOpenAgent }) {
  const [data, setData] = useCachedView(`dashboard:${project.id}`, null);
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState(null);
  const [areAllShown, setAreAllShown] = useState(false);
  const load = useCallback(() => api(`/api/projects/${encodeURIComponent(project.id)}/dashboard`)
    .then((next) => { setData(next); setError(""); })
    .catch((reason) => setError(reason.message)), [project.id, setData]);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const boards = data?.boards || [];
  const groups = boards.filter((board) => board.kpis.length);
  const reports = boards.flatMap((board) => board.reports.map((report) => ({ ...report, boardId: board.id, boardTitle: board.title })))
    .sort((a, b) => reportTime(b.date) - reportTime(a.date));
  const shown = areAllShown ? reports : reports.slice(0, REPORTS_SHOWN);
  return (
    <div className="nykb">
      {error && <Banner tone="error">{error}</Banner>}
      {!data && !error && <Skeleton kind="cards" count={4} />}
      {data && !boards.length && <EmptyState title={tr("dashboard.emptyTitle")} description={tr("dashboard.emptyHelp")} />}
      {groups.map((board) => <FigureGroup key={board.id} board={board} onOpenAgent={onOpenAgent} />)}
      {reports.length > 0 && <section className="nykb-group" aria-label={tr("projects.reports")}>
        <header><h3>{tr("projects.reports")}</h3><span>{reports.length}</span></header>
        <ul className="nykb-reports">{shown.map((report) => <ReportRow key={`${report.boardId}-${report.id}`} report={report} onView={setViewing} />)}</ul>
        {reports.length > shown.length && <Button variant="ghost" block onClick={() => setAreAllShown(true)}>{tr("common.showAll", reports.length)}</Button>}
      </section>}
      {viewing && <ReportViewer report={viewing} src={`/api/projects/${encodeURIComponent(project.id)}/tracking/${encodeURIComponent(viewing.boardId)}/files/${encodeURIComponent(viewing.file)}`} onClose={() => setViewing(null)} />}
    </div>
  );
}
