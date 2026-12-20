// SPDX-License-Identifier: AGPL-3.0-only
import "./timeline.css";
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { tr, trCount } from "../../../i18n.js";
import { AppIcon } from "../../../app-icon.jsx";
import { profileCacheKey } from "../../../app/profile.js";
import { Button } from "../../../ui/button.jsx";
import { EmptyState } from "../../../ui/empty-state.jsx";
import { TextInput } from "../../../ui/field.jsx";
import { Segmented } from "../../../ui/segmented.jsx";
import { TODO_RENDER_STEP, isTodoDone, localIsoDate } from "../todo-helpers.js";
import { DEFAULT_SPAN_DAYS, clampSpan, monthsIn, progressOf, shiftSpan, spanChanges, taskSpan, timelineRange, toDay, toIso, weeksIn } from "./timeline-dates.js";
import { PROGRESS_LABELS, dayAndMonth, dayNumber, monthLabel, spanLabel } from "./timeline-format.js";
import { TimelinePopover } from "./timeline-popover.jsx";
import { TimelineRow } from "./timeline-row.jsx";
import { TimelineUndated } from "./timeline-undated.jsx";
import { useTimelineDrag } from "./use-timeline-drag.js";
import { useTimelineScale } from "./use-timeline-scale.js";

const ZOOM_KEY = "todo-timeline-zoom";
const PROGRESS = ["planned", "progress", "done"];
const KEYBOARD_SAVE_DELAY_MS = 600;
const NOTE_DURATION_MS = 10_000;
// Done bars that ended before this stay behind a button: they would push current work off the first screen.
const RECENT_DONE_DAYS = 35;
// Avatar, gaps and padding around a title inside its bar.
const LABEL_CHROME_PX = 48;
const CHECK_PX = 20;
// Left padding of a week label, and side padding of the Today pill.
const AXIS_PADDING_PX = 8;
const AXIS_GAP_PX = 4;
const TIP_MARGIN_PX = 88;
const KEY_MOVES = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 };

let textContext = null;
function textWidth(text) {
  if (!textContext) {
    textContext = document.createElement("canvas").getContext("2d");
    const style = getComputedStyle(document.documentElement);
    textContext.font = `${style.getPropertyValue("--ny-weight-medium")} ${style.getPropertyValue("--ny-text-sm")} ${style.getPropertyValue("--ny-font-sans")}`;
  }
  return textContext.measureText(text).width;
}

function readZoom() {
  try { return localStorage.getItem(profileCacheKey(ZOOM_KEY)) === "month" ? "month" : "quarter"; } catch { return "quarter"; }
}

function useToday() {
  const [today, setToday] = useState(() => localIsoDate());
  useEffect(() => {
    const refresh = () => setToday(localIsoDate());
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);
  return toDay(today);
}

// Bars keep their row while dates change, so a drop never makes them jump; new ones go where their start date puts them.
function useStableOrder(tasks) {
  const ranks = useRef(new Map());
  return useMemo(() => {
    const byStart = [...tasks].sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end);
    const order = byStart.filter(({ todo }) => ranks.current.has(todo.id)).sort((a, b) => ranks.current.get(a.todo.id) - ranks.current.get(b.todo.id));
    for (const task of byStart) {
      if (ranks.current.has(task.todo.id)) continue;
      const index = order.findIndex((other) => other.span.start > task.span.start);
      order.splice(index < 0 ? order.length : index, 0, task);
    }
    ranks.current = new Map(order.map(({ todo }, index) => [todo.id, index]));
    return order;
  }, [tasks]);
}

