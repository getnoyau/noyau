// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { tr } from "./i18n.js";
import { Button } from "./ui/button.jsx";
import { Chip } from "./ui/chip.jsx";
import { Field, TextArea, TextInput } from "./ui/field.jsx";
import { FilePick } from "./ui/file-pick.jsx";
import { Segmented } from "./ui/segmented.jsx";
import { Select } from "./ui/select.jsx";
import { Modal } from "./ui/modal.jsx";
import { Banner } from "./ui/banner.jsx";
import { EmptyState } from "./ui/empty-state.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { isNative, shareNativeProjectFile } from "./native-mobile.js";
import { saveBlob } from "./project-file-utils.js";
import { readProjectFile } from "./project-file-transport.js";
import { galleryVideoName } from "./module-gallery-name.js";
import "./module-gallery.css";

// Gallery view of a module tracker (manifest view "gallery"): 9:16 covers, detail window, edit, add, delete.
// Fields an agent filled stay agent-owned until the user edits them; edited ones are marked Manual and can be given back.
export function ModuleGallery({ module, api }) {
  const config = module.tracker;
  const base = `/api/modules/${encodeURIComponent(module.id)}/tracker`;
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [openId, setOpenId] = useState(null);
  const [editing, setEditing] = useState(null);
  const statusField = config.fields.find((field) => field.id === config.archive?.field) || config.fields.find((field) => field.type === "select");
  const options = statusField?.options || [];

  useEffect(() => {
    let alive = true;
    api(base).then((data) => alive && setItems(data.items || []), (failure) => alive && setError(failure.message));
    return () => { alive = false; };
  }, [base]);

  const src = (item, field, kind) => item[field] ? `${base}/items/${encodeURIComponent(item.id)}/${kind}/${encodeURIComponent(field)}?v=${encodeURIComponent(item.updatedAt || "")}` : "";
  const sorted = useMemo(() => (items || []).slice().sort((a, b) => (Number.isFinite(a.position) ? a.position : Infinity) - (Number.isFinite(b.position) ? b.position : Infinity) || String(a.createdAt).localeCompare(String(b.createdAt))), [items]);
  const shown = sorted.filter((item) => !filter || item[statusField?.id] === filter);
  const open = items?.find((item) => item.id === openId) || null;
  const tone = (item) => (options.indexOf(item[statusField?.id]) > 0 ? "success" : "neutral");
  const upsert = (item) => setItems((current) => (current.some((entry) => entry.id === item.id) ? current.map((entry) => (entry.id === item.id ? item : entry)) : [...current, item]));

  async function save(item, values, files) {
    let saved;
    if (item) saved = (await api(`${base}/items/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify(values) })).item;
    else saved = (await api(`${base}/items`, { method: "POST", body: JSON.stringify(values) })).item;
    upsert(saved);
    for (const [field, kind, file] of files) {
      const body = new FormData();
      body.append(kind === "image" ? "image" : "video", file);
      saved = (await api(`${base}/items/${encodeURIComponent(saved.id)}/${kind}/${encodeURIComponent(field)}`, { method: "POST", body })).item;
      upsert(saved);
    }
    return saved;
  }
  async function remove(item) {
    const label = item[config.titleField] || "";
    if (!await noyauConfirm(tr("gallery.deleteConfirm", label), { tone: "danger", confirmLabel: tr("common.delete") })) return;
    try {
      await api(`${base}/items/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setOpenId((current) => (current === item.id ? null : current));
    } catch (failure) { setError(failure.message); }
  }

  if (!items) return <div className="module-gallery">{error ? <Banner tone="error">{error}</Banner> : <p className="project-empty">{tr("common.loading")}</p>}</div>;
  return (
    <div className="module-gallery">
      <header className="module-gallery-head">
        {statusField && <div className="module-gallery-filters" role="group" aria-label={statusField.label}>
          <Chip selected={!filter} onClick={() => setFilter("")}>{tr("common.allEverything")} {items.length}</Chip>
          {options.map((option) => <Chip key={option} selected={filter === option} onClick={() => setFilter(filter === option ? "" : option)}>{option} {items.filter((item) => item[statusField.id] === option).length}</Chip>)}
        </div>}
        <Button variant="primary" onClick={() => setEditing("new")}>{tr("gallery.add", config.itemLabel)}</Button>
      </header>
      {error && <Banner tone="error">{error}</Banner>}
      {shown.length === 0
        ? <EmptyState title={filter ? tr("module.nothing", filter) : tr("gallery.empty", config.itemLabel)} />
        : <ul className="module-gallery-grid">
          {shown.map((item) => {
            const cover = config.coverField && src(item, config.coverField, "image");
            const video = config.videoField && src(item, config.videoField, "video");
            return (
              <li key={item.id}>
                <button type="button" className="module-gallery-card" onClick={() => setOpenId(item.id)} aria-label={item[config.titleField]}>
                  <span className="module-gallery-cover">
                    {cover ? <img src={cover} alt="" loading="lazy" /> : video ? <video src={`${video}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} /> : <i aria-hidden="true">▶</i>}
                  </span>
                  {statusField && item[statusField.id] && <span className={`module-gallery-badge ${tone(item)}`}>{item[statusField.id]}</span>}
                  <strong>{item[config.titleField]}</strong>
                </button>
              </li>
            );
          })}
        </ul>}
      {open && !editing && <GalleryDetail item={open} config={config} cover={config.coverField && src(open, config.coverField, "image")} video={config.videoField && src(open, config.videoField, "video")} tone={tone(open)} statusField={statusField}
        onClose={() => setOpenId(null)} onEdit={() => setEditing(open)} onDelete={() => remove(open)} />}
      {editing && <GalleryForm item={editing === "new" ? null : editing} coverSrc={editing !== "new" && config.coverField ? src(editing, config.coverField, "image") : ""} config={config} statusField={statusField} onClose={() => setEditing(null)}
        onSave={async (values, files) => { const saved = await save(editing === "new" ? null : editing, values, files); setEditing(null); setOpenId(saved.id); }}
        onRelease={async (fieldId) => { const saved = await save(editing, { _release: [fieldId] }, []); setEditing(saved); }} />}
    </div>
  );
}

function GalleryDetail({ item, config, cover, video, tone, statusField, onClose, onEdit, onDelete }) {
  const description = config.descriptionField ? item[config.descriptionField] : "";
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    if (downloading) return;
    setDownloading(true); setError("");
    try {
      const name = galleryVideoName(item[config.titleField], item[config.videoField]);
      const blob = await readProjectFile(video, { fresh: true });
      if (isNative) await shareNativeProjectFile(blob, name);
      else await saveBlob(blob, name);
    } catch (failure) { setError(tr("common.downloadFailed", failure.message)); } finally { setDownloading(false); }
  }
  return (
    <Modal open onClose={onClose} title={item[config.titleField]} size="md" className="module-gallery-detail"
      footStart={<Button size="sm" variant="ghost" className="module-gallery-delete" onClick={onDelete}>{tr("common.delete")}</Button>}
      actions={[...(video ? [{ label: tr("common.download"), variant: "secondary", onClick: download, busy: downloading }] : []), { label: tr("common.edit"), variant: "primary", onClick: onEdit }]}>
      {error && <Banner tone="error">{error}</Banner>}
      {video
        ? <video className="module-gallery-player" src={video} poster={cover || undefined} controls playsInline preload="metadata" aria-label={item[config.titleField]} />
        : cover ? <img className="module-gallery-player" src={cover} alt={item[config.titleField]} /> : null}
      {statusField && item[statusField.id] && <p><Chip tone={tone}>{item[statusField.id]}</Chip></p>}
      {description ? <p className="module-gallery-description">{description}</p> : <p className="module-gallery-description empty">{tr("gallery.noDescription")}</p>}
    </Modal>
  );
}

function GalleryForm({ item, coverSrc, config, statusField, onClose, onSave, onRelease }) {
  const editable = config.fields.filter((field) => ["text", "longtext", "select"].includes(field.type));
  const [values, setValues] = useState(() => Object.fromEntries(editable.map((field) => [field.id, item?.[field.id] ?? (field.type === "select" ? field.options[0] : "")])));
  const [coverFile, setCoverFile] = useState(null);
  const [videoFile, setVideoFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const coverPreview = useMemo(() => (coverFile ? URL.createObjectURL(coverFile) : ""), [coverFile]);
  useEffect(() => () => { if (coverPreview) URL.revokeObjectURL(coverPreview); }, [coverPreview]);
  const manual = new Set(item?.key ? item.manual || [] : []);
  const title = values[config.titleField]?.trim();
  useEffect(() => { if (item) setValues((current) => ({ ...current, ...Object.fromEntries(editable.filter((field) => !(field.id in current)).map((field) => [field.id, item[field.id] ?? ""])) })); }, [item]);
  const owned = (id) => manual.has(id) && (
    <span className="module-gallery-manual"><Chip tone="warning">{tr("gallery.manual")}</Chip><Button size="sm" variant="ghost" onClick={() => onRelease(id).catch((failure) => setError(failure.message))}>{tr("gallery.giveBack")}</Button></span>
  );
  async function submit(event) {
    event?.preventDefault();
    if (!title) { setError(tr("gallery.titleRequired")); return; }
    setBusy(true); setError("");
    const files = [];
    if (coverFile && config.coverField) files.push([config.coverField, "image", coverFile]);
    if (videoFile && config.videoField) files.push([config.videoField, "video", videoFile]);
    const changed = item ? Object.fromEntries(Object.entries(values).filter(([id, value]) => value !== (item[id] ?? ""))) : values;
    try { await onSave(changed, files); } catch (failure) { setError(failure.message); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={item ? tr("gallery.editTitle", item[config.titleField]) : tr("gallery.add", config.itemLabel)} as="form" onSubmit={submit} dismissible={!busy}
      dirty={Boolean(coverFile || videoFile || (item ? editable.some((field) => values[field.id] !== (item[field.id] ?? "")) : title))}
      actions={[{ label: tr("common.cancel"), variant: "ghost", onClick: onClose, disabled: busy }, { label: item ? tr("common.save") : tr("common.create"), variant: "primary", type: "submit", busy }]}>
      {error && <Banner tone="error">{error}</Banner>}
      {editable.map((field) => (
        <div key={field.id} className="module-gallery-field">
        <Field label={field.label}>
          {field.type === "longtext" ? <TextArea rows={5} value={values[field.id]} onChange={(event) => setValues({ ...values, [field.id]: event.target.value })} />
            : field.type === "select" ? <ChoiceInput field={field} value={values[field.id]} onChange={(value) => setValues({ ...values, [field.id]: value })} />
              : <TextInput value={values[field.id]} autoFocus={field.id === config.titleField} maxLength={160} onChange={(event) => setValues({ ...values, [field.id]: event.target.value })} />}
        </Field>
        {owned(field.id)}
        </div>
      ))}
      {config.coverField && <div className="module-gallery-field"><Field label={tr("gallery.cover")} hint={tr("gallery.coverHint")}>
        <FilePick accept="image/png,image/jpeg,image/webp" file={coverFile} current={coverSrc ? tr("gallery.currentFile") : ""} onFile={setCoverFile} />
      </Field>
      {(coverPreview || coverSrc) && <img className="module-gallery-thumb" src={coverPreview || coverSrc} alt={tr("gallery.coverPreview")} />}
      {owned(config.coverField)}</div>}
      {config.videoField && <div className="module-gallery-field"><Field label={tr("gallery.video")} hint={tr("gallery.videoHint")}>
        <FilePick accept="video/mp4,video/webm" file={videoFile} current={item?.[config.videoField] ? tr("gallery.currentFile") : ""} onFile={setVideoFile} />
      </Field>{owned(config.videoField)}</div>}
    </Modal>
  );
}

// 2-4 choices read as a segmented control, more as a menu (docs/ui-norms.md); a value an agent wrote stays selectable.
function ChoiceInput({ field, value, onChange }) {
  const list = !value || field.options.includes(value) ? field.options : [...field.options, value];
  const options = list.map((option) => ({ value: option, label: option }));
  return list.length <= 4 ? <Segmented options={options} value={value} onChange={onChange} label={field.label} /> : <Select options={options} value={value} onChange={onChange} label={field.label} />;
}
