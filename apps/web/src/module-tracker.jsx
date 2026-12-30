// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr, LOCALE } from "./i18n.js";
import { RichScriptEditor } from "./rich-script.jsx";
import { ImageLightbox, openLightbox } from "./image-lightbox.jsx";
import { AppIcon } from "./app-icon.jsx";
import { Button } from "./ui/button.jsx";
import { Field } from "./ui/field.jsx";
import { Cell, DetailField, DraftInput, FieldInput, TrackerForm } from "./module-tracker-fields.jsx";
import { TrackerSplit } from "./module-tracker-split.jsx";
import { useClosing, useMedia, useRowDrag, useTracker } from "./module-tracker-data.js";
import { isSplitTracker, sortItems, statusFieldOf } from "./module-tracker-items.js";
import "./module-tracker.css";

// Below this width the item panel covers the page instead of sitting beside the list (same value in module-tracker.css).
const SHEET_QUERY = "(max-width: 1179px)";

// Editable module list. Written content (scripts) opens beside a narrow list; the others keep their fields on the row and the rest in a panel.
export function ModuleTracker({ module, api }) {
  const config = module.tracker;
  const tracker = useTracker(module, api);
  return isSplitTracker(config) ? <TrackerSplit module={module} config={config} tracker={tracker} /> : <TrackerList config={config} tracker={tracker} />;
}

function TrackerList({ config, tracker }) {
  const { items, error, patch, uploadImage, imageSrc, tagProps } = tracker;
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const sheet = useMedia(SHEET_QUERY);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const statusField = statusFieldOf(config);
  const titleField = config.fields.find((field) => field.id === config.titleField);

  const [dragging, startDrag] = useRowDrag(listRef, tracker);
  const openItem = items?.find((item) => item.id === open) || null;
  // Leaving the focused field first saves what is being typed in the panel.
  const closePanel = () => {
    const root = rootRef.current;
    if (root?.querySelector(".module-tracker-panel")?.contains(document.activeElement)) document.activeElement.blur();
    root?.querySelector(`[data-id="${CSS.escape(open || "")}"] .module-tracker-title`)?.focus({ preventScroll: true });
    setOpen(null);
  };
  useClosing(Boolean(openItem), sheet, closePanel);

  const create = async (values) => { if (await tracker.create(values)) setCreating(false); };
  const remove = async (item) => { if (await tracker.remove(item)) setOpen((current) => (current === item.id ? null : current)); };

  if (!items) return <div className="module-tracker">{error ? <p className="form-error">{error}</p> : <p className="project-empty">{tr("common.loading")}</p>}</div>;
  const { isArchived, active, archived } = sortItems(config, items);
  const order = statusField?.options || [];
  const shown = active.filter((item) => !filter || item[statusField?.id] === filter);
  const row = (item) => <TrackerRow key={item.id} item={item} imageSrc={(field) => imageSrc(item, field)} dragging={dragging === item.id} onDragStart={isArchived(item) ? null : (event) => startDrag(event, item.id)} config={config} statusField={statusField} tagProps={tagProps} open={open === item.id} onToggle={() => (open === item.id ? closePanel() : setOpen(item.id))} onPatch={(values) => patch(item.id, values)} />;

  return (
    <div className="module-tracker" ref={rootRef}>
      <ImageLightbox/>
      <header>
        {statusField && <div className="module-tracker-filters">
          <button type="button" aria-pressed={!filter} onClick={() => setFilter("")}>{tr("common.allEverything")}<b>{active.length}</b></button>
          {order.filter((option) => !(config.archive?.field === statusField.id && config.archive.value === option)).map((option) => <button type="button" key={option} aria-pressed={filter === option} onClick={() => setFilter(filter === option ? "" : option)} data-status={order.indexOf(option)}>{option}<b>{active.filter((item) => item[statusField.id] === option).length}</b></button>)}
        </div>}
        <button type="button" className="module-tracker-add" onClick={() => setCreating(true)}>＋ {tr("module.add", config.itemLabel)}</button>
      </header>
      {error && <p className="form-error">{error}</p>}
      {creating && <TrackerForm config={config} titleField={titleField} tagProps={tagProps} onSubmit={create} onCancel={() => setCreating(false)} />}
      <div className={`module-tracker-split ${openItem ? "has-panel" : ""}`}>
        <div className="module-tracker-main">
          <div className="module-tracker-list" ref={listRef}>
            {shown.map(row)}
            {!shown.length && <p className="project-empty">{filter ? tr("module.nothing", filter) : tr("module.nothingProgress")}</p>}
          </div>
          {archived.length > 0 && <details className="module-tracker-archive">
            <summary>{tr("module.archiveNounPlural")} <b>{archived.length}</b></summary>
            <div className="module-tracker-list">{archived.map(row)}</div>
          </details>}
        </div>
        {openItem && <TrackerPanel key={openItem.id} item={openItem} config={config} tagProps={tagProps} archived={isArchived(openItem)} imageSrc={(field) => imageSrc(openItem, field)} onImage={(fieldId, file) => uploadImage(openItem.id, fieldId, file)} onPatch={(values) => patch(openItem.id, values)} onRemove={() => remove(openItem)} onClose={closePanel} />}
      </div>
    </div>
  );
}

