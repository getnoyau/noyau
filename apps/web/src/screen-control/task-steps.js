// SPDX-License-Identifier: AGPL-3.0-only
// One step of a small task, in plain words: what the person approves.
import { tr } from "../i18n.js";

const PATH_KEYS = new Set(["Meta+Shift+g", "Control+l"]);
const quoted = (step) => (step.isUnnamed ? tr(`screenControl.task.unnamed.${step.role}`) : tr(`screenControl.task.named.${step.role || "button"}`, step.name));

export function taskStepLabel(step) {
  if (step.do === "type") return tr("screenControl.task.type", step.text);
  if (step.do === "press") return tr(PATH_KEYS.has(step.key) ? "screenControl.task.path" : "screenControl.task.press", step.key);
  if (step.isInFiles) return tr("screenControl.task.inFiles", step.name);
  const place = tr(`screenControl.task.place.${step.place}`);
  if (step.turns) return tr(step.turns === "on" ? "screenControl.task.turnOn" : "screenControl.task.turnOff", step.name, place);
  return tr(step.opensFiles ? "screenControl.task.open" : "screenControl.task.click", quoted(step), place);
}
