// SPDX-License-Identifier: AGPL-3.0-only
// The voice owner's tasks, with their project ids and due dates.
export const source = {
  name: "tasks",
  create: (deps) => async () => {
    const profile = deps.profile?.();
    return profile ? (await deps.todosView(profile)).todos : [];
  },
};
