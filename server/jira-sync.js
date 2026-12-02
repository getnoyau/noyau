// SPDX-License-Identifier: AGPL-3.0-only
// Two-way sync between a Noyau project's tasks and a Jira project.
// - Open Jira issues without a task become tasks (key, type, status from Jira).
// - Tasks created after the link become Jira issues and take the Jira key, so ticket branches use it.
// - A status changed in Noyau since the last sync is pushed as a Jira transition; otherwise Jira's status wins.
// - Noyau's own lifecycle notes (end of turn, PR linked, merged) are posted as Jira comments.
// Never deletes anything on either side.
import { noyauStatus, noyauType, pickTransition } from "./jira-client.js";

const isOpen = (todo) => todo.status !== "done" && !todo.completed;
const COLUMN_LABEL = { todo: "À faire", doing: "En cours", review: "À tester / valider", done: "Terminé" };

export async function syncJiraProject({ projectId, link, api, service, statuses = {}, maxCreates = 20 }) {
  const { doing = null, review = "review" } = statuses;
  const summary = { imported: 0, created: 0, pushed: 0, pulled: 0, commented: 0, errors: [] };
  const fail = (todo, message) => summary.errors.push({ id: todo?.id || null, key: todo?.jira?.key || null, message });
  const issues = await api.issues(link.projectKey);
  const byKey = new Map(issues.map((issue) => [issue.key, issue]));
  const linkedAt = Date.parse(link.linkedAt) || 0;
  const mine = (await service.list()).todos.filter((todo) => todo.projectId === projectId);

  // Tasks made after the link: one Jira issue each (capped per pass so a burst cannot flood Jira).
  for (const todo of mine) {
    if (todo.jira || !isOpen(todo) || (Date.parse(todo.createdAt) || 0) < linkedAt || summary.created >= maxCreates) continue;
    try {
      const created = await api.create(link.projectKey, { summary: todo.text, type: todo.type || "feature", description: `Créé depuis Noyau${todo.author ? ` par ${todo.author}` : ""}.` });
      const jira = { key: created.key, url: created.url, synced: todo.status, commentedAt: new Date().toISOString() };
      await service.update(todo.id, { key: created.key, jira, ...(todo.type ? {} : created.type ? { type: created.type } : {}) });
      todo.key = created.key;
      todo.jira = jira;
      summary.created += 1;
    } catch (error) {
      fail(todo, error.message);
    }
  }

  for (const todo of mine) {
    if (!todo.jira?.key) continue;
    const issue = byKey.get(todo.jira.key);
    if (!issue) continue;
    const jira = { ...todo.jira, status: issue.status, error: null };
    const patch = {};
    try {
      if (todo.jira.synced && todo.status !== todo.jira.synced && COLUMN_LABEL[todo.status === doing ? "doing" : todo.status]) {
        // Moved in Noyau since the last pass: Jira follows when its workflow allows it.
        const target = todo.status === doing ? "doing" : todo.status;
        if (noyauStatus(issue, { doing: "doing", review }) !== target) {
          const step = pickTransition(await api.transitions(issue.key), target, { review });
          if (step) {
            await api.transition(issue.key, step.id);
            jira.status = step.name || issue.status;
            summary.pushed += 1;
          } else {
            jira.error = `Aucune transition Jira vers « ${COLUMN_LABEL[target]} » depuis « ${issue.status} ».`;
          }
        }
        jira.synced = todo.status;
      } else {
        const wanted = noyauStatus(issue, { doing, review });
        if (wanted !== todo.status) { patch.status = wanted; summary.pulled += 1; }
        if (issue.summary && issue.summary !== todo.text) patch.text = issue.summary;
        jira.synced = wanted;
      }
      const since = Date.parse(todo.jira.commentedAt) || linkedAt;
      const notes = (todo.comments || []).filter((comment) => comment.kind === "agent" && (Date.parse(comment.createdAt) || 0) > since);
      if (notes.length) {
        await api.comment(issue.key, notes.map((comment) => `${comment.author || "Agent"} (Noyau) : ${comment.text}`).join("\n"));
        jira.commentedAt = notes.at(-1).createdAt;
        summary.commented += 1;
      }
    } catch (error) {
      jira.error = error.message;
      fail(todo, error.message);
    }
    if (!jira.error) delete jira.error;
    await service.update(todo.id, { ...patch, jira });
  }

  // Open issues Noyau has not seen yet.
  const known = new Set(mine.flatMap((todo) => [todo.jira?.key, todo.key]).filter(Boolean));
  for (const issue of issues) {
    if (known.has(issue.key) || issue.category === "done" || !issue.summary) continue;
    const status = noyauStatus(issue, { doing, review });
    const type = noyauType(issue.type);
    await service.add({ text: issue.summary, projectId, status, kind: "user", author: issue.assignee || null, links: { key: issue.key, ...(type ? { type } : {}), jira: { key: issue.key, url: issue.url, status: issue.status, synced: status, commentedAt: new Date().toISOString() } } });
    summary.imported += 1;
  }
  return summary;
}
