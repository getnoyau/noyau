// SPDX-License-Identifier: AGPL-3.0-only
// What each board column shows, the card being moved included: both columns already have their new content and count.
import { statusOf } from "./todo-helpers.js";

/** Card states: "card" at rest, "source" the dashed slot left in place, "gone" the collapsed source, "slot" the landing slot, "lifted" a keyboard move. */
export function boardLists({ items, columns, inColumn, drag }) {
  const isMoving = Boolean(drag?.over) && drag.over !== drag.from;
  const shown = isMoving
    ? items.map((todo) => (todo.id === drag.id ? { ...todo, status: drag.over, completed: drag.over === "done", activityAt: drag.at } : todo))
    : items;
  return new Map(columns.map(({ id }) => {
    const list = inColumn(shown, id);
    const entries = list.map((todo) => ({ id: todo.id, todo, state: entryState(todo, drag, isMoving) }));
    if (isMoving && drag.mode === "pointer" && id === drag.from) {
      // The touched node must stay mounted and in place: iOS drops the gesture when its target leaves the page.
      const index = inColumn(items, id).findIndex((todo) => todo.id === drag.id);
      if (index >= 0) entries.splice(index, 0, { id: drag.id, todo: items.find((todo) => todo.id === drag.id), state: "gone" });
    }
    return [id, { entries, count: list.length }];
  }));
}

function entryState(todo, drag, isMoving) {
  if (todo.id !== drag?.id) return "card";
  if (drag.mode === "keyboard") return "lifted";
  return isMoving ? "slot" : "source";
}

/** 1-based place of the card once dropped in `status`, with the column's size. */
export function landingPosition({ items, inColumn, drag, status }) {
  const list = inColumn(items.map((todo) => (todo.id === drag.id && statusOf(todo) !== status ? { ...todo, status, completed: status === "done", activityAt: drag.at } : todo)), status);
  return { position: list.findIndex((todo) => todo.id === drag.id) + 1, total: list.length };
}

/** Order of every column, to animate only when it changes. */
export const listsSignature = (lists) => [...lists].map(([id, { entries }]) => `${id}:${entries.map((entry) => `${entry.id}${entry.state === "card" ? "" : entry.state}`).join(",")}`).join("|");
