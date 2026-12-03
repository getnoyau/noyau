// SPDX-License-Identifier: AGPL-3.0-only
import { tr, LOCALE, trCount, trPlural } from "../i18n.js";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Modal } from "../ui/modal.jsx";
import { primaryAssigneeId, AssigneeOptions, assigneeClass, assigneeName, hasAssigneeChoices, profileAvatarUrl, assigneeInitials } from "../assignees.jsx";
import { noyauAlert, noyauConfirm, noyauPrompt } from "../dialog-host.jsx";
import { AppIcon } from "../app-icon.jsx";
import { totalTodoUnread, countedTodoUnread } from "../../shared/todo-unread.js";
import { isNative } from "../native-mobile.js";
import { writeClipboard } from "../copy-text.js";
import { TodoCommandMenu } from "../todo-command-menu.jsx";
import { TaskSettingsPanel, TaskKeyPill, TaskLinkPills, TaskProposal } from "../task-links.jsx";
import { todoRef } from "../todo-refs.js";
import { todoDropChange } from "../../shared/todo-drop.js";
import { hapticTick } from "../mobile/haptics.js";
import { SwipeRow } from "../mobile/swipe-row.jsx";
import { TodoCardMenu } from "../todo-card-menu.jsx";
import { AvatarFace } from "../user-avatar.jsx";
import { CommentAvatar, ProjectImage, ShareDialog, TodoDetailOverlay, activeProfileId, api, cachedAt, cachedView, formatCommentDate, getTodoAssignee, isCommentByAgent, nativeOffline, profileCacheKey, storeView, viewCache } from "../main.jsx";

const ROOT_FOLDER = "root";

const DEFAULT_COLUMNS = [
  { id: "todo", name: tr("À faire"), kind: "todo" },
  { id: "review", name: tr("À tester / valider"), kind: "review" },
  { id: "done", name: tr("Terminé"), kind: "done" },
];

// Modification faite hors ligne : écrite tout de suite (pas de délai de 15 s) et sans avancer l'heure de dernière synchro.
function storeLocalView(key, value) {
  const scopedKey = profileCacheKey(key);
  viewCache.set(scopedKey, value);
  try { localStorage.setItem(`noyau-cache-${scopedKey}`, JSON.stringify({ value, at: cachedAt(key) || null })); } catch { /* stockage optionnel */ }
}

function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function shiftIsoDate(days, from = new Date()) {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  return localIsoDate(date);
}

const TODO_RENDER_STEP = 60;

// Every card measures in one batch: writes, then reads, then writes, so 1,000 cards cost one layout instead of 1,000.
const todoFieldQueue = new Map();

function flushTodoFields() {
  const jobs = [...todoFieldQueue];
  todoFieldQueue.clear();
  for (const [node] of jobs) node.style.height = "auto";
  const sizes = jobs.map(([node]) => [node.scrollHeight, parseFloat(getComputedStyle(node).lineHeight) || 18]);
  jobs.forEach(([node, job], index) => {
    const [full, line] = sizes[index];
    const clamped = Math.round(line * 3) + 8;
    node.style.height = `${job.open ? full : Math.min(full, clamped)}px`;
    job.report(full > clamped + 1);
  });
}

function measureTodoField(node, open, report) {
  if (!todoFieldQueue.size) queueMicrotask(flushTodoFields);
  todoFieldQueue.set(node, { open, report });
  return () => { todoFieldQueue.delete(node); };
}

function TodoInlineText({ text, onSave, disabled, expanded = false, onOverflow = null, placeholder = tr("Tâche sans titre…") }) {
  const [val, setVal] = useState(text || "");
  const [editing, setEditing] = useState(false);
  const field = React.useRef(null);

  useEffect(() => {
    if (!editing) setVal(text || "");
  }, [text, editing]);

  const overflowRef = React.useRef(onOverflow);
  overflowRef.current = onOverflow;

  // Le champ suit son contenu quand il est ouvert, et reste tronque a trois lignes au repos.
  useEffect(() => {
    const node = field.current;
    if (!node) return undefined;
    return measureTodoField(node, editing || expanded, (value) => overflowRef.current?.(value));
  }, [val, editing, expanded]);

  const commit = () => {
    const trimmed = val.trim();
    setEditing(false);
    if (trimmed && trimmed !== text) onSave(trimmed);
    else setVal(text || "");
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.target.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setVal(text || "");
      setEditing(false);
      e.target.blur();
    }
  };

  // The preview carries the phone's clean three-line ellipsis; a textarea cannot clamp with one.
  return (<>
    <textarea
      ref={field}
      rows={1}
      className={`todo-text-input ${editing || expanded ? "open" : ""}`}
      value={val}
      disabled={disabled}
      placeholder={placeholder}
      title={tr("Cliquer pour modifier le texte")}
      aria-label={tr("Modifier le texte de la tâche")}
      maxLength={300}
      onFocus={() => setEditing(true)}
      onChange={(e) => setVal(e.target.value)}
      onBlur={commit}
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    />
    {/* On a phone the preview sits over the field: a long press lands on plain text (no iOS loupe), a tap opens the field. */}
    <span className="todo-text-preview" aria-hidden="true" onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); if (!disabled) field.current?.focus(); }}>{val || placeholder}</span>
  </>);
}

function todoDueLabel(value) {
  if (!value) return tr("Sans échéance");
  const today = localIsoDate();
  if (value === today) return tr("Aujourd’hui");
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (value === localIsoDate(tomorrow)) return tr("Demain");
  if (value < today) return tr("En retard · {0}", value.split("-").reverse().join("/"));
  return tr("Pour le {0}", value.split("-").reverse().join("/"));
}

function completedLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return tr("Terminé le {0} à {1}", date.toLocaleDateString(LOCALE), date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }));
}

function FolderCreateModal({ parentFolder, onClose, onCreated }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const fullName = trimmed;
      await onCreated({
        name: fullName,
        parentId: parentFolder ? parentFolder.id : null,
        projectId: parentFolder ? (parentFolder.projectId || null) : null,
      });
      onClose();
    } catch {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} size="sm" as="form" onSubmit={submit} className="todo-folder-modal" dismissible={!busy} dirty={Boolean(name.trim())}
      title={parentFolder ? tr("Sous-dossier dans {0}", parentFolder.name) : tr("Nouveau dossier")}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true, disabled: busy },
        { key: "ok", type: "submit", variant: "primary", disabled: busy || !name.trim(), busy, label: busy ? tr("Création…") : parentFolder ? tr("Créer sous-dossier") : tr("Créer dossier") },
      ]}>
          <label htmlFor="folder-name-input">{tr("Nom")}{" "}{parentFolder ? tr("du sous-dossier") : tr("du dossier")}</label>
          <input
            id="folder-name-input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={parentFolder ? tr("ex: Développement, Design, Idées…") : tr("ex: Projets, Personnel…")}
            maxLength={100}
          />
    </Modal>
  );
}

// Deleting a task list: its tasks go back to « Sans dossier ».
function TodoFolderDeleteModal({ folder, busy, onCancel, onConfirm }) {
  return (
    <Modal onClose={onCancel} size="sm" className="todo-delete-modal" icon="trash" tone="danger" title={tr("Supprimer la liste « {0} »", folder.name)} dismissible={!busy}
      actions={[
        { key: "cancel", label: tr("Annuler"), onClick: onCancel, disabled: busy },
        { key: "ok", label: busy ? tr("Suppression…") : tr("Supprimer la liste"), variant: "danger", busy, disabled: busy, onClick: onConfirm },
      ]}>
      <p className="todo-delete-modal__body">
        {folder.count
          ? trCount(folder.count, "{0} tâche de cette liste repart dans « Sans dossier ». Rien n'est perdu.", "{0} tâches de cette liste repartent dans « Sans dossier ». Rien n'est perdu.")
          : tr("Cette liste est vide.")}
        {folder.projectId ? tr(" La liste est rattachée à un projet : elle réapparaîtra tant que le projet existe.") : ""}
      </p>
    </Modal>
  );
}

function getCalendarProjectColor(projectOrId, projects = []) {
  if (!projectOrId) return "#64748b";
  const proj = typeof projectOrId === "object" ? projectOrId : (projects || []).find((p) => p.id === projectOrId);
  const str = proj?.name || proj?.id || (typeof projectOrId === "string" ? projectOrId : "");
  if (!str) return "#64748b";
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = (hash << 5) - hash + str.charCodeAt(i);
  const colors = ["#38bdf8", "#34d399", "#a78bfa", "#f59e0b", "#ec4899", "#6366f1", "#14b8a6", "#f97316"];
  return colors[Math.abs(hash) % colors.length];
}

function resolveCalendarTodoProject(todo, folders = [], projects = []) {
  if (todo?.projectId) {
    return (projects || []).find((p) => p.id === todo.projectId) || { id: todo.projectId, name: tr("Projet") };
  }
  if (todo?.folderId) {
    const folder = (folders || []).find((f) => f.id === todo.folderId);
    if (folder?.projectId) {
      return (projects || []).find((p) => p.id === folder.projectId) || { id: folder.projectId, name: folder.name || tr("Projet") };
    }
  }
  return null;
}

// Les compteurs ne montrent que le travail restant: une tache terminee ne compte plus.
const isTodoDone = (todo) => todo.status === "done" || Boolean(todo.completed);

const countOpenTodos = (list) => list.reduce((total, todo) => total + (isTodoDone(todo) ? 0 : 1), 0);

