// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";

// The log of voice commands: on by default, only commands and near misses (never plain dictation), the owner clears or stops it here.
export function VoiceLogSetting({ api }) {
  const [log, setLog] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("/api/voice/log").then(setLog).catch(() => {}); }, [api]);
  if (!log) return null;
  const change = async (request) => {
    setBusy(true);
    try { setLog(await request()); } catch { /* shown as unchanged */ } finally { setBusy(false); }
  };
  return (
    <article data-setting="voice-log">
      <span className="setting-symbol"><AppIcon name="list"/></span>
      <div>
        <strong>{tr("settings.voiceLog")}</strong>
        <small>{tr("settings.voiceLogHint", log.entries)}</small>
        {log.entries > 0 && <button type="button" className="ghost" disabled={busy} onClick={() => change(() => api("/api/voice/log", { method: "DELETE" }))}>{tr("settings.voiceLogClear")}</button>}
      </div>
      <SettingSwitch checked={log.enabled} disabled={busy} onChange={(on) => change(() => api("/api/voice/log", { method: "PUT", body: JSON.stringify({ enabled: on }) }))} label={tr("settings.voiceLog")} />
    </article>
  );
}
