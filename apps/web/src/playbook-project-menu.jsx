// SPDX-License-Identifier: AGPL-3.0-only
import React, { useId, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { ProjectIcon } from "./app/project-icons.jsx";
import { useDismiss } from "./use-dismiss.js";
import { tr } from "./i18n.js";

// Project picker with each project's logo: a native select cannot show images.
export function ProjectMenu({ projects, projectId, onChange, label = tr("common.project"), placeholder = tr("playbooks.chooseProject"), className = "" }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const list = useRef(null);
  const id = useId();
  useDismiss(open, () => setOpen(false), root);
  const current = projects.find((item) => item.id === projectId) || null;
  const choose = (next) => { setOpen(false); if (next !== projectId) onChange(next); root.current?.querySelector("button")?.focus(); };
  const focusOption = (delta) => {
    const options = [...(list.current?.querySelectorAll("[role=option]") || [])];
    if (!options.length) return;
    const at = options.indexOf(document.activeElement);
    options[(at + delta + options.length) % options.length].focus();
  };
  const openList = () => { setOpen(true); requestAnimationFrame(() => (list.current?.querySelector("[aria-selected=true]") || list.current?.querySelector("[role=option]"))?.focus()); };
  return (
    <div className={`pb-project ${className}`} ref={root}>
      <span id={`${id}-label`}>{label}</span>
      <button type="button" className="pb-project-button" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(event) => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); openList(); } }}>
        {current && <ProjectIcon project={current} small />}
        <span id={`${id}-value`} className="pb-project-name">{current ? current.name : placeholder}</span>
        <AppIcon name="chevron-down" size={14} />
      </button>
      {open && (
        <div className="pb-project-list" role="listbox" ref={list} aria-labelledby={`${id}-label`}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); focusOption(1); }
            else if (event.key === "ArrowUp") { event.preventDefault(); focusOption(-1); }
          }}>
          {projects.map((item) => (
            <button type="button" role="option" key={item.id} aria-selected={item.id === projectId} onClick={() => choose(item.id)}>
              <ProjectIcon project={item} small />
              <span className="pb-project-name">{item.name}</span>
              {item.id === projectId && <AppIcon name="check" size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
