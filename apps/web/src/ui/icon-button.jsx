// SPDX-License-Identifier: AGPL-3.0-only
import React, { forwardRef } from "react";
import "./primitives.css";

// Icon-only action: label is required, it becomes the accessible name and the tooltip.
export const IconButton = forwardRef(function IconButton({ label, variant = "ghost", size = "md", type = "button", className = "", children, ...rest }, ref) {
  return <button ref={ref} type={type} className={`nyp nyp-button nyp-icon nyp-${variant} nyp-${size} ${className}`.trim()} aria-label={label} title={label} {...rest}>{children}</button>;
});
