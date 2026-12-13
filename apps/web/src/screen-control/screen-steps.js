// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

const CLICK_KEYS = { right: "screenControl.stepRightClick", middle: "screenControl.stepMiddleClick" };
const MAX_TEXT_CHARS = 60;

// Opens the Screen tab of the conversation's side panel.
export function openScreenPane() {
  window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "screen" } }));
}

// One action on the real screen, as one short line.
export function screenStepLabel(step) {
  const at = Number.isFinite(step.x) && Number.isFinite(step.y) ? `${step.x}, ${step.y}` : "";
  switch (step.action) {
    case "screenshot": return tr("screenControl.stepScreenshot");
    case "click": return tr(step.count > 1 ? "screenControl.stepDoubleClick" : CLICK_KEYS[step.button] || "screenControl.stepClick", at);
    case "move": return tr("screenControl.stepMove", at);
    case "drag": return tr("screenControl.stepDrag", at, `${step.toX}, ${step.toY}`);
    // What the user types is never kept, so there is nothing to quote.
    case "type": return step.text ? tr("screenControl.stepType", String(step.text).slice(0, MAX_TEXT_CHARS)) : tr("screenControl.stepTypeHidden");
    case "press": return step.key ? tr("screenControl.stepPress", step.key) : tr("screenControl.stepPressHidden");
    case "scroll": return tr("screenControl.stepScroll");
    case "wait": return tr("screenControl.stepWait");
    case "ask": return tr("screenControl.stepAsk", step.note || "");
    case "take-back": return tr(step.by === "input" ? "screenControl.stepTakeBackInput" : "screenControl.stepTakeBack");
    case "give-back": return tr("screenControl.stepGiveBack");
    default: return String(step.action || "");
  }
}
