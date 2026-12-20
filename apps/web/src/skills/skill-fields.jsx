// SPDX-License-Identifier: AGPL-3.0-only
// Form fields shared by the skills manager and its move or copy window.
import React from "react";
import { tr } from "../i18n.js";

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const isValidName = (name) => NAME.test(name) && !name.includes("..");
export const shortRoot = (root) => String(root || "").split("/").slice(-2).join("/");

export function NameField({ value, onChange, autoFocus = true, label = tr("skills.skillFolderName"), error = "" }) {
  const problem = value && !isValidName(value) ? tr("skills.lettersDigitsDotDashUnderscore") : error;
  return (
    <label className="skills-field">
      <span>{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value.replace(/\s+/g, "-"))} autoFocus={autoFocus} spellCheck={false} autoCapitalize="off" maxLength={64} aria-invalid={problem ? true : undefined} placeholder="mon-skill" />
      <small className={problem ? "skills-field-error" : ""}>{problem || tr("skills.alsoCommandClaudeCodex", value || "mon-skill")}</small>
    </label>
  );
}

export function RootPicker({ scope, value, onChange }) {
  if (!scope || scope.roots.length < 2) return null;
  return (
    <label className="skills-field">
      <span>{tr("common.folder")}</span>
      <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {scope.roots.map((root) => <option key={root.index} value={root.index}>{shortRoot(root.path)}</option>)}
      </select>
    </label>
  );
}
