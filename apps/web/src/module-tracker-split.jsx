// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { tr, LOCALE } from "./i18n.js";
import { RichScriptEditor } from "./rich-script.jsx";
import { AppIcon } from "./app-icon.jsx";
import { Banner } from "./ui/banner.jsx";
import { Button } from "./ui/button.jsx";
import { EmptyState } from "./ui/empty-state.jsx";
import { Field } from "./ui/field.jsx";
import { IconButton } from "./ui/icon-button.jsx";
import { SearchField } from "./ui/search-field.jsx";
import { Skeleton } from "./ui/skeleton.jsx";
import { Cell, DetailField, DraftInput, FieldInput, TrackerForm } from "./module-tracker-fields.jsx";
import { useClosing, useMedia, useRowDrag } from "./module-tracker-data.js";
import { linkName, neighbourId, selectedItem, sortItems, statusFieldOf, stepId, visibleItems } from "./module-tracker-items.js";
import "./module-tracker-split.css";

// Below this width the list and the item are two screens (same value in module-tracker-split.css).
const SHEET_QUERY = "(max-width: 1023px)";

const chosenKey = (moduleId) => `noyau:tracker-item:${moduleId}`;
const readChosen = (moduleId) => { try { return localStorage.getItem(chosenKey(moduleId)); } catch { return null; } };
const storeChosen = (moduleId, id) => { try { localStorage.setItem(chosenKey(moduleId), id); } catch { /* local preference only */ } };

