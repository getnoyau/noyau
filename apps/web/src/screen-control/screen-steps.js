// SPDX-License-Identifier: AGPL-3.0-only
import { tr, trCount } from "../i18n.js";

const CLICK_KEYS = { right: "screenControl.stepRightClick", middle: "screenControl.stepMiddleClick" };
// Text keys have no dash.
export const kindKey = (kind) => (kind === "sign-in" ? "signIn" : kind);
const MAX_TEXT_CHARS = 60;
const SHORT_SHOT_CHARS = 8;

// Opens the Screen tab of the conversation's side panel.
export function openScreenPane() {
  window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "screen" } }));
}

// One action on the real screen, as one short line.
export function screenStepLabel(step) {
  const at = Number.isFinite(step.x) && Number.isFinite(step.y) ? `${step.x}, ${step.y}` : "";
  switch (step.action) {
    case "screenshot": return [tr("screenControl.stepScreenshot"), String(step.shot || "").slice(0, SHORT_SHOT_CHARS)].filter(Boolean).join(" ");
    case "click": return tr(step.count > 1 ? "screenControl.stepDoubleClick" : CLICK_KEYS[step.button] || "screenControl.stepClick", at);
    case "move": return tr("screenControl.stepMove", at);
    case "drag": return tr("screenControl.stepDrag", at, `${step.toX}, ${step.toY}`);
    // What the user types is never kept, so there is nothing to quote.
    case "type": return step.text ? tr("screenControl.stepType", String(step.text).slice(0, MAX_TEXT_CHARS)) : tr("screenControl.stepTypeHidden");
    case "press": return step.key ? tr("screenControl.stepPress", step.key) : tr("screenControl.stepPressHidden");
    case "scroll": return tr("screenControl.stepScroll");
    case "wait": return tr("screenControl.stepWait");
    case "ask": return tr("screenControl.stepAsk", step.note || "");
    case "confirm": return tr(step.kind === "plan" ? "screenControl.stepPlan" : "screenControl.stepConfirm", step.note || "");
    case "unanswered": return tr("screenControl.stepUnanswered");
    case "approve": return tr(step.kind === "plan" ? "screenControl.stepApprovePlan" : "screenControl.stepApprove");
    case "task-ended": return [tr("screenControl.task.ended"), tr(`screenControl.task.why.${step.reason}`), step.note].filter(Boolean).join(" · ");
    case "decline": return tr(step.kind === "plan" ? "screenControl.stepDeclinePlan" : "screenControl.stepDecline");
    case "unasked": return [tr(`screenControl.stepUnasked.${kindKey(step.kind)}`), step.note].filter(Boolean).join(": ");
    case "unasked-summary": return trCount(step.count, "screenControl.unasked.one", "screenControl.unasked.many");
    case "mode": if (step.isEnded) return tr("screenControl.stepUnattendedEnded");
      if (step.note === "unattended") return tr("screenControl.stepModeUnattended");
      return tr(step.note === "autonomous" ? "screenControl.stepModeAutonomous" : "screenControl.stepModeSupervised");
    case "stop-action": return tr("screenControl.stepStopAction", step.note || "");
    case "windows": return tr("screenControl.stepWindows");
    case "focus": return tr("screenControl.stepFocus", step.title || "");
    case "open": return tr("screenControl.stepOpen", step.site || "");
    case "password-refused": return tr("screenControl.stepPasswordRefused");
    case "power-closed": return tr("screenControl.stepPowerClosed");
    case "power-not-closed": return tr("screenControl.stepPowerNotClosed");
    case "stop": return tr("screenControl.stepStop");
    case "take-back": return tr(step.by === "input" ? "screenControl.stepTakeBackInput" : "screenControl.stepTakeBack");
    case "give-back": return tr("screenControl.stepGiveBack");
    default: return String(step.action || "");
  }
}
