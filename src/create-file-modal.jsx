// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./create-file-modal.css";

let nextId = 1;
const blank = () => ({ id: String(nextId++), name: "", content: "" });
const size = (text) => { const bytes = new Blob([text]).size; return bytes < 1024 ? tr("{0} o", bytes) : tr("{0} Ko", (bytes / 1024).toFixed(1)); };

// Texte joint : un jeton, une config ou un long texte part en fichier joint au message, sans encombrer la saisie.
export function CreateFileModal({ session, api, onClose, onSend }) {
  const [files, setFiles] = useState(() => [blank()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const firstArea = useRef(null);
  const filled = files.filter((file) => file.content.trim());

  const update = (id, field, value) => setFiles((old) => old.map((file) => (file.id === id ? { ...file, [field]: value } : file)));
  const paste = async (id) => { try { const text = await navigator.clipboard?.readText?.(); if (text) update(id, "content", text); } catch {} };

  async function submit(event) {
    event?.preventDefault();
    if (!filled.length) { setError(tr("Écris ou colle un texte avant de le joindre.")); return; }
    setSaving(true); setError("");
    try {
      const payload = filled.map((file, index) => ({ name: file.name.trim() || (filled.length > 1 ? `texte-${index + 1}.txt` : "texte.txt"), content: file.content }));
      const result = await api("/api/uploads/raw-files", { method: "POST", body: JSON.stringify({ sessionId: session.id, files: payload }) });
      if (!result.files?.length) throw new Error(tr("Le texte n'a pas pu être joint."));
      onSend(result.files);
      onClose();
    } catch (failure) {
      setError(failure.message || tr("Le texte n'a pas pu être joint."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} size="md" phone="full" as="form" onSubmit={submit} className="nycf" dismissible={!saving} dirty={files.some((file) => file.content.trim() || file.name.trim())} titleId="nycf-title"
      title={tr("Joindre un texte")} description={tr("Pour un jeton, une configuration ou un long texte : il part en fichier joint, sans encombrer ton message.")}
      initialFocus={firstArea}
      footStart={<button type="button" className="ny-btn ny-btn--ghost nycf-add" onClick={() => setFiles((old) => [...old, blank()])}><AppIcon name="plus" size={14}/>{tr("Ajouter un autre texte")}</button>}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true, disabled: saving },
        { key: "ok", type: "submit", variant: "primary", busy: saving, disabled: saving || !filled.length, label: saving ? tr("Ajout…") : filled.length > 1 ? tr("Joindre les {0} textes", filled.length) : tr("Joindre au message") },
      ]}>
      <div className="nycf-list" onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit(event); }}>
        {files.map((file, index) => <section className="nycf-item" key={file.id}>
          <div className="nycf-item-head">
            <AppIcon name="paperclip" size={14}/>
            <input type="text" value={file.name} onChange={(event) => update(file.id, "name", event.target.value)} placeholder={tr("Nom du fichier (facultatif), ex. jeton.txt")} aria-label={tr("Nom du fichier {0}", index + 1)} spellCheck="false"/>
            <button type="button" className="ny-btn nycf-paste" onClick={() => paste(file.id)} title={tr("Coller le presse-papiers")}><AppIcon name="copy" size={13}/>{tr("Coller")}</button>
            {files.length > 1 && <button type="button" className="nycf-icon" onClick={() => setFiles((old) => old.filter((item) => item.id !== file.id))} aria-label={tr("Retirer ce texte")} title={tr("Retirer ce texte")}><AppIcon name="trash" size={14}/></button>}
          </div>
          <textarea ref={index === 0 ? firstArea : undefined} value={file.content} onChange={(event) => update(file.id, "content", event.target.value)} placeholder={tr("Colle ou écris le texte ici")} aria-label={tr("Contenu du texte {0}", index + 1)} rows={7} spellCheck="false"/>
          {file.content && <small>{size(file.content)}</small>}
        </section>)}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
