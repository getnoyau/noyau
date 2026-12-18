// SPDX-License-Identifier: AGPL-3.0-only
import React, { useMemo, useState } from "react";
import { tr, LOCALE, trCount } from "../../i18n.js";
import { primaryAssigneeId, AssigneeOptions } from "../../assignees.jsx";
import { noyauAlert } from "../../dialog-host.jsx";
import { AppIcon } from "../../app-icon.jsx";
import { api } from "../../app/api.js";
import { countOpenTodos, getCalendarProjectColor, isTodoDone, localIsoDate, resolveCalendarTodoProject } from "./todo-helpers.js";

function groupTodosByProject(list, folders, projects) {
  const groups = new Map();
  for (const todo of list) {
    const project = resolveCalendarTodoProject(todo, folders, projects);
    const key = project ? project.id : "__none__";
    const name = project ? project.name : tr("common.noProject");
    const color = project ? getCalendarProjectColor(project, projects) : "#64748b";
    if (!groups.has(key)) {
      groups.set(key, { id: key, name, color, isProject: Boolean(project), items: [] });
    }
    groups.get(key).items.push(todo);
  }
  return Array.from(groups.values()).sort((a, b) => {
    if (a.id === "__none__") return 1;
    if (b.id === "__none__") return -1;
    return a.name.localeCompare(b.name);
  });
}

