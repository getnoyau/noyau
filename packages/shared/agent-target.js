// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Which agent a target written by another agent or a person designates. Never a guess: a message, a stop or a
// project change sent to the wrong agent costs more than one refused command.

/**
 * @typedef {{ id: string, sessionId?: string, aliases?: string[], name: string, projectId?: string | null, projectName?: string | null }} Agent
 * @typedef {{ callerProjectId?: string | null, project?: string | null }} Scope callerProjectId: undefined without a calling agent, null for an agent without a project.
 */

const MAX_CANDIDATES = 15;
const lower = (/** @type {unknown} */ value) => String(value ?? "").trim().toLowerCase();

const refuse = (/** @type {string} */ message, /** @type {number} */ statusCode) => Object.assign(new Error(message), { statusCode });

/** @param {Agent} agent */
const describe = (agent) => `"${agent.name}" (${agent.projectName ? `project ${agent.projectName}` : "no project"}, ID ${agent.id})`;

/** @param {Agent[]} agents */
function candidateList(agents) {
  const more = agents.length - MAX_CANDIDATES;
  return `${agents.slice(0, MAX_CANDIDATES).map(describe).join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}

/** @param {Agent} agent @param {string} project */
const inProject = (agent, project) => agent.projectId === project || (Boolean(agent.projectName) && lower(agent.projectName) === lower(project));

/**
 * An exact ID always wins; a name must be exact and unique, in the named project or else in the caller's.
 * @template {Agent} T
 * @param {T[]} agents agents the caller may see
 * @param {string} query
 * @param {Scope} [scope]
 * @returns {T}
 */
export function resolveAgentTarget(agents, query, { callerProjectId, project = null } = {}) {
  const wanted = lower(query);
  const byId = agents.filter((agent) => [agent.id, agent.sessionId, ...(agent.aliases || [])].some((id) => id && lower(id) === wanted));
  if (byId.length > 1) throw refuse(`Ambiguous agent ID "${query}": ${candidateList(byId)}.`, 409);
  if (byId.length === 1) return byId[0];
  // An unknown or inaccessible ID must never fall through to a name.
  if (/^noyau-/.test(wanted)) throw refuse(`Agent not found for "${query}".`, 404);

  const retry = "Give the exact ID, or the exact name with --project <project>.";
  const named = agents.filter((agent) => lower(agent.name) === wanted);
  const scoped = project ? named.filter((agent) => inProject(agent, project))
    : callerProjectId === undefined ? named
    : named.filter((agent) => (agent.projectId || null) === callerProjectId);
  if (scoped.length === 1) return scoped[0];
  if (scoped.length > 1) throw refuse(`Several agents are named "${query}": ${candidateList(scoped)}. Nothing was done. Give the exact ID.`, 409);
  if (named.length) {
    throw refuse(project
      ? `No agent named "${query}" in project "${project}". Same name elsewhere: ${candidateList(named)}. Nothing was done. ${retry}`
      : `No agent named "${query}" in your project, only in another one: ${candidateList(named)}. Nothing was done. Check that it is the right agent. ${retry}`, 409);
  }

  const near = agents.filter((agent) => lower(agent.name).includes(wanted) || wanted.includes(lower(agent.name)) || lower(agent.projectName) === wanted);
  if (near.length) throw refuse(`Agent not found for "${query}": a partial name or a project name is not enough. Candidates: ${candidateList(near)}. Nothing was done. ${retry}`, 404);
  throw refuse(`Agent not found for "${query}". Active agents: ${candidateList(agents) || "none"}.`, 404);
}
