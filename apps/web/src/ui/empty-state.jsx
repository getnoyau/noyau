// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./primitives.css";

// Nothing to show yet: what will appear here and the one action that creates it.
export function EmptyState({ icon = null, title, description, action = null, className = "" }) {
  return (
    <div className={`nyp nyp-empty ${className}`.trim()}>
      {icon && <span className="nyp-empty-icon" aria-hidden="true">{icon}</span>}
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
