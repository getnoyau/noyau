// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "./i18n.js";

// Accounts come from the instance, never from names written in the code.
let accounts = [];

export function setAssigneeProfiles(profiles) { accounts = Array.isArray(profiles) ? profiles : []; }
// Photo of a known account, by id first, else by its exact display name (comments written before ids were kept).
export function profileAvatarUrl({ id, name } = {}) {
  const found = (id && accounts.find((profile) => profile.id === id)) || (name && accounts.find((profile) => profile.name === name));
  return found?.avatarUrl || null;
}
// Without known profiles (offline, first launch), the assignee list would stay empty.
export function hasAssigneeChoices() { return accounts.length > 0; }
export function primaryAssigneeId() { return accounts.find((profile) => profile.primary)?.id || accounts[0]?.id || "owner"; }

// Old todo files may spell an id with a doubled letter less or more.
const squash = (value) => String(value || "").toLowerCase().replace(/(.)\1+/g, "$1");

export function assigneeName(id) { return id === "all" ? tr("common.everyone") : accounts.find((profile) => profile.id === id)?.name || id; }

// Two letters for the compact phone picker: first and last word of the name.
export function assigneeInitials(id) {
  // An unknown id shows the first option in the native picker: mirror it.
  const shown = id === "all" || accounts.some((profile) => profile.id === id) ? id : accounts[0]?.id || id;
  const words = assigneeName(shown).split(/[\s-]+/).filter(Boolean);
  return ((words[0]?.[0] || "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase() || "?";
}

// Colour slot by profile order, so styles never depend on a real account id.
export function assigneeClass(id) {
  if (id === "all") return "assignee-all";
  const index = accounts.findIndex((profile) => profile.id === id);
  return `assignee-slot-${index < 0 ? 0 : index % 4}`;
}

export function resolveAssignee(todo) {
  if (!todo) return primaryAssigneeId();
  if (todo.assignee === "all" || todo.assignee === "both" || (todo.shared && !todo.assignee)) return "all";
  const known = (id) => accounts.some((profile) => profile.id === id);
  if (known(todo.assignee)) return todo.assignee;
  const alias = typeof todo.assignee === "string" && accounts.find((profile) => squash(profile.id) === squash(todo.assignee));
  if (alias) return alias.id;
  if (known(todo.ownerProfileId)) return todo.ownerProfileId;
  return primaryAssigneeId();
}

export function assigneeChoices() {
  return [...accounts.map((profile) => ({ value: profile.id, label: profile.name })), ...(accounts.length > 1 ? [{ value: "all", label: tr("common.everyone") }] : [])];
}

export function AssigneeOptions() {
  return assigneeChoices().map((choice) => <option value={choice.value} key={choice.value}>{choice.label}</option>);
}
