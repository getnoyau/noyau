// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
/**
 * @param {any} todo
 * @param {{ folderId?: string | null, status?: string }} [target]
 */
export function todoDropChange(todo, { folderId, status } = {}) {
 if (!todo) return null;
 if (folderId) return todo.folderId === folderId ? null : { folderId };
 if (status) return (todo.status || (todo.completed ? 'done' : 'todo')) === status ? null : { status };
 return null;
}
