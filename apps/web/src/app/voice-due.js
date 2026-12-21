// SPDX-License-Identifier: AGPL-3.0-only
import { LOCALE, tr } from "../i18n.js";
import { localIsoDate, shiftIsoDate } from "../views/todos/todo-helpers.js";

// "Tomorrow, Tue 22 Dec": the due date as the rest of the app says it, in the interface language.
export function dueText(value) {
  const day = new Date(`${value}T12:00:00`).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" });
  if (value === localIsoDate()) return `${tr("todos.todayAbbreviation")}, ${day}`;
  if (value === shiftIsoDate(1)) return `${tr("todos.tomorrow")}, ${day}`;
  return day;
}