// Tracker of written content: a narrow list, and the selected item always open beside it with its text as the main content.
export function TrackerSplit({ module, config, tracker }) {
  const { items, error, unsaved, patch, tagProps } = tracker;
  const [chosen, setChosen] = useState(() => readChosen(module.id));
  const [held, setHeld] = useState(null);
  const [opened, setOpened] = useState(false);
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(null);
  const sheet = useMedia(SHEET_QUERY);
  const scrollRef = useRef(null);
  const listRef = useRef(null);
  const docRef = useRef(null);
  const [dragging, startDrag] = useRowDrag(listRef, tracker);
  const statusField = statusFieldOf(config);
  const titleField = config.fields.find((field) => field.id === config.titleField);
  const options = statusField?.options || [];

  const { isArchived, active } = sortItems(config, items || []);
  const visible = visibleItems(config, items || [], { filter, query, held });
  const selected = selectedItem(visible, chosen);
  const current = sheet && !opened ? null : selected;
  const currentId = useRef(null);
  currentId.current = current?.id || null;

  function choose(id, { open = true } = {}) {
    setChosen(id);
    storeChosen(module.id, id);
    setHeld(null);
    if (open) setOpened(true);
  }
  const narrow = (change) => { setHeld(null); change(); };
  // The item being edited stays selected and listed, whatever its new status, name or place.
  const pin = (id) => { setChosen(id); setHeld(id); };
  // The last save of an item can run after another one was opened: it must not bring the first one back.
  const edit = (id, values) => { if (currentId.current === id) pin(id); return patch(id, values); };
  const rowButton = (id) => scrollRef.current?.querySelector(`[data-id="${CSS.escape(id)}"] .tracker-side-item`);

  async function create(values) {
    const item = await tracker.create(values);
    if (!item) return;
    setCreating(false);
    choose(item.id);
    setHeld(item.id);
  }
  async function remove(item) {
    const next = neighbourId([...visible.shown, ...visible.archived].map((entry) => entry.id), item.id);
    if (!await tracker.remove(item)) return;
    setHeld(null);
    if (currentId.current && currentId.current !== item.id) return;
    if (sheet) setOpened(false);
    if (next) { setChosen(next); storeChosen(module.id, next); requestAnimationFrame(() => rowButton(next)?.focus({ preventScroll: true })); }
  }
  function back() {
    if (docRef.current?.contains(document.activeElement)) document.activeElement.blur();
    const id = currentId.current;
    setOpened(false);
    if (id) requestAnimationFrame(() => rowButton(id)?.focus({ preventScroll: true }));
  }
  useClosing(sheet && Boolean(current), sheet, back);

  // The list ends at the bottom of the window wherever the page is scrolled, and scrolls alone to show the selected row.
  // Offsets stay right under the page zoom, unlike client rectangles.
  const ready = Boolean(items?.length);
  useLayoutEffect(() => {
    const list = scrollRef.current;
    if (!list || sheet) return undefined;
    const side = list.parentElement;
    const row = () => rowButton(selected?.id || "")?.parentElement;
    const above = (node) => node.offsetTop - list.scrollTop, below = (node) => node.offsetTop + node.offsetHeight - list.scrollTop - list.clientHeight;
    const fit = (force) => {
      const node = row(), seen = node && above(node) >= 0 && below(node) <= 0;
      const box = side.getBoundingClientRect();
      side.style.setProperty("--tracker-room", `${Math.round((window.innerHeight - box.top) / (box.width / side.offsetWidth || 1))}px`);
      // Out of view because the person scrolled the list: left alone.
      if (!node || !(force || seen)) return;
      if (above(node) < 0) list.scrollTop += above(node);
      else if (below(node) > 0) list.scrollTop += below(node);
    };
    fit(true);
    const onMove = () => fit(false);
    window.addEventListener("scroll", onMove, { passive: true });
    window.addEventListener("resize", onMove);
    return () => { window.removeEventListener("scroll", onMove); window.removeEventListener("resize", onMove); };
  }, [selected?.id, ready, sheet]);
  // Another item starts at its beginning, even when the previous text was read far down.
  const previous = useRef(null);
  useLayoutEffect(() => {
    const changed = previous.current && current && previous.current !== current.id;
    previous.current = current?.id || null;
    if (changed && !sheet && docRef.current?.getBoundingClientRect().top < 0) docRef.current.scrollIntoView({ block: "start" });
  }, [current?.id, sheet]);

  function onArrows(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const fromRow = event.target.closest?.(".tracker-side-item");
    if (!fromRow && !event.target.matches?.("input")) return;
    event.preventDefault();
    const ids = [...scrollRef.current.querySelectorAll("[data-id]")].filter((node) => node.getClientRects().length).map((node) => node.dataset.id);
    const next = stepId(ids, fromRow && sheet ? fromRow.parentElement.dataset.id : selected?.id, event.key === "ArrowDown" ? 1 : -1);
    if (!next) return;
    if (!sheet) choose(next, { open: false });
    if (fromRow || sheet) rowButton(next)?.focus({ preventScroll: !sheet });
  }

  if (!items) return (
    <div className="module-tracker">
      {error
        ? <Banner tone="error" action={<Button size="sm" onClick={tracker.reload}>{tr("common.retry")}</Button>}>{error}</Banner>
        : <div className="tracker-split has-doc loading"><Skeleton kind="nav" count={8} /><Skeleton kind="panel" count={4} /></div>}
    </div>
  );

  const row = (item) => (
    <li key={item.id} data-id={item.id} data-status={options.indexOf(item[statusField?.id])} className={`tracker-side-row${item.id === current?.id ? " current" : ""}${dragging === item.id ? " dragging" : ""}`}>
      <button type="button" className="tracker-side-item" aria-current={item.id === current?.id ? "true" : undefined} tabIndex={sheet || item.id === selected?.id ? 0 : -1} title={item[config.titleField]} onClick={() => choose(item.id)}>
        <strong>{item[config.titleField]}</strong>
        <small>{statusField && <><i aria-hidden="true" />{item[statusField.id]}</>}{unsaved.includes(item.id) && <em>{tr("notes.notSaved")}</em>}</small>
      </button>
      {!isArchived(item) && <button type="button" className="module-tracker-handle" tabIndex={-1} onPointerDown={(event) => { setChosen(selected?.id || null); startDrag(event, item.id); }} title={tr("module.dragReorder")} aria-label={tr("common.move", item[config.titleField] || "")}><i aria-hidden="true">⋮⋮</i></button>}
    </li>
  );
  const nothing = !visible.shown.length && !(query && visible.archived.length);
  const add = <Button variant="primary" onClick={() => setCreating(true)}>{tr("gallery.add", config.itemLabel)}</Button>;

  return (
    <div className="module-tracker">
      <header>
        {statusField && <div className="module-tracker-filters">
          <button type="button" aria-pressed={!filter} onClick={() => narrow(() => setFilter(""))}>{tr("common.allEverything")}<b>{active.length}</b></button>
          {options.filter((option) => !(config.archive?.field === statusField.id && config.archive.value === option)).map((option) => <button type="button" key={option} aria-pressed={filter === option} onClick={() => narrow(() => setFilter(filter === option ? "" : option))} data-status={options.indexOf(option)}>{option}<b>{active.filter((item) => item[statusField.id] === option).length}</b></button>)}
        </div>}
        <button type="button" className="module-tracker-add" onClick={() => setCreating(true)}>＋ {tr("module.add", config.itemLabel)}</button>
      </header>
      {unsaved.length > 0
        ? <Banner tone="error" title={tr("module.notSavedKept")} action={<Button size="sm" onClick={tracker.retry}>{tr("common.retry")}</Button>}>{error}</Banner>
        : error && <Banner tone="error">{error}</Banner>}
      {creating && <TrackerForm config={config} titleField={titleField} tagProps={tagProps} onSubmit={create} onCancel={() => setCreating(false)} />}
      {items.length === 0
        ? !creating && <EmptyState title={tr("gallery.empty", config.itemLabel)} action={add} />
        : <div className={`tracker-split${current ? " has-doc" : ""}`}>
          <nav className="tracker-side" aria-label={tr("module.itemList", config.label)} onKeyDown={onArrows}>
            <SearchField label={tr("common.search")} value={query} onChange={(text) => narrow(() => setQuery(text))} />
            <div className="tracker-side-scroll" ref={scrollRef}>
              <ul ref={listRef}>{visible.shown.map(row)}</ul>
              {nothing && <EmptyState title={query ? tr("common.noResults") : filter ? tr("module.nothing", filter) : tr("module.nothingProgress")} />}
              {visible.archived.length > 0 && <details className="module-tracker-archive" open={archiveOpen ?? (Boolean(query) || visible.archived.includes(selected))} onToggle={(event) => setArchiveOpen(event.currentTarget.open)}>
                <summary>{tr("module.archiveNounPlural")} <b>{visible.archived.length}</b></summary>
                <ul>{visible.archived.map(row)}</ul>
              </details>}
            </div>
          </nav>
          {current && <TrackerDoc key={current.id} docRef={docRef} sheet={sheet} item={current} config={config} statusField={statusField} tagProps={tagProps} archived={isArchived(current)} unsaved={unsaved.includes(current.id)} onPatch={(values) => edit(current.id, values)} onRemove={() => remove(current)} onBack={back} />}
        </div>}
    </div>
  );
}

