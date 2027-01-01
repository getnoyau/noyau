// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { ScreenPillSlot } from "../screen-control/pill-slot.jsx";
import { requestBack } from "./back-stack.js";

// Phone header of a view opened from Espace or the bar: safe area, round back, title. It sits outside the view's
// Suspense, so the loading skeleton already shows it and nothing moves when the view arrives.
// Back goes through the back stack, like the iOS edge swipe: open project first, then the view (to Espace or Home).
// A view with its own way out (Skills: back to where it was opened from) passes onBack and its label.
export function PhoneViewBar({ title, onBack, backLabel }) {
  return <div className="ny-m-viewbar">
    <button type="button" className="ny-round-button ny-m-viewbar-back" onClick={() => (onBack ? onBack() : requestBack())} aria-label={backLabel || tr("common.back")}><AppIcon name="chevron-left" size={22} /></button>
    <h1>{title}</h1>
    <ScreenPillSlot />
  </div>;
}
