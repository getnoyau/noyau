// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { FileTypeIcon } from "./file-type-icon.jsx";
import { formatBytes } from "./admin-format.js";
import { LOCALE, tr, trCount } from "./i18n.js";
import { buildShareMessage, fileExtension, isImageShare, shareSendError, shareTargets, SHARE_MAX_FILE_BYTES } from "./share-intake.js";
import { Modal } from "./ui/modal.jsx";
import { pasteDecision, pasteFileName } from "../shared/paste-attachment.js";
import "./share-sheet.css";

const THUMB_MAX = 15 * 1024 * 1024;
const size = (bytes) => formatBytes(bytes, LOCALE, tr);

// "Send to an agent": what the OS share sheet brought in, which agent gets it, an optional note.
export function ShareSheet({ share, sessions = [], projects = [], recent = {}, api, readFile, renderAgentIcon, onSent, onCancel, onLater }) {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(null);
  const [error, setError] = useState("");
  const [thumbs, setThumbs] = useState({});
  const [removed, setRemoved] = useState([]);
  const blobs = useRef(new Map());
  const targets = useMemo(() => shareTargets(sessions, { recent, query, projects }), [sessions, recent, query, projects]);
  const anyTarget = useMemo(() => shareTargets(sessions, { recent, projects }).length > 0, [sessions, recent, projects]);
  const chosen = target && targets.some((session) => session.id === target) ? target : null;
  const files = share.files.filter((file) => !removed.includes(file.id));
  const tooLarge = files.filter((file) => file.tooLarge);
  const empty = !files.length && !share.text && !share.url;
  const total = files.reduce((sum, file) => sum + (file.size || 0), 0);
  const textAttached = share.text ? pasteDecision(share.text, { draftLength: note.length }) === "attach" : false;

  useEffect(() => { setTarget(null); setNote(""); setError(""); setQuery(""); setRemoved([]); blobs.current = new Map(); }, [share.id]);
  useEffect(() => {
    let alive = true; const urls = [];
    (async () => {
      for (const file of share.files) {
        if (!isImageShare(file) || file.tooLarge || (file.size || 0) > THUMB_MAX) continue;
        try {
          const blob = await readFile(share, file); blobs.current.set(file.id, blob);
          if (!alive || typeof URL.createObjectURL !== "function") return;
          const url = URL.createObjectURL(blob); urls.push(url);
          setThumbs((old) => ({ ...old, [file.id]: url }));
        } catch { /* icon fallback */ }
      }
    })();
    return () => { alive = false; urls.forEach((url) => URL.revokeObjectURL(url)); setThumbs({}); };
  }, [share.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    if (!chosen || sending || tooLarge.length || empty) return;
    setError("");
    const uploads = [...files];
    const steps = uploads.length + (textAttached ? 1 : 0);
    const attachments = [];
    try {
      for (const [index, file] of uploads.entries()) {
        setSending({ done: index, total: steps });
        const blob = blobs.current.get(file.id) || await readFile(share, file);
        if (blob.size > SHARE_MAX_FILE_BYTES) throw Object.assign(new Error(tr("« {0} » dépasse 500 Mo : Noyau ne peut pas l'envoyer.", file.name)), { status: 413 });
        const form = new FormData(); form.append("file", new File([blob], file.name, { type: file.type || blob.type || "application/octet-stream" })); form.append("sessionId", chosen);
        const result = await api("/api/uploads/file", { method: "POST", body: form });
        attachments.push({ name: file.name, path: result.path });
      }
      if (textAttached) {
        setSending({ done: uploads.length, total: steps });
        const form = new FormData(); form.append("file", new File([share.text], pasteFileName(share.text, new Date(), tr("collage")), { type: "text/plain" })); form.append("sessionId", chosen);
        const result = await api("/api/uploads/file", { method: "POST", body: form });
        attachments.push({ name: result.name, path: result.path });
      }
      const text = buildShareMessage({ note, share, attachments, textAttached, attachmentLine: (path) => tr("Fichier joint : {0}", path) });
      await onSent(chosen, text);
    } catch (reason) {
      setError(shareSendError(reason, {
        network: tr("Connexion perdue : le partage reste en attente, réessayez une fois reconnecté."),
        forbidden: tr("Cet agent n'accepte pas de fichiers de votre profil : choisissez-en un autre."),
        tooLarge: tr("Fichier trop volumineux (maximum 500 Mo)."),
      }));
    } finally { setSending(null); }
  }

  const summary = [
    files.length ? trCount(files.length, "{0} fichier", "{0} fichiers") : "",
    total ? size(total) : "",
    !files.length && share.text ? tr("Texte") : "",
    !files.length && !share.text && share.url ? tr("Lien") : "",
  ].filter(Boolean).join(" · ");

  return (
    <Modal onClose={onLater} dismissible={!sending} size="md" className="share-sheet" bodyClassName="share-sheet-body" titleId="share-sheet-title"
      icon="share" title={tr("Envoyer à un agent")} description={summary || undefined}
      actions={[
        { key: "cancel", label: tr("Annuler le partage"), disabled: Boolean(sending), onClick: onCancel },
        { key: "send", variant: "primary", className: "share-sheet-send", busy: Boolean(sending), disabled: !chosen || Boolean(sending) || tooLarge.length > 0 || empty, onClick: send,
          label: sending ? (sending.total > 1 ? tr("Envoi {0}/{1}…", sending.done + 1, sending.total) : tr("Envoi…")) : tr("Envoyer") },
      ]}>
      {files.length > 0 && <ul className="share-sheet-files" aria-label={tr("Fichiers partagés")}>
        {files.map((file) => <li key={file.id} className={file.tooLarge ? "too-large" : ""}>
          <span className="share-sheet-thumb">{thumbs[file.id] ? <img src={thumbs[file.id]} alt="" /> : <FileTypeIcon extension={fileExtension(file.name)} size={20} />}</span>
          <span className="share-sheet-file-name" title={file.name}>{file.name}</span>
          <span className="share-sheet-file-size">{file.tooLarge ? tr("Plus de 500 Mo") : file.size !== null ? size(file.size) : ""}</span>
          {(files.length > 1 || share.text || share.url || file.tooLarge) && <button type="button" className="share-sheet-remove" aria-label={tr("Retirer {0}", file.name)} title={tr("Retirer")} disabled={Boolean(sending)} onClick={() => setRemoved((old) => [...old, file.id])}><AppIcon name="close" size={14} /></button>}
        </li>)}
      </ul>}
      {share.skipped > 0 && <p className="share-sheet-note">{trCount(share.skipped, "{0} fichier de plus ignoré (20 au maximum par partage).", "{0} fichiers de plus ignorés (20 au maximum par partage).")}</p>}
      {(share.text || share.url || share.subject) && <div className="share-sheet-text">
        {share.subject && share.subject !== share.text && <strong>{share.subject}</strong>}
        {share.text && <p>{share.text}</p>}
        {share.url && !share.text.includes(share.url) && <p className="share-sheet-link">{share.url}</p>}
        {textAttached && <small>{tr("Texte long : il partira en fichier joint ({0} caractères).", share.text.length.toLocaleString(LOCALE))}</small>}
      </div>}

      <div className="share-sheet-pick">
        <label className="share-sheet-search">
          <AppIcon name="search" size={16} />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Rechercher un agent")} aria-label={tr("Rechercher un agent")} enterKeyHint="search" disabled={!anyTarget} />
        </label>
        <div className="share-sheet-agents" role="radiogroup" aria-label={tr("Agent destinataire")}>
          {targets.map((session) => {
            const project = session.project?.name || projects.find((item) => item.id === session.projectId)?.name || "";
            return <button type="button" role="radio" aria-checked={chosen === session.id} key={session.id} className={`share-sheet-agent${chosen === session.id ? " selected" : ""}`} onClick={() => { setTarget(session.id); setError(""); }}>
              {renderAgentIcon?.(session)}
              <span className="share-sheet-agent-text"><span className="share-sheet-agent-name">{session.name || session.assistant}</span>{project && <span className="share-sheet-agent-project">{project}</span>}</span>
              <span className="share-sheet-radio" aria-hidden="true">{chosen === session.id && <AppIcon name="check" size={14} />}</span>
            </button>;
          })}
          {!targets.length && <p className="share-sheet-empty">{anyTarget ? tr("Aucun agent ne correspond à « {0} ».", query.trim()) : tr("Aucun agent ne peut recevoir ce partage : créez un agent ou demandez l'accès en écriture à son propriétaire.")}</p>}
        </div>
      </div>

      <textarea className="share-sheet-message" value={note} onChange={(event) => setNote(event.target.value)} placeholder={tr("Message pour l'agent (facultatif)")} aria-label={tr("Message pour l'agent (facultatif)")} rows={2} maxLength={4000} />
      {tooLarge.length > 0 && <p className="form-error" role="alert">{trCount(tooLarge.length, "{0} fichier dépasse 500 Mo : retirez-le du partage pour envoyer le reste.", "{0} fichiers dépassent 500 Mo : retirez-les du partage pour envoyer le reste.")}</p>}
      {empty && <p className="form-error" role="alert">{tr("Plus rien à envoyer : annulez le partage.")}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
