// SPDX-License-Identifier: AGPL-3.0-only
import { advance } from "../../reminders.js";
import { clip, dayOf, isoDate, pick } from "../_helpers.js";
import { EACH, MAX_DAYS, addDays, daysBetween, endOf, nextOccurrence, occurrences, startOf, timeOf, weekdayOf } from "../_agenda.js";

const PER_SOURCE = 15;
const SOURCES = { tasks: "Tasks", reminders: "Reminders", automations: "Automations", playbooks: "Playbook runs", posts: "Social planned posts" };

// A date or timestamp from a plugin or store, as { day, time }.
function when(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { day: value, time: null };
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? { day: isoDate(new Date(ms)), time: timeOf(ms) } : null;
}
const byMoment = (a, b) => `${a.day}${a.time || "00:00"}`.localeCompare(`${b.day}${b.time || "00:00"}`);
const same = (project, name, id) => Boolean(project) && (name === project.name || name === project.id || id === project.id);

async function safely(read) { try { return await read(); } catch { return null; } }

export const tools = [{
  name: "agenda_list",
  description: "Everything planned or done in a date range, from all sources at once: tasks (due or completed), reminders, automations and agents' scheduled work, playbook runs, Social planned posts. Use it for 'what do I have on <date>', tomorrow, this week, next week, and for 'what happened yesterday' (past dates list what ran or was done). Give from and to as YYYY-MM-DD (to defaults to from); a single day is from = to. project is optional. Name every source you use in the answer, say the resolved date(s), and say which sources are empty.",
  args: { from: "YYYY-MM-DD", to: "YYYY-MM-DD (inclusive, default from)", project: "project name (optional)" },
  async run(args, ctx) {
    const today = isoDate(ctx.now);
    const from = dayOf(args.from) || today;
    let to = dayOf(args.to) || from;
    if (to < from) return { result: { error: "to is before from" } };
    let clipped = false;
    if (daysBetween(from, to) >= MAX_DAYS) { to = addDays(from, MAX_DAYS - 1); clipped = true; }
    const project = args.project ? pick(args.project, ctx.known.projects) : null;
    if (args.project && !project) return { result: { error: `no project named ${clip(args.project, 60)}` } };
    const fromMs = startOf(from);
    const toMs = endOf(to);
    const nowMs = ctx.now.getTime();
    const inRange = (day) => day >= from && day <= to;
    const found = { tasks: [], reminders: [], automations: [], playbooks: [], posts: [] };
    const unavailable = [];

    const tasks = await safely(() => ctx.data.tasks?.());
    if (!tasks) unavailable.push(SOURCES.tasks);
    for (const task of tasks || []) {
      if (project && task.projectId !== project.id) continue;
      const done = task.status === "done" || task.completed;
      const completed = done && task.completedAt ? when(task.completedAt) : null;
      const day = task.dueDate && inRange(task.dueDate) ? task.dueDate : completed && inRange(completed.day) ? completed.day : null;
      if (!day) continue;
      const overdue = !done && task.dueDate < today;
      found.tasks.push({ day, time: null, title: clip(task.text, 120), state: done ? "done" : overdue ? "overdue" : "open", project: ctx.known.projects.find((entry) => entry.id === task.projectId)?.name || null });
    }

    // A repeating reminder is expanded forward from its next time: earlier occurrences are not kept.
    const reminders = project ? [] : await safely(() => ctx.data.reminders?.());
    if (!reminders && !project) unavailable.push(SOURCES.reminders);
    for (const reminder of reminders || []) {
      let at = reminder.at;
      for (let guard = 0; at !== null && at < toMs && guard < 400; guard += 1) {
        if (at >= fromMs) found.reminders.push({ day: isoDate(new Date(at)), time: timeOf(at), title: clip(reminder.title || reminder.label, 120), repeat: reminder.repeat && reminder.repeat !== "none" ? reminder.repeat : undefined });
        at = reminder.repeat && reminder.repeat !== "none" ? advance(at, reminder.repeat, reminder.anchorDay) : null;
      }
    }

    const automations = await safely(() => ctx.data.automations?.());
    if (!automations) unavailable.push(SOURCES.automations);
    for (const automation of automations || []) {
      const home = ctx.known.projects.find((entry) => same(entry, automation.project, null));
      if (project && !same(project, automation.project, null)) continue;
      const moments = occurrences(automation, fromMs, toMs, nowMs);
      for (const moment of moments.slice(0, EACH)) found.automations.push({ day: isoDate(new Date(moment.at)), time: timeOf(moment.at), title: clip(automation.name, 120), state: moment.state, project: home?.name || null });
    }

    const runs = await safely(() => ctx.data.playbookRuns?.());
    if (!runs) unavailable.push(SOURCES.playbooks);
    for (const run of runs || []) {
      if (project && run.projectId !== project.id) continue;
      const started = when(run.startedAt);
      if (started && inRange(started.day)) found.playbooks.push({ day: started.day, time: started.time, title: clip(run.title, 120), state: "started", project: run.project || null });
      for (const step of run.steps || []) {
        const closed = when(step.at);
        if (closed && inRange(closed.day)) found.playbooks.push({ day: closed.day, time: closed.time, title: clip(`${run.title}: ${step.title}`, 120), state: "step done", project: run.project || null });
      }
    }

    const planned = await safely(() => ctx.data.plannedPosts?.({ from, to, projectId: project?.id || null }));
    if (!planned?.available) unavailable.push(SOURCES.posts);
    for (const post of planned?.posts || []) {
      const moment = when(post.at);
      if (!moment || !inRange(moment.day)) continue;
      if (project && post.project && !same(project, post.project, null)) continue;
      found.posts.push({ day: moment.day, time: moment.time, title: clip(post.title, 120), project: post.project || null, network: post.network || undefined });
    }

    const sources = [];
    const empty = [];
    for (const [key, label] of Object.entries(SOURCES)) {
      if (unavailable.includes(label) || (key === "reminders" && project)) continue;
      const items = found[key].sort(byMoment);
      if (!items.length) { empty.push(label); continue; }
      sources.push({ source: label, count: items.length, items: items.slice(0, PER_SOURCE).map(({ day, time, ...rest }) => ({ date: day, ...(time ? { time } : {}), ...rest })) });
    }
    const tense = to < today ? "past" : from > today ? "future" : "includes today";
    return { result: { from, to, weekday: from === to ? weekdayOf(from) : `${weekdayOf(from)} to ${weekdayOf(to)}`, today, tense, ...(clipped ? { clippedTo: to } : {}), sources, empty, ...(unavailable.length ? { unavailable } : {}) } };
  },
}, {
  name: "automations_next",
  description: "The next time each automation (scheduled agent work: cron, every, once) runs, optionally for one project. Use it for 'when is the next automation'. Say the source is Automations.",
  args: { project: "project name (optional)" },
  async run(args, ctx) {
    const project = args.project ? pick(args.project, ctx.known.projects) : null;
    if (args.project && !project) return { result: { error: `no project named ${clip(args.project, 60)}` } };
    const all = await ctx.data.automations?.() || [];
    const nowMs = ctx.now.getTime();
    const rows = all.filter((automation) => !project || same(project, automation.project, null)).map((automation) => {
      const next = nextOccurrence(automation, nowMs);
      return { name: clip(automation.name, 120), enabled: automation.enabled !== false, schedule: automation.trigger?.type === "webhook" ? "on each webhook" : automation.scheduleLabel || automation.trigger?.type, next: next ? { date: isoDate(new Date(next)), time: timeOf(next), weekday: weekdayOf(isoDate(new Date(next))) } : null };
    }).sort((a, b) => String(a.next?.date ? `${a.next.date}${a.next.time}` : "9999").localeCompare(String(b.next?.date ? `${b.next.date}${b.next.time}` : "9999")));
    return { result: { count: rows.length, automations: rows.slice(0, 30) } };
  },
}];