// Tasks as bars from start to due date. onCreate is null when the folder is read only.
export function TimelineView({ items, columns, isTodoReadOnly, onUpdate, onCreate, onOpenTask }) {
  const today = useToday();
  const hintId = useId();
  const [zoom, setZoom] = useState(readZoom);
  const [hidden, setHidden] = useState([]);
  const [limit, setLimit] = useState(TODO_RENDER_STEP);
  const [showOlderDone, setShowOlderDone] = useState(false);
  const [draft, setDraft] = useState(null);
  const [tip, setTip] = useState(null);
  const [note, setNote] = useState(null);
  const [popover, setPopover] = useState(null);
  const [dropDay, setDropDay] = useState(null);
  const [isAdding, setIsAdding] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const listRef = useRef(null);
  const tipRef = useRef(null);

  const dated = useMemo(() => items.map((todo) => ({ todo, span: taskSpan(todo), progress: progressOf(todo, columns) })).filter((task) => task.span), [items, columns]);
  const undated = useMemo(() => items.filter((todo) => !todo.startDate && !todo.dueDate && !isTodoDone(todo)), [items]);
  const { from, to } = timelineRange(dated.map((task) => task.span), today);
  const range = useMemo(() => ({ from, to }), [from, to]);
  const { scrollerRef, canvasRef, dayWidth, viewWidth, showDay, visibleDays } = useTimelineScale({ zoom, range, today });

  const ordered = useStableOrder(dated);
  // A week label the Today pill would cover, even in part, is left out.
  const isUnderToday = (week, label) => {
    const labelStart = (week - today - 0.5) * dayWidth + AXIS_PADDING_PX;
    const pillHalf = textWidth(tr("common.today")) / 2 + AXIS_PADDING_PX + AXIS_GAP_PX;
    return labelStart < pillHalf && labelStart + textWidth(label) > -pillHalf;
  };
  const isOlderDone = ({ progress, span }) => progress === "done" && span.end < today - RECENT_DONE_DAYS;
  const matching = ordered.filter((task) => !hidden.includes(task.progress));
  const olderDoneCount = matching.filter(isOlderDone).length;
  const listed = showOlderDone ? matching : matching.filter((task) => !isOlderDone(task));
  const rows = listed.slice(0, limit);
  const counts = Object.fromEntries(PROGRESS.map((progress) => [progress, dated.filter((task) => task.progress === progress).length]));

  const live = useRef(null);
  live.current = { range, onUpdate, isTodoReadOnly, draft, popover, rows };

  const save = useCallback((todo, span) => {
    const previous = { startDate: todo.startDate || null, dueDate: todo.dueDate || null };
    const changes = spanChanges(todo, span);
    live.current.onUpdate(todo, changes);
    setNote({ text: `${todo.text}: ${spanLabel(span)}`, undo: () => live.current.onUpdate({ ...todo, ...changes }, previous) });
  }, []);

  // Keyboard moves show at once and are saved together after a short pause, or when the focus leaves the bar.
  const saveTimer = useRef(0);
  const flushDraft = useCallback(() => {
    clearTimeout(saveTimer.current);
    const pending = live.current.draft;
    if (!pending) return;
    live.current.draft = null;
    setDraft(null);
    save(pending.todo, pending.span);
  }, [save]);
  useEffect(() => () => flushDraft(), [flushDraft]);

  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(null), NOTE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [note]);

  // The tip stays on screen even when the bar runs past both sides.
  const tipDay = useCallback((day) => {
    const { start, end } = visibleDays();
    const margin = (TIP_MARGIN_PX * (end - start)) / scrollerRef.current.clientWidth;
    return Math.min(end - margin, Math.max(start + margin, day));
  }, [visibleDays, scrollerRef]);

  const drag = useTimelineDrag({
    scrollerRef, dayWidth, range,
    onPreview: (todo, span, pointerDay, isNewDay) => {
      const at = tipDay(pointerDay);
      if (isNewDay) setTip({ id: todo.id, span, at });
      tipRef.current?.style.setProperty("--nytl-at", at);
    },
    onCommit: (todo, span) => { setTip(null); save(todo, span); },
    onCancel: () => setTip(null),
  });

  const closePopover = useCallback(({ restoreFocus = false } = {}) => {
    if (restoreFocus) live.current.popover?.anchor.focus({ preventScroll: true });
    setPopover(null);
  }, []);

  const { start: startDrag, isDragClick } = drag;
  const handlers = useMemo(() => {
    const showTip = (todo, span, day) => setTip({ id: todo.id, span, at: tipDay(day) });
    return {
      onPointerDown: (event, todo, span) => {
        flushDraft();
        if (!live.current.isTodoReadOnly(todo)) startDrag(event, todo, span);
      },
      onHover: (event, todo, span) => {
        if (event.pointerType !== "mouse" || event.buttons) return;
        const { start, end } = visibleDays();
        const view = scrollerRef.current.getBoundingClientRect();
        showTip(todo, span, start + ((event.clientX - view.left) / view.width) * (end - start));
      },
      onLeave: (event) => { if (!event.buttons) setTip(null); },
      onFocus: (event, todo, span) => {
        if (event.currentTarget.matches(":focus-visible")) showTip(todo, span, (span.start + span.end + 1) / 2);
      },
      onBlur: () => { setTip(null); flushDraft(); },
      onClick: (event, todo) => {
        if (isDragClick()) return;
        flushDraft();
        setTip(null);
        setPopover({ id: todo.id, anchor: event.currentTarget });
      },
      onKeyDown: (event, todo, span) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const bars = [...listRef.current.querySelectorAll(".nytl-bar")];
          bars[bars.indexOf(event.currentTarget) + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
          return;
        }
        const days = KEY_MOVES[event.key];
        if (!days || live.current.isTodoReadOnly(todo)) return;
        event.preventDefault();
        const next = shiftSpan(span, event.shiftKey ? "end" : "move", days, live.current.range);
        const original = live.current.draft?.todo || todo;
        const pending = { todo: original, span: next };
        live.current.draft = pending;
        setDraft(pending);
        const edge = event.shiftKey || days > 0 ? next.end + 1 : next.start;
        const view = visibleDays();
        if (edge < view.start || edge > view.end) showDay(edge, { ratio: 0.5 });
        showTip(todo, next, (next.start + next.end + 1) / 2);
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(flushDraft, KEYBOARD_SAVE_DELAY_MS);
      },
    };
  }, [flushDraft, isDragClick, scrollerRef, showDay, startDrag, tipDay, visibleDays]);

  function changeZoom(next) {
    setZoom(next);
    setTip(null);
    try { localStorage.setItem(profileCacheKey(ZOOM_KEY), next); } catch { /* optional storage */ }
  }

  function dayAt(x, y) {
    const view = scrollerRef.current.getBoundingClientRect();
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) return null;
    return Math.floor(range.from + (scrollerRef.current.scrollLeft + x - view.left) / dayWidth);
  }

  function schedule(todo, day = today) {
    save(todo, { start: day, end: day + DEFAULT_SPAN_DAYS - 1 });
    if (day === today) showDay(today);
  }

  function removeDates(todo) {
    const previous = { startDate: todo.startDate || null, dueDate: todo.dueDate || null };
    closePopover();
    onUpdate(todo, { startDate: null, dueDate: null });
    setNote({ text: tr("todos.timelineDatesRemoved", todo.text), undo: () => live.current.onUpdate({ ...todo, startDate: null, dueDate: null }, previous) });
  }

  async function addTask(event) {
    event.preventDefault();
    const text = newTitle.trim();
    if (!text) return;
    setNewTitle("");
    showDay(today);
    await onCreate({ text, startDate: toIso(today), dueDate: toIso(today + DEFAULT_SPAN_DAYS - 1) });
  }

  function placementOf({ todo, progress }, span) {
    const needed = textWidth(todo.text) + LABEL_CHROME_PX + (progress === "done" ? CHECK_PX : 0);
    const width = (span.end + 1 - span.start) * dayWidth;
    // Past half the view, a label beside the bar would be off screen: it stays inside, shortened.
    if (width >= needed || width >= viewWidth / 2) return "inside";
    return (range.to - span.end - 1) * dayWidth >= needed ? "after" : "before";
  }

  const toggleProgress = (progress) => setHidden((current) => (current.includes(progress) ? current.filter((item) => item !== progress) : [...current, progress]));
  const spanOf = ({ todo, span }) => clampSpan(draft?.todo.id === todo.id ? draft.span : span, range);
  const tipRow = tip ? rows.findIndex(({ todo }) => todo.id === tip.id) : -1;
  const opened = popover ? items.find((todo) => todo.id === popover.id) : null;
  const addButton = onCreate && <Button variant="ghost" size="sm" icon={<AppIcon name="plus" size={14} />} onClick={() => setIsAdding(true)}>{tr("todos.timelineAddTask")}</Button>;

  return (
    <div className="nytl-layout" data-has-aside={undated.length > 0 || undefined}>
      <section className="nytl-card" aria-label={tr("todos.timeline")}>
        <header className="nytl-head">
          <div>
            <p className="nytl-caption">{trCount(dated.length, "todos.timelineScheduled", "todos.timelineScheduledPlural")}</p>
            <h3>{tr("todos.timeline")}</h3>
          </div>
          <div className="nytl-head-actions">
            <Button variant="ghost" onClick={() => showDay(today)} aria-label={tr("todos.timelineShowToday")}>{tr("common.today")}</Button>
            <Segmented label={tr("todos.timelineScale")} value={zoom} onChange={changeZoom} options={[{ value: "month", label: tr("todos.timelineMonth") }, { value: "quarter", label: tr("todos.timelineQuarter") }]} />
          </div>
        </header>

        {showOlderDone || olderDoneCount === 0 ? null : (
          <Button variant="ghost" size="sm" className="nytl-older" onClick={() => setShowOlderDone(true)}>{trCount(olderDoneCount, "todos.timelineOlderDone", "todos.timelineOlderDonePlural")}</Button>
        )}

        <div className="nytl-scroller" ref={scrollerRef} data-dragging={drag.draggingId ? "" : undefined}>
          <div className="nytl-canvas" ref={canvasRef} style={{ "--nytl-from": range.from, "--nytl-to": range.to }}>
            {dayWidth > 0 && (
              <>
                <div className="nytl-axis" aria-hidden="true">
                  {monthsIn(range).map((month) => <span key={month.start} className="nytl-month" style={{ "--nytl-s": month.start, "--nytl-e": month.end }}><b>{monthLabel(month.start)}</b></span>)}
                  {weeksIn(range).map((week) => {
                    const label = zoom === "month" ? dayAndMonth(week) : dayNumber(week);
                    return isUnderToday(week, label) ? null : <span key={week} className="nytl-week" style={{ "--nytl-s": week }}>{label}</span>;
                  })}
                </div>
                <div className="nytl-today" style={{ "--nytl-s": today }} aria-hidden="true"><span>{tr("common.today")}</span></div>
                <ul className="nytl-rows" ref={listRef}>
                  {rows.map((task) => {
                    const span = spanOf(task);
                    return (
                      <TimelineRow
                        key={task.todo.id}
                        todo={task.todo}
                        start={span.start}
                        end={span.end}
                        progress={task.progress}
                        placement={placementOf(task, span)}
                        isReadOnly={isTodoReadOnly(task.todo)}
                        isOpen={popover?.id === task.todo.id}
                        hintId={hintId}
                        handlers={handlers}
                      />
                    );
                  })}
                  {dropDay !== null && <li className="nytl-row" style={{ "--nytl-s": dropDay, "--nytl-e": dropDay + DEFAULT_SPAN_DAYS }}><span className="nytl-drop"><span>{spanLabel({ start: dropDay, end: dropDay + DEFAULT_SPAN_DAYS - 1 })}</span></span></li>}
                </ul>
                {tipRow >= 0 && <div className="nytl-tip" ref={tipRef} style={{ "--nytl-at": tip.at, "--nytl-row": tipRow }} aria-hidden="true">{spanLabel(tip.span)}</div>}
              </>
            )}
          </div>
        </div>

        {dated.length === 0 && dropDay === null && <EmptyState icon={<AppIcon name="calendar" size={20} />} title={tr("todos.timelineEmpty")} description={tr("todos.timelineEmptyHint")} />}
        {dated.length > 0 && rows.length === 0 && olderDoneCount === 0 && <p className="nytl-none">{tr("todos.timelineAllHidden")}</p>}
        {listed.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + TODO_RENDER_STEP)}>{tr("todos.showMore", Math.min(TODO_RENDER_STEP, listed.length - limit))}</Button>}

        {onCreate && (
          <div className="nytl-add">
            {isAdding ? (
              <form onSubmit={addTask}>
                <TextInput autoFocus value={newTitle} maxLength={300} placeholder={tr("todos.timelineNewTask")} aria-label={tr("todos.timelineNewTask")} onChange={(event) => setNewTitle(event.target.value)} onBlur={() => { if (!newTitle.trim()) setIsAdding(false); }} onKeyDown={(event) => { if (event.key === "Escape") { setNewTitle(""); setIsAdding(false); } }} />
                <Button type="submit" variant="primary" disabled={!newTitle.trim()}>{tr("common.add")}</Button>
              </form>
            ) : addButton}
          </div>
        )}

        <footer className="nytl-foot">
          <div className="nytl-legend" role="group" aria-label={tr("todos.timelineFilter")}>
            {PROGRESS.map((progress) => (
              <button key={progress} type="button" aria-pressed={!hidden.includes(progress)} data-progress={progress} onClick={() => toggleProgress(progress)}>
                <i aria-hidden="true" />{PROGRESS_LABELS[progress]} <span className="nytl-count" key={counts[progress]}>{counts[progress]}</span>
              </button>
            ))}
          </div>
          <div className="nytl-note">
            <p className="ny-sr-only" id={hintId}>{tr("todos.timelineHint")}</p>
            <p role="status">{note?.text}</p>
            {note ? <Button variant="ghost" size="sm" onClick={() => { note.undo(); setNote(null); }}>{tr("annotator.undo")}</Button> : onCreate && (
              <p className="nytl-hint" aria-hidden="true"><span>{tr("todos.timelineHint")}</span><span>{tr("todos.timelineTouchHint")}</span></p>
            )}
          </div>
        </footer>
      </section>

      {undated.length > 0 && <TimelineUndated todos={undated} isReadOnly={!onCreate} dayAt={dayAt} onDropPreview={setDropDay} onSchedule={schedule} />}

      {opened && (
        <TimelinePopover
          key={opened.id}
          todo={opened}
          anchor={popover.anchor}
          columns={columns}
          isReadOnly={isTodoReadOnly(opened)}
          onUpdate={(changes) => onUpdate(opened, changes)}
          onRemoveDates={() => removeDates(opened)}
          onOpenTask={() => { closePopover(); onOpenTask(opened); }}
          onClose={closePopover}
        />
      )}
    </div>
  );
}