// The selected item: title, its short fields, one small line of secondary facts, then the text at full height.
function TrackerDoc({ item, config, statusField, tagProps, archived, unsaved, sheet, docRef, onPatch, onRemove, onBack }) {
  const [editing, setEditing] = useState(false);
  const title = item[config.titleField] || "";
  const titleField = config.fields.find((field) => field.id === config.titleField);
  const long = config.fields.filter((field) => field.type === "longtext");
  const short = config.fields.filter((field) => field !== titleField && !field.detail && field.type !== "longtext");
  const detail = config.fields.filter((field) => field.detail && field.type !== "longtext");
  const statusIndex = statusField ? statusField.options.indexOf(item[statusField.id]) : -1;
  // On a phone the item is a new screen: the reader and the keyboard follow it. Beside the list, focus stays on the row.
  useEffect(() => { if (sheet) docRef.current?.focus({ preventScroll: true }); }, [sheet]);
  return (
    <article ref={docRef} className="tracker-doc" tabIndex={-1} aria-label={title}>
      <header className="tracker-doc-head">
        {sheet && <Button className="tracker-doc-back" icon={<AppIcon name="chevron" size={14} />} onClick={onBack}>{tr("common.back")}</Button>}
        <h3>{title}</h3>
        <span className="tracker-doc-actions">
          <Button aria-pressed={editing} icon={<AppIcon name={editing ? "check" : "edit"} size={14} />} onClick={() => setEditing(!editing)}>{editing ? tr("common.done") : tr("common.edit")}</Button>
          <IconButton className="tracker-doc-delete" label={tr("common.delete")} onClick={onRemove}><AppIcon name="trash" size={15} /></IconButton>
        </span>
      </header>
      <div className="tracker-doc-body">
        {short.length > 0 && <div className="tracker-doc-short module-tracker-line">
          {short.map((field) => (
            <Cell key={field.id} field={field} className={`module-tracker-cell ${field.type} ${field === statusField ? "status" : ""}`} title={field.label} data-status={field === statusField ? statusIndex : undefined}>
              {(field.type === "checkbox" || field.type === "text") && <span>{field.label}</span>}
              {field.type === "text" ? <DraftInput value={item[field.id] || ""} aria-label={field.label} onSave={(value) => onPatch({ [field.id]: value })} /> : <FieldInput field={field} tagProps={tagProps} value={item[field.id]} onChange={(value) => onPatch({ [field.id]: value })} />}
            </Cell>
          ))}
        </div>}
        {editing
          ? <div className="tracker-doc-form">
            <Field label={titleField.label}><DraftInput value={title} onSave={(value) => value && onPatch({ [titleField.id]: value })} /></Field>
            {detail.map((field) => <DetailField key={field.id} field={field} value={item[field.id]} tagProps={tagProps} onChange={(value) => onPatch({ [field.id]: value })} />)}
          </div>
          : <DetailFacts item={item} fields={detail} archived={archived} />}
        {long.map((field) => <RichScriptEditor key={field.id} label={field.label} title={title} value={item[field.id]} placeholder={field.placeholder} unsaved={unsaved} onSave={(text) => onPatch({ [field.id]: text })} />)}
      </div>
    </article>
  );
}

const shownDate = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? new Date(`${value}T12:00`).toLocaleDateString(LOCALE, { dateStyle: "medium" }) : value);

// Detail fields as one small line; empty ones only appear while editing.
function DetailFacts({ item, fields, archived }) {
  const filled = fields.filter((field) => item[field.id]);
  if (!filled.length && !archived) return null;
  return (
    <p className="tracker-doc-facts">
      {filled.map((field) => {
        const value = item[field.id], link = linkName(field.label, value);
        if (link) return <a key={field.id} href={value} target="_blank" rel="noopener noreferrer" title={value} aria-label={tr("module.openFieldLink", field.label)}>{link}<AppIcon name="external" size={12} /></a>;
        return <span key={field.id}>{field.label}{field.type !== "checkbox" && <> <b>{shownDate(value)}</b></>}</span>;
      })}
      {archived && <span>{tr("module.archived", new Date(item.archivedAt).toLocaleDateString(LOCALE))}</span>}
    </p>
  );
}
