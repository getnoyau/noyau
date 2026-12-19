// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { primaryAssigneeId } from "../../../assignees.jsx";
import { tr } from "../../../i18n.js";
import { CalendarEvent, EventBody } from "./calendar-event.jsx";
import { DAY_MINUTES, blockStart, clockLabel, layoutOverlaps, longDayLabel, moveByKey, parseTime, snapMinutes, timeLabel, toTime, weekdayLabel, whenLabel } from "./calendar-time.js";
import { EventDraft } from "./event-draft.jsx";
import { EventPopover } from "./event-popover.jsx";
import { useCalendarDrag } from "./use-calendar-drag.js";

const HOUR_HEIGHT_PX = 48;
const BLOCK_GAP_PX = 2;
const HOURS = Array.from({ length: DAY_MINUTES / 60 }, (_, hour) => hour);
// Leaves the label of the first hour whole under the sticky header.
const FIRST_HOUR_MARGIN_PX = 12;
const DEFAULT_FIRST_HOUR = 8;
// Later in the day the grid opens a little before now.
const HOURS_BEFORE_NOW = 2;
const LAST_DEFAULT_HOUR = 15;
const DRAFT_SNAP_MINUTES = 30;
const ALL_DAY_SHOWN = 3;
// The label of an hour hides when the time chip would cover it.
const NOW_CHIP_MINUTES = 15;
// Keyboard moves and typed dates are saved once the keys rest.
const SAVE_DELAY_MS = 450;
const DROP_MS = 200;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const readAssignee = () => { try { return localStorage.getItem("noyau-todo-last-assignee") || primaryAssigneeId(); } catch { return primaryAssigneeId(); } };
const toPx = (minutes) => (minutes / 60) * HOUR_HEIGHT_PX;
const px = (minutes) => `${toPx(minutes)}px`;

