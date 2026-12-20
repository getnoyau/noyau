// SPDX-License-Identifier: AGPL-3.0-only
// One tracked figure in a window: its value, its note in full, and every earlier value.
import React from "react";
import { LOCALE, tr } from "../../i18n.js";
import { Modal } from "../../ui/modal.jsx";
import { relativeDate } from "../../relative-date.js";
import { kpiSeries, kpiTrend } from "./kpi-trend.js";

const CHART = { width: 560, height: 120, pad: 8 };
const exactDate = (at) => new Date(at).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" });

function HistoryChart({ label, series }) {
  const { width, height, pad } = CHART;
  const start = Date.parse(series[0].at);
  const span = Date.parse(series.at(-1).at) - start || 1;
  const numbers = series.map((point) => point.number);
  const low = Math.min(...numbers);
  const range = Math.max(...numbers) - low || 1;
  const points = series.map((point) => ({
    ...point,
    x: pad + ((Date.parse(point.at) - start) / span) * (width - 2 * pad),
    y: height - pad - ((point.number - low) / range) * (height - 2 * pad),
  }));
  return (
    <svg className="nykb-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={tr("reports.historyChart", label, series[0].value, series.at(-1).value)}>
      <polyline points={points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")} />
      {points.map((point) => <g key={point.at}><circle cx={point.x} cy={point.y} r="4" /><circle className="nykb-chart-hit" cx={point.x} cy={point.y} r="14"><title>{`${point.value} · ${exactDate(point.at)}`}</title></circle></g>)}
    </svg>
  );
}

export function FigureDetail({ figure, onClose, onOpenAgent, onSeeMission }) {
  const trend = kpiTrend(figure, LOCALE);
  const history = figure.history || [];
  const series = kpiSeries(history);
  const updated = figure.updatedAt ? `${tr("projects.updated2")} ${relativeDate(Date.parse(figure.updatedAt))}` : tr("reports.notDated");
  return (
    <Modal onClose={onClose} size="md" phone="full" className="nykb-detail-window" title={figure.label} description={[figure.boardTitle, updated].filter(Boolean).join(" · ")}
      actions={[
        onSeeMission && { key: "mission", label: tr("reports.seeMission"), onClick: onSeeMission },
        onOpenAgent && { key: "agent", label: tr("reports.openAgent"), onClick: onOpenAgent },
      ].filter(Boolean)}>
      <p className="nykb-detail-value"><strong>{figure.value || "–"}</strong>{trend && <span>{trend}</span>}</p>
      {figure.previous && <p className="nykb-detail-previous">{tr("reports.previousValue", figure.previous, relativeDate(Date.parse(figure.changedAt)))}</p>}
      {figure.note && <p className="nykb-detail-note">{figure.note}</p>}
      <h3>{tr("reports.history")}</h3>
      {series.length > 0 && <HistoryChart label={figure.label} series={series} />}
      {history.length > 1
        ? <ul className="nykb-history">{[...history].reverse().map((point) => <li key={point.at}><strong>{point.value || "–"}</strong><time dateTime={point.at}>{exactDate(point.at)}</time></li>)}</ul>
        : <p className="nykb-detail-previous">{tr("reports.historyEmpty")}</p>}
    </Modal>
  );
}
