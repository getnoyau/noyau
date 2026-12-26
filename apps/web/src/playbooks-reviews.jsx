// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { LANGUAGE, tr, trCount } from "./i18n.js";
import { RefusedSaves, useRefusedSaves, useStillOpen } from "./ui/refused-saves.jsx";

const list = (value) => (Array.isArray(value) ? value : []);
const KIND_ICON = { text: "note", image: "image", video: "video", file: "file" };
const STATUS_LABEL = { pending: tr("common.review"), approved: tr("playbooks.approved"), rejected: tr("playbooks.rejected") };
const LOCALE = { fr: "fr-FR", en: "en-US", es: "es-ES", de: "de-DE" }[LANGUAGE] || undefined;
const when = (time) => (time ? new Date(time).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
// Kept between visits: coming back shows the last queue at once, then refreshes.
const cache = new Map();

function mediaUrl(projectId, media) {
  if (media?.file) return `/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(media.file)}?inline=1`;
  return media?.url || "";
}

function Preview({ projectId, item }) {
  const src = mediaUrl(projectId, item.media);
  if (item.kind === "image" && src) return <div className="pb-rv-media"><img src={src} alt={item.title} /></div>;
  if (item.kind === "video" && src) return <div className="pb-rv-media"><video src={src} controls preload="metadata" /></div>;
  if (item.kind === "file" && src) return <a className="ghost pb-link pb-rv-file" href={src} target="_blank" rel="noreferrer"><AppIcon name="file" size={14} />{item.media.file || tr("common.openFile")}</a>;
  return null;
}

function Detail({ api, projectId, item, onSaved, onBack, refused }) {
  const stillOpen = useStillOpen();
  const [text, setText] = useState(item.text || "");
  const [caption, setCaption] = useState(item.caption || "");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setText(item.text || ""); setCaption(item.caption || ""); setComment(""); setError(""); }, [item.id, item.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = `/api/projects/${encodeURIComponent(projectId)}/reviews/${encodeURIComponent(item.id)}`;
  const pending = item.status === "pending";
  const dirty = text !== (item.text || "") || caption !== (item.caption || "");
  const act = async (work) => {
    setBusy(true); setError("");
    try { const next = await work(); refused.settle(item.id); if (next?.id) onSaved(next); return next; } catch (failure) {
      if (stillOpen.current) setError(failure.message); else refused.add({ id: item.id, name: item.title, reason: failure.message });
      return null;
    } finally { setBusy(false); }
  };
  // Unsaved edits are kept before a comment or a decision, so nothing typed is lost.
  const saveFirst = () => (dirty ? api(base, { method: "PATCH", body: JSON.stringify({ text, caption }) }) : null);
  const save = () => act(() => api(base, { method: "PATCH", body: JSON.stringify({ text, caption }) }));
  const send = () => act(async () => { await saveFirst(); const next = await api(`${base}/comments`, { method: "POST", body: JSON.stringify({ text: comment }) }); setComment(""); return next; });
  const decide = (decision) => act(async () => { await saveFirst(); const next = await api(`${base}/decision`, { method: "POST", body: JSON.stringify({ decision, note: comment }) }); setComment(""); return next; });
  const revisions = list(item.revisions);
  return <article className="pb-rv-detail" aria-label={item.title}>
    <button type="button" className="ghost pb-back pb-rv-back" onClick={onBack}><AppIcon name="chevron" size={14} />{tr("common.review")}</button>
    <header className="pb-rv-head">
      <div>
        <h3>{item.title}</h3>
        <p className="pb-muted">{[item.createdBy?.name, when(item.createdAt), item.scheduledAt ? tr("playbooks.scheduled", when(item.scheduledAt)) : ""].filter(Boolean).join(" · ")}</p>
      </div>
      <span className={`pb-chip pb-rv-status ${item.status}`}>{STATUS_LABEL[item.status]}</span>
    </header>
    <Preview projectId={projectId} item={item} />
    <label className="pb-rv-field"><span>{tr("common.text2")}</span>
      <textarea rows={item.kind === "text" ? 8 : 4} value={text} readOnly={!pending} onChange={(event) => setText(event.target.value)} />
    </label>
    {(item.kind !== "text" || item.caption) && <label className="pb-rv-field"><span>{tr("playbooks.caption")}</span>
      <textarea rows={2} value={caption} readOnly={!pending} onChange={(event) => setCaption(event.target.value)} />
    </label>}
    {pending && dirty && <div className="pb-rv-save"><button type="button" className="ghost" disabled={busy} onClick={() => { setText(item.text || ""); setCaption(item.caption || ""); }}>{tr("common.cancel")}</button><button type="button" className="primary" disabled={busy} onClick={save}>{tr("common.save")}</button></div>}
    {revisions.length > 0 && <details className="pb-rv-revisions">
      <summary>{trCount(revisions.length, "playbooks.earlierVersion", "playbooks.earlierVersions")}</summary>
      <ol>{revisions.slice().reverse().map((revision, index) => <li key={`${revision.at}-${index}`}><small className="pb-muted">{when(revision.at)}{revision.by ? ` · ${revision.by}` : ""}</small><p>{revision.text || "—"}</p>{revision.caption ? <p className="pb-muted">{revision.caption}</p> : null}</li>)}</ol>
    </details>}
    <section className="pb-rv-comments" aria-label={tr("playbooks.comments")}>
      <h4>{tr("playbooks.comments")}</h4>
      {list(item.comments).length === 0 ? <p className="pb-muted">{tr("playbooks.noCommentsAgentReceivesEach")}</p>
        : <ul>{item.comments.map((entry) => <li key={entry.id}>
          <header><strong>{entry.author?.kind === "agent" ? entry.author.name || tr("common.agent") : entry.author?.name || tr("playbooks.youInformal")}</strong><small className="pb-muted">{when(entry.at)}</small>{entry.appliedAt && <span className="pb-chip pb-rv-applied"><AppIcon name="check" size={12} />{tr("playbooks.applied")}</span>}</header>
          <p>{entry.text}</p>
        </li>)}</ul>}
      {pending && <div className="pb-rv-compose">
        <textarea rows={2} aria-label={tr("playbooks.commentNoun")} placeholder={tr("playbooks.feedbackAgent")} value={comment} onChange={(event) => setComment(event.target.value)} />
        <button type="button" className="ghost" disabled={busy || !comment.trim()} onClick={send}>{tr("common.comment")}</button>
      </div>}
    </section>
    {error && <p className="pb-error" role="alert">{error}</p>}
    {pending ? <footer className="pb-rv-actions">
      <button type="button" className="ghost" disabled={busy} onClick={() => decide("reject")}><AppIcon name="close" size={14} />{tr("common.decline")}</button>
      <button type="button" className="primary" disabled={busy} onClick={() => decide("approve")}><AppIcon name="check" size={14} />{tr("common.approve")}</button>
    </footer> : <p className="pb-muted">{tr("playbooks.on", STATUS_LABEL[item.status], when(item.decidedAt))}</p>}
  </article>;
}

// onDecided(item): called once an item is approved or declined (the run it came from takes the founder back).
export default function ReviewQueue({ api, project, focus, onBack, onChanged, onDecided }) {
  const [items, setItems] = useState(() => cache.get(project.id) || null);
  const [filter, setFilter] = useState("pending");
  const [selected, setSelected] = useState(focus || null);
  const [error, setError] = useState("");
  const base = `/api/projects/${encodeURIComponent(project.id)}/reviews`;
  useEffect(() => {
    api(base).then((reply) => { cache.set(project.id, list(reply.items)); setItems(list(reply.items)); }).catch((failure) => setError(failure.message));
  }, [api, base, project.id]);
  const shown = useMemo(() => list(items).filter((item) => (filter === "pending" ? item.status === "pending" : item.status !== "pending")), [items, filter]);
  const counts = { pending: list(items).filter((item) => item.status === "pending").length, decided: list(items).filter((item) => item.status !== "pending").length };
  const current = list(items).find((item) => item.id === selected) || null;
  // The first pending item opens by default on a wide screen; the phone shows the list first.
  const active = current || (typeof window !== "undefined" && window.matchMedia?.("(min-width: 760px)").matches ? shown[0] : null);
  const refused = useRefusedSaves();
  // Another item, or another page, may be open once the server has recorded a decision.
  const openId = useRef(null);
  useEffect(() => { openId.current = active?.id || null; return () => { openId.current = null; }; }, [active?.id]);
  const onSaved = (next) => {
    const isStillOpen = openId.current === next.id;
    const merged = list(items).map((item) => (item.id === next.id ? next : item));
    cache.set(project.id, merged); setItems(merged);
    if (next.status !== "pending") { onChanged?.(); if (isStillOpen) { setSelected(null); onDecided?.(next); } }
  };
  return <div className="pb-rv">
    <button type="button" className="ghost pb-back" onClick={onBack}><AppIcon name="chevron" size={14} />{tr("common.playbooks")}</button>
    <header className="pb-run-head">
      <div>
        <h2>{tr("common.review")}</h2>
        <p className="pb-muted">{tr("playbooks.whatAgentsPreparedReadFix")}</p>
      </div>
      <nav className="pb-filters" aria-label={tr("playbooks.filter")}>
        <button type="button" className={filter === "pending" ? "active" : ""} onClick={() => { setFilter("pending"); setSelected(null); }}>{tr("playbooks.pending", counts.pending)}</button>
        <button type="button" className={filter === "decided" ? "active" : ""} onClick={() => { setFilter("decided"); setSelected(null); }}>{tr("playbooks.decided", counts.decided)}</button>
      </nav>
    </header>
    <RefusedSaves saves={refused} />
    {error && <p className="pb-error" role="alert">{error}</p>}
    {items === null ? <div className="pb-rv-layout"><div className="pb-panel pb-skeleton" aria-busy="true" /><div className="pb-panel pb-skeleton" aria-busy="true" /></div>
      : !shown.length ? <section className="pb-panel"><p className="pb-muted">{filter === "pending" ? tr("playbooks.nothingReviewYetAgentsWill") : tr("playbooks.nothingDecidedYet")}</p></section>
        : <div className={`pb-rv-layout ${active ? "has-detail" : ""}`}>
          <ul className="pb-rv-list" aria-label={tr("playbooks.items")}>{shown.map((item) => {
            const open = list(item.comments).filter((entry) => entry.author?.kind === "founder" && !entry.appliedAt).length;
            return <li key={item.id}><button type="button" className={active?.id === item.id ? "active" : ""} aria-current={active?.id === item.id ? "true" : undefined} onClick={() => setSelected(item.id)}>
              <span className="pb-todo-icon"><AppIcon name={KIND_ICON[item.kind] || "note"} size={14} /></span>
              <span className="pb-todo-text"><strong>{item.title}</strong><small>{[item.createdBy?.name, item.status === "pending" ? when(item.updatedAt) : STATUS_LABEL[item.status], open ? trCount(open, "playbooks.openComment", "playbooks.openComments") : ""].filter(Boolean).join(" · ")}</small></span>
            </button></li>;
          })}</ul>
          {active && <Detail key={active.id} refused={refused} api={api} projectId={project.id} item={active} onSaved={onSaved} onBack={() => setSelected(null)} />}
        </div>}
  </div>;
}
