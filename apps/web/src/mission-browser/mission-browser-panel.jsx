// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Skeleton } from "../ui/skeleton.jsx";
import { LiveStage } from "./live-stage.jsx";
import { annotationContext, stepLabel } from "./mission-browser-context.js";
import { RecordingsList } from "./recordings-list.jsx";
import { useMissionBrowser } from "./use-mission-browser.js";
import "./mission-browser.css";

const VIEWPORT_OPTIONS = [["desktop", "missionBrowser.viewportDesktop"], ["tablet", "missionBrowser.viewportTablet"], ["mobile", "missionBrowser.viewportPhone"]];
const TOOLS = [["interact", "globe", "missionBrowser.toolInteract"], ["point", "search", "missionBrowser.toolPoint"], ["box", "grid", "missionBrowser.toolBox"]];

function AnnotationCard({ annotation, onSend, onDiscard }) {
  const [note, setNote] = useState(annotation.note || "");
  return (
    <div className="mission-browser-annotation" data-testid="mission-browser-annotation">
      {annotation.imageUrl && <img src={annotation.imageUrl} alt={tr("missionBrowser.annotationCrop")} />}
      <div className="mission-browser-annotation-body">
        <code>{annotation.element?.selector || annotation.element?.tag || `${annotation.box.width}×${annotation.box.height}`}</code>
        <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder={tr("browser.optionalNoteAgent")} aria-label={tr("missionBrowser.annotationNote")} />
        <div className="mission-browser-row">
          <button type="button" className="ny-btn ny-btn--primary" onClick={() => onSend({ ...annotation, note: note.trim() })}>{tr("missionBrowser.sendToAgent")}</button>
          <button type="button" className="ny-btn" onClick={onDiscard}>{tr("common.cancel")}</button>
        </div>
      </div>
    </div>
  );
}