function TrackerRow({ item, dragging, onDragStart, config, statusField, tagProps, open, onToggle, onPatch, imageSrc }) {
  const inline = config.fields.filter((field) => field.id !== config.titleField && !field.detail && field.type !== "longtext" && field.type !== "image");
  const long = config.fields.filter((field) => field.type === "longtext");
  const images = config.fields.filter((field) => field.type === "image");
  const thumbs = images.filter((field) => !field.detail);
  const hasDetail = config.fields.some((field) => field.detail);
  const statusIndex = statusField ? statusField.options.indexOf(item[statusField.id]) : -1;
  const hasScript = long.some((field) => item[field.id]);
  const title = item[config.titleField] || "";
  // Detail fields live behind this button too, so it names them all; else the video tracker keeps its script wording and the others name their long field.
  const scripted = long.length === 1 && long[0].id === "script";
  const detailLabel = hasDetail ? (open ? tr("common.close") : tr("module.moreDetails")) : scripted ? (open ? tr("module.closeScript") : hasScript ? tr("module.readScript") : tr("module.writeScript")) : open ? tr("common.close") : hasScript ? tr("module.view", long.map((field) => field.label).join(", ")) : tr("module.text", long.map((field) => field.label).join(", "));
  return (
    <article className={`module-tracker-item ${open ? "open" : ""} ${dragging ? "dragging" : ""}`} data-status={statusIndex} data-id={item.id}>
      <div
        className="module-tracker-line"
        onPointerDown={(event) => {
          if (event.target.closest("button, input, select, textarea, label, a, .module-tracker-cell")) return;
          onDragStart?.(event);
        }}
      >
        {onDragStart && <button type="button" className="module-tracker-handle" onPointerDown={onDragStart} title={tr("module.dragReorder")} aria-label={tr("common.move", title)}><i aria-hidden="true">⋮⋮</i></button>}
        {thumbs.map((field) => item[field.id]
          ? <button type="button" key={field.id} className="module-tracker-thumb" onClick={(event) => openLightbox([{ src: imageSrc(field), alt: title }], 0, event.currentTarget)} aria-label={tr("common.enlargeImage2", title)}><img src={imageSrc(field)} alt="" loading="lazy" decoding="async"/></button>
          : <button type="button" key={field.id} className="module-tracker-thumb empty" onClick={open ? undefined : onToggle} aria-label={tr("module.addPreview", title)} title={tr("module.noPreviewYet")}><i aria-hidden="true">＋</i></button>)}
        <button type="button" className="module-tracker-title" onClick={onToggle} aria-expanded={open}>
          <strong>{item[config.titleField]}</strong>
        </button>
        {inline.map((field) => (
          <Cell key={field.id} field={field} className={`module-tracker-cell ${field.type} ${field === statusField ? "status" : ""}`} title={field.label} data-status={field === statusField ? statusIndex : undefined}>
            {field.type === "checkbox" && <span>{field.label}</span>}
            <FieldInput field={field} tagProps={tagProps} value={item[field.id]} onChange={(value) => onPatch({ [field.id]: value })} />
          </Cell>
        ))}
        {(hasDetail || long.length > 0 || images.length > 0) && <button type="button" className={`module-tracker-script-toggle ${hasDetail || hasScript ? "has" : ""}`} aria-expanded={open} onClick={onToggle}>{hasDetail || long.length ? detailLabel : open ? tr("common.close") : tr("common.details")}</button>}
      </div>
    </article>
  );
}

