// SPDX-License-Identifier: AGPL-3.0-only
import "./calendar/calendar.css";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../../app-icon.jsx";
import { profileCacheKey } from "../../app/profile.js";
import { tr } from "../../i18n.js";
import { Button } from "../../ui/button.jsx";
import { IconButton } from "../../ui/icon-button.jsx";
import { Segmented } from "../../ui/segmented.jsx";
import { CalendarMonth } from "./calendar/calendar-month.jsx";
import { addDays, daysFrom, isoToDate, monthLabel, rangeLabel, startOfWeek } from "./calendar/calendar-time.js";
import { CalendarWeek } from "./calendar/calendar-week.jsx";
import { useCalendarTasks } from "./calendar/use-calendar-tasks.js";
import { useNow } from "./calendar/use-now.js";
import { ROOT_FOLDER, getCalendarProjectColor, isTodoDone, localIsoDate, resolveCalendarTodoProject } from "./todo-helpers.js";

const NO_PROJECT = "none";
const NO_PROJECT_COLOR = "var(--ny-text-muted)";
// Under this width seven columns are too narrow to read a task: three days at a time.
const FULL_WEEK_MIN_WIDTH_PX = 720;
const FULL_WEEK_DAYS = 7;
const NARROW_DAYS = 3;
const UNDO_DELAY_MS = 5_000;

const readSetting = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const storeSetting = (key, value) => { try { localStorage.setItem(key, value); } catch { /* optional storage */ } };

