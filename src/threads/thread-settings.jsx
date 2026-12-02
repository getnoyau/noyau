// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr, LOCALE } from "../i18n.js";
import { parseSnooze, snoozeKey, wakeLabel, DEFAULT_SNOOZE_PRESETS } from "../../shared/snooze-time.js";
import { snoozeLabel } from "./snooze-label.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { setThreadSettings, useThreadSettings, showThreadToast } from "./thread-actions.js";

// Articles de la section « Fils » des réglages (rendus dans SettingsSection) : règlement automatique, préréglages de pause, section « Au travail ».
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
        <div><strong>{tr("Règlement automatique")}</strong><small>{tr("Un fil sans activité ni épingle passe dans « Réglés » après ce délai. Il revient dès qu'il travaille ou attend une réponse.")}</small></div>
        <MenuSelect className="setting-select" label={tr("Délai de règlement automatique")} value={String(settings.autoSettleDays)} onChange={(value) => save({ autoSettleDays: Number(value) })}
          options={[{ value: "0", label: tr("Jamais") }, ...[1, 3, 7, 14, 30].map((days) => ({ value: String(days), label: days === 1 ? tr("Après 1 jour") : tr("Après {0} jours", days) }))]} />
      </article>
      <article>
        <span className="setting-symbol">☾</span>
        <div><strong>{tr("Section « Au travail »")}</strong><small>{tr("Regroupe en tête les fils qui travaillent, quel que soit leur projet.")}</small></div>
        <SettingSwitch checked={Boolean(settings.workingSection)} onChange={(on) => save({ workingSection: on })} label={tr("Section « Au travail »")} />
      </article>
      <article className="ny-snooze-presets">
        <span className="setting-symbol">◷</span>
        <div>
          <strong>{tr("Préréglages de pause")}</strong>
          <small>{tr("Proposés dans le menu d'un fil. Durée (2 h, 30 min) ou heure (demain 9:00, lundi 8h).")}</small>
          <ul>
            {presets.map((preset) => <li key={preset}><span>{snoozeLabel(preset)}</span><small>{wakeLabel(parseSnooze(preset), Date.now(), LOCALE, { tomorrow: tr("demain") })}</small>
              <button type="button" className="ny-chip-remove" aria-label={tr("Retirer {0}", snoozeLabel(preset))} onClick={() => save({ snoozePresets: presets.filter((item) => item !== preset) })}>×</button></li>)}
          </ul>
          <form onSubmit={addPreset}>
            <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={tr("Ajouter : vendredi 14:00")} aria-label={tr("Nouveau préréglage")} maxLength={40} />
            <button type="submit" className="ghost" disabled={!parsed || presets.length >= 8}>{tr("Ajouter")}</button>
            {draft.trim() && <small className={parsed ? "" : "invalid"}>{parsed ? tr("Réveil {0}", wakeLabel(parsed, Date.now(), LOCALE, { tomorrow: tr("demain") })) : tr("Durée ou heure non reconnue")}</small>}
          </form>
          {presets.join("|") !== DEFAULT_SNOOZE_PRESETS.join("|") && <button type="button" className="suggest-link" onClick={() => save({ snoozePresets: DEFAULT_SNOOZE_PRESETS })}>{tr("Revenir aux préréglages d'origine")}</button>}
        </div>
      </article>
    </>
  );
}
