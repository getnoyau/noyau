// SPDX-License-Identifier: AGPL-3.0-only
// What a system export and import reads and writes in a running Noyau.
import fs from "node:fs/promises";
import path from "node:path";

/** `store`, `projects` are the session and project stores; the rest are the server's own services. */
export function systemServices({ store, projects, projectVisible, agentSkillsDir, skillsManager, automations, mcpServers, vaultNames, projectFacts, engines, createAgent }) {
  const own = (profileId) => Object.entries(store.all()).filter(([, entry]) => entry && entry.profileId === profileId && !entry.archived && entry.assistant !== "shell");
  const addSkill = async (scope, { name, content, files }) => {
    await skillsManager.create(scope, 0, { name, content });
    for (const file of files) await skillsManager.writeFile(scope, 0, name, file.path, { base64: file.base64 });
  };
  return {
    projects: (profileId) => Object.entries(projects.all()).filter(([id]) => projectVisible(profileId, id)).map(([id, project]) => ({ id, name: project.name })),
    agents: (profileId) => own(profileId).map(([id, entry]) => ({
      id: entry.agentId || id, name: entry.name || id, description: entry.description || "", engine: entry.assistant, model: entry.model || "", effort: entry.engineEffort || "",
      fullAccess: Boolean(entry.yolo || entry.permissionMode === "full" || entry.screenControl), projectId: entry.projectId || null, skillsDir: agentSkillsDir(entry.agentId || id),
    })),
    // Shared and project skills. An account's or one agent's own folder is not offered here.
    skills: async (profileId) => (await skillsManager.list()).scopes
      .filter((scope) => ["global", "engine"].includes(scope.kind) || (scope.kind === "project" && projectVisible(profileId, scope.id.slice("project:".length))))
      .flatMap((scope) => scope.skills.filter((skill) => !skill.linked).map((skill) => ({ id: `${scope.id}/${skill.root}/${skill.name}`, name: skill.name, label: scope.kind === "global" ? "" : scope.label, dir: path.join(scope.roots[skill.root].path, skill.name) }))),
    automations: (profileId) => automations.list(profileId),
    webhookSecrets: (profileId) => automations.webhookSecrets(profileId),
    mcpServers: () => mcpServers.list(),
    vaultEntries: async (projectId) => (await vaultNames(projectId)).entries.map((entry) => entry.service),
    facts: (profileId, projectId) => projectFacts.list(projectId, profileId),
    engines,
    existing: async (profileId) => ({
      skills: await Promise.all((await fs.readdir(skillsManager.globalRoot, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory())
        .map(async (entry) => ({ name: entry.name, text: await fs.readFile(path.join(skillsManager.globalRoot, entry.name, "SKILL.md"), "utf8").catch(() => "") }))),
      automations: automations.list(profileId),
      agents: own(profileId).map(([, entry]) => ({ name: entry.name, description: entry.description })),
    }),
    createSkill: (skill) => addSkill("global", skill),
    createAutomation: (profileId, input) => automations.create(profileId, input),
    // Supervised whatever the file said: an agent created without a mode would have full access.
    createAgent: async (profileId, { effort, ...input }) => (await createAgent({ ...input, description: input.description || "Imported agent", engineEffort: effort, permissionMode: "supervised", engineStrict: true, profileId })).agent,
    createAgentSkill: (agentId, skill) => addSkill(`agent:${agentId}`, skill),
    createFact: (profileId, projectId, fact) => projectFacts.set(projectId, fact, { profileId, isPerson: true, name: "System import" }),
  };
}
