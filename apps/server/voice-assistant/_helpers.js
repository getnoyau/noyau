// SPDX-License-Identifier: AGPL-3.0-only
// Small helpers for tool files (the underscore keeps this file out of discovery).
import { bestMatch } from "../voice-commands.js";

export const clip = (value, size) => String(value ?? "").slice(0, size);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const dayOf = (value) => (typeof value === "string" && ISO_DATE.test(value) ? value : null);
const pad = (value) => String(value).padStart(2, "0");
export const isoDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const LIST_LIMIT = 60;

// Resolves a spoken name among known items ({ id, name }); the host, not the model, picks the real id.
export const pick = (name, list) => bestMatch(String(name || ""), list || []);
