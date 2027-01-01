// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// How many agents work side by side: for one request, start it now, give it to an agent that is free, or let it wait, and
// the sentence that says why. Pure: everything it weighs is measured by the caller. No number of agents is written here.

/**
 * @typedef {{ id: string, name: string, isWorking: boolean, isVisible: boolean, isWritable: boolean, isLead?: boolean, places: string[] }} Agent
 *   the other agents of the project, those the author cannot see included. isLead: it gives work to other agents.
 * @typedef {{ agentId?: string | null, places: string[], isPersonChoice?: boolean }} CountRequest
 * @typedef {{ isMemoryHigh: boolean, hasMemoryForOne: boolean, isProcessorFull: boolean,
 *   quota: { isAvailable: boolean, isKnown: boolean, isRunningOut: boolean, resetsAt: string | null, workingOnEngine: number } }} Room
 * @typedef {"places" | "sameAgent" | "hidden" | "memory" | "processor" | "quota" | "quotaPace" | "quotaUnread"} WaitReason
 * @typedef {{ action: "start", agentId: string | null, isOneByOne?: boolean } | { action: "wait", reason: WaitReason, afterId?: string, resumesAt?: string | null }} Decision
 */

/** @param {string[]} left @param {string[]} right */
export const sharePlace = (left, right) => left.some((place) => right.includes(place));

/** @param {Room} room @returns {Decision | null} */
function missingQuota({ quota }) {
  return quota.isAvailable ? null : { action: "wait", reason: "quota", resumesAt: quota.resetsAt };
}

/** What stops one more agent. The first one of a project always starts. @param {Room} room @param {boolean} isFirst @returns {Decision | null} */
function missingRoom(room, isFirst) {
  const dry = missingQuota(room);
  if (dry || isFirst) return dry;
  if (!room.hasMemoryForOne) return { action: "wait", reason: "memory" };
  if (room.isProcessorFull) return { action: "wait", reason: "processor" };
  if (!room.quota.isKnown && room.quota.workingOnEngine > 0) return { action: "wait", reason: "quotaUnread" };
  if (room.quota.isRunningOut) return { action: "wait", reason: "quotaPace", resumesAt: room.quota.resetsAt };
  return null;
}

/** @param {{ request: CountRequest, agents: Agent[], room: Room }} input @returns {Decision} */
export function agentDecision({ request, agents, room }) {
  const allowed = agents.filter((agent) => agent.isVisible && agent.isWritable);
  const named = allowed.find((agent) => agent.id === request.agentId) || null;
  // The person's own choice wins over everything but a limit already set.
  if (request.isPersonChoice) return missingQuota(room) || { action: "start", agentId: named?.id || null, ...(room.isMemoryHigh ? { isOneByOne: true } : {}) };

  const sharing = agents.filter((agent) => sharePlace(agent.places, request.places));
  const blocking = sharing.filter((agent) => agent.isWorking);
  const seen = blocking.find((agent) => agent.isVisible);
  if (seen) return { action: "wait", reason: "places", afterId: seen.id };
  if (blocking.length) return { action: "wait", reason: "hidden" };
  // Nobody waits for an agent that is known to be on something else.
  const isElsewhere = Boolean(named?.isWorking && named.places.length && request.places.length);
  if (named?.isWorking && !isElsewhere) return { action: "wait", reason: "sameAgent", afterId: named.id };

  const knows = sharing.find((agent) => !agent.isWorking && agent.isVisible && agent.isWritable);
  const free = allowed.find((agent) => !agent.isWorking && !agent.isLead);
  const taker = (named && !named.isWorking ? named : null) || knows || free || null;
  return missingRoom(room, !agents.some((agent) => agent.isWorking)) || { action: "start", agentId: taker?.id || null };
}

/** @param {string | null | undefined} iso */
const clock = (iso) => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : null);

/**
 * One plain sentence for the author of the request. An agent that the author cannot see is neither named nor hinted at.
 * @param {Decision} decision @param {Agent[]} agents
 */
export function decisionSentence(decision, agents) {
  const nameOf = (/** @type {string | null | undefined} */ id) => agents.find((agent) => agent.id === id && agent.isVisible)?.name || null;
  if (decision.action === "start") {
    const name = nameOf(decision.agentId);
    const start = name ? `${name} starts on it now.` : "A new agent starts on it now.";
    return decision.isOneByOne ? `${start} Memory is short: the agents start one after the other.` : start;
  }
  const name = nameOf(decision.afterId);
  const at = clock(decision.resumesAt);
  const after = name ? `It starts after ${name}` : "It starts when its turn comes";
  switch (decision.reason) {
    case "places": return `${after}: both change the same files.`;
    case "sameAgent": return `${after}'s current work.`;
    case "memory": return "It starts when an agent finishes: this computer has no memory left for one more.";
    case "processor": return "It starts when an agent finishes: the processor is fully used.";
    case "quota": return at ? `It starts at ${at}, when the quota is back.` : "It starts when the quota is back.";
    case "quotaPace": return "It starts when an agent finishes: one more would use up the quota before it is back.";
    case "quotaUnread": return "It starts when an agent finishes: the quota left cannot be read.";
    default: return "It starts when its turn comes.";
  }
}
