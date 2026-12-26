// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr, LOCALE } from "./i18n.js";
import { RichScriptEditor } from "./rich-script.jsx";
import { ImageLightbox, openLightbox } from "./image-lightbox.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { AppIcon } from "./app-icon.jsx";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { topLayer } from "./overlay-layers.js";
import { Button } from "./ui/button.jsx";
import { Field, TextInput } from "./ui/field.jsx";
import { Select } from "./ui/select.jsx";
import { Switch } from "./ui/switch.jsx";
import "./module-tracker.css";

// Below this width the item panel covers the page instead of sitting beside the list (same value in module-tracker.css).
const SHEET_QUERY = "(max-width: 1179px)";

// Editable module list (e.g. videos and scripts): status, tags and checkboxes on the row, the rest in a side panel.
export function ModuleTracker({ module, api }) {
  const config = module.tracker;
  const base = `/api/modules/${encodeURIComponent(module.id)}/tracker`;
  const [items, setItems] = useState(null);
  const [tags, setTags] = useState({});
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [sheet, setSheet] = useState(() => window.matchMedia(SHEET_QUERY).matches);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const dragRef = useRef(null);
  const statusField = config.fields.find((field) => field.id === config.archive?.field) || config.fields.find((field) => field.type === "select");
  const titleField = config.fields.find((field) => field.id === config.titleField);

  useEffect(() => {
    let alive = true;
    api(base).then((data) => { if (!alive) return; setItems(data.items || []); setTags(data.tags || {}); }, (failure) => alive && setError(failure.message));
    return () => { alive = false; };
  }, [base]);
  useEffect(() => {
    const media = window.matchMedia(SHEET_QUERY);
    const sync = () => setSheet(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const openItem = items?.find((item) => item.id === open) || null;
  // Leaving the focused field first saves what is being typed in the panel.
  const closePanel = () => {
    const root = rootRef.current;
    if (root?.querySelector(".module-tracker-panel")?.contains(document.activeElement)) document.activeElement.blur();
    root?.querySelector(`[data-id="${CSS.escape(open || "")}"] .module-tracker-title`)?.focus({ preventScroll: true });
    setOpen(null);
  };
  const closeRef = useRef(closePanel);
  closeRef.current = closePanel;
  useBackLayer(sheet && Boolean(openItem), () => closeRef.current());
  useEffect(() => {
    if (!openItem) return undefined;
    // Escape belongs first to what is open above the panel: image viewer, full-screen script, tag menu, dialog.
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || topLayer()) return;
      if (document.querySelector(".ny-lightbox, .tracker-script.full") || event.target.closest?.(".tracker-tag-menu")) return;
      event.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [Boolean(openItem)]);

  async function run(work) {
    setError("");
    try { return await work(); } catch (failure) { setError(failure.message); return null; }
  }
  async function create(values) {
    const data = await run(() => api(`${base}/items`, { method: "POST", body: JSON.stringify(values) }));
    if (data?.item) { setItems((current) => [...(current || []), data.item]); setCreating(false); }
  }
  async function patch(id, values) {
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...values } : item));
    const data = await run(() => api(`${base}/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(values) }));
    if (data?.item) setItems((current) => current.map((item) => item.id === id ? { ...data.item, ...pendingText(current, id, values) } : item));
    else api(base).then((fresh) => setItems(fresh.items || []), () => {});
  }
  async function remove(item) {
    if (!await noyauConfirm(tr("module.deleteCannotUndone", item[config.titleField] || ""), { tone: "danger", confirmLabel: tr("common.delete") })) return;
    const data = await run(() => api(`${base}/items/${encodeURIComponent(item.id)}`, { method: "DELETE" }));
    if (data) { setItems((current) => current.filter((entry) => entry.id !== item.id)); setOpen((current) => (current === item.id ? null : current)); }
  }
  async function saveTags(fieldId, list) {
    setTags((current) => ({ ...current, [fieldId]: list }));
    const data = await run(() => api(`${base}/tags/${encodeURIComponent(fieldId)}`, { method: "PUT", body: JSON.stringify({ tags: list }) }));
    if (data?.tags) setTags(data.tags);
  }
  async function uploadImage(id, fieldId, file) {
    const body = new FormData();
    body.append("image", file);
    const data = await run(() => api(`${base}/items/${encodeURIComponent(id)}/image/${encodeURIComponent(fieldId)}`, { method: "POST", body }));
    if (data?.item) setItems((current) => current.map((item) => item.id === id ? data.item : item));
  }
  const tagProps = { tags, onTags: saveTags };
  const imageSrc = (item, field) => item[field.id] ? `${base}/items/${encodeURIComponent(item.id)}/image/${encodeURIComponent(field.id)}?v=${encodeURIComponent(item.updatedAt || "")}` : "";

  if (!items) return <div className="module-tracker">{error ? <p className="form-error">{error}</p> : <p className="project-empty">{tr("common.loading")}</p>}</div>;
  // Without an archive every item is active, even one archived back when the module had an archive.
  const isArchived = (item) => Boolean(config.archive && item.archivedAt);
  const active = items.filter((item) => !isArchived(item));
  const archived = items.filter(isArchived).sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)));
  const order = statusField?.options || [];
  const rank = (item) => { const index = order.indexOf(item[statusField?.id]); return index < 0 ? order.length : index; };
  const byPosition = (a, b) => {
    const posA = Number.isFinite(a.position) ? a.position : Infinity;
    const posB = Number.isFinite(b.position) ? b.position : Infinity;
    if (posA !== posB) return posA - posB;
    return rank(a) - rank(b) || String(a.createdAt).localeCompare(String(b.createdAt));
  };
  const ordered = active.slice().sort(byPosition);
  const shown = ordered.filter((item) => !filter || item[statusField?.id] === filter);

  // Drag to reorder: smooth midpoint math on the window so dragging spans the whole list without jumps or sticking.
  function startDrag(event, id) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(id);

    const initialOrder = ordered.map((item) => item.id);
    dragRef.current = {
      id,
      order: [...initialOrder],
      initialOrder,
    };

    const move = (moveEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      moveEvent.preventDefault();

      const rows = [...(listRef.current?.querySelectorAll(":scope > .module-tracker-item") || [])];
      const otherRows = rows.filter((node) => node.dataset.id && node.dataset.id !== drag.id);
      if (!otherRows.length) return;

      let targetIndex = 0;
      for (const node of otherRows) {
        const box = node.getBoundingClientRect();
        const midY = box.top + box.height / 2;
        if (moveEvent.clientY > midY) targetIndex++;
      }

      const otherShownIds = otherRows.map((node) => node.dataset.id);
      const targetId = otherShownIds[targetIndex] || null;

      const without = drag.order.filter((entry) => entry !== drag.id);
      let nextOrder;
      if (targetId) {
        const insertAt = without.indexOf(targetId);
        nextOrder = [...without.slice(0, insertAt), drag.id, ...without.slice(insertAt)];
      } else {
        const lastShownId = otherShownIds[otherShownIds.length - 1];
        const lastIndex = without.indexOf(lastShownId);
        nextOrder = lastIndex >= 0
          ? [...without.slice(0, lastIndex + 1), drag.id, ...without.slice(lastIndex + 1)]
          : [...without, drag.id];
      }

      if (nextOrder.join() === drag.order.join()) return;
      drag.order = nextOrder;
      setItems((current) => current ? current.map((item) => nextOrder.includes(item.id) ? { ...item, position: nextOrder.indexOf(item.id) } : item) : current);
    };

    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      const drag = dragRef.current;
      dragRef.current = null;
      setDragging(null);
      if (drag && drag.order.join() !== drag.initialOrder.join()) {
        run(() => api(`${base}/order`, { method: "PUT", body: JSON.stringify({ ids: drag.order }) }));
      }
    };

    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }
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

// Text being typed must not be overwritten by the response of an older save.
function pendingText(current, id, values) {
  const local = current.find((item) => item.id === id) || {};
  return Object.fromEntries(Object.keys(values).filter((key) => typeof local[key] === "string" && local[key] !== values[key]).map((key) => [key, local[key]]));
}

// Color per tag by its position in the list (manifest choices then added tags): two neighbouring tags never look alike.
const TAG_COLORS = ["#ff7a59", "#6aa8ff", "#e0a24a", "#83cf8e", "#b48cff", "#f06aa8", "#4fd1c5", "#d4d45a", "#9aa7ff", "#ff9f6a"];
export function tagColor(tag, list = []) {
  const index = list.indexOf(tag);
  if (index >= 0) return TAG_COLORS[index % TAG_COLORS.length];
  let hash = 0;
  for (const char of String(tag).toLowerCase()) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return TAG_COLORS[hash % TAG_COLORS.length];
}

function TagPicker({ field, value, tags, onTags, onChange }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const box = useRef(null);
  const custom = tags[field.id] || [];
  const all = [...field.options, ...custom];
  if (value && !all.includes(value)) all.push(value);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!box.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  function add(event) {
    event?.preventDefault();
    const tag = text.trim().slice(0, 40);
    if (!tag) return;
    const existing = all.find((entry) => entry.toLowerCase() === tag.toLowerCase());
    if (!existing) onTags(field.id, [...custom, tag]);
    onChange(existing || tag);
    setText("");
    setOpen(false);
  }
  return (
    <span className="tracker-tags" ref={box}>
      <button type="button" style={value ? { "--tag": tagColor(value, all) } : undefined} className={`tracker-tag current ${value ? "" : "empty"}`} aria-expanded={open} onClick={() => setOpen(!open)} title={field.label}>{value || tr("module.pickTag")} <i aria-hidden="true">▾</i></button>
      {open && <div className="tracker-tag-menu" role="dialog" aria-label={field.label}>
        <div className="tracker-tag-list">
          {all.map((tag) => (
            <span key={tag} style={{ "--tag": tagColor(tag, all) }} className={`tracker-tag ${tag === value ? "selected" : ""}`}>
              <button type="button" onClick={() => { onChange(tag); setOpen(false); }}>{tag}</button>
              {custom.includes(tag) && <button type="button" className="drop" aria-label={tr("module.deleteTag", tag)} onClick={() => onTags(field.id, custom.filter((entry) => entry !== tag))}>×</button>}
            </span>
          ))}
        </div>
        {/* No <form>: the picker also lives inside the creation form. */}
        <div className="tracker-tag-new">
          <input value={text} autoFocus maxLength={40} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(event); if (event.key === "Escape") setOpen(false); }} placeholder={tr("module.newTag2")} aria-label={tr("module.newTag")} />
          <button type="button" disabled={!text.trim()} onClick={add}>{tr("common.add")}</button>
        </div>
      </div>}
    </span>
  );
}

function FieldInput({ field, value, onChange, autoFocus, tagProps }) {
  if (field.type === "checkbox") return <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />;
  if (field.type === "longtext") return <textarea rows={8} value={value || ""} onChange={(event) => onChange(event.target.value)} placeholder={field.label} />;
  if (field.type === "select" && field.allowCustom) return <TagPicker field={field} value={value} onChange={onChange} {...tagProps} />;
  if (field.type === "select") {
    const options = field.options.includes(value) || !value ? field.options : [...field.options, value];
    return <select value={value || ""} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select>;
  }
  return <input value={value || ""} autoFocus={autoFocus} onChange={(event) => onChange(event.target.value)} placeholder={field.label} />;
}

// A tag picker holds its own buttons: a surrounding <label> would forward the clicks.
function Cell({ field, children, ...props }) {
  return field.allowCustom ? <span {...props}>{children}</span> : <label {...props}>{children}</label>;
}

function TrackerForm({ config, titleField, tagProps, onSubmit, onCancel }) {
  const [values, setValues] = useState({});
  const set = (id, value) => setValues((current) => ({ ...current, [id]: value }));
  return (
    <form className="module-tracker-form" onSubmit={(event) => { event.preventDefault(); onSubmit(values); }}>
      {config.fields.filter((field) => !field.detail && field.type !== "longtext" && field.type !== "image").map((field) => (
        <Cell key={field.id} field={field} className={field.type === "checkbox" ? "check" : field.type}>
          <span>{field.label}</span>
          <FieldInput field={field} tagProps={tagProps} value={values[field.id] ?? (field.type === "select" ? field.options[0] : "")} onChange={(value) => set(field.id, value)} autoFocus={field.id === titleField?.id} />
        </Cell>
      ))}
      <span className="module-tracker-form-actions">
        <button type="button" className="ghost" onClick={onCancel}>{tr("common.cancel")}</button>
        <button type="submit" disabled={!values[titleField?.id]?.trim()}>{tr("common.create")}</button>
      </span>
    </form>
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

// Text saved when the field is left (or on Enter), not on every key.
function DraftInput({ value, onSave, ...rest }) {
  const [draft, setDraft] = useState(null);
  const save = () => { if (draft !== null && draft.trim() !== value) onSave(draft.trim()); setDraft(null); };
  return <TextInput {...rest} value={draft ?? value} onChange={(event) => setDraft(event.target.value)} onBlur={save} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />;
}

function DetailField({ field, value, tagProps, onChange }) {
  if (field.type === "checkbox") return <Field label={field.label}><Switch label={field.label} checked={Boolean(value)} onChange={onChange} /></Field>;
  if (field.type === "select" && field.allowCustom) return <Field label={field.label}><TagPicker field={field} value={value} onChange={onChange} {...tagProps} /></Field>;
  if (field.type === "select") {
    const options = field.options.includes(value) || !value ? field.options : [...field.options, value];
    return <Field label={field.label}><Select label={field.label} value={value || ""} options={options.map((option) => ({ value: option, label: option }))} onChange={onChange} /></Field>;
  }
  const link = /^https?:\/\/\S+$/i.test(value || "") ? value : "";
  return (
    <div className="module-tracker-link-field">
      <Field label={field.label}><DraftInput value={value || ""} maxLength={2000} onSave={onChange} /></Field>
      {link && <Button className="nyp-icon" href={link} target="_blank" rel="noopener noreferrer" title={tr("common.openNewTab")} aria-label={tr("module.openFieldLink", field.label)} icon={<AppIcon name="external" size={14} />} />}
    </div>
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
