// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./new-menu.css";

// "+ New" choices, in three groups. Each id maps to an existing creation flow (see main.jsx createFrom).
export function newMenuGroups() {
  return [
    { id: "act", label: tr("Agir"), items: [
      { id: "agent", icon: "robot", label: tr("Agent"), hint: tr("Un agent IA sur une tâche, dans un projet") },
      { id: "team", icon: "people", label: tr("Équipe"), hint: tr("Plusieurs agents qui se répartissent un sujet") },
      { id: "automation", icon: "clock", label: tr("Automatisation"), hint: tr("Une consigne envoyée selon un horaire ou un webhook") },
      { id: "playbook", icon: "sparkle", label: tr("Playbook"), hint: tr("Un objectif complet, étape par étape, repris à tout moment") },
    ] },
    { id: "equip", label: tr("Équiper"), items: [
      { id: "skill", icon: "code", label: tr("Skill"), hint: tr("Un savoir-faire réutilisable par les agents") },
      { id: "mcp", icon: "globe", label: tr("Connecteur MCP"), hint: tr("Brancher un client MCP extérieur sur Noyau") },
    ] },
    { id: "organize", label: tr("Organiser"), items: [
      { id: "task", icon: "task", label: tr("Tâche"), hint: tr("Une chose à faire, pour toi ou un agent") },
      { id: "note", icon: "note", label: tr("Note"), hint: tr("Une page libre dans tes carnets") },
      { id: "project", icon: "folder", label: tr("Projet"), hint: tr("Un dossier de travail et ses agents") },
    ] },
  ];
}

export function NewMenuButton({ onSelect, className = "", compact = false }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const items = useRef([]);
  const groups = newMenuGroups();
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    requestAnimationFrame(() => items.current[0]?.focus());
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const onKey = (event) => {
    const list = items.current.filter(Boolean);
    const index = list.indexOf(document.activeElement);
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); root.current?.querySelector(".ny-newmenu-trigger")?.focus(); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      list[(index + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") { event.preventDefault(); list[event.key === "Home" ? 0 : list.length - 1]?.focus(); }
  };
  const pick = (id) => { setOpen(false); onSelect(id); };
  let n = 0;
  return (
    <span className={`ny-newmenu${compact ? " compact" : ""} ${className}`} ref={root} onKeyDown={onKey}>
      <button type="button" className={compact ? "ny-newmenu-trigger" : "primary ny-topbar-primary ny-newmenu-trigger"} data-tour={compact ? "new-agent" : "new"} aria-haspopup="menu" aria-expanded={open} aria-label={compact ? tr("Nouveau") : undefined} onClick={() => setOpen((value) => !value)} title={tr("Créer un agent, une équipe, une tâche…")}>
        <AppIcon name="plus" size={compact ? 20 : 15}/>{!compact && <span>{tr("Nouveau")}</span>}
      </button>
      {open && <div className="ny-newmenu-pop" role="menu" aria-label={tr("Nouveau")}>
        {groups.map((group) => <div className="ny-newmenu-group" key={group.id} role="group" aria-labelledby={`ny-newmenu-${group.id}`}>
          <p className="ny-newmenu-title" id={`ny-newmenu-${group.id}`}>{group.label}</p>
          {group.items.map((item) => {
            const at = n++;
            return <button type="button" role="menuitem" key={item.id} data-new={item.id} ref={(node) => { items.current[at] = node; }} onClick={() => pick(item.id)}>
              <span className="ny-newmenu-icon"><AppIcon name={item.icon} size={16}/></span>
              <strong>{item.label}</strong>
              <small>{item.hint}</small>
            </button>;
          })}
        </div>)}
      </div>}
    </span>
  );
}

// Quick task: posts to the existing /api/todos creation, nothing else.
export function NewTaskDialog({ api, projects = [], initialProjectId = null, onClose, onCreated }) {
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState(initialProjectId || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setError("");
    try {
      const result = await api("/api/todos", { method: "POST", body: JSON.stringify({ text: text.trim(), projectId: projectId || undefined, priority: "medium" }) });
      window.dispatchEvent(new Event("noyau:todos"));
      onCreated?.(result?.todo || null);
    } catch (failure) { setError(failure.message); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} size="md" as="form" onSubmit={submit} className="ny-newtask-modal" title={tr("Nouvelle tâche")} titleId="ny-newtask-title" dismissible={!busy} dirty={Boolean(text.trim())}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true },
        { key: "go", type: "submit", variant: "primary", disabled: !text.trim() || busy, busy, label: busy ? tr("Création…") : tr("Créer la tâche") },
      ]}>
      <label htmlFor="ny-newtask-text">{tr("Intitulé")}</label>
      <input id="ny-newtask-text" autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder={tr("Ce qu'il faut faire…")} maxLength={500} />
      <label htmlFor="ny-newtask-project">{tr("Projet")}</label>
      <select id="ny-newtask-project" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
        <option value="">{tr("Aucun projet")}</option>
        {projects.filter((project) => project.access !== "read").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
