// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import { Button } from "./ui/button.jsx";
import { Field, TextInput } from "./ui/field.jsx";
import { Select } from "./ui/select.jsx";
import { Switch } from "./ui/switch.jsx";

// Inputs of a module tracker, shared by its list view and its split view.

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
      <button type="button" style={value ? { "--tag": tagColor(value, all) } : undefined} className={`tracker-tag current ${value ? "" : "empty"}`} aria-expanded={open} onClick={() => setOpen(!open)} title={field.label}>{value || tr("module.pickTag")} <i aria-hidden="true"><AppIcon name="chevron-down" size={14} /></i></button>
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

export function FieldInput({ field, value, onChange, autoFocus, tagProps }) {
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
export function Cell({ field, children, ...props }) {
  return field.allowCustom ? <span {...props}>{children}</span> : <label {...props}>{children}</label>;
}

export function TrackerForm({ config, titleField, tagProps, onSubmit, onCancel }) {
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

// Text saved when the field is left (or on Enter), not on every key.
export function DraftInput({ value, onSave, ...rest }) {
  const [draft, setDraft] = useState(null);
  const latest = useRef({});
  latest.current = { draft, value, onSave };
  const save = () => {
    const { draft: text, value: before, onSave: send } = latest.current;
    latest.current.draft = null;
    if (text !== null && text.trim() !== before) send(text.trim());
    setDraft(null);
  };
  // The field can go away without losing focus first (phone back, another item opened): what was typed is still saved.
  useEffect(() => () => save(), []);
  return <TextInput {...rest} value={draft ?? value} onChange={(event) => setDraft(event.target.value)} onBlur={save} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />;
}

export function DetailField({ field, value, tagProps, onChange }) {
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

