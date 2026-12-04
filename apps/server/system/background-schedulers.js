// SPDX-License-Identifier: AGPL-3.0-only
const MAP_NIGHTLY_HOUR_PARIS = 3;
const MAP_NIGHTLY_POLL_MS = 10 * 60_000;
const TODO_REMINDER_POLL_MS = 5 * 60_000;
const TODO_REMINDER_INITIAL_DELAY_MS = 5_000;

// Periodic background jobs: todo due-date reminders and nightly project map scans.
export function startBackgroundSchedulers({
  agentMap,
  ensureProfileRuntime,
  profileService,
  projectVisible,
  projects,
  push,
  remindersService,
}) {
  let todoReminderRunning = false;
  const todoReminderErrors = new Map();

  async function checkTodoReminders() {
    if (todoReminderRunning) return;
    todoReminderRunning = true;
    try {
      for (const profile of profileService.list()) {
        try {
          const runtime = await ensureProfileRuntime(profile.id);
          const dueReminders = await runtime.todoService.reminders();
          for (const reminder of dueReminders) {
            const project = reminder.projectId && projectVisible(profile.id, reminder.projectId)
              ? projects.get(reminder.projectId)
              : null;
            const title = reminder.kind === "tomorrow"
              ? "Task due tomorrow"
              : reminder.kind === "today"
                ? "Task due today"
                : "Overdue task";
            const body = `${reminder.text}${project?.name ? ` · ${project.name}` : ""}`;
            // Keep the alert in the feed even without a subscribed device; tag deduplicates each pass.
            await remindersService.notify(
              profile.id,
              {
                kind: "todo",
                title,
                body,
                url: `/?view=todos&todo=${encodeURIComponent(reminder.id)}`,
                target: { kind: "todo", id: reminder.id },
                tag: `todo-${reminder.id}-${reminder.reminderKey}`,
              },
              { push: false },
            );
            const devices = await push.send({
              title: `${profile.name} · ${title}`,
              body,
              tag: `todo-${profile.id}-${reminder.id}-${reminder.reminderKey}`,
              url: `/?view=todos&profile=${encodeURIComponent(profile.id)}`,
              actions: [{ action: "open", title: "Ouvrir" }],
            }, profile.id);
            if (devices > 0) {
              await runtime.todoService.markReminded(reminder.id, reminder.reminderKey);
            }
          }
          todoReminderErrors.delete(profile.id);
        } catch (error) {
          if (error.message !== todoReminderErrors.get(profile.id)) {
            console.error(`Task reminders for ${profile.name}: ${error.message}`);
          }
          todoReminderErrors.set(profile.id, error.message);
        }
      }
    } finally {
      todoReminderRunning = false;
    }
  }

  // Nightly map scan (03:xx Europe/Paris): diffs wait in the map UI, nothing is auto-applied.
  let mapNightlyDay = null;
  async function mapNightlyScan() {
    const now = new Date();
    const day = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const hour = Number(now.toLocaleString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }));
    if (hour !== MAP_NIGHTLY_HOUR_PARIS || mapNightlyDay === day) return;
    mapNightlyDay = day;
    const all = projects.all();
    for (const projectId of Object.keys(all)) {
      const job = agentMap.startScan(projectId, {
        projectId,
        window: "24h",
        visibleProjects: all,
        sessionVisible: () => true,
      });
      await job.promise.catch(() => {});
    }
  }

  const mapNightlyTimer = setInterval(() => {
    mapNightlyScan().catch((error) => console.warn(`[map] scan de nuit: ${error.message}`));
  }, MAP_NIGHTLY_POLL_MS);
  mapNightlyTimer.unref();

  const todoReminderTimer = setInterval(checkTodoReminders, TODO_REMINDER_POLL_MS);
  todoReminderTimer.unref();

  const initialReminderTimeout = setTimeout(checkTodoReminders, TODO_REMINDER_INITIAL_DELAY_MS);
  initialReminderTimeout.unref();

  return {
    stop() {
      clearInterval(mapNightlyTimer);
      clearInterval(todoReminderTimer);
      clearTimeout(initialReminderTimeout);
    },
  };
}
