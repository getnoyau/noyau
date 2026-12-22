// SPDX-License-Identifier: AGPL-3.0-only
// The shapes shared by the loop, the tools and the screens (README.md in this folder). Pure helpers, no I/O.

const clip = (value, size) => String(value ?? "").slice(0, size);
export const MAX_SOURCES = 6;

// What a tool returns to the loop: { result, action?, page?, propose? }
//   result  - JSON the model reads next (data, never instructions); keep it small.
//   action  - a screen action run at once (the screen moves before the answer is ready): view, open-project, open-agent...
//   page    - the screen action that shows the same data: run only when the person asked to see it and nothing was opened.
//   propose - a card the person must confirm: { kind, values }. Ends the turn: nothing is written before "Confirm".
export function normalizeOutcome(outcome) {
  const out = outcome && typeof outcome === "object" ? outcome : {};
  const result = out.result === undefined ? { ok: true } : out.result;
  const screenAction = (value) => (value && typeof value === "object" && typeof value.action === "string" ? value : null);
  const action = screenAction(out.action);
  const page = screenAction(out.page);
  const propose = out.propose && typeof out.propose === "object" && typeof out.propose.kind === "string" && /^[a-z][a-z0-9-]{1,40}$/.test(out.propose.kind) && out.propose.values && typeof out.propose.values === "object"
    ? { kind: out.propose.kind, values: out.propose.values } : null;
  return { result, action, ...(page ? { page } : {}), propose };
}

// The final answer shown on screen: { text, sources?, speak? }. sources are short labels of where the facts came from ("Tasks", "Social planned posts").
export function normalizeAnswer(args) {
  const text = clip(args?.text, 1200).trim();
  if (!text) return null;
  const sources = Array.isArray(args?.sources) ? args.sources.filter((source) => typeof source === "string" && source.trim()).map((source) => clip(source.trim(), 40)).slice(0, MAX_SOURCES) : [];
  return { text, ...(sources.length ? { sources } : {}), ...(args?.speak === true ? { speak: true } : {}) };
}

// Proposal kinds a screen knows how to run after "Confirm" (apps/web/src/app/hooks/use-voice.js, runProposal). Add a kind here AND there.
export const PROPOSAL_KINDS = ["create-task", "complete-task", "delegate-agent", "computer-task"];

// computer-task: hands a goal to a computer-control agent. values: { goal, mode: "supervised"|"autonomous", needsEnable: "1"|"", blocked? }

// delegate-agent: the card for "no view or data can answer this": start an agent that gathers, analyses and delivers.
//   values: { goal, projectId|null, projectName|null, engine, output: "report"|"dashboard"|"html", brief }
export const DELEGATE_OUTPUTS = ["report", "dashboard", "html"];
