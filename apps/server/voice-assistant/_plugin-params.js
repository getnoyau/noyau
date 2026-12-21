// SPDX-License-Identifier: AGPL-3.0-only
// Turns what the model gave for a plugin's declared params into the values the plugin receives (README: contributes.voice).
// The host resolves names and dates; the plugin only ever sees checked values: project ids, YYYY-MM-DD, enum members.
import { clip, dayOf, isoDate, pick } from "./_helpers.js";

const DAY_MS = 86_400_000;

// "range" -> { from, to, days }: the model gives { days } or { from, to }; both ends inclusive, local dates.
export function resolveRange(value, now) {
  const input = value && typeof value === "object" ? value : {};
  const days = Number.isInteger(Number(input.days)) && Number(input.days) > 0 && Number(input.days) <= 3660 ? Number(input.days) : null;
  const from = dayOf(input.from);
  const to = dayOf(input.to);
  if (from && to && from <= to) return { from, to, days: Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / DAY_MS) };
  if (days) return { from: isoDate(new Date(now.getTime() - days * DAY_MS)), to: isoDate(now), days };
  return null;
}

// Returns { query } (strings) and { link } (values for the page), or { error }.
export function resolveParams(declared, args, ctx) {
  const query = {};
  for (const [name, spec] of Object.entries(declared || {})) {
    const value = args?.[name];
    const isMissing = value === undefined || value === null || value === "";
    if (isMissing) {
      if (spec.required) return { error: `missing ${name}` };
      continue;
    }
    if (spec.type === "project") {
      const project = pick(value, ctx.known.projects);
      if (!project) return { error: `no project named ${clip(value, 60)}` };
      query[name] = project.id;
    } else if (spec.type === "date") {
      const day = dayOf(value);
      if (!day) return { error: `${name} must be YYYY-MM-DD` };
      query[name] = day;
    } else if (spec.type === "range") {
      const range = resolveRange(value, ctx.now);
      if (!range) return { error: `${name} must be { days: N } or { from, to } as YYYY-MM-DD` };
      query.from = range.from;
      query.to = range.to;
      query.days = String(range.days);
    } else if (spec.type === "enum") {
      const found = spec.values.find((item) => item.toLowerCase() === String(value).toLowerCase());
      if (!found) return { error: `${name} must be one of ${spec.values.join(", ")}` };
      query[name] = found;
    } else if (spec.type === "number") {
      if (!Number.isFinite(Number(value))) return { error: `${name} must be a number` };
      query[name] = String(Number(value));
    } else {
      query[name] = clip(value, 200);
    }
  }
  return { query };
}

// The arg list the model sees for the declared params.
export function describeParams(declared) {
  const out = {};
  for (const [name, spec] of Object.entries(declared || {})) {
    const base = spec.type === "enum" ? spec.values.join("|") : spec.type === "range" ? "{ days: N } or { from: YYYY-MM-DD, to: YYYY-MM-DD }" : spec.type === "project" ? "project name" : spec.type === "date" ? "YYYY-MM-DD" : spec.type;
    out[name] = spec.required ? base : `${base} (optional)`;
  }
  return out;
}
