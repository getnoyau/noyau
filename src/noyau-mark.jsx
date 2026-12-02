// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
// Logo Noyau : un cœur et deux orbites ; même dessin que public/icon.svg, sans le fond.
export function Mark() {
  return (
    <span className="mark" aria-hidden="true">
      <svg viewBox="88 88 336 336"><circle cx="256" cy="256" r="64" /><g transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222" /><path d="M256 404a148 148 0 0 1-128-222" /></g></svg>
    </span>
  );
}
