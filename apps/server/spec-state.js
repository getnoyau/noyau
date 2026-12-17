// SPDX-License-Identifier: AGPL-3.0-only
// Spec mode: the agent submits SPEC.md, the founder approves (possibly after editing) or rejects it,
// then Noyau starts a fresh session from the approved text.
export const SPEC_STATES = ["pending", "approved", "rejected", "started"];
export const MAX_SPEC_CHARS = 40_000;

const TRANSITIONS = {
  submit: [null, "pending", "rejected", "approved", "started"],
  approve: ["pending"],
  reject: ["pending"],
  start: ["approved"],
};

const longText = (value, limit) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, limit) : "");
const shortText = (value, limit) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");

export function normalizeSpec(value) {
  if (!value || typeof value !== "object" || !SPEC_STATES.includes(value.status) || !value.text) return null;
  return value;
}

// Returns the next spec; throws on an event the current state does not allow.
export function transitionSpec(current, event, payload = {}, { now = new Date().toISOString() } = {}) {
  const spec = normalizeSpec(current);
  const allowed = TRANSITIONS[event];
  if (!allowed) throw new Error(`Unknown spec event "${event}".`);
  const state = spec?.status || null;
  if (!allowed.includes(state)) throw Object.assign(new Error(state ? `The spec is ${state}: cannot ${event} it.` : "No spec submitted yet."), { statusCode: 409 });
  if (event === "submit") {
    const text = longText(payload.text, MAX_SPEC_CHARS);
    if (!text) throw new Error("The spec is empty.");
    return { status: "pending", text, version: (spec?.version || 0) + 1, submittedAt: now, submittedBy: shortText(payload.by, 80) || null, decidedAt: null, decidedBy: null, note: "", edited: false, startedAt: null };
  }
  if (event === "approve") {
    const edited = longText(payload.text, MAX_SPEC_CHARS);
    return { ...spec, status: "approved", text: edited || spec.text, edited: Boolean(edited && edited !== spec.text), decidedAt: now, decidedBy: shortText(payload.by, 80) || null, note: longText(payload.note, 1000) };
  }
  if (event === "reject") return { ...spec, status: "rejected", decidedAt: now, decidedBy: shortText(payload.by, 80) || null, note: longText(payload.note, 1000) };
  return { ...spec, status: "started", startedAt: now, sessionId: shortText(payload.sessionId, 120) || null };
}

// Bullets under the "Acceptance criteria" heading become the mission's first features.
export function acceptanceCriteria(text) {
  const lines = String(text || "").split("\n");
  const start = lines.findIndex((line) => /^#{1,6}\s*acceptance(?:\s+criteria)?\b/i.test(line.trim()));
  if (start === -1) return [];
  const criteria = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line.trim())) break;
    const match = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/);
    if (match) criteria.push(match[1].trim().slice(0, 160));
  }
  return criteria.slice(0, 30);
}

export function specPrompt({ spec, board, boardCommand }) {
  return [
    `Build the approved spec of the "${board.title}" mission (board ${board.id}, version ${spec.version}${spec.edited ? ", edited by the founder" : ""}).`,
    "This is a fresh session: the spec below is the whole brief. Stay inside its scope.",
    spec.note ? `Founder's note: ${spec.note}` : null,
    `Track each acceptance criterion as a feature: node ${boardCommand} progress ${board.id} set "<feature>" --status inProgress|done|blocked [--test <file or command>] [--commit <sha>] [--capture <file or url>]. A feature is done only with a proof.`,
    `Read the spec again at any time: node ${boardCommand} spec ${board.id}. Whoever reviews your work checks it against these acceptance criteria: give the reviewer that command.`,
    "",
    "<approved_spec>",
    spec.text,
    "</approved_spec>",
  ].filter((line) => line !== null).join("\n");
}
