// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState, useEffect, useCallback } from "react";
import { LOCALE, tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { api } from "../../app/api.js";

export function ModuleSchedule({ moduleId, schedule, onSave }) {
  const [time, setTime] = useState(schedule.time);
  const [saving, setSaving] = useState(false);

  useEffect(() => setTime(schedule.time), [schedule.time]);

  async function save() {
    setSaving(true);
    try {
      await onSave(moduleId, schedule.id, time);
    } finally {
      setSaving(false);
    }
  }

  const nextRun = schedule.nextRun?.match(/\d{4}-\d{2}-\d{2} (\d{2}:\d{2})/)?.[1];
  return (
    <label className="module-schedule">
      <span>
        <strong>{schedule.label}</strong>
        <small>{schedule.active ? tr("projects.nextRun", nextRun || time) : tr("projects.timerStopped")}</small>
      </span>
      <input type="time" value={time} onChange={(event) => setTime(event.target.value)} />
      <button onClick={save} disabled={saving || time === schedule.time}>{saving ? "…" : "OK"}</button>
    </label>
  );
}

// Read-only board rendered from a module manifest (cards, local media, https links).
export function ModuleBoard({ module }) {
  const board = module.board;
  if (!board) return null;
  if (board.availability !== "ready") {
    return (
      <small className="module-run">
        {board.availability === "waiting" ? tr("projects.boardNotGeneratedYetRun") : tr("projects.boardUnreadable")}
      </small>
    );
  }
  const media = (image) => `/api/modules/${encodeURIComponent(module.id)}/board/media/${encodeURIComponent(image.file)}${image.version ? `?v=${encodeURIComponent(image.version)}` : ""}`;
  return (
    <div className="module-board">
      {(board.title || board.summary) && <header>{board.title && <strong>{board.title}</strong>}{board.summary && <small>{board.summary}</small>}</header>}
      {board.sections.map((section, index) => (
        <section key={`${section.title}-${index}`}>
          {section.title && <h4>{section.title}</h4>}
          {section.note && <p className="module-board-note">{section.note}</p>}
          {section.rows.length > 0 && (
            <table><tbody>{section.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table>
          )}
          {section.cards.map((card, cardIndex) => (
            <article key={`${card.title}-${cardIndex}`} className={`module-board-card ${card.tone}`}>
              <div className="module-board-head"><strong>{card.title}{card.subtitle && <small>{card.subtitle}</small>}</strong>{card.badge && <span>{card.badge}</span>}</div>
              {card.lines.map((line, lineIndex) => <p key={lineIndex}>{line}</p>)}
              {card.images.length > 0 && (
                <div className="module-board-images">
                  {card.images.map((image) => (
                    <figure key={image.file} className={image.size}>
                      <a href={media(image)} target="_blank" rel="noreferrer"><img src={media(image)} alt={image.label || card.title} loading="lazy" /></a>
                      {image.label && <figcaption>{image.label}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              {card.videos.length > 0 && (
                <div className="module-board-images">
                  {card.videos.map((video) => (
                    <figure key={video.file} className="wide">
                      <video className="module-board-video" controls playsInline preload="metadata" src={media(video)} poster={video.poster ? media({ file: video.poster, version: video.version }) : undefined} aria-label={video.label || card.title} />
                      {video.label && <figcaption>{video.label}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              {card.links.length > 0 && <div className="module-board-links">{card.links.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label}</a>)}</div>}
            </article>
          ))}
        </section>
      ))}
      {board.generatedAt && <small className="module-run">{tr("projects.updated")}{" "}{new Date(board.generatedAt).toLocaleString(LOCALE)}</small>}
    </div>
  );
}

export function ModuleKnowledge({ module, onConfigured }) {
  const [open, setOpen] = useState(false);
  const [stack, setStack] = useState([]);
  const [items, setItems] = useState([]);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [pages, setPages] = useState([]);
  const [selectedRoot, setSelectedRoot] = useState("");
  const [showConfig, setShowConfig] = useState(false);

  const notion = module.knowledge?.provider === "notion";
  const configured = module.knowledge?.status?.configured;

  const loadPages = useCallback(async () => {
    if (!notion) return;
    try {
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/pages`);
      setPages(result.pages || []);
      if (module.knowledge?.status?.rootPageId) {
        setSelectedRoot(module.knowledge.status.rootPageId);
      }
    } catch { /* ignore */ }
  }, [module.id, notion, module.knowledge?.status?.rootPageId]);

  useEffect(() => {
    if (open && notion && configured) {
      loadPages();
    }
  }, [open, notion, configured, loadPages]);

  async function load(folder = null, nextStack = stack) {
    setBusy(true);
    setError("");
    try {
      const query = folder?.id ? `?folderId=${encodeURIComponent(folder.id)}` : "";
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge${query}`);
      setItems(result.items || []);
      setStack(nextStack);
      setPreview(null);
      setOpen(true);
      if (notion) loadPages();
    } catch (reason) {
      setError(reason.message);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  async function openItem(item) {
    if (item.kind === "folder") return load(item, [...stack, item]);
    if (!item.readable) return window.open(item.url, "_blank", "noopener,noreferrer");
    setBusy(true);
    setError("");
    try {
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/content?itemId=${encodeURIComponent(item.id)}&kind=${encodeURIComponent(item.kind)}`);
      setPreview({ ...item, content: result.content || "", truncated: result.truncated });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function configureNotion(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = {};
      if (token.trim()) body.token = token.trim();
      if (selectedRoot) body.rootPageId = selectedRoot;
      if (pageUrl.trim()) body.pageUrl = pageUrl.trim();
      await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/config`, { method: "PATCH", body: JSON.stringify(body) });
      setToken("");
      setPageUrl("");
      setShowConfig(false);
      await onConfigured?.();
      await load(null, []);
    } catch (reason) {
      setError(reason.message);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  if (!module.knowledge) return null;
  const rootLabel = module.knowledge.status?.rootPageName
    ? `Racine : ${module.knowledge.status.rootPageName}`
    : module.knowledge.status?.rootPageId
      ? tr("projects.rootPageConnected")
      : configured
        ? tr("projects.allPages")
        : null;

  return (
    <>
      <button className="primary" onClick={() => open ? setOpen(false) : (notion && !configured ? (setOpen(true), setShowConfig(true)) : load())}>
        {open ? tr("projects.closeContent") : module.knowledge.label}
      </button>
      {open && (
        <section className="module-knowledge">
          {notion && (showConfig || !configured) && (
            <form className="module-knowledge-config" onSubmit={configureNotion}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>{configured ? tr("projects.notionSettingsRootPage") : tr("projects.connectNotion")}</strong>
                {configured && <button type="button" className="ghost" onClick={() => setShowConfig(false)}>{tr("common.close")}</button>}
              </div>
              {!configured && <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={tr("projects.notionTokenNtn")} autoComplete="off" required />}
              {pages.length > 0 && (
                <label style={{ display: "grid", gap: "4px" }}>
                  <span style={{ fontSize: "10px", color: "var(--c-a0aca3)" }}>{tr("projects.chooseRootPage")}</span>
                  <select value={selectedRoot} onChange={(event) => setSelectedRoot(event.target.value)}>
                    <option value="all">{tr("projects.allSharedPages")}{pages.length})</option>
                    {pages.map((page) => (
                      <option value={page.id} key={page.id}>{page.name}</option>
                    ))}
                  </select>
                </label>
              )}
              <input value={pageUrl} onChange={(event) => setPageUrl(event.target.value)} placeholder={tr("projects.pasteNotionPageUrl")} />
              {configured && <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={tr("projects.newNotionTokenOptional")} autoComplete="off" />}
              <button className="primary" disabled={busy}>{busy ? tr("common.saving") : tr("projects.saveApply")}</button>
            </form>
          )}

          {(!notion || configured) && !showConfig && (
            <>
              <header>
                <button disabled={!stack.length || busy} onClick={() => { const next = stack.slice(0, -1); load(next.at(-1) || null, next); }}>←</button>
                <strong title={stack.at(-1)?.name || rootLabel || (notion ? tr("projects.notionPages") : tr("projects.googleDrive"))}>
                  {stack.at(-1)?.name || (notion ? (rootLabel || tr("projects.notionPages")) : (rootLabel || tr("projects.googleDrive")))}
                </strong>
                <div style={{ display: "flex", gap: "4px", marginLeft: "auto" }}>
                  {notion && <button type="button" onClick={() => (loadPages(), setShowConfig(true))} title={tr("projects.changeRootPageToken")} aria-label={tr("common.settings")}><AppIcon name="settings" size={16}/></button>}
                  <button onClick={() => load(stack.at(-1) || null, stack)} disabled={busy} aria-label={tr("projects.refreshReload")}>↻</button>
                </div>
              </header>
              {!preview ? (
                <div className="module-knowledge-list">
                  {items.map((item) => (
                    <button key={item.id} onClick={() => openItem(item)}>
                      <i>{item.kind === "folder" ? "▸" : item.kind === "page" ? "N" : "·"}</i>
                      <span>
                        <strong>{item.name}</strong>
                        <small>{item.kind === "folder" ? tr("projects.folderSubpages") : tr("projects.pageKind")}{item.modified ? ` · ${item.modified.slice(0, 10)}` : ""}</small>
                      </span>
                      <b>{item.kind === "folder" ? "›" : "↗"}</b>
                    </button>
                  ))}
                  {!items.length && !busy && <span>{tr("projects.noVisibleContent")}</span>}
                </div>
              ) : (
                <div className="module-knowledge-preview">
                  <header><strong>{preview.name}</strong><a href={preview.url} target="_blank" rel="noreferrer">{tr("projects.open")}</a></header>
                  <pre>{preview.content.slice(0, 30_000)}</pre>
                  {preview.truncated && <small>{tr("projects.pageTruncatedNotion")}</small>}
                  <button onClick={() => setPreview(null)}>{tr("projects.list")}</button>
                </div>
              )}
            </>
          )}
          {busy && <small className="module-knowledge-loading">{tr("common.loading")}</small>}
          {error && <small className="module-knowledge-error">{error}</small>}
        </section>
      )}
    </>
  );
}