export function TodoCalendar({ todos = [], folders = [], projects = [], onSelectDate, onTodoClick }) {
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
    try { return localStorage.getItem("noyau-todo-last-assignee") || primaryAssigneeId(); } catch { return primaryAssigneeId(); }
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
    if (projectFilter === "none") return todos.filter((todo) => !resolveCalendarTodoProject(todo, folders, projects));
    return todos.filter((todo) => resolveCalendarTodoProject(todo, folders, projects)?.id === projectFilter);
  }, [todos, projectFilter, folders, projects]);

  const todosByDay = useMemo(() => {
    const map = new Map();
    for (const todo of filteredTodos) {
      if (todo.dueDate) {
        const list = map.get(todo.dueDate) || [];
        list.push({ ...todo, _calKind: "due" });
        map.set(todo.dueDate, list);
      } else if (todo.completedAt && isTodoDone(todo)) {
        const compDate = todo.completedAt.slice(0, 10);
        const list = map.get(compDate) || [];
        list.push({ ...todo, _calKind: "completed" });
        map.set(compDate, list);
      }
    }
    return map;
  }, [filteredTodos]);

  const unscheduledTodos = useMemo(
    () => filteredTodos.filter((todo) => !todo.dueDate && !isTodoDone(todo)),
    [filteredTodos],
  );

  async function patchCalendarTodo(todoId, changes, trackScheduling = false) {
    if (trackScheduling) setSchedulingId(todoId);
    try {
      await api(`/api/todos/${encodeURIComponent(todoId)}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      if (trackScheduling) setSchedulingId(null);
    }
  }

  const scheduleTodo = (todoId, dateStr) => patchCalendarTodo(todoId, { dueDate: dateStr }, true);
  const unscheduleTodo = (todoId) => patchCalendarTodo(todoId, { dueDate: null }, true);
  const toggleTodoStatus = (todo) => patchCalendarTodo(todo.id, { status: isTodoDone(todo) ? "todo" : "done" });
  const toggleTodoShared = (todo) => patchCalendarTodo(todo.id, { shared: !todo.shared });

  const selectedTodos = todosByDay.get(selectedDay) || [];
  const groupedSelectedTodos = useMemo(() => groupTodosByProject(selectedTodos, folders, projects), [selectedTodos, folders, projects]);
  const groupedUnscheduledTodos = useMemo(() => groupTodosByProject(unscheduledTodos, folders, projects), [unscheduledTodos, folders, projects]);

  async function handleQuickAddTodo(event) {
    event.preventDefault();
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
      return new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(y, m - 1, d));
    } catch {
      return selectedDay;
    }
  }, [selectedDay]);

  const days = [];
  for (let i = 0; i < startingDayOfWeek; i += 1) days.push({ dayNumber: null, key: `empty-${i}` });
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    days.push({
      dayNumber: d,
      dateStr,
      isToday: dateStr === todayIso,
      isSelected: dateStr === selectedDay,
      todos: todosByDay.get(dateStr) || [],
      key: dateStr,
    });
  }

  const projectCounts = useMemo(() => {
    const counts = {};
    for (const todo of todos) {
      if (isTodoDone(todo)) continue;
      const project = resolveCalendarTodoProject(todo, folders, projects);
      const key = project ? project.id : "__none__";
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }, [todos, folders, projects]);

  return (
    <div className={`todo-calendar-panel ${collapsed ? "collapsed" : ""}`}>
      <div className="todo-calendar-header">
        <div className="todo-calendar-title-group">
          <button type="button" className="cal-collapse-btn" onClick={toggleCollapsed} title={collapsed ? tr("todos.expandCalendar") : tr("todos.collapseCalendar")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={collapsed ? "chevron-collapsed" : ""}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          <div className="cal-header-title-box">
            <h2 className="todo-calendar-month-name">{monthName.charAt(0).toUpperCase() + monthName.slice(1)}</h2>
            {!collapsed && (
              <div className="cal-nav-buttons">
                <button type="button" className="cal-nav-btn" onClick={prevMonth} title={tr("todos.previousMonth")} aria-label={tr("todos.previousMonth")}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
                </button>
                <button type="button" className="cal-today-btn" onClick={goToday}>
                  {tr("common.today")}
                </button>
                <button type="button" className="cal-nav-btn" onClick={nextMonth} title={tr("todos.nextMonth")} aria-label={tr("todos.nextMonth")}>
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
            title={tr("todos.switchBetweenCalendarWidgetsView")}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /></svg>
            <span>{widgetMode ? tr("common.gridView") : tr("todos.widgetsView")}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="cal-filter-toolbar">
          <div className="cal-filter-label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
            <span>{tr("todos.filterProject")}</span>
          </div>
          <div className="cal-project-filter-chips">
            <button
              type="button"
              className={`cal-filter-chip ${projectFilter === "all" ? "active" : ""}`}
              onClick={() => setProjectFilter("all")}
            >
              {tr("common.allProjects")}
              <span className="cal-chip-count">{countOpenTodos(todos)}</span>
            </button>
            {projects.map((project) => {
              const count = projectCounts[project.id] || 0;
              const color = getCalendarProjectColor(project, projects);
              return (
                <button
                  key={project.id}
                  type="button"
                  className={`cal-filter-chip ${projectFilter === project.id ? "active" : ""}`}
                  onClick={() => setProjectFilter(project.id)}
                >
                  <span className="cal-chip-dot" style={{ backgroundColor: color }} />
                  <span>{project.name}</span>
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
                {tr("common.noProject")}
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
                <span>{tr("todos.mon")}</span><span>{tr("todos.tue")}</span><span>{tr("todos.wed")}</span><span>{tr("todos.thu")}</span><span>{tr("todos.fri")}</span><span>{tr("todos.sat")}</span><span>{tr("todos.sun")}</span>
              </div>
              <div className="todo-calendar-grid">
                {days.map((item) => {
                  if (!item.dayNumber) return <div key={item.key} className="todo-calendar-cell empty" />;
                  const hasItems = item.todos.length > 0;
                  const openTodos = item.todos.filter((todo) => !isTodoDone(todo) && todo._calKind === "due");
                  const doneTodos = item.todos.filter((todo) => isTodoDone(todo) || todo._calKind === "completed");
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
                        {item.isToday && <span className="cal-cell-today-pill">{tr("todos.todayAbbreviation")}</span>}
                      </div>
                      <div className="calendar-markers">
                        {openTodos.slice(0, 3).map((todo, idx) => {
                          const project = resolveCalendarTodoProject(todo, folders, projects);
                          const color = project ? getCalendarProjectColor(project, projects) : "#f59e0b";
                          return (
                            <span
                              key={todo.id || idx}
                              className="cal-dot todo-open"
                              style={{ backgroundColor: color }}
                              title={`[${project?.name || tr("common.task")}] ${todo.text}`}
                            />
                          );
                        })}
                        {openTodos.length > 3 && <span className="cal-dot-more">+{openTodos.length - 3}</span>}
                        {doneTodos.length > 0 && openTodos.length <= 2 && (
                          <span className="cal-dot todo-done" title={trCount(doneTodos.length, "todos.done3", "todos.donePlural2")} />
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
                <span className="widget-eyebrow">{tr("todos.today")}</span>
                <strong className="widget-date-num">{new Date().getDate()}</strong>
                <span className="widget-month-sub">{new Intl.DateTimeFormat(LOCALE, { weekday: "long", month: "short" }).format(new Date())}</span>
                <small className="widget-count">
                  {trCount(countOpenTodos(todosByDay.get(todayIso) || []), "todos.taskScheduled", "todos.tasksScheduled")}
                </small>
              </div>
              <div className="widget-upcoming-list">
                <span className="widget-eyebrow">{tr("todos.upcomingDueDates")}</span>
                {Array.from(todosByDay.entries())
                  .filter(([date]) => date >= todayIso)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .slice(0, 6)
                  .map(([date, list]) => (
                    <div key={date} className="widget-upcoming-row" onClick={() => setSelectedDay(date)}>
                      <span className="widget-upcoming-date">{date.split("-").reverse().slice(0, 2).join("/")}</span>
                      <div className="widget-upcoming-todos">
                        {list.map((todo) => {
                          const project = resolveCalendarTodoProject(todo, folders, projects);
                          const color = project ? getCalendarProjectColor(project, projects) : "#64748b";
                          return (
                            <span
                              key={todo.id}
                              className={`widget-todo-tag ${todo.status === "done" ? "done" : ""}`}
                              style={{ borderLeftColor: color }}
                            >
                              {project && <strong style={{ color }}>{project.name}: </strong>}
                              {todo.text}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                {Array.from(todosByDay.entries()).filter(([date]) => date >= todayIso).length === 0 && (
                  <p className="muted small">{tr("todos.noUpcomingDueDates")}</p>
                )}
              </div>
            </div>
          )}

          <div className="todo-calendar-day-detail">
            <div className="day-detail-header">
              <div className="day-detail-title-wrap">
                <span className="cal-day-detail-icon"><AppIcon name="calendar" size={16} /></span>
                <div>
                  <h3 className="day-detail-date-title">
                    {formattedSelectedDay.charAt(0).toUpperCase() + formattedSelectedDay.slice(1)}
                  </h3>
                  <small className="muted">
                    {trCount(countOpenTodos(selectedTodos), "todos.task", "todos.tasks")}
                    {projectFilter !== "all" && projectFilter !== "none" ? ` ${tr("todos.filterNamed", projects.find((item) => item.id === projectFilter)?.name || "")}` : ""}
                  </small>
                </div>
              </div>
              {selectedDay === todayIso && <span className="day-detail-today-badge">{tr("common.today")}</span>}
            </div>

            <form onSubmit={handleQuickAddTodo} className="day-quick-add-form">
              <input
                type="text"
                placeholder={tr("todos.addTaskDay")}
                value={newTodoText}
                onChange={(event) => setNewTodoText(event.target.value)}
              />
              {projects.length > 0 && (
                <select
                  value={newTodoProjectId}
                  onChange={(event) => setNewTodoProjectId(event.target.value)}
                  className="day-quick-project-select"
                  title={tr("todos.assignDirectlyProject")}
                >
                  <option value="">{tr("todos.project")}</option>
                  {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              )}
              <select
                value={newTodoAssignee}
                onChange={(event) => {
                  setNewTodoAssignee(event.target.value);
                  try { localStorage.setItem("noyau-todo-last-assignee", event.target.value); } catch {}
                }}
                className={`todo-assignee-select cal-quick-assignee-select assignee-${newTodoAssignee}`}
                title={tr("todos.assignTaskProfileEveryone")}
                aria-label={tr("common.taskAssignment")}
              >
                <AssigneeOptions />
              </select>
              <button type="submit" className="primary mini quick-add-btn" disabled={addingTodo || !newTodoText.trim()}>
                {addingTodo ? "…" : tr("common.add")}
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
                      const isDone = isTodoDone(todo);
                      return (
                        <div key={todo.id} className={`calendar-todo-card ${isDone ? "done" : ""}`}>
                          <button
                            type="button"
                            className={`cal-todo-checkbox ${isDone ? "checked" : ""}`}
                            onClick={(event) => { event.stopPropagation(); toggleTodoStatus(todo); }}
                            title={isDone ? tr("todos.markDo") : tr("todos.markDone")}
                          >
                            {isDone ? "✓" : ""}
                          </button>
                          <span className="todo-text" onClick={() => onTodoClick?.(todo)}>{todo.text}</span>
                          {todo.shared && (
                            <span className="todo-shared-chip" title={todo.ownerName ? tr("common.shared2", todo.ownerName) : tr("todos.sharedTask")}>
                              {todo.ownerName || tr("common.sharedFeminine")}
                            </span>
                          )}
                          <button
                            type="button"
                            className={`cal-share-btn ${todo.shared ? "is-shared" : ""}`}
                            onClick={(event) => { event.stopPropagation(); toggleTodoShared(todo); }}
                            title={todo.shared ? tr("todos.sharedTaskClickMakePrivate") : tr("todos.privateTaskClickShare")}
                          >
                            <AppIcon name="share" size={16} />
                          </button>
                          {todo._calKind === "completed" && <span className="todo-completed-tag">{tr("todos.completed")}</span>}
                          {todo._calKind === "due" && (
                            <button
                              type="button"
                              className="icon-button mini remove-due-btn"
                              onClick={() => unscheduleTodo(todo.id)}
                              title={tr("todos.removeDueDate")}
                            >✕</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              {selectedTodos.length === 0 && <p className="calendar-day-empty">{tr("todos.nothingScheduledDate")}</p>}
            </div>

            {unscheduledTodos.length > 0 && (
              <div className="calendar-unscheduled-box">
                <div className="unscheduled-head">
                  <div className="unscheduled-head-title">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg>
                    <strong>{tr("todos.tasksSchedule")}{unscheduledTodos.length})</strong>
                  </div>
                  <small className="muted">{tr("todos.sortedProjectSchedule")}{" "}{selectedDay.split("-").reverse().join("/")}</small>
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
                              <span className="todo-shared-chip" title={todo.ownerName ? tr("common.shared2", todo.ownerName) : tr("todos.sharedTask")}><AppIcon name="tag" size={16} /></span>
                            )}
                            <button
                              type="button"
                              className="ghost mini schedule-here-btn"
                              disabled={schedulingId === todo.id}
                              onClick={() => scheduleTodo(todo.id, selectedDay)}
                            >
                              {schedulingId === todo.id ? "…" : tr("todos.schedule")}
                            </button>
                          </div>
                        ))}
                        {group.items.length > 4 && (
                          <small className="muted more-unscheduled">
                            {trCount(group.items.length - 4, "todos.more", "todos.morePlural", group.name)}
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
