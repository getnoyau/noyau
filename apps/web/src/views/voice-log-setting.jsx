// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { canSpeak, setSpeaking, speakingOn } from "../app/voice-speech.js";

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

// The model behind the voice commands: on by default, the owner turns it off to keep every request on this server.
export function VoiceAssistantSetting({ api }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("/api/voice/assistant").then(setState).catch(() => {}); }, [api]);
  if (!state?.available) return null;
  const change = async (enabled) => {
    setBusy(true);
    try { setState(await api("/api/voice/assistant", { method: "PUT", body: JSON.stringify({ enabled }) })); } catch { /* shown as unchanged */ } finally { setBusy(false); }
  };
  return (
    <article data-setting="voice-assistant">
      <span className="setting-symbol"><AppIcon name="sparkle"/></span>
      <div>
        <strong>{tr("settings.voiceAssistant")}</strong>
        <small>{tr("settings.voiceAssistantHint")}</small>
      </div>
      <SettingSwitch checked={state.enabled} disabled={busy} onChange={change} label={tr("settings.voiceAssistant")} />
    </article>
  );
}

// Answers read aloud by this device's own speech synthesis; off by default, nothing is sent anywhere.
export function VoiceSpeakSetting() {
  const [on, setOn] = useState(speakingOn);
  if (!canSpeak()) return null;
  return (
    <article data-setting="voice-speak">
      <span className="setting-symbol"><AppIcon name="microphone"/></span>
      <div>
        <strong>{tr("settings.voiceSpeak")}</strong>
        <small>{tr("settings.voiceSpeakHint")}</small>
      </div>
      <SettingSwitch checked={on} onChange={(next) => { setSpeaking(next); setOn(next); }} label={tr("settings.voiceSpeak")} />
    </article>
  );
}