// defaultMode: forced first view of an embedded calendar. createDefaults: folder and project of tasks created here.
export function TodoCalendar({ todos = [], folders = [], projects = [], defaultMode = null, createDefaults = null, onApply, onTodoClick }) {
  const panelRef = useRef(null);
  const now = useNow();
  const [mode, setMode] = useState(() => defaultMode || readSetting(profileCacheKey("calendar-mode")) || "week");
  const [dayCount, setDayCount] = useState(FULL_WEEK_DAYS);
  const [anchor, setAnchor] = useState(() => localIsoDate());
  const [selectedDay, setSelectedDay] = useState(() => localIsoDate());
  const [projectFilter, setProjectFilter] = useState("all");
  const [widgetMode, setWidgetMode] = useState(false);
  const [deleted, setDeleted] = useState(null);
  const { tasks, error, clearError, preview, update, create, hide, restore, remove } = useCalendarTasks({ todos, onApply });

  useEffect(() => {
    const measure = () => setDayCount(panelRef.current.clientWidth >= FULL_WEEK_MIN_WIDTH_PX ? FULL_WEEK_DAYS : NARROW_DAYS);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panelRef.current);
    return () => observer.disconnect();
  }, []);

  const firstDay = dayCount === FULL_WEEK_DAYS ? startOfWeek(anchor) : anchor;
  const days = useMemo(() => daysFrom(firstDay, dayCount), [firstDay, dayCount]);
  const isWeek = mode === "week";

  const step = (direction) => {
    if (isWeek) { setAnchor(addDays(firstDay, direction * dayCount)); return; }
    const date = isoToDate(anchor);
    setAnchor(localIsoDate(new Date(date.getFullYear(), date.getMonth() + direction, 1)));
  };
  // A task moved past the edge stays in view: by a full week, or day by day on a narrow calendar.
  const showDay = (day) => setAnchor(dayCount === FULL_WEEK_DAYS || day < firstDay ? day : addDays(day, 1 - dayCount));
  const showToday = () => { setAnchor(localIsoDate()); setSelectedDay(localIsoDate()); };
  const changeMode = (next) => { setMode(next); if (!defaultMode) storeSetting(profileCacheKey("calendar-mode"), next); };

  const projectOf = useCallback((todo) => resolveCalendarTodoProject(todo, folders, projects), [folders, projects]);
  const taskInfo = useCallback((todo) => {
    const project = projectOf(todo);
    return {
      projectName: project?.name || tr("common.noProject"),
      color: project ? getCalendarProjectColor(project, projects) : NO_PROJECT_COLOR,
      isReadOnly: folders.find((folder) => folder.id === (todo.folderId || ROOT_FOLDER))?.access === "read",
    };
  }, [projectOf, projects, folders]);

  const legend = useMemo(() => {
    const entries = new Map();
    for (const todo of tasks) {
      const project = projectOf(todo);
      const id = project?.id || NO_PROJECT;
      if ((isTodoDone(todo) && !todo.dueDate) || entries.has(id)) continue;
      entries.set(id, { id, name: project?.name || tr("common.noProject"), color: project ? getCalendarProjectColor(project, projects) : NO_PROJECT_COLOR });
    }
    return [...entries.values()].sort((a, b) => Number(a.id === NO_PROJECT) - Number(b.id === NO_PROJECT) || a.name.localeCompare(b.name));
  }, [tasks, projectOf, projects]);

  const shownTasks = useMemo(
    () => (projectFilter === "all" ? tasks : tasks.filter((todo) => (projectOf(todo)?.id || NO_PROJECT) === projectFilter)),
    [tasks, projectFilter, projectOf],
  );

  const filteredProjectId = projectFilter !== "all" && projectFilter !== NO_PROJECT ? projectFilter : null;
  const newTaskDefaults = useMemo(() => {
    const folder = createDefaults?.folderId && folders.find((item) => item.id === createDefaults.folderId);
    // A project picked in the legend wins over a folder of another project.
    if (filteredProjectId && folder?.projectId !== filteredProjectId && createDefaults?.projectId !== filteredProjectId) return { priority: "medium", projectId: filteredProjectId };
    return { priority: "medium", ...(createDefaults?.folderId ? { folderId: createDefaults.folderId } : {}), ...(createDefaults?.projectId ? { projectId: createDefaults.projectId } : {}) };
  }, [createDefaults, filteredProjectId, folders]);

  // Deleted at once on screen, on the server once "Undo" is gone.
  const latestRemove = useRef(remove);
  latestRemove.current = remove;
  const pendingDelete = useRef(null);
  const flushDelete = useCallback(() => {
    const entry = pendingDelete.current;
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingDelete.current = null;
    void latestRemove.current(entry.todo.id);
  }, []);
  useEffect(() => flushDelete, [flushDelete]);
  const deleteTask = (todo) => {
    flushDelete();
    hide(todo.id);
    pendingDelete.current = { todo, timer: setTimeout(() => { flushDelete(); setDeleted(null); }, UNDO_DELAY_MS) };
    setDeleted(todo);
  };
  const undoDelete = () => {
    clearTimeout(pendingDelete.current?.timer);
    pendingDelete.current = null;
    restore(deleted.id);
    setDeleted(null);
  };

  return (
    <section ref={panelRef} className="todo-calendar-panel nycal" aria-label={tr("todos.calendarTitle")}>
      <header className="todo-calendar-header nycal-header">
        <div className="nycal-title">
          <h2>{isWeek ? monthLabel(days[0], days.at(-1)) : monthLabel(anchor)}</h2>
          {isWeek && <p>{rangeLabel(days[0], days.at(-1))}</p>}
        </div>
        {legend.length > 0 && (
          <div className="nycal-legend" role="group" aria-label={tr("todos.calendarFilter")}>
            {legend.map((entry) => (
              <button key={entry.id} type="button" aria-pressed={projectFilter === "all" || projectFilter === entry.id} className={projectFilter === "all" ? "" : projectFilter === entry.id ? "nycal-only" : "nycal-muted"} onClick={() => setProjectFilter(projectFilter === entry.id ? "all" : entry.id)}>
                <i className="nywk-dot" style={{ "--nywk-color": entry.color }} aria-hidden="true" /><span>{entry.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="nycal-controls">
          {!isWeek && <IconButton variant="secondary" label={widgetMode ? tr("common.gridView") : tr("todos.widgetsView")} aria-pressed={widgetMode} onClick={() => setWidgetMode(!widgetMode)}><AppIcon name="grid" size={16} /></IconButton>}
          <Segmented label={tr("todos.calendarView")} value={mode} onChange={changeMode} options={[{ value: "week", label: dayCount === FULL_WEEK_DAYS ? tr("todos.calendarWeek") : tr("todos.calendarDays", dayCount) }, { value: "month", label: tr("todos.calendarMonth") }]} />
          <Button className="cal-today-btn" onClick={showToday}>{tr("common.today")}</Button>
          <IconButton variant="secondary" label={isWeek ? tr("todos.calendarPreviousDays") : tr("todos.previousMonth")} onClick={() => step(-1)}><AppIcon name="chevron-left" size={16} /></IconButton>
          <IconButton variant="secondary" label={isWeek ? tr("todos.calendarNextDays") : tr("todos.nextMonth")} onClick={() => step(1)}><AppIcon name="chevron" size={16} /></IconButton>
        </div>
      </header>
      {isWeek && (
        <CalendarWeek
          days={days}
          now={now}
          tasks={shownTasks}
          taskInfo={taskInfo}
          createDefaults={newTaskDefaults}
          draftColor={taskInfo(newTaskDefaults).color}
          onPreview={preview}
          onUpdate={update}
          onCreate={create}
          onDelete={deleteTask}
          onShowDay={showDay}
          onOpenTask={onTodoClick}
        />
      )}
      {!isWeek && (
        <CalendarMonth
          todos={shownTasks}
          folders={folders}
          projects={projects}
          monthIso={anchor}
          selectedDay={selectedDay}
          onSelectDay={setSelectedDay}
          projectFilter={projectFilter}
          widgetMode={widgetMode}
          createDefaults={newTaskDefaults}
          onTodoClick={onTodoClick}
          onUpdate={update}
          onCreate={create}
        />
      )}
      {error && <p className="nycal-status nycal-error" role="alert"><span>{error}</span><Button size="sm" variant="ghost" onClick={clearError}>{tr("common.close")}</Button></p>}
      {deleted && createPortal(
        <div key={deleted.id} className="ny-undo-toast nycal-toast" role="status">
          <span>{tr("todos.calendarDeleted", deleted.text)}</span>
          <button type="button" onClick={undoDelete}>{tr("todos.calendarUndo")}</button>
          <i className="ny-undo-progress" aria-hidden="true" />
        </div>,
        document.body,
      )}
    </section>
  );
}
