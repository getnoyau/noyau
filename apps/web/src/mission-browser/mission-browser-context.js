// SPDX-License-Identifier: AGPL-3.0-only
// Text the agent receives from the mission browser: plain Markdown it can act on (selector, box, image path, steps).

const truncate = (text, maxChars) => (text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text);
const MAX_ELEMENT_TEXT_CHARS = 120;
const MAX_STEPS_IN_PROMPT = 60;

export function annotationContext(annotation) {
  const element = annotation.element || {};
  const box = annotation.box;
  const lines = [
    `Browser annotation on ${annotation.url}:`,
    element.selector ? `- Element: \`${element.selector}\` <${element.tag}>${element.text ? ` "${truncate(element.text, MAX_ELEMENT_TEXT_CHARS)}"` : ""}` : "",
    box ? `- ${annotation.kind === "box" ? "Drawn box" : "Element box"}: x ${box.x}, y ${box.y}, ${box.width}×${box.height} px` : "",
    annotation.imagePath ? `- Screenshot crop: ${annotation.imagePath}` : "",
    annotation.note ? `- Note: ${annotation.note}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

// Every field is optional: the user's own steps carry no typed text, and older steps may lack a value.
export function stepLabel(step) {
  const target = step.selector ? `\`${step.selector}\`` : Number.isFinite(step.x) && Number.isFinite(step.y) ? `(${step.x}, ${step.y})` : "";
  const parts = (...items) => items.filter(Boolean).join(" ");
  switch (step.action) {
    case "navigate": return parts("open", step.target || step.url);
    case "click": return parts("click", target, step.text && `"${truncate(step.text, 60)}"`);
    case "type": return parts("type", step.text && `"${truncate(step.text, 60)}"`, step.selector && `in ${target}`);
    case "paste": return "paste";
    case "press": return parts("press", step.key);
    case "scroll": return Number.isFinite(step.deltaY) ? `scroll ${step.deltaY} px` : "scroll";
    case "upload": return parts("upload", step.file, step.selector && `in ${target}`);
    case "ask": return step.note ? `ask the user: ${truncate(step.note, 80)}` : "ask the user";
    case "fill-secret": return parts("fill secret", step.name, step.selector && `in ${target}`);
    case "vault": return parts("saved to vault", step.name, step.secrets?.length && `(${step.secrets.join(", ")})`);
    case "annotate": return `annotate${target ? ` ${target}` : ""}${step.note ? `: ${truncate(step.note, 80)}` : ""}`;
    default: return String(step.action || "");
  }
}

export function recordingContext(recording, videoUrl) {
  const steps = recording.steps.slice(0, MAX_STEPS_IN_PROMPT).map((step, index) => `${index + 1}. [${step.actor}] ${stepLabel(step)}`);
  const extra = recording.steps.length > MAX_STEPS_IN_PROMPT ? [`… ${recording.steps.length - MAX_STEPS_IN_PROMPT} more steps`] : [];
  const header = `Browser recording${recording.title ? ` "${recording.title}"` : ""} (${recording.steps.length} steps${recording.hasVideo && videoUrl ? `, video: ${videoUrl}` : ""}):`;
  return [header, ...steps, ...extra].join("\n");
}
