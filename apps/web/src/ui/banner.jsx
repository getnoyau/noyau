// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import "./primitives.css";

const ICONS = { info: "info", success: "check", warning: "alert", error: "alert" };

// Message about a page or a section: tinted surface, text in the semantic colour, optional action on the right.
export function Banner({ tone = "info", title, action = null, className = "", children }) {
  return (
    <div className={`nyp nyp-banner nyp-tone-${tone} ${className}`.trim()} role={tone === "error" ? "alert" : "status"}>
      <span className="nyp-banner-icon"><AppIcon name={ICONS[tone] || "info"} size={16} /></span>
      <div className="nyp-banner-body">{title && <strong>{title}</strong>}{children && <p>{children}</p>}</div>
      {action && <div className="nyp-actions">{action}</div>}
    </div>
  );
}
