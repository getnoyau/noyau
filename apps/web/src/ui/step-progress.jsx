// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./step-progress.css";

// Thin bar of finished steps, shared by missions and plans. Without a label it is decoration next to the count it repeats.
export function StepProgress({ done, total, label = "", className = "" }) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const role = label ? { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": done } : { "aria-hidden": true };
  return <span className={`nyms-bar ${className}`.trim()} {...role}><i style={{ width: `${percent}%` }} /></span>;
}
