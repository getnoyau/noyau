// SPDX-License-Identifier: AGPL-3.0-only
// What a task or note reminder points at: the title, the place and the page that opens it. Null when the target is gone or hidden.
export function createReminderTarget({ notes, profileService, todosView, projects, projectVisible }) {
  return async function reminderTarget(profileId, { kind, id }) {
    if (kind === "note") {
      const note = notes.notes.get(id);
      if (!note || note.trashedAt || !notes.readableNote(note, profileId)) return null;
      return { title: note.title || "Note sans titre", detail: notes.notebooks.get(note.notebookId)?.name || "", url: `/?view=notes&note=${encodeURIComponent(id)}` };
    }
    // getPublic carries the profile's id: the task view reads that profile's own task file with it.
    const profile = profileService.getPublic(profileId);
    if (!profile) return null;
    const todo = (await todosView(profile)).todos.find((item) => item.id === id);
    if (!todo || todo.status === "done") return null;
    const project = todo.projectId && projectVisible(profileId, todo.projectId) ? projects.get(todo.projectId) : null;
    return { title: todo.text, detail: project?.name || "", url: `/?view=todos&todo=${encodeURIComponent(id)}` };
  };
}
