// SPDX-License-Identifier: AGPL-3.0-only
import React, { forwardRef } from "react";
import { AppIcon } from "../app-icon.jsx";
import "./primitives.css";

// The one button of Noyau (docs/ui-norms.md). variant: primary | secondary | ghost | danger; size: sm | md | lg.
// href renders a link that looks like a button; busy keeps the width, shows a spinner and blocks clicks.
export const Button = forwardRef(function Button({ variant = "secondary", size = "md", icon = null, iconEnd = null, busy = false, block = false, href, type = "button", className = "", disabled = false, children, ...rest }, ref) {
  const classes = ["nyp", "nyp-button", `nyp-${variant}`, `nyp-${size}`, block && "nyp-block", busy && "nyp-busy", className].filter(Boolean).join(" ");
  const body = <>
    {busy ? <span className="nyp-spin"><AppIcon name="spinner" size={14} /></span> : icon}
    {children && <span className="nyp-label">{children}</span>}
    {iconEnd}
  </>;
  if (href) return <a ref={ref} href={href} className={classes} {...rest}>{body}</a>;
  return <button ref={ref} type={type} className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>{body}</button>;
});
