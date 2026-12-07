// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
// Noyau logo: a core and two orbits; same drawing as public/icon.svg, without the background.
export function Mark() {
  return (
    <span className="mark" aria-hidden="true">
      <svg viewBox="88 88 336 336"><circle cx="256" cy="256" r="64" /><g transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222" /><path d="M256 404a148 148 0 0 1-128-222" /></g></svg>
    </span>
  );
}
