// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { MenuSelect } from "../shell/menu-select.jsx";
import "./primitives.css";

// One of five or more options: the token-styled MenuSelect at a control height. options: [{ value, label }].
export function Select({ size = "md", className = "", ...rest }) {
  return <MenuSelect className={`nyp nyp-select nyp-${size} ${className}`.trim()} {...rest} />;
}
