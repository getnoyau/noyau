// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./primitives.css";

// One surface level: rows go inside, never another card. tone="danger" marks the danger zone.
export function Card({ title, description, actions = null, tone = "default", as: Tag = "section", className = "", children, ...rest }) {
  return (
    <Tag className={`nyp nyp-card nyp-card-${tone} ${className}`.trim()} {...rest}>
      {(title || actions) && (
        <header className="nyp-card-head">
          <div className="nyp-card-title">{title && <h3>{title}</h3>}{description && <p>{description}</p>}</div>
          {actions && <div className="nyp-actions">{actions}</div>}
        </header>
      )}
      {children}
    </Tag>
  );
}
