// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./rolling-number.css";

// A count whose digits roll to their new value. The digits are drawn by CSS, so the text stays the plain number.
export function RollingNumber({ value, className = "" }) {
  const digits = String(Math.max(0, Math.trunc(Number(value) || 0))).split("");
  return (
    <span className={`ny-roll ${className}`.trim()}>
      <span className="ny-roll-text">{digits.join("")}</span>
      {digits.map((digit, index) => (
        // Keyed from the right: units stay units when the number gains a digit.
        <span key={digits.length - index} className="ny-roll-digit" style={{ "--ny-roll-digit": digit }} aria-hidden="true" />
      ))}
    </span>
  );
}
