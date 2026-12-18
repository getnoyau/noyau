// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./primitives.css";

// Page title, optional one-line description and actions on the right; actions wrap under the title on a phone.
// Without a title (a bar above already names the page) only the description and actions remain.
export function PageHeader({ title, description, actions = null, level = 1, className = "" }) {
  const Heading = `h${level}`;
  return (
    <header className={`nyp nyp-page-header ${className}`.trim()}>
      {(title || description) && <div className="nyp-page-title">{title && <Heading>{title}</Heading>}{description && <p>{description}</p>}</div>}
      {actions && <div className="nyp-actions">{actions}</div>}
    </header>
  );
}
