// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr, trCount } from "../i18n.js";
import { Skeleton } from "../ui/skeleton.jsx";
import { recordingContext, stepLabel } from "./mission-browser-context.js";

const MAX_TASK_CHOICES = 30;
const formatDuration = (durationMs) => {
  const seconds = Math.max(0, Math.round(durationMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

// Replays frames at their recorded pace when no video could be encoded on the server.
function FramePlayer({ recording, frameUrl }) {
  const [index, setIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  useEffect(() => {
    if (!isPlaying || index >= recording.frames.length - 1) return undefined;
    const waitMs = recording.frames[index + 1].offsetMs - recording.frames[index].offsetMs;
    const timer = setTimeout(() => setIndex(index + 1), Math.min(waitMs, 3000));
    return () => clearTimeout(timer);
  }, [index, isPlaying, recording.frames]);
  if (!recording.frames.length) return <p className="mission-browser-muted">{tr("missionBrowser.noFrames")}</p>;
  return (
    <div className="mission-browser-frame-player">
      <img src={frameUrl(index)} alt={tr("missionBrowser.recordingFrame")} />
      <div className="mission-browser-row">
        <button type="button" className="mission-browser-icon" aria-label={isPlaying ? tr("missionBrowser.pause") : tr("missionBrowser.play")} onClick={() => { if (index >= recording.frames.length - 1) setIndex(0); setIsPlaying(!isPlaying); }}>
          <AppIcon name={isPlaying ? "pause" : "play"} size={14} />
        </button>
        <input type="range" min={0} max={recording.frames.length - 1} value={index} onChange={(event) => { setIsPlaying(false); setIndex(Number(event.target.value)); }} aria-label={tr("missionBrowser.recordingFrame")} />
      </div>
    </div>
  );
}

function RecordingDetail({ api, browser, session, summary, onInsert }) {
  const [recording, setRecording] = useState(null);
  const [tasks, setTasks] = useState(null);
  const [taskId, setTaskId] = useState("");
  const [notice, setNotice] = useState("");
  const videoUrl = browser.recordingUrl(summary.id, "video");

  useEffect(() => {
    let isActive = true;
    browser.readRecording(summary.id).then((data) => { if (isActive) setRecording(data); });
    return () => { isActive = false; };
  }, [summary.id]);

  const loadTasks = async () => {
    if (tasks) return;
    const view = await api("/api/todos").catch(() => null);
    const open = (view?.todos || []).filter((task) => !task.completed);
    const linked = open.filter((task) => task.sessionId === session.id);
    const sameProject = open.filter((task) => task.sessionId !== session.id && session.projectId && task.projectId === session.projectId);
    setTasks([...linked, ...sameProject].slice(0, MAX_TASK_CHOICES));
  };

  async function attachToTask() {
    if (!taskId || !recording) return;
    const text = `${recordingContext(recording, `${window.location.origin}${videoUrl}`)}`;
    const done = await api(`/api/todos/${encodeURIComponent(taskId)}/comments`, { method: "POST", body: JSON.stringify({ text }) }).then(() => true, () => false);
    setNotice(done ? tr("missionBrowser.attachedToTask") : tr("missionBrowser.attachFailed"));
  }

  if (!recording) return <Skeleton kind="line" label={tr("common.loading")} />;
  return (
    <div className="mission-browser-recording-detail">
      {recording.hasVideo ? <video src={videoUrl} controls playsInline preload="metadata" /> : <FramePlayer recording={recording} frameUrl={(index) => browser.recordingUrl(summary.id, "frame", index)} />}
      <ol className="mission-browser-steps">
        {recording.steps.map((step, index) => (
          <li key={`${step.atMs}-${index}`}><span className="mission-browser-step-time">{formatDuration(step.offsetMs)}</span><span className={`mission-browser-actor actor-${step.actor}`}>{tr(step.actor === "agent" ? "missionBrowser.actorAgent" : "missionBrowser.actorYou")}</span><span className="mission-browser-step-label">{stepLabel(step)}</span></li>
        ))}
      </ol>
      {onInsert && <button type="button" className="ny-btn mission-browser-send" onClick={() => onInsert(recordingContext(recording, videoUrl))}>{tr("missionBrowser.sendToAgent")}</button>}
      <div className="mission-browser-row mission-browser-attach">
        <select aria-label={tr("missionBrowser.attachToTask")} value={taskId} onFocus={loadTasks} onPointerDown={loadTasks} onChange={(event) => setTaskId(event.target.value)}>
          <option value="">{tr("missionBrowser.chooseTask")}</option>
          {(tasks || []).map((task) => <option key={task.id} value={task.id}>{task.key ? `${task.key} · ` : ""}{task.text.slice(0, 70)}</option>)}
        </select>
        <button type="button" className="ny-btn" disabled={!taskId} onClick={attachToTask}>{tr("missionBrowser.attach")}</button>
      </div>
      {notice && <p className="mission-browser-muted" role="status">{notice}</p>}
    </div>
  );
}

// Folded by default: on a phone a long history would push everything else off screen.
export function RecordingsList({ api, browser, session, onInsert }) {
  const [openId, setOpenId] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  const items = useMemo(() => browser.recordings, [browser.recordings]);
  if (!items.length) return null;
  return (
    <section className="mission-browser-recordings" aria-label={tr("missionBrowser.recordings")}>
      <button type="button" className="mission-browser-history-toggle" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} data-testid="mission-browser-history">
        <AppIcon name={isOpen ? "chevron-up" : "chevron-down"} size={14} />
        <span>{tr("missionBrowser.historyCount", items.length)}</span>
      </button>
      {isOpen && <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" className="mission-browser-recording-row" aria-expanded={openId === item.id} onClick={() => setOpenId(openId === item.id ? null : item.id)}>
              <AppIcon name="video" size={14} />
              <span className="mission-browser-recording-title">{item.title || new Date(item.startedAtMs).toLocaleString()}</span>
              <span className="mission-browser-muted">{trCount(item.stepCount, "missionBrowser.stepCountOne", "missionBrowser.stepCount")} · {formatDuration(item.endedAtMs - item.startedAtMs)}</span>
            </button>
            {openId === item.id && <RecordingDetail api={api} browser={browser} session={session} summary={item} onInsert={onInsert} />}
          </li>
        ))}
      </ul>}
    </section>
  );
}
