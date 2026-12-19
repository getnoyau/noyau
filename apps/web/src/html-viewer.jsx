// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { documentFileName, standaloneDocument } from "./html-document.js";
import { HtmlFrame, isLightTheme } from "./html-frame.jsx";
import { tr } from "./i18n.js";
import { isNative, shareNativeProjectFile } from "./native-mobile.js";
import { saveBlob, uploadProjectFile } from "./project-file-utils.js";
import { Banner } from "./ui/banner.jsx";
import { IconButton } from "./ui/icon-button.jsx";
import { Modal } from "./ui/modal.jsx";
import { Segmented } from "./ui/segmented.jsx";
import { Skeleton } from "./ui/skeleton.jsx";
import "./html-viewer.css";

const COPIED_MS = 2000;

// Live HTML in a large panel: docked on the right on desktop, full screen on a phone.
// projectId adds "Save to project files"; onDownload replaces the download built from `html`; onPicked adds the element picker.
export function HtmlViewer({ html, isSvg = false, title, fileName, icon = "eye", description, headExtra, loading = false, error = "", projectId = "", onClose, onDownload, onPicked }) {
  const [view, setView] = useState("live");
  const [reloads, setReloads] = useState(0);
  const [inspecting, setInspecting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const copiedTimer = useRef(null);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  useEffect(() => { setView("live"); setNotice(null); setCopied(false); }, [title]);

  const name = fileName || documentFileName(html, title);
  const toBlob = () => new Blob([standaloneDocument(html, { isSvg, isLight: isLightTheme() })], { type: "text/html" });
  const ready = !loading && !error;

  async function copy() {
    if (!await writeClipboard(html).catch(() => false)) { setNotice({ tone: "error", text: tr("common.copyRefused") }); return; }
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }

  async function download() {
    if (onDownload) { onDownload(); return; }
    try { await (isNative ? shareNativeProjectFile(toBlob(), name) : saveBlob(toBlob(), name)); }
    catch (failure) { setNotice({ tone: "error", text: tr("common.downloadFailed", failure.message) }); }
  }

  async function save() {
    setSaving(true);
    setNotice(null);
    try { setNotice({ tone: "success", text: tr("htmlViewer.savedAs", await uploadProjectFile(projectId, toBlob(), name)) }); }
    catch (failure) { setNotice({ tone: "error", text: tr("htmlViewer.saveFailed", failure.message) }); }
    finally { setSaving(false); }
  }

  const lines = view === "code" ? html.split("\n").length : 0;
  return (
    <Modal variant="drawer" size="xl" phone="full" noBody className="nyhv-viewer project-file-preview-modal" title={title} icon={icon} description={description} headExtra={headExtra} onClose={onClose}>
      <div className="nyhv-toolbar" role="toolbar" aria-label={tr("htmlViewer.actions")}>
        <Segmented label={tr("htmlViewer.display")} value={view} onChange={(next) => { setView(next); setInspecting(false); }} options={[{ value: "live", label: tr("common.preview") }, { value: "code", label: tr("common.code") }]} />
        <div className="nyhv-actions">
          {onPicked && <IconButton className="nyhv-inspect" label={tr("htmlRender.inspectElement")} aria-pressed={inspecting} disabled={view !== "live"} onClick={() => setInspecting((on) => !on)}><AppIcon name="search" size={16} /></IconButton>}
          <IconButton label={tr("common.reload")} disabled={!ready || view !== "live"} onClick={() => setReloads((count) => count + 1)}><AppIcon name="refresh" size={16} /></IconButton>
          <IconButton label={tr(copied ? "common.copied" : "htmlViewer.copyCode")} disabled={!ready} onClick={copy}><AppIcon name={copied ? "check" : "copy"} size={16} /></IconButton>
          <IconButton label={tr("common.download")} onClick={download}><AppIcon name="download" size={16} /></IconButton>
          {projectId && <IconButton label={tr("htmlViewer.saveToProject")} disabled={!ready || saving} aria-busy={saving || undefined} onClick={save}><AppIcon name="folder" size={16} /></IconButton>}
        </div>
      </div>
      {notice && <Banner tone={notice.tone} className="nyhv-notice">{notice.text}</Banner>}
      {loading && <Skeleton kind="panel" className="nyhv-loading" />}
      {error && <Banner tone="error" className="nyhv-notice">{error}</Banner>}
      {ready && view === "live" && <HtmlFrame key={reloads} html={html} isSvg={isSvg} fill title={title} inspecting={inspecting} onPicked={(element) => { setInspecting(false); onPicked?.(element); }} onEscape={onClose} />}
      {ready && view === "code" && <div className="project-file-preview-code-container" tabIndex={0}>
        <pre className="project-file-preview-line-numbers" aria-hidden="true">{Array.from({ length: lines }, (_, index) => index + 1).join("\n")}</pre>
        <pre className="project-file-preview-code"><code>{html}</code></pre>
      </div>}
    </Modal>
  );
}
