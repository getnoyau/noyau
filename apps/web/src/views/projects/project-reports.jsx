// SPDX-License-Identifier: AGPL-3.0-only
// Reports tab of a project: what its agents publish, newest first, and the figures they keep up to date.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import "./project-reports.css";
import { isStaleFigure } from "../../../../../packages/shared/tracked-figures.js";
import { LOCALE, tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { relativeDate } from "../../relative-date.js";
import { api } from "../../app/api.js";
import { useCachedView } from "../../app/view-cache.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { EmptyState } from "../../ui/empty-state.jsx";
import { TextInput } from "../../ui/field.jsx";
import { Modal } from "../../ui/modal.jsx";
import { Select } from "../../ui/select.jsx";
import { Skeleton } from "../../ui/skeleton.jsx";
import { FigureDetail } from "./figure-detail.jsx";
import { kpiTrend } from "./kpi-trend.js";
import { reportTime, reportWhen } from "./report-date.js";

const REFRESH_MS = 60_000;
const REPORTS_SHOWN = 12;
// Beyond this a value is a short phrase: it goes under its label instead of facing it.
const LONG_VALUE = 14;
const IMAGE_TYPES = ["jpg", "jpeg", "png", "webp", "gif"];

const fold = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function reportKind(report) {
  if (report.url) return "link";
  const type = report.file.split(".").pop().toLowerCase();
  return type === "htm" ? "html" : IMAGE_TYPES.includes(type) ? "image" : type;
}

function ReportRow({ report, onView }) {
  const kind = reportKind(report);
  const content = <>
    <AppIcon name={kind === "link" ? "external" : kind === "image" ? "image" : "file"} size={16} />
    <span className="nykb-row-main"><strong>{report.title}</strong><small>{report.boardTitle}</small></span>
    <time dateTime={report.date} title={new Date(reportTime(report.date)).toLocaleDateString(LOCALE, { dateStyle: "long" })}>{reportWhen(report.date)}</time>
  </>;
  return <li>{report.url ? <a href={report.url} target="_blank" rel="noreferrer">{content}</a> : <button type="button" onClick={() => onView(report)}>{content}</button>}</li>;
}

function FigureRow({ figure, onView }) {
  const trend = kpiTrend(figure, LOCALE);
  const isLong = figure.value.length > LONG_VALUE;
  return (
    <li>
      <button type="button" className={`nykb-figure${isLong ? " is-long" : ""}`} onClick={() => onView(figure)}>
        <span className="nykb-row-main"><strong>{figure.label}</strong>{!isLong && figure.note && <small>{figure.note}</small>}</span>
        <span className="nykb-value"><b>{figure.value || "–"}</b>{trend && <small>{trend}</small>}</span>
      </button>
    </li>
  );
}

function FigureGroups({ figures, onView }) {
  const groups = new Map();
  for (const figure of figures) groups.set(figure.boardId, [...(groups.get(figure.boardId) || []), figure]);
  return [...groups].map(([id, list]) => (
    <section key={id} className="nykb-group" aria-label={list[0].boardTitle}>
      <header><h4>{list[0].boardTitle}</h4>{list.some((figure) => figure.updatedAt) && <time>{relativeDate(Math.max(...list.map((figure) => Date.parse(figure.updatedAt) || 0)))}</time>}</header>
      <ul className="nykb-rows">{list.map((figure) => <FigureRow key={figure.label} figure={figure} onView={onView} />)}</ul>
    </section>
  ));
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

function useReports(projectId) {
  const [data, setData] = useCachedView(`reports:${projectId}`, null);
  const [error, setError] = useState("");
  const load = useCallback(() => api(`/api/projects/${encodeURIComponent(projectId)}/reports`)
    .then((next) => { setData(next); setError(""); })
    .catch((reason) => setError(reason.message)), [projectId, setData]);
  useEffect(() => {
    load();
    const refresh = () => { if (document.visibilityState === "visible") load(); };
    const timer = setInterval(refresh, REFRESH_MS);
    // Back on the page after a while: the figures on screen are never the ones of an hour ago.
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);
  return { data, error };
}

export default function ProjectReports({ project, onOpenAgent }) {
  const { data, error } = useReports(project.id);
  const [viewing, setViewing] = useState(null);
  const [figure, setFigure] = useState(null);
  const [mission, setMission] = useState("");
  const [query, setQuery] = useState("");
  const [areAllShown, setAreAllShown] = useState(false);

  const boards = data?.boards || [];
  const { reports, followed, stale } = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const matches = (...texts) => words.every((word) => fold(texts.join(" ")).includes(word));
    const shown = boards.filter((board) => !mission || board.id === mission);
    const withBoard = (board, item) => ({ ...item, boardId: board.id, boardTitle: board.title, agentId: board.agentId });
    const figures = shown.flatMap((board) => board.kpis.map((kpi) => withBoard(board, kpi))).filter((item) => matches(item.label, item.value, item.note, item.boardTitle));
    return {
      reports: shown.flatMap((board) => board.reports.map((report) => withBoard(board, report))).filter((item) => matches(item.title, item.boardTitle)).sort((a, b) => reportTime(b.date) - reportTime(a.date)),
      followed: figures.filter((item) => !isStaleFigure(item)),
      stale: figures.filter((item) => isStaleFigure(item)),
    };
  }, [data, mission, query]);

  const hasFigures = followed.length + stale.length > 0;
  const isFiltered = Boolean(mission || query.trim());
  const clear = () => { setMission(""); setQuery(""); };
  const shownReports = areAllShown || query.trim() ? reports : reports.slice(0, REPORTS_SHOWN);
  return (
    <div className="nykb">
      {error && <Banner tone="error">{error}</Banner>}
      {!data && !error && <Skeleton kind="list" count={6} />}
      {data && !boards.length && <EmptyState title={tr("reports.emptyTitle")} description={tr("reports.emptyHelp")} />}
      {boards.length > 0 && <div className="nykb-filters">
        {boards.length > 1 && <Select label={tr("reports.filterMission")} value={mission} onChange={setMission} options={[{ value: "", label: tr("reports.allMissions") }, ...boards.map((board) => ({ value: board.id, label: board.title }))]} />}
        <TextInput type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("reports.search")} aria-label={tr("reports.search")} />
      </div>}
      {isFiltered && boards.length > 0 && !reports.length && !hasFigures && <EmptyState title={tr("reports.noMatch")} action={<Button onClick={clear}>{tr("reports.clearFilter")}</Button>} />}
      <div className={`nykb-columns${reports.length && hasFigures ? "" : " is-single"}`}>
        {reports.length > 0 && <section className="nykb-published" aria-label={tr("projects.reports")}>
          <h3>{tr("projects.reports")} <span>{reports.length}</span></h3>
          <ul className="nykb-rows">{shownReports.map((report) => <ReportRow key={`${report.boardId}-${report.id}`} report={report} onView={setViewing} />)}</ul>
          {reports.length > shownReports.length && <Button variant="ghost" block onClick={() => setAreAllShown(true)}>{tr("common.showAll", reports.length)}</Button>}
        </section>}
        {hasFigures && <section className="nykb-followed" aria-label={tr("reports.figures")}>
          <h3>{tr("reports.figures")} <span>{followed.length || ""}</span></h3>
          <FigureGroups figures={followed} onView={setFigure} />
          {stale.length > 0 && <details className="nykb-stale" open={!followed.length && !reports.length || undefined}>
            <summary><AppIcon name="chevron" size={14} /><span>{tr("reports.notUpdatedLately")}</span><b>{stale.length}</b></summary>
            <FigureGroups figures={stale} onView={setFigure} />
          </details>}
        </section>}
      </div>
      {viewing && <ReportViewer report={viewing} src={`/api/projects/${encodeURIComponent(project.id)}/tracking/${encodeURIComponent(viewing.boardId)}/files/${encodeURIComponent(viewing.file)}`} onClose={() => setViewing(null)} />}
      {figure && <FigureDetail figure={figure} onClose={() => setFigure(null)}
        onOpenAgent={figure.agentId && onOpenAgent ? () => { setFigure(null); onOpenAgent(figure.agentId); } : null}
        onSeeMission={boards.length > 1 && mission !== figure.boardId ? () => { setMission(figure.boardId); setQuery(""); setFigure(null); } : null} />}
    </div>
  );
}
