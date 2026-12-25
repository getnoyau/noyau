// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../i18n.js";
import { Field, TextInput } from "../../ui/field.jsx";

export const isDailyNumber = (value) => Number.isSafeInteger(Number(value)) && Number(value) >= 1;

// The person's own number. Above the usual one it gives advice, above what the spacing lets through it says so: neither blocks.
export function DailyField({ label, value, advice, mostBySpacing = null, error = "", onChange }) {
  const count = Number(value);
  const note = mostBySpacing && count > mostBySpacing ? tr("comments.spacingAllows", mostBySpacing) : count > advice ? tr("comments.dailyAdvice", advice) : "";
  return <div className="cmt-daily-field">
    <Field label={label} error={error}>
      <TextInput type="number" inputMode="numeric" min={1} step={1} value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
    {note && !error && <p className="cmt-why" role="status">{note}</p>}
  </div>;
}
