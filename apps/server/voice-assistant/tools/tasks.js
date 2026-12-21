// SPDX-License-Identifier: AGPL-3.0-only
import { LIST_LIMIT, clip, dayOf, isoDate, pick } from "../_helpers.js";

export const tools = [{
  name: "tasks_list",
  description: "The person's tasks. Filters are optional: from/to are YYYY-MM-DD due dates (inclusive), project is a project name, status is open, done, overdue or all (default open).",
  args: { from: "YYYY-MM-DD", to: "YYYY-MM-DD", project: "project name", status: "open|done|overdue|all" },
  async run(args, ctx) {
    const project = args.project ? pick(args.project, ctx.known.projects) : null;
    if (args.project && !project) return { result: { error: `no project named ${clip(args.project, 60)}` } };
    const today = isoDate(ctx.now);
    const from = dayOf(args.from);
    const to = dayOf(args.to);
    const status = ["open", "done", "overdue", "all"].includes(args.status) ? args.status : "open";
    const all = await ctx.data.tasks?.() || [];
    const rows = all.filter((task) => {
      const done = task.status === "done" || task.completed;
      if (status === "open" && done) return false;
      if (status === "done" && !done) return false;
      if (status === "overdue" && (done || !task.dueDate || task.dueDate >= today)) return false;
      if (project && task.projectId !== project.id) return false;
      if ((from || to) && !task.dueDate) return false;
      if (from && task.dueDate < from) return false;
      if (to && task.dueDate > to) return false;
      return true;
    }).sort((a, b) => String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")));
    return { result: { count: rows.length, tasks: rows.slice(0, LIST_LIMIT).map((task) => ({ title: clip(task.text, 120), due: task.dueDate || null, status: task.status || (task.completed ? "done" : "todo"), project: ctx.known.projects.find((entry) => entry.id === task.projectId)?.name || null })) } };
  },
}, {
  name: "task_create",
  description: "Propose a new task on a confirmation card. Nothing is created before the person confirms. Use for 'add a task...', 'note that I must...'.",
  args: { text: "the task, in the person's words", project: "optional project name", date: "optional due date YYYY-MM-DD" },
  async run(args, ctx) {
    const text = clip(args.text, 200).trim();
    if (!text) return { result: { error: "task_create needs the text of the task" } };
    const project = args.project ? pick(args.project, ctx.known.projects) : null;
    if (args.project && !project) return { result: { error: `no project named ${clip(args.project, 60)}` } };
    const dueDate = dayOf(args.date);
    return { result: { summary: `Create task: ${text}` }, propose: { kind: "create-task", values: { text, projectId: project?.id || null, projectName: project?.name || null, dueDate } } };
  },
}, {
  name: "task_complete",
  description: "Propose marking one open task as done on a confirmation card, found by its title.",
  args: { task: "the task's title or part of it" },
  async run(args, ctx) {
    const open = (await ctx.data.tasks?.() || []).filter((task) => task.status !== "done" && !task.completed).map((task) => ({ id: task.id, name: task.text, projectId: task.projectId || null }));
    const found = pick(args.task, open);
    if (!found) return { result: { error: `no open task like ${clip(args.task, 80)}` } };
    const projectName = ctx.known.projects.find((entry) => entry.id === found.projectId)?.name || null;
    return { result: { summary: `Mark done: ${found.name}` }, propose: { kind: "complete-task", values: { todoId: found.id, text: found.name, projectId: found.projectId, projectName } } };
  },
}];
