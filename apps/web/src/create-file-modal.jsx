// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./create-file-modal.css";

let nextId = 1;
const blank = () => ({ id: String(nextId++), name: "", content: "" });
const size = (text) => { const bytes = new Blob([text]).size; return bytes < 1024 ? tr("common.b", bytes) : tr("common.kb", (bytes / 1024).toFixed(1)); };

// Attached text: a token, a config or a long text goes as a file attached to the message, without cluttering the input.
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
    if (!filled.length) { setError(tr("create.writePasteSomeTextBefore")); return; }
    setSaving(true); setError("");
    try {
      const payload = filled.map((file, index) => ({ name: file.name.trim() || (filled.length > 1 ? `texte-${index + 1}.txt` : "texte.txt"), content: file.content }));
      const result = await api("/api/uploads/raw-files", { method: "POST", body: JSON.stringify({ sessionId: session.id, files: payload }) });
      if (!result.files?.length) throw new Error(tr("create.textCouldNotAttached"));
      onSend(result.files);
      onClose();
    } catch (failure) {
      setError(failure.message || tr("create.textCouldNotAttached"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} size="md" phone="full" as="form" onSubmit={submit} className="nycf" dismissible={!saving} dirty={files.some((file) => file.content.trim() || file.name.trim())} titleId="nycf-title"
      title={tr("composer.writeFile")} description={tr("create.tokenConfigLongTextSent")}
      initialFocus={firstArea}
      footStart={<button type="button" className="ny-btn ny-btn--ghost nycf-add" onClick={() => setFiles((old) => [...old, blank()])}><AppIcon name="plus" size={14}/>{tr("create.addAnotherText")}</button>}
      actions={[
        { key: "cancel", label: tr("common.cancel"), dismiss: true, disabled: saving },
        { key: "ok", type: "submit", variant: "primary", busy: saving, disabled: saving || !filled.length, label: saving ? tr("create.adding") : filled.length > 1 ? tr("create.attachTexts", filled.length) : tr("create.attachMessage") },
      ]}>
      <div className="nycf-list" onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit(event); }}>
        {files.map((file, index) => <section className="nycf-item" key={file.id}>
          <div className="nycf-item-head">
            <AppIcon name="paperclip" size={14}/>
            <input type="text" value={file.name} onChange={(event) => update(file.id, "name", event.target.value)} placeholder={tr("create.fileNameOptionalEG")} aria-label={tr("create.fileName", index + 1)} spellCheck="false"/>
            <button type="button" className="ny-btn nycf-paste" onClick={() => paste(file.id)} title={tr("create.pasteClipboard")}><AppIcon name="copy" size={13}/>{tr("common.paste")}</button>
            {files.length > 1 && <button type="button" className="nycf-icon" onClick={() => setFiles((old) => old.filter((item) => item.id !== file.id))} aria-label={tr("create.removeText")} title={tr("create.removeText")}><AppIcon name="trash" size={14}/></button>}
          </div>
          <textarea ref={index === 0 ? firstArea : undefined} value={file.content} onChange={(event) => update(file.id, "content", event.target.value)} placeholder={tr("create.pasteWriteTextHere")} aria-label={tr("create.textContent", index + 1)} rows={7} spellCheck="false"/>
          {file.content && <small>{size(file.content)}</small>}
        </section>)}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
