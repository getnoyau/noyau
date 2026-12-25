// SPDX-License-Identifier: AGPL-3.0-only
// One slider for the memory agents receive, from the most economical to the most complete.
import React, { useEffect, useRef, useState } from "react";
import { DEFAULT_MEMORY_LEVEL, isMemoryLevel, MEMORY_LEVELS, memoryBudgets } from "../../../../packages/shared/memory-levels.js";
import { AppIcon } from "../app-icon.jsx";
import { LOCALE, tr } from "../i18n.js";
import { SettingRowPending } from "./setting-row-pending.jsx";
import "./memory-level-setting.css";

const NAMES = {
  saver: () => tr("memoryLevel.saver"),
  light: () => tr("memoryLevel.light"),
  balanced: () => tr("memoryLevel.balanced"),
  rich: () => tr("memoryLevel.rich"),
  complete: () => tr("memoryLevel.complete"),
};
const count = (tokens) => new Intl.NumberFormat(LOCALE).format(tokens);

export function MemoryLevelSetting({ api }) {
  const [value, setValue] = useState(null);
  const [draft, setDraft] = useState(null);
  const sending = useRef(null); // the level on its way to the server
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  useEffect(() => { api("/api/config/memory-level").then(setValue).catch((failure) => setLoadError(failure.message)); }, [api]);
  if (!value) return <SettingRowPending icon="archive" title={tr("memoryLevel.title")} error={loadError} />;
  const isLocked = value.admin === false;
  const level = draft || (isMemoryLevel(value.level) ? value.level : DEFAULT_MEMORY_LEVEL);
  const budgets = memoryBudgets(level);
  // The slider moves freely; the choice is sent once it is released.
  const commit = async () => {
    if (!draft || draft === sending.current) return;
    if (!sending.current && draft === value.level) return setDraft(null);
    const sent = draft;
    sending.current = sent;
    setError("");
    try {
      const next = await api("/api/config/memory-level", { method: "PUT", body: JSON.stringify({ level: sent }) });
      if (sending.current === sent) setValue((current) => ({ ...current, ...next }));
    } catch (failure) { if (sending.current === sent) setError(failure.message); } finally {
      if (sending.current === sent) sending.current = null;
      // A choice made meanwhile stays, and goes when it is released.
      setDraft((current) => (current === sent ? null : current));
    }
  };
  return (
    <article className="setting-memory">
      <span className="setting-symbol"><AppIcon name="archive"/></span>
      <div>
        <strong>{tr("memoryLevel.title")}</strong>
        <small>{tr("memoryLevel.help")}</small>
        <small>{tr("memoryLevel.budget", count(budgets.launch), count(budgets.handover))}</small>
        {isLocked && <small>{tr("settings.setAdministrator")}</small>}
        {error && <small className="error-text" role="alert">{error}</small>}
      </div>
      <div className="memory-level">
        <output>{NAMES[level]()}{level === DEFAULT_MEMORY_LEVEL ? ` · ${tr("memoryLevel.recommended")}` : ""}</output>
        <input type="range" min="0" max={MEMORY_LEVELS.length - 1} step="1" value={MEMORY_LEVELS.findIndex((item) => item.id === level)} disabled={isLocked}
          aria-label={tr("memoryLevel.title")} aria-valuetext={NAMES[level]()}
          onChange={(event) => setDraft(MEMORY_LEVELS[Number(event.target.value)].id)} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
        <span className="memory-level-ends" aria-hidden="true"><span>{tr("memoryLevel.cheaper")}</span><span>{tr("memoryLevel.fuller")}</span></span>
      </div>
    </article>
  );
}
