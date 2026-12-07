// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./browser-preview.css";
import { Modal } from "./ui/modal.jsx";

const VIEWPORTS = {
  fill: { label: "browserPreview.fit", width: null, height: null },
  mobile: { label: "browserPreview.mobile", width: 390, height: 844 },
  tablet: { label: "browserPreview.tablet", width: 768, height: 1024 },
  desktop: { label: "browserPreview.desktop", width: 1280, height: 800 },
};

export function BrowserPreviewPanel({ session, api, initialUrl = "", inline = false, onClose, onInsert }) {
  const [urlInput, setUrlInput] = useState(initialUrl || "http://127.0.0.1:4242");
  const [activeUrl, setActiveUrl] = useState(initialUrl || "");
  const [servers, setServers] = useState([]);
  const [viewport, setViewport] = useState("fill");
  const [landscape, setLandscape] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [floating, setFloating] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState(null);
  const [note, setNote] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const iframeRef = useRef(null);

  useEffect(() => {
    let active = true;
    api(`/api/sessions/${encodeURIComponent(session.id)}/dev-servers`)
      .then((data) => {
        if (!active) return;
        const list = [];
        if (data?.preview?.running && data.preview.port) {
          list.push({ label: `${tr("browser.worktreePreview")} (:${data.preview.port})`, url: `http://127.0.0.1:${data.preview.port}` });
        }
        for (const srv of data?.servers || []) {
          if (srv?.port) list.push({ label: `${srv.name || "Dev"} (:${srv.port})`, url: `http://127.0.0.1:${srv.port}` });
        }
        setServers(list);
        if (!activeUrl && list.length > 0) {
          setUrlInput(list[0].url);
          setActiveUrl(list[0].url);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [api, session.id]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (win) win.postMessage({ type: "noyau-picker:toggle", active: picking }, "*");
  }, [picking, reloadKey, activeUrl]);

  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== iframeRef.current?.contentWindow || event.data?.type !== "noyau-picker:select") return;
      setPicked(event.data);
      setPicking(false);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const proxiedSrc = useMemo(() => {
    if (!activeUrl) return "";
    return `/api/browser-preview/proxy?url=${encodeURIComponent(activeUrl)}&_r=${reloadKey}`;
  }, [activeUrl, reloadKey]);

  const frameStyle = useMemo(() => {
    const preset = VIEWPORTS[viewport] || VIEWPORTS.fill;
    if (!preset.width) return zoom === 1 ? undefined : { transform: `scale(${zoom})` };
    const width = landscape ? preset.height : preset.width;
    const height = landscape ? preset.width : preset.height;
    return { width: `${width}px`, height: `${height}px`, transform: zoom === 1 ? undefined : `scale(${zoom})` };
  }, [viewport, landscape, zoom]);

  function openUrl(event) {
    event?.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned) return;
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
    setUrlInput(withProto);
    setActiveUrl(withProto);
    setReloadKey((k) => k + 1);
  }

  function attachElement() {
    if (!picked || !onInsert) return;
    const styleParts = picked.styles
      ? Object.entries(picked.styles).filter(([, v]) => v && v !== "0px" && v !== "rgba(0, 0, 0, 0)").map(([k, v]) => `${k}: ${v}`)
      : [];
    const lines = [
      `Selected element in preview (${activeUrl}):`,
      `- Selector: \`${picked.selector || picked.tag}\``,
      picked.rect ? `- Size: ${picked.rect.width}×${picked.rect.height}px (${picked.rect.x}, ${picked.rect.y})` : "",
      styleParts.length ? `- Styles: ${styleParts.join("; ")}` : "",
      picked.text ? `- Text: "${picked.text}"` : "",
      note.trim() ? `- Note: ${note.trim()}` : "",
    ].filter(Boolean);
    onInsert(lines.join("\n"));
    setPicked(null);
    setNote("");
  }

  const toggle = (
    <button type="button" className={`${floating ? "icon-button" : "ny-modal-close"} browser-float-toggle`} title={floating ? tr("browser.dockPanel") : tr("browser.floatingMode")} aria-label={floating ? tr("browser.dockPanel") : tr("browser.floatingMode")} onClick={() => setFloating((f) => !f)}>
      <AppIcon name={floating ? "expand" : "minimize"} size={15} />
    </button>
  );
  const body = (
    <>
      <div className="browser-toolbar">
        <form onSubmit={openUrl}>
          <input aria-label={tr("browser.localAddress")} value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="http://127.0.0.1:5173" />
          <button type="submit" title={tr("browser.load")}><AppIcon name="refresh" size={14} /></button>
        </form>
        {servers.length > 0 && (
          <select aria-label={tr("browser.detectedServers")} value={activeUrl} onChange={(e) => { setUrlInput(e.target.value); setActiveUrl(e.target.value); setReloadKey((k) => k + 1); }}>
            <option value="">{tr("browser.servers")}</option>
            {servers.map((srv) => <option key={srv.url} value={srv.url}>{srv.label}</option>)}
          </select>
        )}
        <select aria-label={tr("browser.screenViewport")} value={viewport} onChange={(e) => setViewport(e.target.value)}>
          {Object.entries(VIEWPORTS).map(([key, item]) => <option key={key} value={key}>{tr(item.label)}</option>)}
        </select>
        {viewport !== "fill" && (
          <button type="button" className={landscape ? "active" : ""} title={tr("browser.rotatePortraitLandscape")} onClick={() => setLandscape((l) => !l)}>
            <AppIcon name="swap" size={14} />
          </button>
        )}
        <select aria-label={tr("common.zoom")} value={String(zoom)} onChange={(e) => setZoom(Number(e.target.value))}>
          {[0.5, 0.75, 1, 1.25].map((z) => <option key={z} value={String(z)}>{Math.round(z * 100)}%</option>)}
        </select>
        <button type="button" className={picking ? "active" : ""} title={tr("browser.pickPageElementSendAgent")} onClick={() => setPicking((p) => !p)}>
          <AppIcon name="search" size={14} />
          <span>{picking ? tr("browser.clickElement") : tr("browser.picker")}</span>
        </button>
      </div>
      <div className="browser-stage">
        {proxiedSrc ? (
          <div className="browser-frame-wrap" style={frameStyle}>
            <iframe
              ref={iframeRef}
              title={tr("browser.appPreview")}
              src={proxiedSrc}
              sandbox="allow-scripts allow-forms allow-popups"
              onLoad={() => {
                const win = iframeRef.current?.contentWindow;
                if (win) win.postMessage({ type: "noyau-picker:toggle", active: picking }, "*");
              }}
            />
          </div>
        ) : (
          <p style={{ color: "var(--ny-text-muted)", fontSize: 13 }}>{tr("browser.enterLocalUrlEG")}</p>
        )}
      </div>
      {picked && (
        <div className="browser-picked-card">
          <code>{picked.selector || picked.tag}</code>
          <div className="browser-picked-actions">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr("browser.optionalNoteAgent")} />
            <button type="button" onClick={attachElement}>{tr("browser.attachPrompt")}</button>
            <button type="button" style={{ background: "transparent", color: "var(--ny-text-muted)", border: "1px solid var(--ny-border)" }} onClick={() => setPicked(null)}>×</button>
          </div>
        </div>
      )}
    </>
  );
  if (inline) return <div className="browser-drawer inline">{body}</div>;
  // Docked: a drawer on the shared base (keyboard, focus, Escape). Floating: a small non-modal window, to keep chatting beside it.
  if (!floating) return (
    <Modal variant="drawer" size="lg" phone="full" noBody icon={<AppIcon name="globe" size={16} />} title={tr("common.builtBrowser")} headExtra={toggle} className="browser-drawer" onClose={onClose}>
      {body}
    </Modal>
  );
  return (
    <aside className="browser-drawer floating" role="dialog" aria-label={tr("browser.previewBrowser")}>
      <div className="browser-drawer-head">
        <AppIcon name="globe" size={16} />
        <h2>{tr("common.builtBrowser")}</h2>
        {toggle}
        <button type="button" className="icon-button" aria-label={tr("common.close")} onClick={onClose}>×</button>
      </div>
      {body}
    </aside>
  );
}