function TodoCalendar({ todos = [], folders = [], projects = [], onSelectDate, onOpenFolder, onTodoClick }) {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("noyau-calendar-collapsed") === "true"; } catch { return false; }
  });
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => localIsoDate());
  const [projectFilter, setProjectFilter] = useState("all");
  const [widgetMode, setWidgetMode] = useState(false);
  const [newTodoText, setNewTodoText] = useState("");
  const [newTodoProjectId, setNewTodoProjectId] = useState("");
  const [newTodoAssignee, setNewTodoAssignee] = useState(() => {
    try {
      return localStorage.getItem("noyau-todo-last-assignee") || primaryAssigneeId();
    } catch {
      return primaryAssigneeId();
    }
  });
  const [addingTodo, setAddingTodo] = useState(false);
  const [schedulingId, setSchedulingId] = useState(null);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem("noyau-calendar-collapsed", String(next)); } catch {}
      return next;
    });
  };

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const monthName = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric" }).format(currentDate);

  const prevMonth = () => setCurrentDate(new Date(year, month - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(year, month + 1, 1));
  const goToday = () => {
    const now = new Date();
    setCurrentDate(now);
    setSelectedDay(localIsoDate(now));
  };

  const firstDayOfMonth = new Date(year, month, 1);
  const startingDayOfWeek = (firstDayOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayIso = localIsoDate();

  const filteredTodos = useMemo(() => {
    if (projectFilter === "all") return todos;
    if (projectFilter === "none") {
      return todos.filter((t) => !resolveCalendarTodoProject(t, folders, projects));
    }
    return todos.filter((t) => {
      const p = resolveCalendarTodoProject(t, folders, projects);
      return p?.id === projectFilter;
    });
  }, [todos, projectFilter, folders, projects]);

  const todosByDay = useMemo(() => {
    const map = new Map();
    for (const todo of filteredTodos) {
      if (todo.dueDate) {
        const list = map.get(todo.dueDate) || [];
        list.push({ ...todo, _calKind: "due" });
        map.set(todo.dueDate, list);
      } else if (todo.completedAt && (todo.status === "done" || todo.completed)) {
        const compDate = todo.completedAt.slice(0, 10);
        const list = map.get(compDate) || [];
        list.push({ ...todo, _calKind: "completed" });
        map.set(compDate, list);
      }
    }
    return map;
  }, [filteredTodos]);

  const unscheduledTodos = useMemo(() => {
    return filteredTodos.filter((t) => !t.dueDate && t.status !== "done" && !t.completed);
  }, [filteredTodos]);

  async function scheduleTodo(todoId, dateStr) {
    setSchedulingId(todoId);
    try {
      await api(`/api/todos/${encodeURIComponent(todoId)}`, {
        method: "PATCH",
        body: JSON.stringify({ dueDate: dateStr }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    } finally {
      setSchedulingId(null);
    }
  }

  async function unscheduleTodo(todoId) {
    setSchedulingId(todoId);
    try {
      await api(`/api/todos/${encodeURIComponent(todoId)}`, {
        method: "PATCH",
        body: JSON.stringify({ dueDate: null }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    } finally {
      setSchedulingId(null);
    }
  }

  async function toggleTodoStatus(todo) {
    const nextStatus = (todo.status === "done" || todo.completed) ? "todo" : "done";
    try {
      await api(`/api/todos/${encodeURIComponent(todo.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    }
  }

  async function toggleTodoShared(todo) {
    try {
      await api(`/api/todos/${encodeURIComponent(todo.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ shared: !todo.shared }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    }
  }

  const selectedTodos = todosByDay.get(selectedDay) || [];

  const groupedSelectedTodos = useMemo(() => {
    const groups = new Map();
    for (const todo of selectedTodos) {
      const proj = resolveCalendarTodoProject(todo, folders, projects);
      const key = proj ? proj.id : "__none__";
      const name = proj ? proj.name : tr("Sans projet");
      const color = proj ? getCalendarProjectColor(proj, projects) : "#64748b";
      if (!groups.has(key)) {
        groups.set(key, { id: key, name, color, isProject: Boolean(proj), items: [] });
      }
      groups.get(key).items.push(todo);
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.id === "__none__") return 1;
      if (b.id === "__none__") return -1;
      return a.name.localeCompare(b.name);
    });
  }, [selectedTodos, folders, projects]);

  const groupedUnscheduledTodos = useMemo(() => {
    const groups = new Map();
    for (const todo of unscheduledTodos) {
      const proj = resolveCalendarTodoProject(todo, folders, projects);
      const key = proj ? proj.id : "__none__";
      const name = proj ? proj.name : tr("Sans projet");
      const color = proj ? getCalendarProjectColor(proj, projects) : "#64748b";
      if (!groups.has(key)) {
        groups.set(key, { id: key, name, color, isProject: Boolean(proj), items: [] });
      }
      groups.get(key).items.push(todo);
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.id === "__none__") return 1;
      if (b.id === "__none__") return -1;
      return a.name.localeCompare(b.name);
    });
  }, [unscheduledTodos, folders, projects]);

  async function handleQuickAddTodo(e) {
    e.preventDefault();
    if (!newTodoText.trim() || addingTodo) return;
    setAddingTodo(true);
    try {
      const targetProjectId = newTodoProjectId || (projectFilter !== "all" && projectFilter !== "none" ? projectFilter : null);
      const isBoth = newTodoAssignee === "all" || newTodoAssignee === "both";
      await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({
          text: newTodoText.trim(),
          dueDate: selectedDay,
          projectId: targetProjectId || undefined,
          assignee: newTodoAssignee,
          shared: isBoth,
        }),
      });
      setNewTodoText("");
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch {} finally {
      setAddingTodo(false);
    }
  }

  const formattedSelectedDay = useMemo(() => {
    try {
      const [y, m, d] = selectedDay.split("-").map(Number);
      const date = new Date(y, m - 1, d);
      return new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(date);
    } catch {
      return selectedDay;
    }
  }, [selectedDay]);

  const days = [];
  for (let i = 0; i < startingDayOfWeek; i++) {
    days.push({ dayNumber: null, key: `empty-${i}` });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const dayTodos = todosByDay.get(dateStr) || [];
    days.push({
      dayNumber: d,
      dateStr,
      isToday: dateStr === todayIso,
      isSelected: dateStr === selectedDay,
      todos: dayTodos,
      key: dateStr,
    });
  }

  const projectCounts = useMemo(() => {
    const counts = {};
    for (const t of todos) {
      if (isTodoDone(t)) continue;
      const p = resolveCalendarTodoProject(t, folders, projects);
      const key = p ? p.id : "__none__";
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }, [todos, folders, projects]);

  return (
    <div className={`todo-calendar-panel ${collapsed ? "collapsed" : ""}`}>
      <div className="todo-calendar-header">
        <div className="todo-calendar-title-group">
          <button type="button" className="cal-collapse-btn" onClick={toggleCollapsed} title={collapsed ? tr("Déplier le calendrier") : tr("Replier le calendrier")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={collapsed ? "chevron-collapsed" : ""}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          <div className="cal-header-title-box">
            <h2 className="todo-calendar-month-name">{monthName.charAt(0).toUpperCase() + monthName.slice(1)}</h2>
            {!collapsed && (
              <div className="cal-nav-buttons">
                <button type="button" className="cal-nav-btn" onClick={prevMonth} title={tr("Mois précédent")} aria-label={tr("Mois précédent")}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
                </button>
                <button type="button" className="cal-today-btn" onClick={goToday}>
                  {tr("Aujourd'hui")}
                </button>
                <button type="button" className="cal-nav-btn" onClick={nextMonth} title={tr("Mois suivant")} aria-label={tr("Mois suivant")}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6" /></svg>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="todo-calendar-actions">
          <button
            type="button"
            className={`cal-action-btn ${widgetMode ? "active" : ""}`}
            onClick={() => setWidgetMode(!widgetMode)}
            title={tr("Basculer entre vue calendrier et vue widgets")}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /></svg>
            <span>{widgetMode ? tr("Vue grille") : tr("Vue widgets")}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="cal-filter-toolbar">
          <div className="cal-filter-label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
            <span>{tr("Filtrer par projet :")}</span>
          </div>
          <div className="cal-project-filter-chips">
            <button
              type="button"
              className={`cal-filter-chip ${projectFilter === "all" ? "active" : ""}`}
              onClick={() => setProjectFilter("all")}
            >
              {tr("Tous les projets")}
              <span className="cal-chip-count">{countOpenTodos(todos)}</span>
            </button>
            {projects.map((p) => {
              const count = projectCounts[p.id] || 0;
              const color = getCalendarProjectColor(p, projects);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`cal-filter-chip ${projectFilter === p.id ? "active" : ""}`}
                  onClick={() => setProjectFilter(p.id)}
                >
                  <span className="cal-chip-dot" style={{ backgroundColor: color }} />
                  <span>{p.name}</span>
                  {count > 0 && <span className="cal-chip-count">{count}</span>}
                </button>
              );
            })}
            {(projectCounts["__none__"] || 0) > 0 && (
              <button
                type="button"
                className={`cal-filter-chip ${projectFilter === "none" ? "active" : ""}`}
                onClick={() => setProjectFilter("none")}
              >
                {tr("Sans projet")}
                <span className="cal-chip-count">{projectCounts["__none__"]}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!collapsed && (
        <div className="todo-calendar-body">
          {!widgetMode ? (
            <div className="todo-calendar-grid-wrap">
              <div className="todo-calendar-weekdays">
                <span>{tr("Lun")}</span><span>{tr("Mar")}</span><span>{tr("Mer")}</span><span>{tr("Jeu")}</span><span>{tr("Ven")}</span><span>{tr("Sam")}</span><span>{tr("Dim")}</span>
              </div>
              <div className="todo-calendar-grid">
                {days.map((item) => {
                  if (!item.dayNumber) {
                    return <div key={item.key} className="todo-calendar-cell empty" />;
                  }
                  const hasItems = item.todos.length > 0;
                  const openTodos = item.todos.filter((t) => t.status !== "done" && !t.completed && t._calKind === "due");
                  const doneTodos = item.todos.filter((t) => t.status === "done" || t.completed || t._calKind === "completed");

                  return (
                    <button
                      key={item.key}
                      type="button"
                      className={`todo-calendar-cell ${item.isToday ? "today" : ""} ${item.isSelected ? "selected" : ""} ${hasItems ? "has-items" : ""}`}
                      onClick={() => {
                        setSelectedDay(item.dateStr);
                        onSelectDate?.(item.dateStr);
                      }}
                    >
                      <div className="cal-cell-header">
                        <span className={`day-number ${item.isToday ? "is-today" : ""}`}>{item.dayNumber}</span>
                        {item.isToday && <span className="cal-cell-today-pill">{tr("Auj.")}</span>}
                      </div>
                      <div className="calendar-markers">
                        {openTodos.slice(0, 3).map((t, idx) => {
                          const p = resolveCalendarTodoProject(t, folders, projects);
                          const color = p ? getCalendarProjectColor(p, projects) : "#f59e0b";
                          return (
                            <span
                              key={t.id || idx}
                              className="cal-dot todo-open"
                              style={{ backgroundColor: color }}
                              title={`[${p?.name || tr("Tâche")}] ${t.text}`}
                            />
                          );
                        })}
                        {openTodos.length > 3 && (
                          <span className="cal-dot-more">+{openTodos.length - 3}</span>
                        )}
                        {doneTodos.length > 0 && openTodos.length <= 2 && (
                          <span className="cal-dot todo-done" title={trCount(doneTodos.length, "{0} terminée", "{0} terminées")} />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="todo-calendar-widget-view">
              <div className="widget-card widget-today">
                <span className="widget-eyebrow">{tr("AUJOURD’HUI")}</span>
                <strong className="widget-date-num">{new Date().getDate()}</strong>
                <span className="widget-month-sub">{new Intl.DateTimeFormat(LOCALE, { weekday: "long", month: "short" }).format(new Date())}</span>
                <small className="widget-count">
                  {trCount(countOpenTodos(todosByDay.get(todayIso) || []), "{0} tâche planifiée", "{0} tâches planifiées")}
                </small>
              </div>
              <div className="widget-upcoming-list">
                <span className="widget-eyebrow">{tr("PROCHAINES ÉCHÉANCES")}</span>
                {Array.from(todosByDay.entries())
                  .filter(([date]) => date >= todayIso)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .slice(0, 6)
                  .map(([date, list]) => (
                    <div key={date} className="widget-upcoming-row" onClick={() => setSelectedDay(date)}>
                      <span className="widget-upcoming-date">{date.split("-").reverse().slice(0, 2).join("/")}</span>
                      <div className="widget-upcoming-todos">
                        {list.map((t) => {
                          const p = resolveCalendarTodoProject(t, folders, projects);
                          const color = p ? getCalendarProjectColor(p, projects) : "#64748b";
                          return (
                            <span
                              key={t.id}
                              className={`widget-todo-tag ${t.status === "done" ? "done" : ""}`}
                              style={{ borderLeftColor: color }}
                            >
                              {p && <strong style={{ color }}>{p.name}: </strong>}
                              {t.text}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                {Array.from(todosByDay.entries()).filter(([date]) => date >= todayIso).length === 0 && (
                  <p className="muted small">{tr("Aucune échéance à venir.")}</p>
                )}
              </div>
            </div>
          )}

          <div className="todo-calendar-day-detail">
            <div className="day-detail-header">
              <div className="day-detail-title-wrap">
                <span className="cal-day-detail-icon"><AppIcon name="calendar" size={16}/></span>
                <div>
                  <h3 className="day-detail-date-title">
                    {formattedSelectedDay.charAt(0).toUpperCase() + formattedSelectedDay.slice(1)}
                  </h3>
                  <small className="muted">
                    {trCount(countOpenTodos(selectedTodos), "{0} tâche", "{0} tâches")}
                    {projectFilter !== "all" && projectFilter !== "none" ? ` (filtre: ${projects.find((p) => p.id === projectFilter)?.name || ""})` : ""}
                  </small>
                </div>
              </div>
              {selectedDay === todayIso && (
                <span className="day-detail-today-badge">{tr("Aujourd'hui")}</span>
              )}
            </div>

            <form onSubmit={handleQuickAddTodo} className="day-quick-add-form">
              <input
                type="text"
                placeholder={tr("+ Ajouter une tâche pour ce jour…")}
                value={newTodoText}
                onChange={(e) => setNewTodoText(e.target.value)}
              />
              {projects.length > 0 && (
                <select
                  value={newTodoProjectId}
                  onChange={(e) => setNewTodoProjectId(e.target.value)}
                  className="day-quick-project-select"
                  title={tr("Assigner directement à un projet")}
                >
                  <option value="">{tr("(Projet…)")}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}
              <select
                value={newTodoAssignee}
                onChange={(e) => {
                  setNewTodoAssignee(e.target.value);
                  try { localStorage.setItem("noyau-todo-last-assignee", e.target.value); } catch {}
                }}
                className={`todo-assignee-select cal-quick-assignee-select assignee-${newTodoAssignee}`}
                title={tr("Attribuer la tâche à un profil ou à tout le monde")}
                aria-label={tr("Attribution de la tâche")}
              >
                <AssigneeOptions />
              </select>
              <button type="submit" className="primary mini quick-add-btn" disabled={addingTodo || !newTodoText.trim()}>
                {addingTodo ? "…" : tr("Ajouter")}
              </button>
            </form>

            <div className="day-detail-items">
              {groupedSelectedTodos.map((group) => (
                <div key={group.id} className="cal-day-project-group">
                  <div className="cal-day-project-header">
                    <span className="cal-chip-dot" style={{ backgroundColor: group.color }} />
                    <span className="cal-day-project-name">{group.name}</span>
                    <span className="cal-day-project-count">{countOpenTodos(group.items)}</span>
                  </div>
                  <div className="cal-day-project-tasks">
                    {group.items.map((todo) => {
                      const isDone = todo.status === "done" || todo.completed;
                      return (
                        <div key={todo.id} className={`calendar-todo-card ${isDone ? "done" : ""}`}>
                          <button
                            type="button"
                            className={`cal-todo-checkbox ${isDone ? "checked" : ""}`}
                            onClick={(e) => { e.stopPropagation(); toggleTodoStatus(todo); }}
                            title={isDone ? tr("Marquer à faire") : tr("Marquer terminé")}
                          >
                            {isDone ? "✓" : ""}
                          </button>
                          <span className="todo-text" onClick={() => onTodoClick?.(todo)}>{todo.text}</span>
                          {todo.shared && (
                            <span className="todo-shared-chip" title={todo.ownerName ? tr("Partagé par {0}", todo.ownerName) : tr("Tâche partagée")}>
                               {todo.ownerName || tr("Partagée")}
                            </span>
                          )}
                          <button
                            type="button"
                            className={`cal-share-btn ${todo.shared ? "is-shared" : ""}`}
                            onClick={(e) => { e.stopPropagation(); toggleTodoShared(todo); }}
                            title={todo.shared ? tr("Tâche partagée (cliquer pour rendre privée)") : tr("Tâche privée (cliquer pour partager)")}
                          ><AppIcon name="share" size={16}/></button>
                          {todo._calKind === "completed" && (
                            <span className="todo-completed-tag">{tr("✓ Réalisé")}</span>
                          )}
                          {todo._calKind === "due" && (
                            <button
                              type="button"
                              className="icon-button mini remove-due-btn"
                              onClick={() => unscheduleTodo(todo.id)}
                              title={tr("Retirer la date d'échéance")}
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {selectedTodos.length === 0 && (
                <p className="calendar-day-empty">{tr("Rien de planifié pour cette date.")}</p>
              )}
            </div>

            {unscheduledTodos.length > 0 && (
              <div className="calendar-unscheduled-box">
                <div className="unscheduled-head">
                  <div className="unscheduled-head-title">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg>
                    <strong>{tr("Tâches à planifier (")}{unscheduledTodos.length})</strong>
                  </div>
                  <small className="muted">{tr("Triées par projet · Planifier pour le")}{" "}{selectedDay.split("-").reverse().join("/")}</small>
                </div>
                <div className="unscheduled-grouped-list">
                  {groupedUnscheduledTodos.map((group) => (
                    <div key={group.id} className="unscheduled-project-group">
                      <div className="unscheduled-group-bar">
                        <span className="cal-chip-dot" style={{ backgroundColor: group.color }} />
                        <span>{group.name}</span>
                        <span className="cal-chip-count">{group.items.length}</span>
                      </div>
                      <div className="unscheduled-group-items">
                        {group.items.slice(0, 4).map((todo) => (
                          <div key={todo.id} className="unscheduled-item">
                            <span className="todo-text" title={todo.text}>{todo.text}</span>
                            {todo.shared && (
                              <span className="todo-shared-chip" title={todo.ownerName ? tr("Partagé par {0}", todo.ownerName) : tr("Tâche partagée")}><AppIcon name="tag" size={16}/></span>
                            )}
                            <button
                              type="button"
                              className="ghost mini schedule-here-btn"
                              disabled={schedulingId === todo.id}
                              onClick={() => scheduleTodo(todo.id, selectedDay)}
                            >
                              {schedulingId === todo.id ? "…" : tr(" Planifier")}
                            </button>
                          </div>
                        ))}
                        {group.items.length > 4 && (
                          <small className="muted more-unscheduled">
                            {trCount(group.items.length - 4, "+{0} autre dans {1}", "+{0} autres dans {1}", group.name)}
                          </small>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function TodosView({ projects = [], onView, onOpenAgent, onProjectsChanged }) {
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const header = document.querySelector(".content > .topbar");
    const touchBar = document.querySelector(".touch-system-bar");
    const update = () => {
      const stickyTop = header ? Number.parseFloat(getComputedStyle(header).top) || 0 : 0;
      const height = header ? header.getBoundingClientRect().height + stickyTop : touchBar?.getBoundingClientRect().height || 0;
      root.style.setProperty("--todo-sticky-offset", `${Math.ceil(height)}px`);
    };
    update();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    if (header) observer?.observe(header);
    if (touchBar) observer?.observe(touchBar);
    window.addEventListener("resize", update);
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); root.style.removeProperty("--todo-sticky-offset"); };
  }, []);
  const cached = cachedView("todos");
  const [todos, setTodos] = useState(() => (Array.isArray(cached) ? cached : cached?.todos) || []);
  const [folders, setFolders] = useState(() => (Array.isArray(cached) ? [] : cached?.folders) || []);
  const [storage, setStorage] = useState(tr("Fichier Markdown"));
  const [text, setText] = useState("");
  const [assignee, setAssignee] = useState(() => {
    try {
      return localStorage.getItem("noyau-todo-last-assignee") || primaryAssigneeId();
    } catch {
      return primaryAssigneeId();
    }
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [datePanel, setDatePanel] = useState(null);
  const [todoDetail, setTodoDetail] = useState(null);
  const [openComments, setOpenComments] = useState({});
  const [newComment, setNewComment] = useState({});
  const [filterTab, setFilterTab] = useState("all");
  const [viewMode, setViewMode] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-view-mode")) || "board"; } catch { return "board"; } });
  const [sortMode, setSortMode] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-sort-mode")) || "activity"; } catch { return "activity"; } });
  const [rawContent, setRawContent] = useState("");
  const [rawOriginal, setRawOriginal] = useState("");
  const [rawLoading, setRawLoading] = useState(false);
  const [rawSaving, setRawSaving] = useState(false);
  const [rawCopied, setRawCopied] = useState(false);
  const [rawError, setRawError] = useState("");
  const [addingInColumn, setAddingInColumn] = useState(null);
  const [columnText, setColumnText] = useState("");
  const [openFolder, setOpenFolder] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-folder")) || null; } catch { return null; } });
  const [subFolderFilter, setSubFolderFilter] = useState(() => {
    try {
      const savedFolder = localStorage.getItem(profileCacheKey("todo-folder"));
      if (savedFolder) {
        return localStorage.getItem(profileCacheKey(`todo-subfolder-${savedFolder}`)) || "all";
      }
      return "all";
    } catch {
      return "all";
    }
  });
  const [showCalendar, setShowCalendar] = useState(false);
  const [showDone, setShowDone] = useState({});
  // Long lists render in steps: 1,000 cards at once froze the tab for seconds on a slow phone.
  const [renderLimits, setRenderLimits] = useState({});
  const [revealedTodo, setRevealedTodo] = useState(null);
  const [columns, setColumns] = useState(() => (!Array.isArray(cached) && cached?.columns?.length ? cached.columns : DEFAULT_COLUMNS));
  const [mobileColumn, setMobileColumn] = useState("");
  const [mobileBoard, setMobileBoard] = useState(() => window.matchMedia("(max-width: 800px)").matches);
  useEffect(() => { const media = window.matchMedia("(max-width: 800px)"); const update = () => setMobileBoard(media.matches); media.addEventListener("change", update); return () => media.removeEventListener("change", update); }, []);
  const [expandedCards, setExpandedCards] = useState({});
  const [overflowCards, setOverflowCards] = useState({});
  const [correction, setCorrection] = useState(() => (Array.isArray(cached) ? true : cached?.correction !== false));
  const [taskSettings, setTaskSettings] = useState(() => (Array.isArray(cached) ? null : cached?.taskSettings) || null);
  const [projectTasks, setProjectTasks] = useState(() => (Array.isArray(cached) ? null : cached?.projectTasks) || {});
  const [taskSettingsOpen, setTaskSettingsOpen] = useState(false);
  const [ticketSuggestDismissed, setTicketSuggestDismissed] = useState([]);
  const [collapsedColumns, setCollapsedColumns] = useState(() => {
    // Toutes les colonnes ouvertes par défaut : le tableau défile en largeur plutôt que de cacher « Terminé ».
    try { return JSON.parse(localStorage.getItem(profileCacheKey("todo-collapsed-columns"))) || {}; } catch { return {}; }
  });
  const [renamingColumn, setRenamingColumn] = useState(null);
  const [folderToDelete, setFolderToDelete] = useState(null);
  const [folderToShare, setFolderToShare] = useState(null);
  const shareDialog = folderToShare && (
    <React.Suspense fallback={null}>
      <ShareDialog api={api} title={folderToShare.name} kindLabel={tr("Liste de tâches et ses sous-dossiers")} sharing={folderToShare.sharing} ownerId={activeProfileId()}
        onSave={async (sharing) => { apply(await api(`/api/todos/folders/${encodeURIComponent(folderToShare.id)}/sharing`, { method: "PUT", body: JSON.stringify({ sharing }) })); }}
        onClose={() => setFolderToShare(null)} />
    </React.Suspense>
  );
  const [folderModal, setFolderModal] = useState(null);
  const [dragging, setDragging] = useState("");
  const dragRef = React.useRef(null);
  const rowRefs = React.useRef(new Map());
  const seenRef = React.useRef(new Set());
  // Ids supprimes localement: une reponse partie avant la suppression ne doit pas les ressusciter.
  const deletedRef = React.useRef(new Map());
  const mutationRef = React.useRef(0);

  const apply = useCallback((result) => {
    if (!result) return;
    const now = Date.now();
    for (const [id, at] of deletedRef.current) if (now - at > 5 * 60_000) deletedRef.current.delete(id);
    // Une reponse partie avant le marquage ne doit pas rallumer une pastille deja lue.
    const nextTodos = (result.todos || [])
      .filter((todo) => !deletedRef.current.has(todo.id))
      .map((todo) => (seenRef.current.has(todo.id) ? { ...todo, unread: 0 } : todo));
    const nextFolders = result.folders || [];
    const nextColumns = result.columns?.length ? result.columns : DEFAULT_COLUMNS;
    const nextCorrection = result.correction !== false;
    setTodos(nextTodos);
    setFolders(nextFolders);
    setColumns(nextColumns);
    setCorrection(nextCorrection);
    if (result.taskSettings) setTaskSettings(result.taskSettings);
    if (result.projectTasks) setProjectTasks(result.projectTasks);
    storeView("todos", { todos: nextTodos, folders: nextFolders, columns: nextColumns, correction: nextCorrection, ...(result.taskSettings ? { taskSettings: result.taskSettings, projectTasks: result.projectTasks || {} } : {}) });
    window.dispatchEvent(new CustomEvent("noyau:todos-unread", { detail: totalTodoUnread(nextTodos) }));
  }, []);

  // Hors ligne, l'état affiché est la seule vérité : il reste sur l'appareil jusqu'à l'envoi de la file.
  useEffect(() => {
    if (!isNative || !nativeOffline) return;
    const saved = cachedView("todos");
    if (!saved && !todos.length && !folders.length) return;
    storeLocalView("todos", { ...(saved && !Array.isArray(saved) ? saved : {}), todos, folders });
  }, [todos, folders]);

  const addLocal = (result, todo) => {
    if (!result?.localId) return;
    seenRef.current.add(result.localId);
    setTodos((prev) => [{ id: result.localId, status: "todo", completed: false, completedAt: null, createdAt: new Date().toISOString(), comments: [], unread: 0, ...todo }, ...prev]);
  };

  const load = useCallback(async () => {
    try {
      const mutation = mutationRef.current;
      const scope = profileCacheKey("todos");
      const result = await api("/api/todos");
      // Un rafraichissement parti avant une action renverrait l'etat d'avant: on l'ignore.
      if (mutation !== mutationRef.current || profileCacheKey("todos") !== scope) return;
      apply(result);
      setStorage(tr(result.storage || "Fichier Markdown"));
      setError("");
    } catch (reason) {
      setError(isNative && nativeOffline ? cachedView("todos") ? "" : tr("Aucune tâche synchronisée sur cet appareil. Connectez-vous une première fois.") : reason.message);
    }
  }, [apply]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    const visible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", visible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [load]);

  useEffect(() => {
    function handleDocumentClick(event) {
      const openMenus = document.querySelectorAll(".todo-card-menu[open], .todo-column-menu[open]");
      openMenus.forEach((menu) => {
        if (!menu.contains(event.target)) {
          menu.removeAttribute("open");
        }
      });
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        document.querySelectorAll(".todo-card-menu[open], .todo-column-menu[open]").forEach((m) => m.removeAttribute("open"));
      }
    }
    document.addEventListener("click", handleDocumentClick, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleDocumentClick, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  async function run(key, task) {
    mutationRef.current += 1;
    setBusy(key);
    try {
      const result = await task();
      // Hors ligne : une tâche créée, cochée ou déplacée revient avec la vue locale ; le reste garde l'affichage optimiste.
      if (result?.offlineQueued && !result.todo) { setError(""); return; }
      apply(result);
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  const handleAssigneeChange = (val) => {
    setAssignee(val);
    try {
      localStorage.setItem("noyau-todo-last-assignee", val);
    } catch {}
  };

  async function add(event) {
    event.preventDefault();
    if (!text.trim()) return;
    const effectiveFolderId = subFolderFilter && subFolderFilter !== "all"
      ? subFolderFilter
      : (!openFolder || openFolder === "all" || openFolder === ROOT_FOLDER ? null : openFolder);
    const targetProjectId = active?.folder?.projectId || null;
    const isBoth = assignee === "all" || assignee === "both";
    await run("new", async () => {
      const result = await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({
          text,
          folderId: effectiveFolderId,
          projectId: targetProjectId,
          priority: "medium",
          assignee,
          shared: isBoth,
        }),
      });
      if (result?.todo?.id) seenRef.current.add(result.todo.id);
      addLocal(result, { text, folderId: effectiveFolderId, projectId: targetProjectId, priority: "medium", assignee, shared: isBoth });
      setText("");
      return result;
    });
  }

  async function addWithStatus(event, targetStatus) {
    event?.preventDefault();
    const raw = columnText.trim();
    if (!raw) return;
    setColumnText("");
    setAddingInColumn(null);
    const effectiveFolderId = subFolderFilter && subFolderFilter !== "all"
      ? subFolderFilter
      : (!openFolder || openFolder === "all" || openFolder === ROOT_FOLDER ? null : openFolder);
    const targetProjectId = active?.folder?.projectId || null;
    const isBoth = assignee === "all" || assignee === "both";
    await run("new", async () => {
      const result = await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({
          text: raw,
          folderId: effectiveFolderId,
          projectId: targetProjectId,
          priority: "medium",
          assignee,
          shared: isBoth,
        }),
      });
      if (result?.todo?.id) seenRef.current.add(result.todo.id);
      addLocal(result, { text: raw, folderId: effectiveFolderId, projectId: targetProjectId, priority: "medium", assignee, shared: isBoth, status: targetStatus || "todo", completed: targetStatus === "done" });
      const createdId = result?.todo?.id || result?.localId;
      if (targetStatus && targetStatus !== "todo" && createdId) {
        return await api(`/api/todos/${encodeURIComponent(createdId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: targetStatus }),
        });
      }
      return result;
    });
  }

  const update = (todo, changes) => {
    // Optimistic update
    setTodos((prev) => prev.map((item) => {
      if (item.id !== todo.id) return item;
      const next = { ...item, ...changes };
      if (changes.status !== undefined) {
        next.status = changes.status;
        next.completed = changes.status === "done";
        if (changes.status === "done" && !next.completedAt) next.completedAt = new Date().toISOString();
        if (changes.status !== "done") next.completedAt = null;
      } else if (changes.completed !== undefined) {
        next.completed = changes.completed === true;
        next.status = next.completed ? "done" : "todo";
        next.completedAt = next.completed ? (next.completedAt || new Date().toISOString()) : null;
      }
      if (next.completed || changes.proposal === null) delete next.proposal;
      return next;
    }));
    return run(todo.id, () => api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify(changes) }));
  };
  const move = (todo, direction) => run(todo.id, () => api(`/api/todos/${encodeURIComponent(todo.id)}/move`, { method: "POST", body: JSON.stringify({ direction }) }));

  async function addComment(todo, event) {
    event?.preventDefault();
    const commentText = (newComment[todo.id] || "").trim();
    if (!commentText) return;
    await run(`comment:${todo.id}`, async () => {
      seenRef.current.add(todo.id);
      const result = await api(`/api/todos/${encodeURIComponent(todo.id)}/comments`, { method: "POST", body: JSON.stringify({ text: commentText }) });
      setNewComment((prev) => ({ ...prev, [todo.id]: "" }));
      return result;
    });
  }

  async function removeComment(todo, commentId) {
    await run(`comment-del:${commentId}`, () => api(`/api/todos/${encodeURIComponent(todo.id)}/comments/${encodeURIComponent(commentId)}`, { method: "DELETE" }));
  }

  const noteOverflow = useCallback((id, value) => {
    setOverflowCards((current) => (current[id] === value ? current : { ...current, [id]: value }));
  }, []);

  // Glissé vers la gauche : la tâche disparaît tout de suite, la suppression part au bout de 5 s sauf Annuler.
  const [todoUndo, setTodoUndo] = useState(null);
  const todoUndoRef = React.useRef(null);
  function swipeRemoveTodo(todo) {
    const pending = todoUndoRef.current;
    if (pending) { clearTimeout(pending.timer); removeTodo(pending.todo, { confirm: false }); }
    deletedRef.current.set(todo.id, Date.now());
    setTodos((prev) => prev.filter((item) => item.id !== todo.id));
    const entry = { todo, key: Date.now() };
    entry.timer = setTimeout(() => { todoUndoRef.current = null; setTodoUndo(null); removeTodo(todo, { confirm: false }); }, 5000);
    todoUndoRef.current = entry; setTodoUndo(entry);
  }
  function undoSwipeRemove() {
    const entry = todoUndoRef.current; if (!entry) return;
    clearTimeout(entry.timer); todoUndoRef.current = null; setTodoUndo(null);
    deletedRef.current.delete(entry.todo.id);
    setTodos((prev) => (prev.some((item) => item.id === entry.todo.id) ? prev : [...prev, entry.todo]));
  }
  useEffect(() => () => {
    const entry = todoUndoRef.current;
    if (entry) { clearTimeout(entry.timer); removeTodo(entry.todo, { confirm: false }); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function removeTodo(todo, { confirm = true } = {}) {
    if (confirm && !await noyauConfirm(tr("Supprimer la tâche « {0} » ? Action définitive.", todo.text), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    mutationRef.current += 1;
    deletedRef.current.set(todo.id, Date.now());
    setTodos((prev) => prev.filter((item) => item.id !== todo.id));
    try {
      const result = await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "DELETE" });
      if (!result?.offlineQueued) apply(result);
      setError("");
    } catch (reason) {
      if (/introuvable/i.test(reason.message)) return;
      deletedRef.current.delete(todo.id);
      setError(reason.message);
      load();
    }
  }

  const statusOf = (todo) => todo.status || (todo.completed ? "done" : "todo");
  // Vue tableau: la derniere activite remonte en tete de colonne.
  const byActivity = (a, b) => String(b.activityAt || "").localeCompare(String(a.activityAt || ""));

  const PRIORITY_ORDER = { high: 1, medium: 2, low: 3 };
  const byPriority = (a, b) => {
    const pA = PRIORITY_ORDER[a.priority] || 4;
    const pB = PRIORITY_ORDER[b.priority] || 4;
    if (pA !== pB) return pA - pB;
    return byActivity(a, b);
  };
  const byDueDate = (a, b) => {
    if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return byActivity(a, b);
  };
  const sortTodos = useCallback((list) => {
    if (sortMode === "priority") return [...list].sort(byPriority);
    if (sortMode === "dueDate") return [...list].sort(byDueDate);
    return [...list].sort(byActivity);
  }, [sortMode]);

  function switchSortMode(mode) {
    setSortMode(mode);
    try { localStorage.setItem(profileCacheKey("todo-sort-mode"), mode); } catch {}
  }

  function cyclePriority(todo) {
    const next = todo.priority === "high" ? "medium" : todo.priority === "medium" ? "low" : "high";
    update(todo, { priority: next });
  }

  const loadRaw = useCallback(async () => {
    setRawLoading(true);
    setRawError("");
    try {
      const res = await api("/api/todos/raw");
      setRawContent(res.raw || "");
      setRawOriginal(res.raw || "");
    } catch (err) {
      setRawError(err.message);
    } finally {
      setRawLoading(false);
    }
  }, []);

  useEffect(() => {
    if (viewMode === "raw") loadRaw();
  }, [viewMode, loadRaw]);

  async function saveRaw() {
    setRawSaving(true);
    setRawError("");
    try {
      const res = await api("/api/todos/raw", {
        method: "PUT",
        body: JSON.stringify({ raw: rawContent }),
      });
      setRawOriginal(rawContent);
      apply(res);
    } catch (err) {
      setRawError(err.message);
    } finally {
      setRawSaving(false);
    }
  }

  async function copyRaw() {
    await writeClipboard(rawContent);
    setRawCopied(true);
    setTimeout(() => setRawCopied(false), 2000);
  }

  function renderViewSwitcher() {
    return (
      <div className="todo-view-switcher" role="group" aria-label={tr("Vue des tâches")}>
        <button
          type="button"
          className={viewMode === "board" ? "active" : ""}
          aria-pressed={viewMode === "board"}
          onClick={() => switchViewMode("board")}
          aria-label={tr("Kanban")}
          title={tr("Vue en colonnes (Kanban)")}
        >
          <AppIcon name="board" size={14}/><span className="todo-view-label">{tr("Kanban")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "classic" ? "active" : ""}
          aria-pressed={viewMode === "classic"}
          onClick={() => switchViewMode("classic")}
          aria-label={tr("Classique")}
          title={tr("Vue Liste classique")}
        >
          <AppIcon name="list" size={14}/><span className="todo-view-label">{tr("Classique")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "raw" ? "active" : ""}
          aria-pressed={viewMode === "raw"}
          onClick={() => switchViewMode("raw")}
          aria-label={tr(".MD")}
          title={tr("Vue Markdown brut (édition et copie)")}
        >
          <AppIcon name="file" size={14}/><span className="todo-view-label">{tr(".MD")}</span>
        </button>
      </div>
    );
  }

  function renderSortSwitcher() {
    return (
      <div className="todo-sort-switcher" role="group" aria-label={tr("Tri des tâches")}>
        <button
          type="button"
          className={`todo-sort-btn ${sortMode === "priority" ? "active" : ""}`}
          aria-pressed={sortMode === "priority"}
          onClick={() => switchSortMode(sortMode === "priority" ? "activity" : "priority")}
          title={tr("Trier par priorité ( Haute,  Moyenne,  Basse)")}
        >
          {tr("Priorité")}
        </button>
        <button
          type="button"
          className={`todo-sort-btn ${sortMode === "activity" ? "active" : ""}`}
          aria-pressed={sortMode === "activity"}
          onClick={() => switchSortMode("activity")}
          title={tr("Trier par récents / activité")}
        >
          {tr("Récents")}
        </button>
      </div>
    );
  }

  // phoneActions: board and subfolder actions that the phone moves out of crowded rows into « Options ».
  function renderCommandBar(folderActions, share = null, phoneActions = null) {
    return (
      <div className="todo-hero-right todo-command-bar task-settings-wrap" role="group" aria-label={tr("Commandes des tâches")}>
        {share}
        {renderViewSwitcher()}
        <TodoCommandMenu sort={renderSortSwitcher()} folderActions={folderActions} phoneActions={phoneActions} tools={<>

          <button
            type="button"
            className={`todo-command-btn ${showCalendar ? "active" : ""}`}
            aria-pressed={showCalendar}
            onClick={() => setShowCalendar(!showCalendar)}
            title={showCalendar ? tr("Masquer agenda") : tr("Afficher/masquer le calendrier")}
          >
            <AppIcon name="calendar" size={14}/>{tr("Agenda")}
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={correction}
            aria-label={tr("Correction IA")}
            className={`todo-command-btn todo-correction-toggle ${correction ? "active" : ""}`}
            onClick={toggleCorrection}
            disabled={busy === "correction"}
            title={correction ? tr("Correction IA active — cliquer pour désactiver") : tr("Correction IA désactivée — cliquer pour activer")}
          >
            <span>{tr("IA")}</span>
            <span className="todo-switch-track" aria-hidden="true"/>
          </button>
          <button
            type="button"
            className={`todo-command-btn ${taskSettingsOpen ? "active" : ""}`}
            aria-expanded={taskSettingsOpen}
            onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setTaskSettingsOpen((open) => !open); }}
            title={tr("Style des tâches, inactivité et clôture automatique")}
          >
            <AppIcon name="sliders" size={14}/>{tr("Réglages")}
          </button>
        </>} />
        {taskSettingsOpen && renderTaskSettings()}
      </div>
    );
  }

  function renderRawView() {
    return (
      <div className="todo-raw-wrap">
        <div className="todo-raw-toolbar">
          <div className="todo-raw-info">
            <span className="todo-raw-tag">{tr("MARKDOWN BRUT")}</span>
            <small className="muted">{rawContent ? rawContent.split(/\r?\n/).length : 0}{" "}{tr("lignes ·")}{" "}{rawContent.length} car.</small>
            {rawContent !== rawOriginal && <b className="todo-raw-dirty">{tr("● Modifié non enregistré")}</b>}
          </div>
          <div className="todo-raw-actions">
            <button
              type="button"
              className="ghost"
              onClick={loadRaw}
              disabled={rawLoading || rawSaving}
              title={tr("Recharger le fichier depuis le serveur")}
            >
              {rawLoading ? "…" : tr(" Recharger")}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={copyRaw}
              disabled={!rawContent}
              title={tr("Copier tout le Markdown")}
            >
              {rawCopied ? tr("✓ Copié !") : tr(" Copier")}
            </button>
            <button
              type="button"
              className="primary"
              onClick={saveRaw}
              disabled={rawSaving || rawContent === rawOriginal}
              title={tr("Enregistrer les modifications dans le fichier Markdown")}
            >
              {rawSaving ? tr("Enregistrement…") : tr(" Enregistrer")}
            </button>
          </div>
        </div>
        {rawError && <p className="finance-error todo-error">{rawError}</p>}
        <textarea
          className="todo-raw-textarea"
          value={rawContent}
          onChange={(e) => setRawContent(e.target.value)}
          placeholder={tr("Chargement du contenu Markdown brut…")}
          spellCheck={false}
        />
      </div>
    );
  }

  async function markSeen(ids) {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (!list.length) return;
    for (const id of list) seenRef.current.add(id);
    setTodos((prev) => prev.map((item) => (list.includes(item.id) ? { ...item, unread: 0 } : item)));
    try {
      const result = await api("/api/todos/seen", { method: "POST", body: JSON.stringify({ ids: list }) });
      for (const id of list) if ((result.todos || []).find((todo) => todo.id === id)?.unread === 0) seenRef.current.delete(id);
      apply(result);
      window.dispatchEvent(new Event("noyau:todos"));
    } catch { /* le compteur se recalera au prochain chargement */ }
  }
  const knownStatus = useMemo(() => new Set(columns.map((column) => column.id)), [columns]);
  // Arborescence des dossiers avec sous-dossiers indentés pour les menus déroulants
  const hierarchicalFolders = useMemo(() => {
    const rootFolders = folders.filter((f) => !f.parentId && f.id !== ROOT_FOLDER);
    const result = [];
    for (const parent of rootFolders) {
      result.push(parent);
      const children = folders.filter((f) => f.parentId === parent.id);
      result.push(...children);
    }
    const handled = new Set(result.map((f) => f.id));
    for (const f of folders) {
      if (!handled.has(f.id) && f.id !== ROOT_FOLDER) result.push(f);
    }
    const root = folders.find((f) => f.id === ROOT_FOLDER);
    if (root) result.push(root);
    return result;
  }, [folders]);

  // Une tache dont la zone a disparu retombe visuellement dans « A faire ».
  const inColumn = useCallback(
    (list, columnId) => sortTodos(
      list.filter((todo) => statusOf(todo) === columnId || (columnId === "todo" && !knownStatus.has(statusOf(todo))))
    ),
    [knownStatus, sortTodos],
  );

  async function addColumn() {
    const name = await noyauPrompt(tr("Nom de la nouvelle zone (ex: Idée, Backlog, En cours…) ?"), { confirmLabel: tr("Créer") });
    if (!name?.trim()) return;
    await run("column", () => api("/api/todos/columns", { method: "POST", body: JSON.stringify({ name }) }));
  }

  async function renameColumn(column, name) {
    setRenamingColumn(null);
    if (!name?.trim() || name.trim() === column.name) return;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "PATCH", body: JSON.stringify({ name }) }));
  }

  async function toggleColumnEnabled(column) {
    const next = column.enabled === false;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "PATCH", body: JSON.stringify({ enabled: next }) }));
  }

  async function removeColumn(column) {
    if (!await noyauConfirm(tr("Supprimer la zone « {0} » ? Ses tâches repartent dans « À faire ».", column.name), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "DELETE" }));
  }

  // A Kanban project whose folder is a Git repository: offer Tickets once, never forced.
  function renderTicketSuggestion() {
    const folder = folders.find((item) => item.id === openFolder);
    const project = folder?.projectId ? projects.find((item) => item.id === folder.projectId && item.canEdit !== false && (!item.access || item.access === "owner")) : null;
    const info = project ? projectTasks[project.id] : null;
    const dismissKey = project ? `noyau:tickets-suggest-dismissed:${project.id}` : "";
    if (!info?.codeRepo || info.mode !== "kanban" || project.taskMode || info.backend === "jira" || ticketSuggestDismissed.includes(project.id) || localStorage.getItem(dismissKey)) return null;
    const dismiss = () => { localStorage.setItem(dismissKey, "1"); setTicketSuggestDismissed((list) => [...list, project.id]); };
    return (
      <div className="task-ticket-suggest" role="status">
        <AppIcon name="branch" size={16}/>
        <p>{tr("Ce projet est un dépôt de code. Passer en mode Tickets ? Chaque tâche aura une clé ({0}-1), sa branche et se fermera à la fusion de sa PR.", info.prefix)}</p>
        <span className="task-ticket-suggest-actions">
        <button type="button" className="todo-command-btn" onClick={dismiss}>{tr("Non merci")}</button>
        <button type="button" className="todo-command-btn primary" disabled={busy === "tickets-suggest"} onClick={async () => { setBusy("tickets-suggest"); try { await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ taskMode: "tickets" }) }); await onProjectsChanged?.(); await load(); setError(""); } catch (failure) { setError(failure.message); } finally { setBusy(""); } }}>{tr("Passer en Tickets")}</button></span>
      </div>
    );
  }

  function renderTaskSettings() {
    const folder = folders.find((item) => item.id === openFolder);
    const project = folder?.projectId ? projects.find((item) => item.id === folder.projectId && item.canEdit !== false && (!item.access || item.access === "owner")) : null;
    return (
      <TaskSettingsPanel
        settings={taskSettings}
        project={project}
        projectTask={project ? projectTasks[project.id] : null}
        api={api}
        onJiraChanged={async () => { await onProjectsChanged?.(); await load(); }}
        onClose={() => setTaskSettingsOpen(false)}
        onSave={async (change) => { apply(await api("/api/todos/settings", { method: "PATCH", body: JSON.stringify(change) })); }}
        onSaveProject={async (change) => { await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify(change) }); await onProjectsChanged?.(); await load(); }}
      />
    );
  }

  // The agent starts on the task's branch (a ticket names it) and is tied to the task from its first turn.
  async function startAgentOn(todo) {
    const label = todo.key ? `${todo.key} ${todo.text}` : todo.text;
    setBusy(`agent:${todo.id}`);
    try {
      const result = await api("/api/sessions", { method: "POST", body: JSON.stringify({ assistant: "claude", name: label.slice(0, 60), todoId: todo.id }) });
      setError("");
      await load();
      if (result?.session?.id) onOpenAgent?.(result.session.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function toggleCorrection() {
    const next = !correction;
    setCorrection(next);
    await run("correction", () => api("/api/todos/settings", { method: "PATCH", body: JSON.stringify({ correction: next }) }));
  }

  function toggleColumn(column) {
    setCollapsedColumns((current) => {
      const next = { ...current, [column.id]: !current[column.id] };
      try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch { /* stockage optionnel */ }
      return next;
    });
  }

  async function shiftColumn(column, offset) {
    const order = columns.map((item) => item.id);
    const index = order.indexOf(column.id);
    const target = index + offset;
    if (index === -1 || target < 0 || target >= order.length) return;
    order.splice(target, 0, ...order.splice(index, 1));
    setColumns(order.map((id) => columns.find((item) => item.id === id)));
    await run(`column:${column.id}`, () => api("/api/todos/columns/order", { method: "PATCH", body: JSON.stringify({ ids: order }) }));
  }

  // Un dossier a la fois: la page liste les dossiers, le clic ouvre son contenu.
  function selectFolder(id, subId = null) {
    setOpenFolder(id);
    let targetSub = subId;
    if (targetSub === null) {
      try {
        targetSub = (id && localStorage.getItem(profileCacheKey(`todo-subfolder-${id}`))) || "all";
      } catch {
        targetSub = "all";
      }
    }
    setSubFolderFilter(targetSub);
    setDatePanel(null);
    setFilterTab("all");
    setAddingInColumn(null);
    setColumnText("");
    try {
      if (id) {
        localStorage.setItem(profileCacheKey("todo-folder"), id);
        localStorage.setItem(profileCacheKey(`todo-subfolder-${id}`), targetSub);
      } else {
        localStorage.removeItem(profileCacheKey("todo-folder"));
      }
    } catch { /* stockage optionnel */ }
  }

  const highlightTargetTodo = useCallback((targetInfo) => {
    if (!targetInfo) return;
    const targetId = targetInfo.id;
    const targetRef = targetInfo.ref ? String(targetInfo.ref).toUpperCase() : null;
    const found = todos.find((t) => t.id === targetId || (targetRef && (todoRef(t.id) === targetRef || String(t.ref || "").toUpperCase() === targetRef)));
    if (!found) return;
    setRevealedTodo(found.id);

    if (found.folderId && found.folderId !== openFolder) {
      selectFolder(found.folderId);
    }

    const isDone = found.status === "done" || Boolean(found.completed);
    if (isDone) {
      setCollapsedColumns((prev) => {
        const next = { ...prev, done: false };
        try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch {}
        return next;
      });
    } else if (found.status && collapsedColumns[found.status]) {
      setCollapsedColumns((prev) => {
        const next = { ...prev, [found.status]: false };
        try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch {}
        return next;
      });
    }

    setTimeout(() => {
      const cardEl = document.querySelector(`[data-todo-id="${found.id}"]`) ||
                     (targetRef ? document.querySelector(`[data-todo-ref="${targetRef}"]`) : null);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
        cardEl.classList.remove("highlight-targeted");
        void cardEl.offsetWidth;
        cardEl.classList.add("highlight-targeted");
        setTimeout(() => {
          cardEl.classList.remove("highlight-targeted");
        }, 1800);
      }
    }, 220);
  }, [todos, openFolder, collapsedColumns]);

  useEffect(() => {
    const handleNavigate = (event) => {
      if (event.detail) {
        highlightTargetTodo(event.detail);
      }
    };
    window.addEventListener("noyau:navigate-todo", handleNavigate);

    try {
      const pendingRaw = sessionStorage.getItem("noyau-target-todo");
      if (pendingRaw) {
        sessionStorage.removeItem("noyau-target-todo");
        const parsed = JSON.parse(pendingRaw);
        setTimeout(() => highlightTargetTodo(parsed), 250);
      }
    } catch {}

    return () => window.removeEventListener("noyau:navigate-todo", handleNavigate);
  }, [highlightTargetTodo]);

  // Lien externe (?todo=<id ou *REF>): on attend que la liste soit chargee pour ouvrir la fiche.
  const urlTodoRef = React.useRef(new URLSearchParams(location.search).get("todo"));
  useEffect(() => {
    const target = urlTodoRef.current;
    if (!target || !todos.length) return;
    const ref = `*${target.replace(/^\*/, "").toUpperCase()}`;
    const found = todos.find((t) => t.id === target || todoRef(t.id) === ref);
    if (!found) return;
    urlTodoRef.current = null;
    const params = new URLSearchParams(location.search);
    params.delete("todo");
    history.replaceState(history.state, "", `${location.pathname}?${params}`);
    highlightTargetTodo({ id: found.id });
    setTodoDetail(found);
  }, [todos, highlightTargetTodo]);

  function changeSubFolderFilter(subId) {
    setSubFolderFilter(subId);
    try {
      if (openFolder) {
        localStorage.setItem(profileCacheKey(`todo-subfolder-${openFolder}`), subId);
      }
    } catch { /* stockage optionnel */ }
  }

  function switchViewMode(mode) {
    setViewMode(mode);
    try {
      localStorage.setItem(profileCacheKey("todo-view-mode"), mode);
    } catch { /* stockage optionnel */ }
  }

  function createFolder() {
    setFolderModal({ parentFolder: null });
  }

  function createSubFolder(parentFolder) {
    setFolderModal({ parentFolder });
  }

  async function handleFolderCreated(folderData) {
    await run("folder", () => api("/api/todos/folders", {
      method: "POST",
      body: JSON.stringify(folderData),
    }));
  }

  async function renameFolder(folder) {
    const name = await noyauPrompt(tr("Nouveau nom du dossier ?"), { value: folder.name, confirmLabel: tr("Renommer") });
    if (!name?.trim() || name === folder.name) return;
    await run(folder.id, () => api(`/api/todos/folders/${encodeURIComponent(folder.id)}`, { method: "PATCH", body: JSON.stringify({ name }) }));
  }

  async function removeFolder(folder) {
    setFolderToDelete(null);
    if (openFolder === folder.id) selectFolder(null);
    await run(folder.id, () => api(`/api/todos/folders/${encodeURIComponent(folder.id)}`, { method: "DELETE" }));
  }

  // Les projets ouvrent la liste, les dossiers libres suivent, le hors-dossier ferme la marche.
  const sections = useMemo(() => {
    const rank = (folder) => folder.projectId ? 0 : folder.id === ROOT_FOLDER ? 2 : 1;
    const rootFolders = folders.filter((folder) => !folder.parentId);
    return [...rootFolders]
      .sort((a, b) => rank(a) - rank(b))
      .map((folder) => {
        const subFolderIds = new Set();
        const collectDescendants = (parentId) => {
          for (const f of folders) {
            if (f.parentId === parentId && !subFolderIds.has(f.id)) {
              subFolderIds.add(f.id);
              collectDescendants(f.id);
            }
          }
        };
        collectDescendants(folder.id);
        const subFolders = folders.filter((f) => subFolderIds.has(f.id));
        const folderIds = new Set([folder.id, ...subFolderIds]);
        const items = todos.filter((todo) =>
          folderIds.has(todo.folderId || ROOT_FOLDER) ||
          (folder.projectId && todo.projectId === folder.projectId)
        );
        return { folder, subFolders, items };
      })
      .filter((section) => section.folder.id !== ROOT_FOLDER || section.items.length);
  }, [folders, todos]);

  // Glisser-deposer: on reordonne localement avec hysteresis sans jitter, on confirme au relachement.
  function startDrag(event, todo, items) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      id: todo.id,
      folderId: todo.folderId || ROOT_FOLDER,
      items,
      startIndex: items.findIndex((item) => item.id === todo.id),
      targetIndex: items.findIndex((item) => item.id === todo.id),
      startY: event.clientY,
      lastHysteresisY: event.clientY,
    };
    setDragging(todo.id);
  }

  function dragOver(event) {
    const drag = dragRef.current;
    if (!drag) return;
    const deltaY = event.clientY - drag.lastHysteresisY;
    const HYSTERESIS_THRESHOLD = 18;
    if (Math.abs(deltaY) < HYSTERESIS_THRESHOLD) return;
    let nextIndex = drag.targetIndex;
    for (let index = 0; index < drag.items.length; index += 1) {
      const node = rowRefs.current.get(drag.items[index].id);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
        nextIndex = index;
        break;
      }
    }
    if (nextIndex !== drag.targetIndex) {
      drag.targetIndex = nextIndex;
      drag.lastHysteresisY = event.clientY;
    }
  }

  async function endDrag(event) {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragging("");
    event.currentTarget.releasePointerCapture?.(drag.pointerId);
    if (event.type === "pointercancel") return;
    const dropTarget = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop-folder], [data-drop-status]");
    const sourceTodo = todos.find((item) => item.id === drag.id);
    if (sourceTodo && dropTarget) { const changes = todoDropChange(sourceTodo, { folderId: dropTarget.dataset.dropFolder, status: dropTarget.dataset.dropStatus }); if (changes) update(sourceTodo, changes); return; }
    if (drag.targetIndex === drag.startIndex) return;

    const source = drag.items[drag.startIndex];
    const isDone = source.status === "done" || source.completed;
    const target = drag.items[drag.targetIndex];
    let beforeId = drag.targetIndex > drag.startIndex ? drag.items[drag.targetIndex + 1]?.id || null : target?.id || null;

    if (!beforeId && !isDone) {
      const activeDone = todos.filter((t) => (t.folderId || ROOT_FOLDER) === (drag.folderId || ROOT_FOLDER) && (t.completed || t.status === "done"));
      if (activeDone.length > 0) {
        beforeId = activeDone[0].id;
      }
    }

    await run(drag.id, () => api(`/api/todos/${encodeURIComponent(drag.id)}/move`, { method: "POST", body: JSON.stringify({ beforeId }) }));
  }

  function handleBoardDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }

  function handleBoardDrop(event, targetStatus) {
    event.preventDefault();
    const todoId = event.dataTransfer.getData("text/plain");
    if (!todoId) return;
    const targetTodo = todos.find((t) => t.id === todoId);
    if (!targetTodo) return;
    const currentStatus = targetTodo.status || (targetTodo.completed ? "done" : "todo");
    if (currentStatus !== targetStatus) {
      update(targetTodo, { status: targetStatus });
    }
  }

  function handleFolderDrop(event, folderId) {
    event.preventDefault(); event.stopPropagation();
    const todo = todos.find((item) => item.id === event.dataTransfer.getData("text/plain"));
    const changes = todoDropChange(todo, { folderId }); if (changes) update(todo, changes);
  }
  function boardTouchStart(event, todo) {
    if (event.pointerType === "mouse") return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { id: todo.id, pointerId: event.pointerId, board: true }; setDragging(todo.id);
  }
  function boardTouchEnd(event) {
    const drag = dragRef.current; if (!drag?.board) return;
    dragRef.current = null; setDragging("");
    try { event.currentTarget.releasePointerCapture?.(drag.pointerId); } catch { /* pointer already gone */ }
    if (event.type === "pointercancel") return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop-folder], [data-drop-status]");
    const todo = todos.find((item) => item.id === drag.id); if (!todo || !target) return;
    const changes = todoDropChange(todo, { folderId: target.dataset.dropFolder, status: target.dataset.dropStatus }); if (changes) update(todo, changes);
  }

  // Phone cards have no visible handle: holding a card still for a moment picks it up, then it drops on a zone or subfolder.
  const longPressRef = useRef(null);
  function cancelLongPress() {
    const press = longPressRef.current; if (!press) return;
    clearTimeout(press.timer); press.card.closest(".ny-swipe")?.removeAttribute("data-holding");
    document.removeEventListener("touchmove", press.block, { capture: true }); document.removeEventListener("touchend", press.block, { capture: true });
    longPressRef.current = null;
  }
  function boardLongPressStart(event, todo) {
    if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button, select, a, input, summary, .todo-text-input:focus")) return;
    cancelLongPress();
    const card = event.currentTarget;
    const press = { x: event.clientX, y: event.clientY, card, held: false, block: (touch) => { if (touch.cancelable) touch.preventDefault(); } };
    press.timer = setTimeout(() => {
      press.held = true; card.closest(".ny-swipe")?.setAttribute("data-holding", "");
      // Non-passive listeners keep the page from scrolling and the title from taking focus while a card is carried.
      document.addEventListener("touchmove", press.block, { capture: true, passive: false }); document.addEventListener("touchend", press.block, { capture: true, passive: false });
      try { card.setPointerCapture(event.pointerId); } catch { /* finger already lifted */ }
      dragRef.current = { id: todo.id, pointerId: event.pointerId, board: true }; setDragging(todo.id); hapticTick(true);
    }, 450);
    longPressRef.current = press;
  }
  function boardLongPressMove(event) {
    const press = longPressRef.current;
    if (press && !press.held && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) cancelLongPress();
  }
  function boardLongPressEnd(event) {
    const held = longPressRef.current?.held; cancelLongPress();
    if (held) boardTouchEnd(event);
  }
  useEffect(() => cancelLongPress, []);

  const todoReadOnly = (todo) => folders.find((item) => item.id === (todo.folderId || ROOT_FOLDER))?.access === "read";

  // A task opened from a link or a notification is always rendered, even past the current step.
  const shownCount = (key, list) => {
    const target = revealedTodo ? list.findIndex((todo) => todo.id === revealedTodo) : -1;
    return Math.max(renderLimits[key] || TODO_RENDER_STEP, target + 1);
  };
  const visibleSlice = (key, list) => list.slice(0, shownCount(key, list));
  function showMoreButton(key, list) {
    const shown = shownCount(key, list);
    if (list.length <= shown) return null;
    return (
      <button type="button" className="todo-done-toggle todo-show-more" onClick={() => setRenderLimits((current) => ({ ...current, [key]: shown + TODO_RENDER_STEP }))}>
        {tr("Afficher {0} de plus", Math.min(TODO_RENDER_STEP, list.length - shown))}
      </button>
    );
  }

  function renderBoardCard(todo, currentColumn) {
    const readOnly = todoReadOnly(todo);
    const activeColumns = columns.filter((item) => item.enabled !== false);
    const columnIndex = columns.findIndex((item) => item.id === currentColumn);
    const column = columns[columnIndex] || columns[0];
    const activeIndex = activeColumns.findIndex((item) => item.id === currentColumn);
    const previousColumn = activeIndex > 0 ? activeColumns[activeIndex - 1] : null;
    const nextColumn = activeIndex >= 0 && activeIndex < activeColumns.length - 1 ? activeColumns[activeIndex + 1] : null;
    const nextCycleColumn = activeColumns.length > 0
      ? (activeColumns[(activeIndex + 1) % activeColumns.length] || activeColumns[0])
      : column;
    const isDone = column?.kind === "done";
    const isReview = column?.kind === "review";
    const overdue = todo.dueDate && todo.dueDate < localIsoDate() && !isDone;
    const commentsCount = todo.comments?.length || 0;
    const commentsOpen = !!openComments[todo.id];
    const expanded = !!expandedCards[todo.id];
    const overflows = !!overflowCards[todo.id];
    const folderObj = folders.find((f) => f.id === (todo.folderId || ROOT_FOLDER));
    const reference = todoRef(todo.id);

    const doneColumn = activeColumns.find((item) => item.kind === "done") || columns.find((item) => item.kind === "done");
    const openColumn = activeColumns.find((item) => item.kind !== "done" && item.kind !== "review") || activeColumns[0];
    const leadingTarget = isDone ? openColumn : doneColumn;
    return (
      <SwipeRow key={todo.id} className="todo-board-swipe" disabled={readOnly}
        leading={leadingTarget && { label: isDone ? tr("Rouvrir") : tr("Terminer"), icon: isDone ? "refresh" : "check", tone: "success", onAction: () => update(todo, { status: leadingTarget.id }) }}
        trailing={{ label: tr("Supprimer"), icon: "trash", tone: "danger", dismiss: true, onAction: () => swipeRemoveTodo(todo) }}>
      <div
        data-todo-id={todo.id}
        data-todo-ref={reference}
        className={`todo-board-card ${isDone ? "completed" : ""} ${isReview ? "in-review" : ""} ${expanded ? "expanded" : ""}${readOnly ? " is-readonly" : ""}${dragging === todo.id ? " dragging" : ""}`}
        draggable={!readOnly}
        onPointerDownCapture={readOnly ? undefined : (event) => boardLongPressStart(event, todo)}
        onPointerMoveCapture={readOnly ? undefined : boardLongPressMove}
        onPointerUpCapture={readOnly ? undefined : boardLongPressEnd}
        onPointerCancelCapture={readOnly ? undefined : boardLongPressEnd}
        onContextMenu={(e) => { if (longPressRef.current) e.preventDefault(); }}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", todo.id);
          e.dataTransfer.effectAllowed = "move";
        }}
      >
        <div
          className="todo-card-top"
          onClick={() => { if (overflows || expanded) setExpandedCards((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}
        >
          {!readOnly && <button type="button" className="todo-board-drag-handle" data-no-swipe="" aria-label={tr("Déplacer {0}", todo.text)} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => boardTouchStart(event, todo)} onPointerUp={boardTouchEnd} onPointerCancel={boardTouchEnd}>⠿</button>}
          <button
            type="button"
            className={`todo-tri-box status-${column?.kind || "custom"}`}
            onClick={(event) => { event.stopPropagation(); update(todo, { status: nextCycleColumn.id }); }}
            disabled={readOnly || busy === todo.id}
            title={tr("{0} — cliquer pour passer à : {1}", column?.name || tr("Zone"), nextCycleColumn?.name || tr("Suivant"))}
            aria-label={tr("{0} — changer d'état", column?.name || tr("Zone"))}
          >
            {isDone && <span className="todo-tri-icon done-check">✓</span>}
            {isReview && <span className="todo-tri-icon review-bar" />}
            {!isDone && !isReview && column?.kind === "custom" && <span className="todo-tri-icon custom-dot">○</span>}
            {column?.kind === "doing" && <span className="todo-tri-icon custom-dot">◔</span>}
          </button>
          <div className="todo-card-text">
            <TodoInlineText
              text={todo.text}
              expanded={expanded}
              onOverflow={(value) => noteOverflow(todo.id, value)}
              onSave={(newText) => update(todo, { text: newText })}
              disabled={readOnly || busy === todo.id}
            />
          </div>
          {(overflows || expanded) && (
            <button
              type="button"
              className="todo-card-expand"
              onClick={(event) => { event.stopPropagation(); setExpandedCards((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}
              title={expanded ? tr("Replier le texte") : tr("Déplier le texte")}
              aria-label={expanded ? tr("Replier le texte") : tr("Déplier le texte")}
            >{expanded ? "⌃" : "⌄"}</button>
          )}
          {!readOnly && <button type="button" className="todo-card-delete" onClick={(event) => { event.stopPropagation(); removeTodo(todo); }} title={tr("Supprimer la tâche")} aria-label={tr("Supprimer la tâche")}><AppIcon name="trash" size={15}/></button>}
          {!readOnly && <TodoCardMenu>
              {todo.projectId && !isDone && <button type="button" onClick={() => startAgentOn(todo)} disabled={busy === `agent:${todo.id}`}>{todo.sessionId && !todo.sessionArchived ? tr("Démarrer un autre agent") : tr("Démarrer un agent")}</button>}
              {previousColumn && (
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); update(todo, { status: previousColumn.id }); }}>
                  {tr("Déplacer vers :")}{" "}{previousColumn.name}
                </button>
              )}
              {nextColumn && (
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); update(todo, { status: nextColumn.id }); }}>
                  {tr("Déplacer vers :")}{" "}{nextColumn.name}
                </button>
              )}
              {(overflows || expanded) && (
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setExpandedCards((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}>
                  {expanded ? tr("Replier le texte") : tr("Déplier le texte")}
                </button>
              )}
              <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setDatePanel((c) => (c === todo.id ? null : todo.id)); }}>
                {todo.dueDate ? tr("Modifier la date limite") : tr("Ajouter une date limite")}
              </button>
              <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}>
                {tr("Commentaires (")}{commentsCount})
              </button>
              <label className="todo-card-menu-move">
                <span>{tr("Attribuée à")}</span>
                <select
                  value={getTodoAssignee(todo)}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, {
                      assignee: nextVal,
                      shared: nextVal === "all" || nextVal === "both",
                    });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Changer l'attribution")}
                >
                  <AssigneeOptions />
                </select>
              </label>
              <label className="todo-card-menu-move">
                <span>{tr("Priorité")}</span>
                <select
                  value={todo.priority || "medium"}
                  onChange={(event) => {
                    const next = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, { priority: next });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Priorité de la tâche")}
                >
                  <option value="high">{tr("Haute")}</option>
                  <option value="medium">{tr("Moyenne")}</option>
                  <option value="low">{tr("Basse")}</option>
                </select>
              </label>
              <label className="todo-card-menu-move">
                <span>{tr("Zone")}</span>
                <select
                  value={statusOf(todo)}
                  onChange={(event) => {
                    const next = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, { status: next });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Déplacer vers une autre zone")}
                >
                  {columns.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="todo-card-menu-move">
                <span>{tr("Déplacer vers")}</span>
                <select
                  value={todo.folderId || ROOT_FOLDER}
                  onChange={(event) => {
                    const next = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, { folderId: next });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Déplacer la tâche vers un autre projet ou dossier")}
                >
                  {hierarchicalFolders.map((item) => <option value={item.id} key={item.id}>{item.parentId ? `  ↳ ${item.name}` : item.name}</option>)}
                </select>
              </label>
              <button
                type="button"
                className="danger"
                onClick={(e) => {
                  e.currentTarget.closest("details")?.removeAttribute("open");
                  removeTodo(todo);
                }}
                disabled={busy === `del:${todo.id}`}
              >
                {tr("Supprimer la tâche")}
              </button>
          </TodoCardMenu>}
        </div>

        <div className="todo-card-meta">
          <div className="todo-card-pills">
            <TaskKeyPill todo={todo} fallback={reference} onCopy={writeClipboard} />
            {todo.priority === "high" && (
              <span className="todo-pill-badge prio-high" title={tr("Priorité haute — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>
                {tr("Haute")}
              </span>
            )}
            {todo.priority === "low" && (
              <span className="todo-pill-badge prio-low" title={tr("Priorité basse — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>
                {tr("Basse")}
              </span>
            )}
            {todo.assignee && todo.assignee !== "all" && (
              <span className={`todo-pill-badge assignee-pill ${assigneeClass(getTodoAssignee(todo))}`} title={tr("Attribuée à {0}", assigneeName(getTodoAssignee(todo)))}>
                {assigneeName(getTodoAssignee(todo))}
              </span>
            )}
            {todo.takenBy && (
              <span className="todo-pill-badge taken-pill" title={tr("Prise par l'agent {0}", todo.takenBy)}>
                {`IA · ${todo.takenBy}`}
              </span>
            )}
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
            {todo.unread > 0 && (
              <button
                type="button"
                className="todo-unread-pill"
                onClick={() => markSeen(todo.id)}
                title={trCount(todo.unread, "{0} non lu", "{0} non lus")}
              >● {todo.unread}</button>
            )}
            {openFolder === "all" && folderObj && (
              <span className="todo-folder-pill" title={`Dossier : ${folderObj.name}`}>{tr(folderObj.name)}</span>
            )}
          </div>

          <div className="todo-card-badges">
            {todo.dueDate && (
              <button
                type="button"
                className={`todo-date-pill ${overdue ? "overdue" : "has-date"} ${datePanel === todo.id ? "active" : ""}`}
                onClick={() => setDatePanel((c) => (c === todo.id ? null : todo.id))}
                disabled={busy === todo.id}
                title={tr("Date limite : {0}", todo.dueDate)}
              >
                <AppIcon name="calendar" size={13}/>
                <span>{todo.dueDate.slice(5).split("-").reverse().join("/")}</span>
              </button>
            )}
            {commentsCount > 0 && (
              <button
                type="button"
                className={`todo-comments-trigger ${commentsOpen ? "active" : ""}`}
                onClick={() => {
                  setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] }));
                  if (todo.unread) markSeen(todo.id);
                }}
                title={`Commentaires (${commentsCount})`}
              >
                <AppIcon name="chat" size={13}/>
                <span>{commentsCount}</span>
              </button>
            )}
          </div>
        </div>

        <TaskProposal todo={todo} readOnly={readOnly} onValidate={() => doneColumn && update(todo, { status: doneColumn.id })} onDismiss={() => update(todo, { proposal: null })} />

        {datePanel === todo.id && (
          <div className="todo-date-popover">
            <button type="button" onClick={async () => { await update(todo, { dueDate: localIsoDate() }); setDatePanel(null); }}>{tr("Auj.")}</button>
            <button type="button" onClick={async () => { await update(todo, { dueDate: shiftIsoDate(1) }); setDatePanel(null); }}>{tr("Demain")}</button>
            <button type="button" onClick={async () => { await update(todo, { dueDate: shiftIsoDate(7) }); setDatePanel(null); }}>+7 j</button>
            <input
              type="date"
              value={todo.dueDate || ""}
              onChange={async (event) => { await update(todo, { dueDate: event.target.value || null }); setDatePanel(null); }}
              disabled={busy === todo.id}
              aria-label={tr("Date limite")}
            />
            <button
              type="button"
              className="clear"
              onClick={async () => { await update(todo, { dueDate: null }); setDatePanel(null); }}
              disabled={busy === todo.id || !todo.dueDate}
              title={tr("Effacer la date")}
            >×</button>
          </div>
        )}

        {commentsOpen && (
          <div className="todo-comments-panel">
            <div className="todo-comments-header">
              <strong>{tr("Commentaires (")}{commentsCount})</strong>
              <small>{tr("Discussions et notes illimitées")}</small>
            </div>
            <div className="todo-comments-list">
              {todo.comments && todo.comments.map((comment) => {
                const isAgent = isCommentByAgent(comment);
                const authorText = comment.author
                  ? (isAgent ? (comment.author.startsWith("IA ·") ? comment.author : `IA · ${comment.author}`) : comment.author)
                  : (isAgent ? "IA" : tr("Vous"));
                return (
                  <div className={`todo-comment-item ${isAgent ? "comment-agent" : "comment-user"}`} key={comment.id}>
                    <div className="todo-comment-meta">
                      <CommentAvatar comment={comment} isAgent={isAgent} />
                      <strong className={`todo-comment-author ${isAgent ? "agent" : "user"}`}>
                        {authorText}
                      </strong>
                      <span className="todo-comment-time">{formatCommentDate(comment.createdAt)}</span>
                      <button
                        className="todo-comment-delete"
                        onClick={() => removeComment(todo, comment.id)}
                        disabled={busy === `comment-del:${comment.id}`}
                        title={tr("Supprimer ce commentaire")}
                      >×</button>
                    </div>
                    <p className="todo-comment-text">{comment.text}</p>
                  </div>
                );
              })}
              {(!todo.comments || !todo.comments.length) && (
                <p className="todo-comments-empty">{tr("Aucun commentaire pour le moment.")}</p>
              )}
            </div>
            <form className="todo-comment-form" onSubmit={(e) => addComment(todo, e)}>
              <input
                value={newComment[todo.id] || ""}
                onChange={(e) => setNewComment({ ...newComment, [todo.id]: e.target.value })}
                placeholder={tr("Ajouter un commentaire ou une note…")}
                maxLength="2000"
              />
              <button className="primary" disabled={busy === `comment:${todo.id}` || !(newComment[todo.id] || "").trim()}>
                {busy === `comment:${todo.id}` ? "…" : tr("Commenter")}
              </button>
            </form>
          </div>
        )}
      </div>
      </SwipeRow>
    );
  }

  function folderRow(todo, items) {
    const status = todo.status || (todo.completed ? "done" : "todo");
    const isDone = status === "done";
    const isReview = status === "review";
    const currentColumn = columns.find((c) => c.id === status);
    const isCustom = !isDone && !isReview && status !== "todo";
    const overdue = todo.dueDate && todo.dueDate < localIsoDate() && !isDone;
    const commentsCount = todo.comments?.length || 0;
    const commentsOpen = !!openComments[todo.id];
    const readOnly = todoReadOnly(todo);

    function cycleStatus() {
      const activeCols = columns.filter((c) => c.enabled !== false);
      if (activeCols.length === 0) return;
      const colIndex = activeCols.findIndex((c) => c.id === status);
      const nextCol = colIndex >= 0 ? activeCols[(colIndex + 1) % activeCols.length] : activeCols[0];
      update(todo, { status: nextCol.id });
    }

    return (
      <React.Fragment key={todo.id}>
        <SwipeRow className="todo-swipe" disabled={readOnly}
          leading={{ label: isDone ? tr("Rouvrir") : tr("Terminer"), icon: isDone ? "refresh" : "check", tone: "success", onAction: () => update(todo, { status: isDone ? "todo" : "done" }) }}
          trailing={{ label: tr("Supprimer"), icon: "trash", tone: "danger", dismiss: true, onAction: () => swipeRemoveTodo(todo) }}>
        <article
          data-todo-id={todo.id}
          data-todo-ref={todoRef(todo.id)}
          className={`todo-item ${isDone ? "completed" : ""} ${isReview ? "in-review" : ""} ${dragging === todo.id ? "dragging" : ""}${readOnly ? " is-readonly" : ""}`}
          ref={(node) => { if (node) rowRefs.current.set(todo.id, node); else rowRefs.current.delete(todo.id); }}
        >
          {!readOnly && <button
            className="todo-drag"
            data-no-swipe=""
            onPointerDown={(event) => startDrag(event, todo, items)}
            onPointerMove={dragOver}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            aria-label={tr("Déplacer {0}", todo.text)}
          >⠿</button>}
          <div className="todo-item-main">
            <button
              type="button"
              className={`todo-tri-box status-${status}`}
              onClick={cycleStatus}
              disabled={readOnly || busy === todo.id}
              title={currentColumn ? `${currentColumn.name} (cliquer pour changer de zone)` : tr("Changer d'état")}
              aria-label={tr("Changer état de {0}", todo.text)}
            >
              {isDone && <span className="todo-tri-icon done-check">✓</span>}
              {isReview && <span className="todo-tri-icon review-bar" />}
              {isCustom && <span className="todo-tri-icon custom-dot">○</span>}
            </button>
            <div className="todo-text-group">
              <TodoInlineText
                text={todo.text}
                onSave={(newText) => update(todo, { text: newText })}
                disabled={readOnly || busy === todo.id}
              />
              <small className={overdue ? "overdue" : isReview ? "status-review-label" : isCustom ? "status-custom-label" : ""}>
                {isDone ? completedLabel(todo.completedAt) || tr("Terminée") : isReview ? tr("◐ À vérifier / tester") : isCustom ? ` ${currentColumn?.name || tr("Zone")}` : todoDueLabel(todo.dueDate)}
              </small>
            </div>
          </div>
          <div className="todo-actions">
            <TaskKeyPill todo={todo} fallback={todoRef(todo.id)} onCopy={writeClipboard} />
            {todo.priority === "high" && <span className="todo-pill-badge prio-high" title={tr("Priorité haute — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>{tr("Haute")}</span>}
            {todo.priority === "low" && <span className="todo-pill-badge prio-low" title={tr("Priorité basse — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>{tr("Basse")}</span>}
            {todo.assignee && todo.assignee !== "all" && (
              <span className={`todo-pill-badge assignee-pill ${assigneeClass(getTodoAssignee(todo))}`} title={tr("Attribuée à {0}", assigneeName(getTodoAssignee(todo)))}>
                {assigneeName(getTodoAssignee(todo))}
              </span>
            )}
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
            {todo.dueDate && (
              <button
                type="button"
                className={`todo-date-trigger dated ${overdue ? "overdue" : ""} ${datePanel === todo.id ? "active" : ""}`}
                onClick={() => setDatePanel((current) => current === todo.id ? null : todo.id)}
                disabled={readOnly || busy === todo.id}
                title={tr("Date limite : {0}", todo.dueDate)}
              >
                <AppIcon name="calendar" size={13}/>
                <span>{todo.dueDate.slice(5).split("-").reverse().join("/")}</span>
              </button>
            )}
            {commentsCount > 0 && (
              <button
                type="button"
                className={`todo-comments-trigger ${commentsOpen ? "active" : ""}`}
                onClick={() => {
                  setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] }));
                  if (todo.unread) markSeen(todo.id);
                }}
                title={`Commentaires (${commentsCount})`}
              >
                <AppIcon name="chat" size={13}/>
                <span>{commentsCount}</span>
              </button>
            )}
            {todo.unread > 0 && <button type="button" className="todo-unread-pill" onClick={() => markSeen(todo.id)} title={tr("Marquer comme lu")}>● {todo.unread}</button>}
            {!readOnly && <button type="button" className="todo-card-delete" onClick={(event) => { event.stopPropagation(); removeTodo(todo); }} title={tr("Supprimer la tâche")} aria-label={tr("Supprimer la tâche")}><AppIcon name="trash" size={15}/></button>}
            {!readOnly && <TodoCardMenu>
                {todo.projectId && !isDone && <button type="button" onClick={() => startAgentOn(todo)} disabled={busy === `agent:${todo.id}`}>{todo.sessionId && !todo.sessionArchived ? tr("Démarrer un autre agent") : tr("Démarrer un agent")}</button>}
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setDatePanel((c) => (c === todo.id ? null : todo.id)); }}>
                  {todo.dueDate ? tr("Modifier la date limite") : tr("Ajouter une date limite")}
                </button>
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}>
                  {tr("Commentaires (")}{commentsCount})
                </button>
                <label className="todo-card-menu-move">
                  <span>{tr("Zone")}</span>
                  <select
                    value={status}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, { status: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Zone de la tâche")}
                  >
                    {columns.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("Attribuée à")}</span>
                  <select
                    value={getTodoAssignee(todo)}
                    onChange={(event) => {
                      const nextVal = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, {
                        assignee: nextVal,
                        shared: nextVal === "all" || nextVal === "both",
                      });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Attribution de la tâche")}
                  >
                    <AssigneeOptions />
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("Priorité")}</span>
                  <select
                    value={todo.priority || "medium"}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, { priority: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Priorité de la tâche")}
                  >
                    <option value="high">{tr("Haute")}</option>
                    <option value="medium">{tr("Moyenne")}</option>
                    <option value="low">{tr("Basse")}</option>
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("Déplacer vers")}</span>
                  <select
                    value={todo.folderId || ROOT_FOLDER}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, { folderId: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Dossier")}
                  >
                    {hierarchicalFolders.map((item) => <option value={item.id} key={item.id}>{item.parentId ? `  ↳ ${item.name}` : item.name}</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  className="danger"
                  onClick={(e) => {
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    removeTodo(todo);
                  }}
                  disabled={busy === `del:${todo.id}`}
                >
                  {tr("Supprimer la tâche")}
                </button>
            </TodoCardMenu>}
          </div>
          <TaskProposal todo={todo} readOnly={readOnly} onValidate={() => update(todo, { status: "done" })} onDismiss={() => update(todo, { proposal: null })} />
          {datePanel === todo.id && <div className="todo-inline-panel todo-date-panel"><span>{tr("Date limite")}</span><input type="date" value={todo.dueDate || ""} onChange={async (event) => { await update(todo, { dueDate: event.target.value || null }); setDatePanel(null); }} disabled={busy === todo.id} /><button onClick={async () => { await update(todo, { dueDate: null }); setDatePanel(null); }} disabled={busy === todo.id || !todo.dueDate}>{tr("Effacer")}</button></div>}
        </article>
        </SwipeRow>
        {commentsOpen && (
          <div className="todo-comments-panel">
            <div className="todo-comments-header">
              <strong>{tr("Commentaires (")}{commentsCount})</strong>
              <small>{tr("Discussions et notes illimitées")}</small>
            </div>
            <div className="todo-comments-list">
              {todo.comments && todo.comments.map((comment) => {
                const isAgent = isCommentByAgent(comment);
                const authorText = comment.author
                  ? (isAgent ? (comment.author.startsWith("IA ·") ? comment.author : `IA · ${comment.author}`) : comment.author)
                  : (isAgent ? "IA" : tr("Vous"));
                return (
                  <div className={`todo-comment-item ${isAgent ? "comment-agent" : "comment-user"}`} key={comment.id}>
                    <div className="todo-comment-meta">
                      <CommentAvatar comment={comment} isAgent={isAgent} />
                      <strong className={`todo-comment-author ${isAgent ? "agent" : "user"}`}>
                        {authorText}
                      </strong>
                      <span className="todo-comment-time">{formatCommentDate(comment.createdAt)}</span>
                      <button
                        className="todo-comment-delete"
                        onClick={() => removeComment(todo, comment.id)}
                        disabled={busy === `comment-del:${comment.id}`}
                        title={tr("Supprimer ce commentaire")}
                      >×</button>
                    </div>
                    <p className="todo-comment-text">{comment.text}</p>
                  </div>
                );
              })}
              {(!todo.comments || !todo.comments.length) && (
                <p className="todo-comments-empty">{tr("Aucun commentaire pour le moment.")}</p>
              )}
            </div>
            <form className="todo-comment-form" onSubmit={(e) => addComment(todo, e)}>
              <input
                value={newComment[todo.id] || ""}
                onChange={(e) => setNewComment({ ...newComment, [todo.id]: e.target.value })}
                placeholder={tr("Ajouter un commentaire ou une note…")}
                maxLength="2000"
              />
              <button className="primary" disabled={busy === `comment:${todo.id}` || !(newComment[todo.id] || "").trim()}>
                {busy === `comment:${todo.id}` ? "…" : tr("Commenter")}
              </button>
            </form>
          </div>
        )}
      </React.Fragment>
    );
  }

  const openCount = todos.filter((todo) => (todo.status || (todo.completed ? "done" : "todo")) === "todo").length;
  const reviewCount = todos.filter((todo) => todo.status === "review").length;
  const doneCount = todos.filter((todo) => (todo.status === "done" || todo.completed)).length;
  const globalUnread = totalTodoUnread(todos);
  const activeSection = sections.find((section) => section.folder.id === openFolder);
  const active = openFolder === "all"
    ? { folder: { id: "all", name: tr("Toutes les tâches") }, subFolders: [], items: todos, rawItems: todos }
    : activeSection
      ? {
          folder: activeSection.folder,
          subFolders: activeSection.subFolders || [],
          items: subFolderFilter === "all"
            ? activeSection.items
            : subFolderFilter === "__unread__" ? activeSection.items.filter((todo) => countedTodoUnread(todo) > 0)
            : activeSection.items.filter((todo) => todo.folderId === subFolderFilter || (subFolderFilter === activeSection.folder.id && (!todo.folderId || todo.folderId === ROOT_FOLDER))),
          rawItems: activeSection.items,
        }
      : null;

  if (!active) {
    return (
      <div className="page todos-page">
        {showCalendar && (
          <TodoCalendar
            todos={todos}
            folders={folders}
            projects={projects}
            onSelectDate={() => {}}
            onTodoClick={(todo) => {
              if (todo.folderId) selectFolder(todo.folderId);
            }}
          />
        )}
        {folderModal && (
          <FolderCreateModal
            parentFolder={folderModal.parentFolder}
            onClose={() => setFolderModal(null)}
            onCreated={handleFolderCreated}
          />
        )}
      {todoUndo && <div className="ny-undo-toast" role="status" aria-live="polite" key={todoUndo.key}>
        <span>{tr("Tâche supprimée")}</span>
        <button type="button" onClick={undoSwipeRemove}>{tr("Annuler")}</button>
        <i className="ny-undo-progress" aria-hidden="true" />
      </div>}
      {shareDialog}
      {folderToDelete && <TodoFolderDeleteModal folder={folderToDelete} busy={busy === folderToDelete.id} onCancel={() => setFolderToDelete(null)} onConfirm={() => removeFolder(folderToDelete)} />}
        <section className="hero-row todos-hero">
          <div>
            <h1>{tr("Tâches")}</h1>
            <p className="muted">
              {openCount}{" "}{tr("à faire")}
              {reviewCount > 0 ? tr(" · {0} à vérifier", reviewCount) : ""}
              {doneCount > 0 ? trCount(doneCount, " · {0} terminée", " · {0} terminées") : ""} · {storage}
            </p>
          </div>
          {renderCommandBar(
            <button type="button" className="todo-command-btn" onClick={createFolder} disabled={busy === "folder"}>{tr("+ Dossier")}</button>
          )}
        </section>
        {error && <p className="finance-error todo-error">{error}</p>}
        {viewMode === "raw" ? (
          renderRawView()
        ) : (
          <section className="todo-folder-grid">
          <button className="panel todo-folder-card all-tasks" onClick={() => selectFolder("all")}>
            <span className="todo-folder-name">{" "}<span className="todo-folder-label">{tr("Toutes les tâches")}</span>{globalUnread > 0 && <b className="todo-unread-badge" title={trCount(globalUnread, "{0} changement non lu", "{0} changements non lus")}>{globalUnread}</b>}</span>
            <span className="todo-folder-meta">
              {openCount}{" "}{tr("à faire")}{reviewCount > 0 ? tr(" · {0} à vérifier", reviewCount) : ""}{doneCount > 0 ? trCount(doneCount, " · {0} terminée", " · {0} terminées") : ""}
            </span>
          </button>
          {sections.map(({ folder, subFolders, items }) => {
            const folderTodos = items.filter((todo) => (todo.status || (todo.completed ? "done" : "todo")) === "todo");
            const folderReviews = items.filter((todo) => todo.status === "review");
            const folderDone = items.filter((todo) => todo.status === "done" || todo.completed);
            const late = folderTodos.filter((todo) => todo.dueDate && todo.dueDate < localIsoDate()).length;
            const folderUnread = totalTodoUnread(items);
            return (
              <div className="panel todo-folder-card" key={folder.id} role="button" tabIndex={0} onClick={() => selectFolder(folder.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectFolder(folder.id); } }}>
                {folder.id !== ROOT_FOLDER && folder.ownerProfileId === undefined && (
                  <button
                    type="button"
                    className="todo-folder-delete"
                    onClick={(event) => { event.stopPropagation(); setFolderToDelete({ ...folder, count: items.length }); }}
                    disabled={busy === folder.id}
                    title={tr("Supprimer la liste « {0} »", folder.name)}
                    aria-label={tr("Supprimer la liste {0}", folder.name)}
                  ><AppIcon name="trash" size={16}/></button>
                )}
                <span className="todo-folder-name">
                  {folder.projectId && projects.find((p) => p.id === folder.projectId)?.logoUrl && (
                    <ProjectImage src={projects.find((p) => p.id === folder.projectId).logoUrl} alt="" className="todo-card-project-logo" />
                  )}
                  <span className="todo-folder-label">{folder.name || tr("Dossier")}</span>{folderUnread > 0 && <b className="todo-unread-badge" title={trCount(folderUnread, "{0} changement non lu", "{0} changements non lus")}>{folderUnread}</b>}
                </span>
                <span className="todo-folder-meta">
                  {folderTodos.length ? tr("{0} à faire", folderTodos.length) : tr("0 à faire")}
                  {folderReviews.length ? tr(" · {0} à vérifier", folderReviews.length) : ""}
                  {folderDone.length ? trCount(folderDone.length, " · {0} terminée", " · {0} terminées") : ""}
                  {late ? ` · ${late} en retard` : ""}
                </span>
                {(folder.projectId || folder.ownerProfileId || folder.sharing) && (
                  <span className="todo-folder-badges">
                    {folder.projectId && <b className="todo-folder-tag">{tr("PROJET")}</b>}
                    {!folder.ownerProfileId && folder.sharing && <b className="shared-chip own" title={tr("Partagée avec d'autres utilisateurs")}>⇄ {tr("Partagée")}</b>}
                    {folder.ownerProfileId && <b className="shared-chip">⇄ {folder.ownerName}</b>}
                  </span>
                )}
                {folder.projectId && (
                  <div className="todo-folder-subpills" onClick={(e) => { if (e.target.closest("button")) e.stopPropagation(); }}>
                    {subFolders.map((sub) => {
                      const count = countOpenTodos(items.filter((t) => t.folderId === sub.id));
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          className="todo-folder-subpill"
                          onClick={() => selectFolder(folder.id, sub.id)}
                          title={`Ouvrir le sous-dossier ${sub.name}`}
                        >
                          {/^\p{Extended_Pictographic}/u.test(sub.name) ? "" : " "}{sub.name} ({count})
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="todo-folder-subpill add"
                      onClick={() => createSubFolder(folder)}
                      title={tr("Ajouter un sous-dossier dans {0}", folder.name)}
                    >
                      {tr("+ Sous-dossier")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {!sections.length && !error && <p className="finance-empty">{tr("Aucune tâche. Liste Obsidian vide.")}</p>}
        </section>
      )}
      {todoDetail && <TodoDetailOverlay todo={todoDetail} onClose={() => setTodoDetail(null)} />}
    </div>
  );
}

  const { folder, items } = active;
  const readOnlyFolder = folder?.access === "read";
  const selectedMobileColumn = columns.some((column) => column.id === mobileColumn) ? mobileColumn : (columns.find((column) => column.enabled !== false)?.id || columns[0]?.id);
  const boardUnread = totalTodoUnread(items);
  const folderUnreadItems = (active.rawItems || active.items).filter((todo) => countedTodoUnread(todo) > 0);
  const hasSubfolderBar = (active.folder.projectId || (active.subFolders && active.subFolders.length > 0)) && active.folder.id !== "all";
  const selectedSubFolder = active.subFolders?.find((sub) => sub.id === subFolderFilter);
  function renderPhoneFolderActions() {
    const actions = [
      folderUnreadItems.length > 0 && <button key="seen" type="button" className="todo-command-btn" onClick={() => markSeen(folderUnreadItems.map((todo) => todo.id))}><AppIcon name="check" size={14}/>{tr("Tout marquer comme lu")} ({totalTodoUnread(folderUnreadItems)})</button>,
      !readOnlyFolder && viewMode === "board" && <button key="zone" type="button" className="todo-command-btn" onClick={addColumn} disabled={busy === "column"}><AppIcon name="plus" size={14}/>{tr("Ajouter une zone")}</button>,
      !readOnlyFolder && hasSubfolderBar && <button key="sub" type="button" className="todo-command-btn" onClick={() => createSubFolder(active.folder)} disabled={busy === "folder"}><AppIcon name="folder" size={14}/>{tr("Nouveau sous-dossier")}</button>,
      !readOnlyFolder && selectedSubFolder && <button key="rename" type="button" className="todo-command-btn" onClick={() => renameFolder(selectedSubFolder)}><AppIcon name="edit" size={14}/>{tr("Renommer « {0} »", selectedSubFolder.name)}</button>,
      !readOnlyFolder && selectedSubFolder && <button key="delete" type="button" className="todo-command-btn danger" onClick={() => setFolderToDelete({ ...selectedSubFolder, count: countOpenTodos((active.rawItems || active.items).filter((t) => t.folderId === selectedSubFolder.id)) })}><AppIcon name="trash" size={14}/>{tr("Supprimer « {0} »", selectedSubFolder.name)}</button>,
    ].filter(Boolean);
    return actions.length ? actions : null;
  }
  const todoItems = inColumn(items, "todo");
  const reviewItems = items.filter((todo) => statusOf(todo) === "review");
  const doneItems = items.filter((todo) => statusOf(todo) === "done" || todo.completed);

  const sortedItems = sortTodos(items);
  const displayedItems = filterTab === "all" ? sortedItems : inColumn(items, filterTab);

  const openList = displayedItems.filter((t) => statusOf(t) !== "done");
  const doneList = displayedItems.filter((t) => statusOf(t) === "done");

  return (
    <div className="page todos-page">
      {showCalendar && (
        <TodoCalendar
          todos={items}
          folders={folders}
          projects={projects}
          onSelectDate={() => {}}
        />
      )}
      {folderModal && (
        <FolderCreateModal
          parentFolder={folderModal.parentFolder}
          onClose={() => setFolderModal(null)}
          onCreated={handleFolderCreated}
        />
      )}
      {todoUndo && <div className="ny-undo-toast" role="status" aria-live="polite" key={todoUndo.key}>
        <span>{tr("Tâche supprimée")}</span>
        <button type="button" onClick={undoSwipeRemove}>{tr("Annuler")}</button>
        <i className="ny-undo-progress" aria-hidden="true" />
      </div>}
      {shareDialog}
      {folderToDelete && <TodoFolderDeleteModal folder={folderToDelete} busy={busy === folderToDelete.id} onCancel={() => setFolderToDelete(null)} onConfirm={() => removeFolder(folderToDelete)} />}
      <section className="hero-row todos-hero">
        <div>
          <button className="todo-back" onClick={() => selectFolder(null)}>{tr("‹ Tous les dossiers")}</button>
          <div className="todo-header-title-row">
            {projects.find((p) => p.id === folder.projectId)?.logoUrl && (
              <ProjectImage
                src={projects.find((p) => p.id === folder.projectId).logoUrl}
                alt=""
                className="todo-header-project-logo"
              />
            )}
            <h1>{folder.name}</h1>
          </div>
          <p className="muted">
            {readOnlyFolder && <span className="todo-readonly-badge" title={tr("Partagée par {0}, en lecture seule", folder.ownerName || "")}>{tr("Lecture seule")}</span>}
            {todoItems.length}{" "}{tr("à faire")}
            {reviewItems.length ? tr(" · {0} à vérifier", reviewItems.length) : ""}
            {doneItems.length ? trCount(doneItems.length, " · {0} terminée", " · {0} terminées") : ""}
          </p>
        </div>
        {renderCommandBar(!folder.projectId && !folder.ownerProfileId && folder.id !== ROOT_FOLDER && folder.id !== "all" && (
          <>
            <button type="button" className="todo-command-btn" onClick={() => renameFolder(folder)} disabled={busy === folder.id} aria-label={`${tr("Renommer")} ${folder.name}`}>{tr("Renommer")}</button>
            <button type="button" className="todo-command-btn danger" onClick={() => setFolderToDelete(folder)} disabled={busy === folder.id} aria-label={`${tr("Supprimer")} ${folder.name}`}>{tr("Supprimer")}</button>
          </>
        ), !folder.projectId && folder.id !== ROOT_FOLDER && folder.id !== "all" && !folder.ownerProfileId && (
          <button type="button" className={`todo-command-btn todo-share-btn${folder.sharing ? " is-shared" : ""}`} onClick={() => setFolderToShare(folder)} aria-label={`${tr("Partager")} ${folder.name}`} title={folder.sharing ? tr("Partagée avec d'autres utilisateurs") : tr("Partager")}>
            <AppIcon name={folder.sharing ? "people" : "share"} size={14}/>{folder.sharing ? tr("Partagée") : tr("Partager")}
          </button>
        ), renderPhoneFolderActions())}
      </section>
      {!taskSettingsOpen && renderTicketSuggestion()}

      {hasSubfolderBar && (
        <div className="todo-subfolder-bar" role="group" aria-label={tr("Sous-dossiers")}>
          <button
            type="button"
            className={`todo-subfolder-tab ${subFolderFilter === "all" ? "active" : ""}`}
            aria-pressed={subFolderFilter === "all"}
            onClick={() => changeSubFolderFilter("all")}
          >
             {tr("Tout")}<span className="todo-subfolder-all-name">{active.folder.name}</span> ({countOpenTodos(active.rawItems || active.items)})
          </button>
          <div className={`todo-subfolder-tab-group ${subFolderFilter === "__unread__" ? "active" : ""}`}><button type="button" className="todo-subfolder-tab" aria-pressed={subFolderFilter === "__unread__"} onClick={() => changeSubFolderFilter("__unread__")}>{tr("Non lus")} ({totalTodoUnread(active.rawItems || active.items)})</button><button type="button" className="todo-subfolder-read-btn" disabled={!totalTodoUnread(active.rawItems || active.items)} aria-label={tr("Tout marquer comme lu")} title={tr("Tout marquer comme lu")} onClick={() => markSeen((active.rawItems || active.items).filter((todo) => countedTodoUnread(todo) > 0).map((todo) => todo.id))}><AppIcon name="task" size={15}/></button></div>
          <button type="button" className={`todo-subfolder-tab ${subFolderFilter === active.folder.id ? "active" : ""}`} data-drop-folder={active.folder.id} onDragOver={handleBoardDragOver} onDrop={(event) => handleFolderDrop(event, active.folder.id)} onClick={() => changeSubFolderFilter(active.folder.id)}>{tr("Sans sous-dossier")}</button>
          {active.subFolders.map((sub) => {
            const count = countOpenTodos((active.rawItems || active.items).filter((t) => t.folderId === sub.id));
            return (
              <div key={sub.id} className={`todo-subfolder-tab-group ${subFolderFilter === sub.id ? "active" : ""}`}>
                <button
                  type="button"
                  className="todo-subfolder-tab"
                  data-drop-folder={sub.id}
                  onDragOver={handleBoardDragOver}
                  onDrop={(event) => handleFolderDrop(event, sub.id)}
                  aria-pressed={subFolderFilter === sub.id}
                  onClick={() => changeSubFolderFilter(sub.id)}
                >
                  {/^\p{Extended_Pictographic}/u.test(sub.name) ? "" : " "}{sub.name} ({count})
                </button>
                {!readOnlyFolder && <>
                <button
                  type="button"
                  className="todo-subfolder-edit-btn"
                  onClick={(e) => { e.stopPropagation(); renameFolder(sub); }}
                  title={`${tr("Renommer")} ${sub.name}`}
                  aria-label={`${tr("Renommer")} ${sub.name}`}
                >✎</button>
                <button
                  type="button"
                  className="todo-subfolder-del-btn"
                  onClick={(e) => { e.stopPropagation(); setFolderToDelete({ ...sub, count }); }}
                  title={`${tr("Supprimer")} ${sub.name}`}
                  aria-label={`${tr("Supprimer")} ${sub.name}`}
                >×</button>
                </>}
              </div>
            );
          })}
          {!readOnlyFolder && <button
            type="button"
            className="todo-subfolder-add-btn"
            onClick={() => createSubFolder(active.folder)}
            disabled={busy === "folder"}
            title={`Créer un sous-dossier dans ${active.folder.name}`}
          >
            {tr("＋ Sous-dossier")}
          </button>}
        </div>
      )}

      {!readOnlyFolder && <form className={`panel todo-add${text.trim() ? " has-text" : ""}`} onSubmit={add}>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={tr("Ajouter dans {0}…", subFolderFilter && subFolderFilter !== "all" ? (active.subFolders?.find((s) => s.id === subFolderFilter)?.name || folder.name) : folder.name)}
          maxLength="300"
        />
        {hasAssigneeChoices() && <span className="todo-add-assignee-wrap">
          <span className={`todo-add-avatar ${assigneeClass(assignee)}`} aria-hidden="true">{assignee === "all" ? <AppIcon name="people" size={16}/> : <AvatarFace url={profileAvatarUrl({ id: assignee })} name={assigneeName(assignee)} size={64} fallback={assigneeInitials(assignee)} />}</span>
          <select
            className={`todo-assignee-select todo-add-assignee assignee-${assignee}`}
            value={assignee}
            onChange={(e) => handleAssigneeChange(e.target.value)}
            title={tr("Attribuer à un profil ou à tout le monde (enregistré par défaut)")}
            aria-label={tr("Attribution de la tâche")}
          >
            <AssigneeOptions />
          </select>
        </span>}
        <button className="primary" disabled={busy === "new" || !text.trim()} aria-label={tr("Ajouter")}><span className="todo-add-icon" aria-hidden="true"><AppIcon name="plus" size={18}/></span><span className="todo-add-label">{busy === "new" ? "…" : tr("Ajouter")}</span></button>
      </form>}

      {error && <p className="finance-error todo-error">{error}</p>}

      {viewMode === "raw" ? (
        renderRawView()
      ) : viewMode === "board" ? (
        <div className="todo-board-wrap">
          <div className="todo-board-toolbar">
            <small>
              {columns.length} {trPlural(columns.length, "zone", "zones")} · {trCount(countOpenTodos(items), "{0} tâche en cours", "{0} tâches en cours")}
              {boardUnread > 0 && <b className="todo-unread-inline"> · {trCount(boardUnread, "{0} non lu", "{0} non lus")}</b>}
            </small>
            {boardUnread > 0 && <button type="button" className="todo-mark-seen-btn" onClick={() => markSeen(items.filter((todo) => todo.unread).map((todo) => todo.id))} title={tr("Marquer toutes les nouveautés comme lues")}>{tr("Tout lu")}</button>}
            <button type="button" className="todo-add-column-btn" onClick={addColumn} disabled={busy === "column"} title={tr("Ajouter une zone")} aria-label={tr("Ajouter une zone")}>{tr("＋ Zone")}</button>
          </div>
          <nav className="todo-mobile-zones" aria-label={tr("Zones des tâches")}>{columns.map((column) => <button type="button" key={column.id} data-drop-status={column.id} onDragOver={handleBoardDragOver} onDrop={(event) => handleBoardDrop(event, column.id)} aria-pressed={selectedMobileColumn === column.id} onClick={() => { setMobileColumn(column.id); if (collapsedColumns[column.id]) toggleColumn(column); }}><span>{tr(column.name)}</span><b>{inColumn(items, column.id).length}</b></button>)}</nav>
          <div className="todo-board">
            {columns.map((column, index) => {
              const columnItems = inColumn(items, column.id);
              const renaming = renamingColumn === column.id;
              const collapsed = !!collapsedColumns[column.id] && !(mobileBoard && selectedMobileColumn === column.id);
              const isColDisabled = column.enabled === false;
              if (collapsed) {
                return (
                  <button
                    key={column.id}
                    data-mobile-selected={selectedMobileColumn === column.id}
                    data-drop-status={column.id}
                    className={`todo-board-column collapsed column-${column.kind} ${isColDisabled ? "disabled-zone" : ""}`}
                    onClick={() => toggleColumn(column)}
                    onDragOver={handleBoardDragOver}
                    onDrop={(e) => handleBoardDrop(e, column.id)}
                    title={tr("Déplier {0}{1}", column.name, isColDisabled ? tr(" (Désactivée)") : "")}
                  >
                    <span className="todo-column-count">{columnItems.length}</span>
                    <span className="todo-collapsed-title">{tr(column.name)}</span>
                    {isColDisabled && <span className="todo-column-disabled-badge">{tr("OFF")}</span>}
                    <span className="todo-collapsed-chevron">›</span>
                  </button>
                );
              }
              return (
                <div
                  className={`todo-board-column column-${column.kind} ${column.kind === "done" ? "muted" : ""} ${isColDisabled ? "disabled-zone" : ""}`}
                  data-mobile-selected={selectedMobileColumn === column.id}
                  data-drop-status={column.id}
                  key={column.id}
                  onDragOver={handleBoardDragOver}
                  onDrop={(e) => handleBoardDrop(e, column.id)}
                >
                  <header className="todo-column-header">
                    <div className="todo-column-title">
                      <button className="todo-column-fold" onClick={() => toggleColumn(column)} title={`Replier ${tr(column.name)}`} aria-label={`Replier ${tr(column.name)}`}>⌄</button>
                      {renaming ? (
                        <input
                          autoFocus
                          className="todo-column-rename"
                          defaultValue={tr(column.name)}
                          onBlur={(e) => renameColumn(column, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.target.blur();
                            if (e.key === "Escape") setRenamingColumn(null);
                          }}
                          aria-label={tr("Renommer la zone")}
                        />
                      ) : (
                        <h3 onDoubleClick={() => setRenamingColumn(column.id)} title="Double-clic pour renommer">{tr(column.name)}</h3>
                      )}
                      {isColDisabled && <span className="todo-column-disabled-badge">{tr("Désactivée")}</span>}
                      <span className="todo-column-count">{columnItems.length}</span>
                    </div>
                    <div className="todo-column-tools">
                      {column.kind !== "done" && !readOnlyFolder && (
                        <button type="button" className="todo-column-add-btn" onClick={() => setAddingInColumn((c) => (c === column.id ? null : column.id))} title={tr("Ajouter une tâche dans {0}", column.name)} aria-label={tr("Ajouter dans {0}", column.name)}>+</button>
                      )}
                      <details className="todo-column-menu">
                        <summary title={tr("Options de la zone")} aria-label={tr("Options de la zone")}>⋯</summary>
                        <div className="todo-column-menu-panel">
                          <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setRenamingColumn(column.id); }}>{tr("Renommer")}</button>
                          {column.id !== "todo" && column.id !== "done" && (
                            <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); toggleColumnEnabled(column); }}>
                              {isColDisabled ? tr("Activer la zone") : tr("Désactiver la zone")}
                            </button>
                          )}
                          <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); shiftColumn(column, -1); }} disabled={index === 0}>{tr("Déplacer à gauche")}</button>
                          <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); shiftColumn(column, 1); }} disabled={index === columns.length - 1}>{tr("Déplacer à droite")}</button>
                          {column.kind === "custom" && <button className="danger" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); removeColumn(column); }}>{tr("Supprimer la zone")}</button>}
                        </div>
                      </details>
                    </div>
                  </header>
                  {addingInColumn === column.id && (
                    <form className="todo-board-quick-add" onSubmit={(e) => addWithStatus(e, column.id)}>
                      <input
                        autoFocus
                        value={columnText}
                        onChange={(e) => setColumnText(e.target.value)}
                        placeholder={tr("Nouvelle tâche · {0}…", column.name)}
                        onKeyDown={(e) => { if (e.key === "Escape") setAddingInColumn(null); }}
                      />
                      <div className="quick-add-actions">
                        <button type="submit" className="primary" disabled={!columnText.trim()}>{tr("Ajouter")}</button>
                        <button type="button" className="ghost" onClick={() => setAddingInColumn(null)}>{tr("Annuler")}</button>
                      </div>
                    </form>
                  )}
                  <div className="todo-column-cards">
                    {visibleSlice(`${folder.id}:${column.id}`, columnItems).map((todo) => renderBoardCard(todo, column.id))}
                    {showMoreButton(`${folder.id}:${column.id}`, columnItems)}
                    {!columnItems.length && addingInColumn !== column.id && <p className="todo-column-empty">{tr("Aucune tâche")}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="todo-filter-tabs" role="group" aria-label={tr("Zones des tâches")}>
            <button type="button" className={filterTab === "all" ? "active" : ""} aria-pressed={filterTab === "all"} onClick={() => setFilterTab("all")}>{tr("Toutes (")}{countOpenTodos(items)})</button>
            {columns.map((col) => {
              const count = inColumn(items, col.id).length;
              return (
                <button
                  type="button"
                  key={col.id}
                  className={filterTab === col.id ? "active" : ""}
                  aria-pressed={filterTab === col.id}
                  onClick={() => setFilterTab(col.id)}
                >
                  {col.kind === "custom" ? ` ${tr(col.name)}` : col.name} ({count})
                </button>
              );
            })}
          </div>
          <section className="panel todo-list">
            {visibleSlice(`${folder.id}:open`, openList).map((todo) => folderRow(todo, openList))}
            {showMoreButton(`${folder.id}:open`, openList)}
            {!openList.length && !doneList.length && <p className="finance-empty">{tr("Aucune tâche dans cette vue.")}</p>}
            {doneList.length > 0 && (
              <>
                <button className="todo-done-toggle" onClick={() => setShowDone((current) => ({ ...current, [folder.id]: !current[folder.id] }))}>
                  {showDone[folder.id] ? "▾" : "▸"} {trCount(doneList.length, "{0} terminée", "{0} terminées")}
                </button>
                {showDone[folder.id] && visibleSlice(`${folder.id}:done`, doneList).map((todo) => folderRow(todo, doneList))}
                {showDone[folder.id] && showMoreButton(`${folder.id}:done`, doneList)}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
