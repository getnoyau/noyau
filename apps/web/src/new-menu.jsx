// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./new-menu.css";

// "+ New" choices, in three groups. Each id maps to an existing creation flow (see main.jsx createFrom).
export function newMenuGroups() {
  return [
    { id: "act", label: tr("new.act"), items: [
      { id: "agent", icon: "robot", label: tr("common.agent"), hint: tr("new.aiAgentTaskProject") },
      { id: "team", icon: "people", label: tr("common.team"), hint: tr("new.severalAgentsSharingOutOne") },
      { id: "automation", icon: "clock", label: tr("new.automation"), hint: tr("new.instructionSentScheduleWebhook") },
      { id: "playbook", icon: "sparkle", label: tr("new.playbook"), hint: tr("new.completeGoalStepStepResumable") },
    ] },
    { id: "equip", label: tr("new.equip"), items: [
      { id: "skill", icon: "code", label: tr("new.skill"), hint: tr("new.knowHowAgentsCanReuse") },
      { id: "mcp", icon: "globe", label: tr("new.mcpConnector"), hint: tr("new.connectOutsideMcpClientNoyau") },
    ] },
    { id: "organize", label: tr("new.organize"), items: [
      { id: "task", icon: "task", label: tr("common.task"), hint: tr("new.somethingDoAgent") },
      { id: "note", icon: "note", label: tr("common.note"), hint: tr("new.freePageNotebooks") },
      { id: "project", icon: "folder", label: tr("common.project"), hint: tr("new.workingFolderAgents") },
    ] },
  ];
}

// Menu body shared by the sidebar and top bar: the main action on top, then one row of tiles per group.
// Hints move to the tooltip so the menu stays short; arrows, Home and End walk every entry.
export function NewMenuList({ onPick, autoFocus = true }) {
  const root = useRef(null);
  const all = newMenuGroups();
  const lead = all.flatMap((group) => group.items).find((item) => item.id === "agent");
  // Equip is used least: last row.
  const rows = [...all.filter((group) => group.id !== "equip"), ...all.filter((group) => group.id === "equip")]
    .map((group) => ({ ...group, items: group.items.filter((item) => item.id !== "agent") })).filter((group) => group.items.length);
  useEffect(() => { if (autoFocus) requestAnimationFrame(() => root.current?.querySelector("[role=menuitem]")?.focus()); }, [autoFocus]);
  const onKeyDown = (event) => {
    const list = [...(root.current?.querySelectorAll("[role=menuitem]") || [])];
    const index = list.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (step) { event.preventDefault(); list[(index + step + list.length) % list.length]?.focus(); }
    else if (event.key === "Home" || event.key === "End") { event.preventDefault(); list[event.key === "Home" ? 0 : list.length - 1]?.focus(); }
  };
  return <div className="ny-newlist" ref={root} onKeyDown={onKeyDown}>
    {lead && <button type="button" role="menuitem" className="ny-newlist-lead" data-new={lead.id} onClick={() => onPick(lead.id)}>
      <span className="ny-newlist-icon"><AppIcon name={lead.icon} size={18}/></span>
      <strong>{tr("common.newAgent")}</strong>
      <small>{lead.hint}</small>
    </button>}
    {rows.map((group) => <div className="ny-newlist-row" key={group.id} role="group" aria-label={group.label}>
      {group.items.map((item) => <button type="button" role="menuitem" key={item.id} data-new={item.id} title={item.hint} aria-description={item.hint} onClick={() => onPick(item.id)}>
        <span className="ny-newlist-icon"><AppIcon name={item.icon} size={16}/></span>
        <span className="ny-newlist-label">{item.label}</span>
      </button>)}
    </div>)}
  </div>;
}

export function NewMenuButton({ onSelect, className = "", compact = false }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const onKey = (event) => {
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); root.current?.querySelector(".ny-newmenu-trigger")?.focus(); }
  };
  const pick = (id) => { setOpen(false); onSelect(id); };
  return (
    <span className={`ny-newmenu${compact ? " compact" : ""} ${className}`} ref={root} onKeyDown={onKey}>
      <button type="button" className={compact ? "ny-newmenu-trigger" : "primary ny-topbar-primary ny-newmenu-trigger"} data-tour={compact ? "new-agent" : "new"} aria-haspopup="menu" aria-expanded={open} aria-label={compact ? tr("common.new") : undefined} onClick={() => setOpen((value) => !value)} title={tr("common.createAgentTeamTask")}>
        <AppIcon name="plus" size={compact ? 20 : 15}/>{!compact && <span>{tr("common.new")}</span>}
      </button>
      {open && <div className="ny-newmenu-pop" role="menu" aria-label={tr("common.new")}><NewMenuList onPick={pick}/></div>}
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
    <Modal onClose={onClose} size="md" as="form" onSubmit={submit} className="ny-newtask-modal" title={tr("new.newTask")} titleId="ny-newtask-title" dismissible={!busy} dirty={Boolean(text.trim())}
      actions={[
        { key: "cancel", label: tr("common.cancel"), dismiss: true },
        { key: "go", type: "submit", variant: "primary", disabled: !text.trim() || busy, busy, label: busy ? tr("common.creating") : tr("new.createTask") },
      ]}>
      <label htmlFor="ny-newtask-text">{tr("new.titleLabel")}</label>
      <input id="ny-newtask-text" autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder={tr("new.whatNeedsDoing")} maxLength={500} />
      <label htmlFor="ny-newtask-project">{tr("common.project")}</label>
      <select id="ny-newtask-project" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
        <option value="">{tr("common.noProjectNone")}</option>
        {projects.filter((project) => project.access !== "read").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