function StartScreen({ browser, api, session, onLocalPreview }) {
  const [url, setUrl] = useState("");
  const [viewport, setViewport] = useState("desktop");
  const [servers, setServers] = useState([]);
  useEffect(() => {
    let isActive = true;
    api(`/api/sessions/${encodeURIComponent(session.id)}/dev-servers`).then((data) => {
      if (!isActive) return;
      const ports = [data?.preview?.running && data.preview.port, ...(data?.servers || []).map((server) => server?.port)].filter(Boolean);
      setServers([...new Set(ports)].map((port) => `http://127.0.0.1:${port}`));
    }).catch(() => {});
    return () => { isActive = false; };
  }, [api, session.id]);
  return (
    <div className="mission-browser-start">
      <AppIcon name="globe" size={28} />
      <h3>{tr("missionBrowser.startTitle")}</h3>
      <p className="mission-browser-muted">{tr("missionBrowser.startHint")}</p>
      <form className="mission-browser-row" onSubmit={(event) => { event.preventDefault(); browser.open({ url: url.trim() || undefined, viewport }); }}>
        <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com" aria-label={tr("missionBrowser.address")} />
        <select value={viewport} onChange={(event) => setViewport(event.target.value)} aria-label={tr("browser.screenViewport")}>
          {VIEWPORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
        </select>
        <button type="submit" className="ny-btn ny-btn--primary">{tr("missionBrowser.start")}</button>
      </form>
      {servers.length > 0 && (
        <div className="mission-browser-row wrap">
          {servers.map((server) => <button key={server} type="button" className="mission-browser-chip" onClick={() => browser.open({ url: server, viewport })}>{server.replace("http://", "")}</button>)}
        </div>
      )}
      {browser.isUnavailable && <p className="mission-browser-muted" role="status">{tr("missionBrowser.unavailable")}</p>}
      {onLocalPreview && <button type="button" className="mission-browser-link" onClick={onLocalPreview}>{tr("missionBrowser.useLocalPreview")}</button>}
    </div>
  );
}

function Toolbar({ browser, tool, setTool, isUserDriving }) {
  const [address, setAddress] = useState(browser.state?.url || "");
  const [isEditing, setIsEditing] = useState(false);
  useEffect(() => { if (!isEditing) setAddress(browser.state?.url || ""); }, [browser.state?.url, isEditing]);
  const recording = browser.state?.recording;
  return (
    <div className="mission-browser-toolbar">
      <div className="mission-browser-row">
        {[["back", "chevron-left"], ["reload", "refresh"]].map(([type, icon]) => (
          <button key={type} type="button" className="mission-browser-icon" disabled={!isUserDriving} aria-label={tr(`missionBrowser.${type}`)} title={tr(`missionBrowser.${type}`)} onClick={() => browser.act({ type })}><AppIcon name={icon} size={14} /></button>
        ))}
        <form className="mission-browser-address" onSubmit={(event) => { event.preventDefault(); setIsEditing(false); if (address.trim()) browser.navigate(address.trim()); }}>
          <input value={address} onFocus={() => setIsEditing(true)} onBlur={() => setIsEditing(false)} onChange={(event) => setAddress(event.target.value)} aria-label={tr("missionBrowser.address")} placeholder="https://" />
        </form>
        <select value={browser.state?.viewport || "desktop"} onChange={(event) => browser.setViewport(event.target.value)} aria-label={tr("browser.screenViewport")}>
          {VIEWPORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
        </select>
      </div>
      <div className="mission-browser-row">
        <button type="button" className={`ny-btn driver ${isUserDriving ? "is-user" : "is-agent"}`} onClick={() => browser.setController(isUserDriving ? "agent" : "user")} data-testid="mission-browser-takeover">
          <AppIcon name={isUserDriving ? "robot" : "edit"} size={14} />
          <span>{isUserDriving ? tr("missionBrowser.handBack") : tr("missionBrowser.takeOver")}</span>
        </button>
        <div className="mission-browser-tools" role="radiogroup" aria-label={tr("missionBrowser.tools")}>
          {TOOLS.map(([value, icon, label]) => (
            <button key={value} type="button" role="radio" aria-checked={tool === value} className={`mission-browser-icon${tool === value ? " is-active" : ""}`} aria-label={tr(label)} title={tr(label)} onClick={() => setTool(value)}><AppIcon name={icon} size={14} /></button>
          ))}
        </div>
        <button type="button" className={`ny-btn record${recording ? " is-recording" : ""}`} aria-label={recording ? tr("missionBrowser.stopRecording") : tr("missionBrowser.record")} onClick={() => (recording ? browser.stopRecording() : browser.startRecording(""))} data-testid="mission-browser-record">
          <span className="mission-browser-record-dot" aria-hidden="true" />
          <span className="mission-browser-record-label">{recording ? tr("missionBrowser.stopRecording") : tr("missionBrowser.record")}</span>
        </button>
      </div>
    </div>
  );
}

function MissionBrowserBody({ session, api, onInsert, onLocalPreview }) {
  const browser = useMissionBrowser({ api, sessionId: session.id });
  const [tool, setTool] = useState("interact");
  const [annotation, setAnnotation] = useState(null);
  const isUserDriving = browser.state?.controller === "user";
  const lastStep = browser.steps.at(-1) || browser.state?.steps?.at(-1);

  async function annotate(request) {
    const created = await browser.annotate(request);
    if (created) setAnnotation(created);
    setTool("interact");
  }

  if (browser.isLoading) return <Skeleton kind="panel" count={2} label={tr("common.loading")} />;
  return (
    <div className="mission-browser">
      {browser.isOpen ? (
        <>
          <Toolbar browser={browser} tool={tool} setTool={setTool} isUserDriving={isUserDriving} />
          <div className={`mission-browser-status ${isUserDriving ? "is-user" : "is-agent"}`} role="status">
            <span className="mission-browser-driver-dot" aria-hidden="true" />
            <span className="mission-browser-status-text">{isUserDriving ? tr("missionBrowser.youDrive") : tr("missionBrowser.agentDrives")}{lastStep ? ` · ${stepLabel(lastStep)}` : ""}</span>
            <button type="button" className="mission-browser-icon" aria-label={tr("missionBrowser.closeBrowser")} title={tr("missionBrowser.closeBrowser")} onClick={browser.close}><AppIcon name="close" size={14} /></button>
          </div>
          <LiveStage
            frame={browser.frame}
            viewport={browser.state}
            tool={tool}
            canInteract={isUserDriving}
            onAct={browser.act}
            onPoint={(point) => annotate({ kind: "point", ...point })}
            onBox={(rect) => annotate({ kind: "box", rect })}
          />
          {annotation && (
            <AnnotationCard
              key={annotation.id}
              annotation={annotation}
              onDiscard={() => setAnnotation(null)}
              onSend={(sent) => { onInsert?.(annotationContext(sent)); setAnnotation(null); }}
            />
          )}
        </>
      ) : (
        <StartScreen browser={browser} api={api} session={session} onLocalPreview={onLocalPreview} />
      )}
      {browser.error && <p className="mission-browser-error" role="alert">{browser.error}<button type="button" className="mission-browser-icon" aria-label={tr("common.close")} onClick={browser.clearError}><AppIcon name="close" size={12} /></button></p>}
      <RecordingsList api={api} browser={browser} session={session} onInsert={onInsert} />
    </div>
  );
}

// The agent's own browser on the server: watched live, taken over, annotated and recorded.
// localPreview: the loopback iframe preview, offered when Chromium is missing or for a quick look at a dev server.
export function MissionBrowserPanel({ localPreview, ...props }) {
  const [isLocal, setIsLocal] = useState(false);
  if (!isLocal || !localPreview) return <MissionBrowserBody {...props} onLocalPreview={localPreview ? () => setIsLocal(true) : null} />;
  return (
    <div className="mission-browser">
      <div className="mission-browser-local-head">
        <span className="mission-browser-status-text">{tr("browser.previewBrowser")}</span>
        <button type="button" className="ny-btn ny-btn--ghost" onClick={() => setIsLocal(false)}>{tr("missionBrowser.startTitle")}</button>
      </div>
      {localPreview()}
    </div>
  );
}