export function CalendarWeek({ days, now, tasks, taskInfo, createDefaults, draftColor, onPreview, onUpdate, onCreate, onDelete, onShowDay, onOpenTask }) {
  const scrollerRef = useRef(null);
  const headRef = useRef(null);
  const gridRef = useRef(null);
  const allDayRef = useRef(null);
  const [openId, setOpenId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [isAllDayExpanded, setAllDayExpanded] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const saves = useRef(new Map());
  // Where the moved task comes from: it slides to its new place, and takes the focus back after a keyboard move.
  const moved = useRef(null);
  const ignoreNextClick = useRef(false);
  const dayIndex = useMemo(() => new Map(days.map((day, index) => [day, index])), [days]);
  const columnWidth = 100 / days.length;

  const { timed, allDay } = useMemo(() => {
    const shown = tasks.filter((todo) => dayIndex.has(todo.dueDate));
    // In time order: on the grid, the later of two overlapping blocks lies on top.
    const timed = shown.filter((todo) => todo.dueTime).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dueTime.localeCompare(b.dueTime) || a.id.localeCompare(b.id));
    return { timed, allDay: days.map((day) => shown.filter((todo) => todo.dueDate === day && !todo.dueTime)) };
  }, [tasks, dayIndex, days]);

  const layout = useMemo(() => {
    const result = new Map();
    for (const day of days) {
      const events = timed.filter((todo) => todo.dueDate === day).map((todo) => ({ id: todo.id, minutes: parseTime(todo.dueTime) }));
      for (const [id, place] of layoutOverlaps(events)) result.set(id, place);
    }
    return result;
  }, [days, timed]);

  const blockStyle = ({ dueDate, dueTime }, { left, width } = { left: 0, width: 1 }) => ({
    top: `${toPx(blockStart(parseTime(dueTime))) + BLOCK_GAP_PX / 2}px`,
    left: `calc(${(dayIndex.get(dueDate) + left) * columnWidth}% + ${BLOCK_GAP_PX}px)`,
    width: `calc(${columnWidth * width}% - ${BLOCK_GAP_PX * 2}px)`,
    height: `${HOUR_HEIGHT_PX - BLOCK_GAP_PX}px`,
  });

  const elementOf = useCallback((id) => scrollerRef.current?.querySelector(`[data-calendar-task="${CSS.escape(id)}"]`) || null, []);

  useLayoutEffect(() => {
    const headHeight = headRef.current.offsetHeight;
    const hour = Math.floor(now.minutes / 60);
    scrollerRef.current.style.scrollPaddingTop = `${headHeight}px`;
    scrollerRef.current.scrollTop = (hour >= DEFAULT_FIRST_HOUR && hour <= LAST_DEFAULT_HOUR ? DEFAULT_FIRST_HOUR : Math.max(0, hour - HOURS_BEFORE_NOW)) * HOUR_HEIGHT_PX - FIRST_HOUR_MARGIN_PX;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first opening only
  }, []);

  useLayoutEffect(() => {
    const move = moved.current;
    const element = move && elementOf(move.id);
    if (!element) return;
    moved.current = null;
    if (move.hasFocus) {
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: "nearest" });
    }
    if (!move.from || prefersReducedMotion()) return;
    const to = element.getBoundingClientRect();
    element.animate(
      [{ transform: `translate(${move.from.left - to.left}px, ${move.from.top - to.top}px)`, zIndex: 3 }, { transform: "none", zIndex: 3 }],
      { duration: DROP_MS, easing: getComputedStyle(element).getPropertyValue("--ny-ease") || "ease-out" },
    );
  });

  // Saves at rest, and at once when the calendar closes.
  const latestUpdate = useRef(onUpdate);
  latestUpdate.current = onUpdate;
  const saveLater = (id, changes) => {
    const waiting = saves.current.get(id);
    clearTimeout(waiting?.timer);
    const merged = { ...waiting?.changes, ...changes };
    const timer = setTimeout(() => { saves.current.delete(id); void latestUpdate.current(id, merged); }, SAVE_DELAY_MS);
    saves.current.set(id, { timer, changes: merged });
  };
  useEffect(() => {
    const waiting = saves.current;
    return () => { for (const [id, { timer, changes }] of waiting) { clearTimeout(timer); void latestUpdate.current(id, changes); } waiting.clear(); };
  }, []);

  const move = (todo, changes, hasFocus) => {
    moved.current = { id: todo.id, hasFocus, from: elementOf(todo.id)?.getBoundingClientRect() };
    onPreview(todo.id, changes);
    saveLater(todo.id, changes);
    const next = { ...todo, ...changes };
    if (!dayIndex.has(next.dueDate)) onShowDay(next.dueDate);
    setAnnouncement(tr("todos.calendarMoved", todo.text, whenLabel(next)));
  };

  const { drag, ghostRef, startDrag, wasDragged } = useCalendarDrag({
    scrollerRef, gridRef, allDayRef, days, hourHeight: HOUR_HEIGHT_PX,
    onDrop: (todo, slot, from) => {
      moved.current = { id: todo.id, from, hasFocus: true };
      if (!slot || (slot.dueDate === todo.dueDate && slot.dueTime === (todo.dueTime || null))) {
        setAnnouncement(tr("todos.calendarMoveCancelled", todo.text));
        return;
      }
      const waiting = saves.current.get(todo.id);
      clearTimeout(waiting?.timer);
      saves.current.delete(todo.id);
      void onUpdate(todo.id, { ...waiting?.changes, ...slot });
      setAnnouncement(tr("todos.calendarMoved", todo.text, whenLabel(slot)));
    },
  });

  const remove = (todo) => {
    const waiting = saves.current.get(todo.id);
    clearTimeout(waiting?.timer);
    saves.current.delete(todo.id);
    setOpenId(null);
    onDelete(todo);
  };

  const handleKeyDown = (event, todo) => {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      remove(todo);
      return;
    }
    const target = event.altKey || event.ctrlKey || event.metaKey ? null : moveByKey(todo, event.key, event.shiftKey);
    if (!target) return;
    event.preventDefault();
    move(todo, target, true);
  };

  const openTask = (event, todo) => {
    if (wasDragged()) return;
    setOpenId((current) => (current === todo.id ? null : todo.id));
  };

  const closePopover = ({ isOutside = false }) => {
    // The press that closes the details must not create a task on the slot under it.
    ignoreNextClick.current = isOutside;
    if (isOutside) setTimeout(() => { ignoreNextClick.current = false; }, SAVE_DELAY_MS);
    else elementOf(openId)?.focus({ preventScroll: true });
    setOpenId(null);
  };

  const startDraft = (dueDate, dueTime) => {
    if (wasDragged() || ignoreNextClick.current) { ignoreNextClick.current = false; return; }
    setOpenId(null);
    setDraft({ dueDate, dueTime });
  };
  const handleSlotPointerDown = () => {
    if (!draft) return;
    ignoreNextClick.current = true;
    setTimeout(() => { ignoreNextClick.current = false; }, SAVE_DELAY_MS);
  };
  const handleSlotClick = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const minutes = ((event.clientY - box.top) / HOUR_HEIGHT_PX) * 60;
    const index = Math.min(days.length - 1, Math.floor(((event.clientX - box.left) / box.width) * days.length));
    startDraft(days[index], toTime(blockStart(snapMinutes(minutes - DRAFT_SNAP_MINUTES / 2, DRAFT_SNAP_MINUTES))));
  };

  const createTask = (fields) => {
    setDraft(null);
    const assignee = readAssignee();
    void onCreate({ ...createDefaults, ...fields, assignee, shared: assignee === "all" || assignee === "both" });
    setAnnouncement(tr("todos.calendarCreated", fields.text, whenLabel(fields)));
  };

  const eventProps = (todo) => ({
    todo,
    color: taskInfo(todo).color,
    isLocked: Boolean(taskInfo(todo).isReadOnly || todo.isSaving),
    isOpen: openId === todo.id,
    isDragSource: drag?.todo.id === todo.id,
    onPointerDown: startDrag,
    onOpen: openTask,
    onKeyDown: handleKeyDown,
  });

  const openTodo = openId && tasks.find((todo) => todo.id === openId);
  const getOpenAnchor = useCallback(() => elementOf(openId), [elementOf, openId]);
  const todayIndex = dayIndex.get(now.todayIso);
  const hiddenAllDay = Math.max(0, ...allDay.map((list) => list.length - ALL_DAY_SHOWN));

  return (
    <div className="nywk" style={{ "--nywk-hour": `${HOUR_HEIGHT_PX}px`, "--nywk-days": days.length }}>
      <p id="nywk-move-help" className="nywk-sr-only">{tr("todos.calendarMoveHelp")}</p>
      <p className="nywk-sr-only" aria-live="polite">{announcement}</p>
      <div ref={scrollerRef} className={`nywk-scroller ${drag ? "nywk-dragging" : ""}`}>
        <div ref={headRef} className="nywk-head">
          <div className="nywk-days">
            {days.map((day) => (
              <div key={day} className={`nywk-day ${day === now.todayIso ? "nywk-today" : ""}`} aria-label={longDayLabel(day)} aria-current={day === now.todayIso ? "date" : undefined} role="group">
                <span>{weekdayLabel(day)}</span><b>{Number(day.slice(-2))}</b>
              </div>
            ))}
          </div>
          <div ref={allDayRef} className="nywk-all-day">
            <span className="nywk-gutter-label">{tr("todos.calendarAllDay")}</span>
            <div className="nywk-all-day-cells">
              {days.map((day, index) => (
                <div key={day} className={`nywk-all-day-cell ${drag?.slot.dueDate === day && !drag.slot.dueTime ? "nywk-target" : ""}`}>
                  <button type="button" className="nywk-all-day-add" aria-label={tr("todos.calendarNewTaskOn", longDayLabel(day))} onPointerDown={handleSlotPointerDown} onClick={() => startDraft(day, null)} />
                  <div className="nywk-all-day-tasks">
                    {(isAllDayExpanded ? allDay[index] : allDay[index].slice(0, ALL_DAY_SHOWN)).map((todo) => <CalendarEvent key={todo.id} {...eventProps(todo)} />)}
                    {draft && !draft.dueTime && draft.dueDate === day && <EventDraft draft={draft} color={draftColor} onCreate={createTask} onCancel={() => setDraft(null)} />}
                    {!isAllDayExpanded && allDay[index].length > ALL_DAY_SHOWN && (
                      <button type="button" className="nywk-more" onClick={() => setAllDayExpanded(true)}>{tr("todos.calendarMore", allDay[index].length - ALL_DAY_SHOWN)}</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {isAllDayExpanded && hiddenAllDay > 0 && <button type="button" className="nywk-more nywk-less" onClick={() => setAllDayExpanded(false)}>{tr("todos.calendarLess")}</button>}
          </div>
        </div>
        <div className="nywk-body">
          <div className="nywk-hours" aria-hidden="true">
            {HOURS.slice(1).map((hour) => (
              <span key={hour} style={{ top: px(hour * 60) }} className={todayIndex !== undefined && Math.abs(hour * 60 - now.minutes) < NOW_CHIP_MINUTES ? "nywk-covered" : ""}>{timeLabel(hour * 60)}</span>
            ))}
            {todayIndex !== undefined && <time className="nywk-now-chip" style={{ top: px(now.minutes) }}>{clockLabel(now.minutes)}</time>}
          </div>
          <div ref={gridRef} className="nywk-grid">
            {todayIndex !== undefined && <i className="nywk-today-column" style={{ left: `${todayIndex * columnWidth}%`, width: `${columnWidth}%` }} />}
            <div className="nywk-slots" onPointerDown={handleSlotPointerDown} onClick={handleSlotClick} />
            {timed.map((todo) => <CalendarEvent key={todo.id} {...eventProps(todo)} isCascade={layout.get(todo.id)?.isCascade} style={blockStyle(todo, layout.get(todo.id))} />)}
            {drag?.slot.dueTime && <i className="nywk-placeholder" style={{ ...blockStyle(drag.slot), "--nywk-color": taskInfo(drag.todo).color }} />}
            {draft?.dueTime && <EventDraft draft={draft} color={draftColor} style={blockStyle(draft)} onCreate={createTask} onCancel={() => setDraft(null)} />}
            {todayIndex !== undefined && <i className="nywk-now-line" style={{ top: px(now.minutes), left: `${todayIndex * columnWidth}%`, width: `${columnWidth}%` }} />}
          </div>
        </div>
      </div>
      {drag && createPortal(
        <div ref={ghostRef} className={`nywk-event nywk-ghost ${drag.slot.dueTime ? "nywk-timed" : "nywk-all-day-event"}`} style={{ width: drag.width, height: drag.height, transform: `translate3d(${drag.left}px, ${drag.top}px, 0)`, "--nywk-color": taskInfo(drag.todo).color }} aria-hidden="true">
          <EventBody todo={drag.todo} dueTime={drag.slot.dueTime} />
        </div>,
        document.body,
      )}
      {openTodo && (
        <EventPopover
          key={openTodo.id}
          todo={openTodo}
          projectName={taskInfo(openTodo).projectName}
          color={taskInfo(openTodo).color}
          isLocked={eventProps(openTodo).isLocked}
          getAnchor={getOpenAnchor}
          onUpdate={(changes) => onUpdate(openTodo.id, changes)}
          onMove={(changes) => move(openTodo, changes, false)}
          onDelete={() => remove(openTodo)}
          onOpenTask={onOpenTask && (() => onOpenTask(openTodo))}
          onClose={closePopover}
        />
      )}
    </div>
  );
}