// Everything about one item, beside the list (over the page on narrow screens): detail fields, images, long texts, rename, delete.
function TrackerPanel({ item, config, tagProps, archived, imageSrc, onImage, onPatch, onRemove, onClose }) {
  const panel = useRef(null);
  const title = item[config.titleField] || "";
  const detail = config.fields.filter((field) => field.detail && field.type !== "longtext" && field.type !== "image");
  const images = config.fields.filter((field) => field.type === "image");
  const long = config.fields.filter((field) => field.type === "longtext");
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);
  return (
    <aside ref={panel} className="module-tracker-panel" tabIndex={-1} aria-label={title}>
      <header className="module-tracker-panel-head">
        <strong>{title}</strong>
        <Button icon={<AppIcon name="close" size={14} />} onClick={onClose}>{tr("common.close")}</Button>
      </header>
      <div className="module-tracker-detail">
        <Field label={tr("common.rename")}><DraftInput value={title} onSave={(value) => value && onPatch({ [config.titleField]: value })} /></Field>
        {detail.map((field) => <DetailField key={field.id} field={field} value={item[field.id]} tagProps={tagProps} onChange={(value) => onPatch({ [field.id]: value })} />)}
        {images.map((field) => <ImageField key={field.id} field={field} title={title} value={item[field.id]} src={imageSrc(field)} onPath={(value) => onPatch({ [field.id]: value })} onFile={(file) => onImage(field.id, file)} />)}
        {long.map((field) => <RichScriptEditor key={field.id} label={field.label} title={title} value={item[field.id]} placeholder={field.placeholder} onSave={(text) => onPatch({ [field.id]: text })} />)}
        <footer className="module-tracker-panel-foot">
          {archived && <small>{tr("module.archived", new Date(item.archivedAt).toLocaleDateString(LOCALE))}</small>}
          <Button variant="danger" onClick={onRemove}>{tr("common.delete")}</Button>
        </footer>
      </div>
    </aside>
  );
}

// Preview of one image field: import or paste a file, or point at an image in the project (what agents generate).
function ImageField({ field, title, value, src, onPath, onFile }) {
  const input = useRef(null);
  const [path, setPath] = useState(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  const uploaded = value?.startsWith("upload:");
  const pick = (file) => { if (file && /^image\//.test(file.type)) onFile(file); };
  const savePath = () => { if (path !== null && path.trim() !== (uploaded ? "" : value || "")) onPath(path.trim()); setPath(null); };
  return (
    <div className="tracker-image" onPaste={(event) => pick([...event.clipboardData.files].find((file) => file.type.startsWith("image/")))}
      onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); pick(event.dataTransfer.files[0]); }}>
      <strong>{field.label}</strong>
      {value && !broken
        ? <button type="button" className="tracker-image-preview" onClick={(event) => openLightbox([{ src, alt: title }], 0, event.currentTarget)} aria-label={tr("common.enlargeImage2", title)}><img src={src} alt={title} onError={() => setBroken(true)}/></button>
        : <button type="button" className="tracker-image-preview empty" onClick={() => input.current?.click()}><span>{broken ? tr("module.imageNotFound", value) : tr("module.dropPasteUploadImage")}</span></button>}
      <div className="tracker-image-actions">
        <button type="button" onClick={() => input.current?.click()}>{value ? tr("module.replaceImage") : tr("module.uploadImage")}</button>
        {value && <button type="button" className="ghost" onClick={() => onPath("")}>{tr("common.remove")}</button>}
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(event) => { pick(event.target.files[0]); event.target.value = ""; }} />
      </div>
      <label><span>{tr("module.pathProject")}</span><input value={path ?? (uploaded ? "" : value || "")} placeholder="social/posts/idee.png" onChange={(event) => setPath(event.target.value)} onBlur={savePath} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
    </div>
  );
}
