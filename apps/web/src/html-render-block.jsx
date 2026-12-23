// SPDX-License-Identifier: AGPL-3.0-only
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { documentFileName, htmlDisplay } from "./html-document.js";
import { HtmlFrame } from "./html-frame.jsx";
import { downloadHtml, HtmlViewer } from "./html-viewer.jsx";
import { tr } from "./i18n.js";
import { useFramesIsolated } from "./native-frame-guard.js";
import { isNative } from "./native-mobile.js";
import { Button } from "./ui/button.jsx";
import { IconButton } from "./ui/icon-button.jsx";
import "./html-render-block.css";

const MIN_HEIGHT = 90;
const MAX_INLINE_HEIGHT = 640;
const MAX_PHONE_HEIGHT = 420;
const PHONE_WIDTH = 760;
const COPIED_MS = 1800;

// Project whose shared files a rendered block can be saved to.
export const HtmlProjectContext = createContext("");

export function isInteractiveVisual(lang, text) {
  const l = String(lang || "").toLowerCase();
  if (l === "html-preview" || l === "render" || l === "svg") return true;
  if (l !== "html" && l !== "htm") return false;
  return /<!doctype\s+html|<html[\s>]|<style[\s>]|<script[\s>]|<canvas[\s>]/i.test(text);
}

function describePicked({ selector, width, height, styles, text }) {
  const shown = Object.entries(styles).filter(([, value]) => value && value !== "0px" && value !== "rgba(0, 0, 0, 0)").map(([name, value]) => `${name}: ${value}`);
  return [
    "Selected element in inline preview:",
    `- Selector: \`${selector}\``,
    `- Size: ${width}×${height}px`,
    shown.length ? `- Styles: ${shown.join("; ")}` : "",
    text ? `- Text: "${text}"` : "",
  ].filter(Boolean).join("\n");
}

export function HtmlRenderBlock({ text, lang = "html", label = tr("htmlRender.interactivePreview"), initialLive = true }) {
  const projectId = useContext(HtmlProjectContext);
  const [live, setLive] = useState(initialLive);
  const [viewing, setViewing] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [picked, setPicked] = useState(null);
  const [height, setHeight] = useState(260);
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState("");
  const timer = useRef(null);
  const framesIsolated = useFramesIsolated();
  const { runs, canRun } = htmlDisplay({ native: isNative, framesIsolated, live });
  const isSvg = String(lang || "").toLowerCase() === "svg";

  useEffect(() => () => clearTimeout(timer.current), []);

  function fitHeight(next) {
    const cap = window.innerWidth < PHONE_WIDTH ? MAX_PHONE_HEIGHT : MAX_INLINE_HEIGHT;
    setHeight(Math.max(MIN_HEIGHT, Math.min(cap, next)));
  }

  function pick(element) {
    setPicked(element);
    setInspecting(false);
    setViewing(false);
  }

  function sendPickedToAgent() {
    window.dispatchEvent(new CustomEvent("noyau:insert-prompt", { detail: { text: describePicked(picked) } }));
    setPicked(null);
  }

  async function copy() {
    if (!await writeClipboard(text).catch(() => false)) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }

  async function download() {
    setFailure("");
    try { await downloadHtml(text, { isSvg, name: documentFileName(text, label) }); }
    catch (error) { setFailure(tr("common.downloadFailed", error.message)); }
  }

  return (
    <div className="ny-html-render">
      <header className="ny-html-render-bar">
        <span className="ny-html-render-label">
          <AppIcon name="eye" size={14} />
          <span>{label}</span>
        </span>
        <span className="ny-html-render-actions">
          {runs && <IconButton size="sm" className="ny-html-render-inspect" label={tr("htmlRender.inspectElement")} aria-pressed={inspecting} onClick={() => setInspecting((on) => !on)}><AppIcon name="search" size={14} /></IconButton>}
          {canRun && <IconButton size="sm" label={tr(live ? "common.code" : "htmlRender.preview")} onClick={() => { setLive((on) => !on); setInspecting(false); }}><AppIcon name={live ? "code" : "eye"} size={14} /></IconButton>}
          <IconButton size="sm" label={tr(copied ? "common.copied" : "common.copy")} onClick={copy}><AppIcon name={copied ? "check" : "copy"} size={14} /></IconButton>
          {!canRun && <IconButton size="sm" label={tr("common.download")} onClick={download}><AppIcon name="download" size={14} /></IconButton>}
          <Button size="sm" icon={<AppIcon name="expand" size={14} />} onClick={() => setViewing(true)}>{tr("common.open")}</Button>
        </span>
      </header>
      {!canRun && <div className="ny-html-render-note" role={failure ? "alert" : undefined}>{failure || tr("htmlViewer.nativeCodeOnly")}</div>}
      {runs
        ? <HtmlFrame html={text} isSvg={isSvg} title={label} inspecting={inspecting} style={{ height }} onHeight={fitHeight} onPicked={pick} />
        : <pre className="ny-html-render-code"><code>{text}</code></pre>}
      {picked && (
        <div className="ny-html-render-picked">
          <span className="ny-html-render-picked-meta">
            <code>{picked.selector}</code>
            <small>{picked.width}×{picked.height}px</small>
            {picked.styles.fontSize && <small>{picked.styles.fontSize}</small>}
          </span>
          <span className="ny-html-render-actions">
            <Button size="sm" variant="primary" onClick={sendPickedToAgent}>{tr("htmlRender.sendToAgent")}</Button>
            <IconButton size="sm" label={tr("common.copy")} onClick={() => writeClipboard(describePicked(picked)).catch(() => {})}><AppIcon name="copy" size={14} /></IconButton>
            <IconButton size="sm" label={tr("common.close")} onClick={() => setPicked(null)}><AppIcon name="close" size={14} /></IconButton>
          </span>
        </div>
      )}
      {viewing && <HtmlViewer html={text} isSvg={isSvg} title={label} projectId={projectId} onPicked={pick} onClose={() => setViewing(false)} />}
    </div>
  );
}
