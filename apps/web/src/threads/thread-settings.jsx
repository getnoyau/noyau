// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr, LOCALE } from "../i18n.js";
import { parseSnooze, snoozeKey, wakeLabel, DEFAULT_SNOOZE_PRESETS } from "../../../../packages/shared/snooze-time.js";
import { snoozeLabel } from "./snooze-label.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { Chip } from "../ui/chip.jsx";
import { setThreadSettings, useThreadSettings, showThreadToast } from "./thread-actions.js";

// Items of the "Threads" settings section (rendered in SettingsSection): auto-resolve, pause presets, "Working" section.
export function ThreadSettingsPanel({ api }) {
  const settings = useThreadSettings();
  const [draft, setDraft] = useState("");
  const parsed = draft.trim() ? parseSnooze(draft) : null;

  async function save(changes) {
    const previous = settings;
    setThreadSettings(changes);
    try { const result = await api("/api/thread-settings", { method: "PUT", body: JSON.stringify({ ...previous, ...changes }) }); if (result?.settings) setThreadSettings(result.settings); }
    catch (error) { setThreadSettings(previous); showThreadToast(error.message, "error"); }
  }
  const presets = settings.snoozePresets || [];
  const addPreset = (event) => {
    event.preventDefault();
    const key = snoozeKey(draft);
    if (!parsed || !key || presets.includes(key) || presets.length >= 8) return;
    save({ snoozePresets: [...presets, key] });
    setDraft("");
  };

  return (
    <>
      <article className="setting-select-row">
        <span className="setting-symbol">✓</span>
        <div><strong>{tr("threads.autoSettle")}</strong><small>{tr("threads.unpinnedThreadNoActivityMoves")}</small></div>
        <MenuSelect className="setting-select" label={tr("threads.autoSettleDelay")} value={String(settings.autoSettleDays)} onChange={(value) => save({ autoSettleDays: Number(value) })}
          options={[{ value: "0", label: tr("common.never") }, ...[1, 3, 7, 14, 30].map((days) => ({ value: String(days), label: days === 1 ? tr("common.after1Day") : tr("common.afterDays", days) }))]} />
      </article>
      <article>
        <span className="setting-symbol">☾</span>
        <div><strong>{tr("threads.workingSection")}</strong><small>{tr("threads.groupsWorkingThreadsTopWhatever")}</small></div>
        <SettingSwitch checked={Boolean(settings.workingSection)} onChange={(on) => save({ workingSection: on })} label={tr("threads.workingSection")} />
      </article>
      <article className="ny-snooze-presets">
        <span className="setting-symbol">◷</span>
        <div>
          <strong>{tr("threads.snoozePresets")}</strong>
          <small>{tr("threads.offeredThreadsMenuDuration2")}</small>
          <ul>
            {presets.map((preset) => {
              const label = snoozeLabel(preset);
              const wake = wakeLabel(parseSnooze(preset), Date.now(), LOCALE, { tomorrow: tr("common.tomorrow") });
              // "tonight 19:00" already says when it wakes: the time is shown only when the label does not hold it.
              return <li key={preset}><Chip onRemove={() => save({ snoozePresets: presets.filter((item) => item !== preset) })} removeLabel={tr("common.remove2", label)}>
                <span className="ny-snooze-label">{label}</span>{!label.includes(wake.split(" ").pop()) && <small>{wake}</small>}
              </Chip></li>;
            })}
          </ul>
          <form onSubmit={addPreset}>
            <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={tr("threads.addFriday1400")} aria-label={tr("threads.newPreset")} maxLength={40} />
            <button type="submit" className="ghost" disabled={!parsed || presets.length >= 8}>{tr("common.add")}</button>
            {draft.trim() && <small className={parsed ? "" : "invalid"}>{parsed ? tr("common.wakes", wakeLabel(parsed, Date.now(), LOCALE, { tomorrow: tr("common.tomorrow") })) : tr("threads.durationTimeNotRecognized")}</small>}
          </form>
          {presets.join("|") !== DEFAULT_SNOOZE_PRESETS.join("|") && <button type="button" className="suggest-link" onClick={() => save({ snoozePresets: DEFAULT_SNOOZE_PRESETS })}>{tr("threads.restoreDefaultPresets")}</button>}
        </div>
      </article>
    </>
  );
}
