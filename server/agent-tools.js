// SPDX-License-Identifier: AGPL-3.0-only
import { PERMISSION_MODES, permissionModeOf, validPermissionMode } from "../shared/permission-modes.js";
import { PLAN_INSTRUCTION } from "../shared/plan-mode.js";
import { NOTES_LIMIT } from "./agent-memory.js";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { projectExecFile } from "./project-exec.js";
import { promisify } from "node:util";
import { agentIdentity } from "./agent-identity.js";
import { assertEngineAllowed, engineAllowed, resolveModel, RESTRICTABLE_ENGINES } from "./agent-restrictions.js";
import { GENERIC_ENGINES } from "./engine-registry.js";
import { missionActive } from "./autonomy.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;

function cleanString(value, limit = 50000) {
  return String(value || "").trim().slice(0, limit);
}

export function resolveProjectId(raw, projects) {
  if (!raw || !projects) return null;
  const target = String(raw).trim();
  if (!target) return null;

  // 1. Clé exacte dans projects (ex: project-abc123)
  if (projects.get && projects.get(target)) return target;

  const all = projects.all ? Object.entries(projects.all()) : [];
  // 2. Recherche par ID insensible à la casse
  const byId = all.find(([id]) => id.toLowerCase() === target.toLowerCase());
  if (byId) return byId[0];

  // 3. Recherche par nom exact insensible à la casse (ex: "Atlas")
  const byExactName = all.find(([, p]) => p.name && p.name.trim().toLowerCase() === target.toLowerCase());
  if (byExactName) return byExactName[0];

  // 4. Recherche par inclusion insensible à la casse (ex: "atlas" dans "Atlas.dev")
  const byIncludes = all.find(([, p]) => p.name && (
    p.name.toLowerCase().includes(target.toLowerCase()) ||
    target.toLowerCase().includes(p.name.toLowerCase())
  ));
  if (byIncludes) return byIncludes[0];

  return null;
}

// resolve() already hid agents the caller cannot see: one it sees but does not own answers 403.
const notOwner = () => Object.assign(new Error("Seul le propriétaire de l'agent peut le modifier."), { statusCode: 403 });

export class AgentCommunicationService {
  // access : règles de partage du serveur (lecture, écriture, propriété, dossiers). Le serveur le fournit toujours.
  constructor({ tmux, store, projects = null, handover = null, agentStatus = null, workspaceRoot = process.cwd(), projectFiles = null, memory = null, projectSetup = null, access = null } = {}) {
    this.tmux = tmux;
    this.access = access;
    this.projectSetup = projectSetup;
    this.store = store;
    this.projects = projects;
    this.handover = handover;
    this.agentStatus = agentStatus;
    this.workspaceRoot = workspaceRoot;
    this.projectFiles = projectFiles;
    this.memory = memory;
  }

  async list({ profileId = null, withStatus = true } = {}) {
    const rawSessions = await this.tmux.list();
    const visible = rawSessions.filter((session) => {
      if (!session.managed) return false;
      if (!profileId) return true;
      if (this.access) return this.access.sessionVisible(profileId, session.id);
      // Sans règles injectées (outils autonomes, tests) : anciens drapeaux de partage.
      if (session.profileId === profileId || session.shared) return true;
      const stored = this.store ? this.store.get(session.id) : null;
      if (stored?.shared) return true;
      const project = (stored?.projectId || session.projectId) && this.projects ? this.projects.get(stored?.projectId || session.projectId) : null;
      return Boolean(project && (project.profileId === profileId || project.shared));
    });

    const enriched = await Promise.all(visible.map(async (session) => {
      const stored = this.store ? this.store.get(session.id) : null;
      const project = stored?.projectId && this.projects ? this.projects.get(stored.projectId) : null;
      let status = { state: "available", label: "Disponible" };
      if (this.agentStatus && withStatus) {
        try {
          const visibleText = await this.tmux.captureVisible(session.id).catch(() => "");
          status = this.agentStatus.status(session.id, visibleText, session, stored || {});
        } catch { /* fallback status */ }
      }

      const identity = agentIdentity(session.id, stored || session, this.store);
      return {
        id: identity.agentId,
        sessionId: session.id,
        aliases: identity.agentAliases,
        name: stored?.name || session.name || session.id,
        assistant: session.assistant,
        projectId: stored?.projectId || null,
        projectName: project?.name || null,
        cwd: session.cwd,
        status: status.state || "available",
        statusLabel: status.label || "Disponible",
        activityAt: session.activityAt,
        favorite: this.access?.pinned && profileId ? Boolean(this.access.pinned(profileId, session.id, stored || {})) : Boolean(stored?.favorite),
        description: stored?.description || session.description || null,
      };
    }));

    return enriched.sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || b.activityAt.localeCompare(a.activityAt));
  }

  async resolve(query, { profileId = null } = {}) {
    const target = cleanString(query, 120);
    if (!target) throw new Error("Nom, ID ou projet de l agent cible requis.");

    // Résoudre un nom n'a pas besoin de lire l'écran de chaque agent: c'était l'essentiel de la lenteur de read/send.
    const agents = await this.list({ profileId, withStatus: false });
    if (!agents.length) throw new Error("Aucun agent actif dans Noyau.");

    const normalized = target.toLowerCase();

    // 1. Exact ID
    const byId = agents.filter((a) => [a.id, a.sessionId, ...a.aliases].some((id) => id.toLowerCase() === normalized));
    if (byId.length > 1) throw new Error(`Identifiant agent ambigu : « ${target} ».`);
    if (byId.length === 1) return byId[0];
    // An unknown or inaccessible ID must never fall through to name/project guessing.
    if (/^noyau-/i.test(target) || this.store?.get(target)) throw new Error(`Agent introuvable pour « ${target} ».`);

    // 2. Exact Name
    const byName = agents.find((a) => a.name.toLowerCase() === normalized);
    if (byName) return byName;

    // 3. Exact Project Name
    const byProject = agents.find((a) => a.projectName && a.projectName.toLowerCase() === normalized);
    if (byProject) return byProject;

    // 4. Fuzzy Name contains or matches
    const byNameIncludes = agents.find((a) => a.name.toLowerCase().includes(normalized) || normalized.includes(a.name.toLowerCase()));
    if (byNameIncludes) return byNameIncludes;

    // 5. Fuzzy Project Name
    const byProjectIncludes = agents.find((a) => a.projectName && (a.projectName.toLowerCase().includes(normalized) || normalized.includes(a.projectName.toLowerCase())));
    if (byProjectIncludes) return byProjectIncludes;

    // 6. CWD matching
    const byCwd = agents.find((a) => a.cwd && (path.basename(a.cwd).toLowerCase() === normalized || a.cwd.toLowerCase().includes(normalized)));
    if (byCwd) return byCwd;

    const availableNames = agents.map((a) => `« ${a.name} » (${a.assistant}${a.projectName ? `, projet ${a.projectName}` : ""})`).join(", ");
    throw Object.assign(new Error(`Agent introuvable pour « ${target} ». Agents actifs : ${availableNames}`), { statusCode: 404 });
  }

  async context(query, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const stored = this.store ? this.store.get(agent.sessionId) : null;

    let messages = [];
    if (this.handover) {
      try {
        messages = await this.handover.messages({
          assistant: agent.assistant,
          threadId: stored?.threadId,
          agentSessionId: stored?.agentSessionId,
          claudeAccountId: stored?.claudeAccountId,
          cwd: agent.cwd,
        });
      } catch { /* messages optionnels */ }
    }

    let visibleTail = "";
    try {
      visibleTail = await this.tmux.captureVisible(agent.sessionId).catch(() => "");
    } catch { /* tail optionnel */ }

    let git = null;
    if (agent.cwd) {
      try {
        const { stdout: branch } = await execFileAsync("git", ["branch", "--show-current"], { cwd: agent.cwd, timeout: 3000 });
        const { stdout: lastCommit } = await execFileAsync("git", ["log", "-1", "--oneline"], { cwd: agent.cwd, timeout: 3000 });
        const { stdout: status } = await execFileAsync("git", ["status", "-s"], { cwd: agent.cwd, timeout: 3000 });
        git = {
          branch: branch.trim(),
          lastCommit: lastCommit.trim(),
          status: status.trim().slice(0, 1500),
        };
      } catch { /* pas de git ou erreur */ }
    }

    let projectFiles = [];
    if (this.projectFiles && agent.projectId) {
      try {
        projectFiles = await this.projectFiles.list(agent.projectId);
      } catch { /* fichiers optionnels */ }
    }

    return {
      agent,
      messages: messages.slice(-15),
      visibleTail: visibleTail.split("\n").slice(-40).join("\n").trim(),
      git,
      projectFiles,
    };
  }

  async send(query, { message, callerSessionId = null, callerName = null, profileId = null } = {}) {
    const text = cleanString(message, 50000);
    if (!text) throw new Error("Message à transmettre requis.");

    const target = await this.resolve(query, { profileId });
    if (profileId && this.access && !this.access.sessionWritable(profileId, target.sessionId)) throw new Error(`« ${target.name} » est partagé avec toi en lecture seule : tu ne peux pas lui écrire.`);

    let callerTitle = callerName || null;
    if (!callerTitle && callerSessionId && this.store) {
      const caller = this.store.get(callerSessionId);
      if (caller?.name) {
        const project = caller.projectId && this.projects ? this.projects.get(caller.projectId) : null;
        callerTitle = `${caller.name}${project?.name ? ` (Projet ${project.name})` : ""}`;
      }
    }
    if (!callerTitle) callerTitle = "un autre agent Noyau";

    const formatted = `[Message inter-agent de « ${callerTitle} »]:\n${text}`;
    // L'utilisateur ecrit dans cet agent: le message part des qu'il a envoye son prompt,
    // l'appelant n'attend pas.
    // Brouillon en cours ou envoi précédent en file: l'appelant n'attend jamais plus de quelques secondes.
    let held = Boolean(this.tmux.inputGate?.busy(target.sessionId) || this.tmux.submitQueues?.has(target.sessionId));
    const delivery = this.tmux.submit(target.sessionId, formatted);
    delivery.catch((error) => console.warn(`[agent-tools] message différé vers ${target.id} perdu: ${error.message}`));
    if (!held) {
      let timer;
      const outcome = await Promise.race([delivery.then(() => "sent"), new Promise((resolve) => { timer = setTimeout(() => resolve("held"), this.deliveryWaitMs ?? 5_000); })]).finally(() => clearTimeout(timer));
      held = outcome === "held";
    }

    return {
      success: true,
      held,
      target: {
        id: target.id,
        sessionId: target.sessionId,
        name: target.name,
        assistant: target.assistant,
        project: target.projectName,
        cwd: target.cwd,
      },
      message: text,
      formatted,
    };
  }

  // Plusieurs agents d'un coup sur un sujet: chacun connaît le sujet, ses coéquipiers et à qui rendre compte.
  async createTeam({ topic, members, assistant = null, model = null, projectId = null, cwd = null, worktree = false, callerSessionId = null, callerName = null, reportCommand = null, capPercent = null, profileId = null, planFirst = false }) {
    topic = String(topic || "").trim();
    members = (Array.isArray(members) ? members : []).map((member) => ({ name: String(member?.name || "").trim().slice(0, 60), task: String(member?.task || "").trim().slice(0, 4000), assistant: ["claude", "codex", "antigravity"].includes(member?.assistant) ? member.assistant : null }));
    if (!topic || members.length < 2 || members.length > 8 || members.some((member) => !member.name)) throw new Error("Équipe invalide : un sujet et 2 à 8 agents nommés.");
    if (new Set(members.map((member) => member.name.toLowerCase())).size !== members.length) throw new Error("Deux coéquipiers ont le même nom.");
    // Plafond vérifié avant de lancer quoi que ce soit.
    if (capPercent !== null && capPercent !== undefined && capPercent !== "" && !this.teams) throw new Error("Plafond d'équipe indisponible.");
    this.teams?.constructor.validCap?.(capPercent);
    const lead = callerName || callerSessionId || "le fondateur";
    const created = [];
    for (const member of members) {
      const mates = members.filter((other) => other !== member).map((other) => `« ${other.name} »${other.task ? ` (${other.task.slice(0, 120)})` : ""}`).join(", ");
      const prompt = [
        `Sujet commun de l'équipe : ${topic}`,
        member.task ? `Ton rôle : ${member.task}` : null,
        `Coéquipiers lancés en même temps : ${mates}. Coordonne-toi avec eux via noyau-agent send plutôt que de refaire leur part.`,
        planFirst ? `${PLAN_INSTRUCTION} Le fondateur valide depuis Noyau ; préviens ${lead} que ton plan attend sa validation.` : null,
        callerSessionId ? `À la fin, envoie un compte rendu court à ${lead}${reportCommand ? ` (${reportCommand} send ${callerSessionId} "...")` : ""}.` : "À la fin, résume ton travail en quelques lignes pour le fondateur.",
      ].filter(Boolean).join("\n");
      const result = await this.create({ name: member.name, assistant: member.assistant || assistant, model: member.assistant && member.assistant !== assistant ? null : model, projectId, projectName: projectId, cwd, prompt, description: `Équipe « ${topic.slice(0, 60)} » : ${member.task.slice(0, 80) || member.name}`, worktree, callerSessionId, callerName, profileId });
      created.push({ id: result.agent?.id, name: result.agent?.name, assistant: result.agent?.assistant, projectId: result.agent?.projectId || null, worktree: result.worktree || null });
    }
    // L'interface regroupe les coéquipiers sous leur sujet commun.
    const teamTag = { id: `team-${Date.now().toString(36)}`, name: topic.slice(0, 60) };
    for (const member of created) if (member.id && this.store?.get(member.id)) await this.store.set(member.id, { ...this.store.get(member.id), team: teamTag });
    const cap = this.teams?.constructor.validCap?.(capPercent) ?? null;
    const team = cap && this.teams ? await this.teams.create({ topic, projectId: created[0]?.projectId || projectId, members: created, capPercent: cap, profileId }) : null;
    return { success: true, topic, agents: created, team: team ? { id: team.id, capPercent: team.capPercent } : null };
  }

  async create({
    name = null,
    assistant = null,
    model = null,
    projectId = null,
    projectName = null,
    cwd = null,
    prompt = null,
    yolo = null,
    permissionMode = null,
    projectLogo = null,
    description = null,
    callerSessionId = null,
    callerName = null,
    profileId = null,
    fork = null,
    worktree = false,
    repositories = null,
    planFirst = false,
    // Internal only (not exposed over HTTP): resume a rewritten Claude transcript, and launch on given engine accounts.
    resumeFrom = null,
    claudeAccountId = null,
    codexAccountId = null,
    engineAccountId = null,
  } = {}) {
    let caller = null;
    // Fork: le nouvel agent reprend tout le fil d'un agent existant (même moteur, dossier et compte), puis diverge.
    let parent = null, forkFrom = null;
    if (fork) {
      const source = await this.resolve(fork, { profileId });
      this.assertOwned(source, profileId);
      parent = this.store?.get(source.sessionId) || null;
      forkFrom = parent?.assistant === "claude" ? parent.agentSessionId : parent?.assistant === "codex" ? parent.threadId : null;
      if (!forkFrom) throw new Error(`Fork impossible : « ${source.name} » n'a pas encore de fil Claude ou Codex enregistré.`);
      assistant = parent.assistant; model = model || parent.model || null; cwd = cwd || parent.cwd; projectId = projectId || parent.projectId || null;
    }
    // Resume: a Claude thread written by Noyau itself (a promoted subagent), forked so the copy stays untouched.
    if (resumeFrom) {
      if (fork) throw new Error("Reprise et fork ne se combinent pas.");
      if (!/^[0-9a-f-]{8,64}$/i.test(String(resumeFrom.sessionId || ""))) throw new Error("Reprise impossible : identifiant de fil invalide.");
      forkFrom = String(resumeFrom.sessionId);
      assistant = "claude";
      claudeAccountId = resumeFrom.claudeAccountId || claudeAccountId;
    }
    if (callerSessionId && this.store) {
      caller = this.store.get(callerSessionId) || null;
      // Un agent d'un autre compte ne prête ni son projet, ni son dossier, ni ses réglages.
      if (caller && profileId && caller.profileId !== profileId) caller = null;
    }

    const requestedProject = projectId || projectName || null;
    let targetProjectId = this.visibleProjectId(requestedProject, profileId);
    if (requestedProject && !targetProjectId) throw new Error(`Projet « ${requestedProject} » introuvable. Projets existants : ${this.projectList(profileId)}`);
    if (targetProjectId && profileId && this.access && !this.access.projectWritable(profileId, targetProjectId)) throw new Error("Ce projet est partagé avec toi en lecture seule : tu ne peux pas y créer d'agent.");
    if (!targetProjectId && caller?.projectId) {
      targetProjectId = caller.projectId;
    }

    const project = targetProjectId && this.projects ? this.projects.get(targetProjectId) : null;

    let targetCwd = cwd ? path.resolve(cwd) : null;
    if (targetCwd && profileId && this.access?.assertDirectory) this.access.assertDirectory(profileId, targetCwd);
    if (!targetCwd) {
      if (caller?.cwd) {
        targetCwd = path.resolve(caller.cwd);
      } else if (project?.rootPath) {
        targetCwd = path.resolve(project.rootPath);
      } else {
        // Un membre sans projet part d'un brouillon plutôt que de la racine commune des projets.
        const own = profileId && this.access?.defaultDirectory ? await this.access.defaultDirectory(profileId, name) : null;
        targetCwd = path.resolve(own || this.workspaceRoot);
      }
    }

    let targetYolo = true;
    let targetMode = null;
    if (validPermissionMode(permissionMode)) {
      targetMode = permissionMode;
      targetYolo = targetMode === "full";
    } else if (typeof yolo === "boolean") {
      targetYolo = yolo;
    } else if (caller) {
      targetYolo = caller.yolo ?? caller.runningYolo ?? true;
      // Un agent lancé par un autre hérite de son mode, pas seulement du booléen.
      targetMode = permissionModeOf({ ...caller, yolo: targetYolo });
    } else if (validPermissionMode(project?.defaultPermissionMode)) {
      targetMode = project.defaultPermissionMode;
      targetYolo = targetMode === "full";
    }
    // A child never gets more than its creator: otherwise a supervised agent spawns a full-access one in a single call.
    if (caller) {
      const ceiling = permissionModeOf({ ...caller, yolo: caller.yolo ?? caller.runningYolo ?? false });
      const wanted = targetMode || (targetYolo ? "full" : "supervised");
      if (PERMISSION_MODES.indexOf(wanted) > PERMISSION_MODES.indexOf(ceiling)) {
        targetMode = ceiling;
        targetYolo = ceiling === "full";
      }
    }

    let targetAssistant = assistant ? String(assistant).trim().toLowerCase() : null;
    if (!targetAssistant && caller?.assistant) {
      targetAssistant = caller.assistant;
    }
    // L'agent créé hérite de la restriction de son créateur: sinon l'interdiction se contourne en un appel.
    const inherited = caller?.restrictions || null;
    if (!targetAssistant || ![...["codex", "claude", "claude-design", "antigravity", "shell"], ...GENERIC_ENGINES.filter((id) => !["custom", "acp"].includes(id))].includes(targetAssistant)) {
      if (assistant && inherited) assertEngineAllowed(inherited, targetAssistant);
      targetAssistant = inherited ? RESTRICTABLE_ENGINES.find((engine) => engineAllowed(inherited, engine)) : "codex";
    }
    if (inherited && !assistant && !engineAllowed(inherited, targetAssistant)) targetAssistant = RESTRICTABLE_ENGINES.find((engine) => engineAllowed(inherited, engine));
    assertEngineAllowed(inherited, targetAssistant);
    if (profileId && this.access?.assertLimits) this.access.assertLimits(profileId, targetAssistant);
    const requestedModel = model == null || model === "" ? null : String(model).trim();
    if (requestedModel && !/^[a-zA-Z0-9._:/-]{1,100}$/.test(requestedModel)) {
      throw new Error("Modèle invalide : identifiant attendu (ex: claude-3-5-sonnet-20241022, o3-mini, gpt-4o, gemini-2.5-pro).");
    }
    const targetModel = resolveModel(inherited, targetAssistant, requestedModel, { strict: true });

    let targetName = name ? String(name).trim().slice(0, 60) : null;
    if (!targetName) {
      const prefix = targetAssistant === "claude" ? "Claude" : targetAssistant === "antigravity" ? "Antigravity" : targetAssistant === "codex" ? "Codex" : "Agent";
      targetName = `${prefix} ${project?.name || "Sub"}`;
    }

    // Dossier git séparé: plusieurs agents d'un même dépôt travaillent sans écraser les fichiers des autres.
    // worktree null : réglage du projet (noyau.json defaultWorktree, puis réglages).
    const wantWorktree = worktree ?? (this.projectSetup ? await this.projectSetup.defaultWorktree({ projectId: targetProjectId, cwd: targetCwd }) : false);
    let isolated = null;
    if (wantWorktree && !forkFrom) {
      isolated = this.projectSetup
        ? await this.projectSetup.createWorktree({ projectId: targetProjectId, cwd: targetCwd, name: targetName, prompt: prompt || "", repositories: Array.isArray(repositories) ? repositories : null })
        : await createAgentWorktree(targetCwd, targetName);
      targetCwd = isolated.cwd;
    }
    const initialPrompt = [prompt ? cleanString(prompt, 50000) : null, planFirst && prompt && !String(prompt).includes(PLAN_INSTRUCTION) ? PLAN_INSTRUCTION : null, isolated ? worktreePrompt(isolated) : null].filter(Boolean).join("\n\n") || null;
    const finalDescription = description ? cleanString(description, 1000) : (
      initialPrompt ? `Créé par ${caller?.name || callerName || "agent"} : ${initialPrompt.slice(0, 100)}` : `Agent ${project?.name || ""}`
    );

    const targetProjectLogo = typeof projectLogo === "boolean"
      ? projectLogo
      : Boolean(targetProjectId || caller?.projectLogo);

    const session = await this.tmux.create({
      name: targetName,
      assistant: targetAssistant,
      model: targetModel,
      cwd: targetCwd,
      prompt: initialPrompt,
      yolo: targetYolo,
      permissionMode: targetMode,
      projectLogo: targetProjectLogo,
      projectId: targetProjectId,
      profileId: profileId || caller?.profileId || null,
      shared: Boolean(project?.shared || caller?.shared),
      description: finalDescription,
      ...(forkFrom ? { forkFrom } : {}),
      ...Object.fromEntries(Object.entries({ claudeAccountId: parent?.claudeAccountId || claudeAccountId, codexAccountId, engineAccountId }).filter(([, value]) => value)),
      ...(inherited ? { restrictions: inherited } : {}),
      // Sa consommation compte dans le plafond de la mission qui l'a créé.
      ...(caller?.missionParent || missionActive(caller?.autonomy) ? { missionParent: caller.missionParent || callerSessionId } : {}),
    });
    if (isolated && this.projectSetup) {
      this.projectSetup.adopt(isolated.scope, session.id);
      // Gardé pour la fin de tour (runOnSettle) et le retrait du dossier.
      const record = this.store?.get(session.id);
      if (record) await this.store.set(session.id, { ...record, worktree: { path: isolated.path, branch: isolated.branch, base: isolated.base, repositories: isolated.repositories } });
    }

    return {
      success: true,
      agent: {
        id: agentIdentity(session.id, session).agentId,
        sessionId: session.id,
        name: session.name,
        assistant: session.assistant,
        model: targetModel || null,
        projectId: session.projectId,
        projectName: project?.name || null,
        cwd: session.cwd,
        yolo: session.yolo,
        permissionMode: permissionModeOf(session),
        prompt: initialPrompt,
        ...(parent ? { forkedFrom: parent.name } : {}),
        ...(isolated ? { worktree: isolated.path, branch: isolated.branch, ...(isolated.repositories?.length > 1 ? { repositories: isolated.repositories.map((repo) => repo.rel || repo.name) } : {}), ...(isolated.scripts ? { scripts: isolated.scripts } : {}), ...(isolated.warnings?.length ? { warnings: isolated.warnings } : {}) } : {}),
        state: session.agentState,
      },
    };
  }

  async assignProject(query, projectTarget, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    this.assertOwned(agent, profileId);
    const targetProjectId = this.visibleProjectId(projectTarget, profileId);
    if (!targetProjectId) throw new Error(`Projet « ${projectTarget} » introuvable. Projets existants : ${this.projectList(profileId)}`);
    if (profileId && this.access && !this.access.projectWritable(profileId, targetProjectId)) throw new Error("Ce projet est partagé avec toi en lecture seule.");
    const current = this.store ? this.store.get(agent.sessionId) : null;
    if (!current) throw new Error("Agent introuvable dans le store.");
    const project = this.projects.get(targetProjectId);
    const updated = {
      ...current,
      projectId: targetProjectId,
      projectLogo: current.projectLogo !== false,
      shared: Boolean(project?.shared || current.shared),
    };
    await this.store.set(agent.sessionId, updated);
    return {
      success: true,
      agent: {
        id: agent.id,
        name: current.name,
        projectId: targetProjectId,
        projectName: project?.name || null,
      },
    };
  }

  assertOwned(agent, profileId) {
    if (profileId && this.store?.get(agent.sessionId)?.profileId !== profileId) throw new Error(`« ${agent.name} » appartient à un autre compte : seul son propriétaire peut faire cela.`);
  }

  // Projet désigné par id ou nom, parmi ceux que ce compte voit seulement.
  visibleProjectId(raw, profileId) {
    if (!raw || !this.projects) return null;
    if (!profileId || !this.access) return resolveProjectId(raw, this.projects);
    const visible = Object.fromEntries(Object.entries(this.projects.all()).filter(([id]) => this.access.projectVisible(profileId, id)));
    return resolveProjectId(raw, { get: (id) => visible[id] || null, all: () => visible });
  }

  projectList(profileId) {
    if (!this.projects?.all) return "";
    return Object.entries(this.projects.all()).filter(([id]) => !profileId || !this.access || this.access.projectVisible(profileId, id)).map(([id, p]) => `« ${p.name} » (${id})`).join(", ") || "aucun";
  }

  async stop(query, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    this.assertOwned(agent, profileId);
    if (this.store && this.store.get(agent.sessionId)?.core) {
      throw new Error("Agent de base du Noyau: non supprimable.");
    }
    await this.tmux.kill(agent.sessionId);
    return {
      success: true,
      stopped: agent.id,
      name: agent.name,
    };
  }

  // Explicit repair for historical IDs whose predecessor metadata was deleted by old switches.
  async addAlias(query, alias, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const current = this.store?.get(agent.sessionId);
    if (!current) throw new Error("Agent introuvable.");
    if (profileId && current.profileId !== profileId) throw notOwner();
    if (typeof alias !== "string" || !/^noyau-[a-zA-Z0-9_-]{1,74}$/.test(alias)) throw new Error("Alias agent invalide.");
    const normalized = alias.toLowerCase();
    for (const [sessionId, entry] of Object.entries(this.store.all())) {
      if (sessionId === agent.sessionId) continue;
      const identity = agentIdentity(sessionId, entry, this.store);
      if ([sessionId, identity.agentId, ...identity.agentAliases].some((id) => id.toLowerCase() === normalized)) throw new Error("Identifiant déjà attribué à un autre agent.");
    }
    const identity = agentIdentity(agent.sessionId, { ...current, agentAliases: [...(current.agentAliases || []), alias] }, this.store);
    await this.store.set(agent.sessionId, { ...current, ...identity });
    return { success: true, id: identity.agentId, sessionId: agent.sessionId, aliases: identity.agentAliases };
  }

  // Rename keeps the stable id, aliases and memory: only the display name changes.
  async rename(query, name, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const current = this.store?.get(agent.sessionId);
    if (!current) throw new Error("Agent introuvable.");
    if (profileId && current.profileId !== profileId) throw notOwner();
    const next = String(name ?? "").trim().slice(0, 60);
    if (!next) throw new Error("Nom requis.");
    const lower = next.toLowerCase();
    for (const [sessionId, entry] of Object.entries(this.store.all())) {
      if (sessionId === agent.sessionId || entry?.profileId !== current.profileId) continue;
      if (String(entry?.name || "").trim().toLowerCase() === lower) throw new Error(`Nom « ${next} » déjà porté par un autre agent.`);
    }
    await this.store.set(agent.sessionId, { ...current, name: next });
    return { success: true, id: agent.id, sessionId: agent.sessionId, previousName: current.name || null, name: next };
  }

  async memoryUsage(query, { profileId = null } = {}) {
    if (!this.memory) throw new Error("Mémoire agent indisponible.");
    const agent = await this.resolve(query, { profileId });
    const state = await this.memory.read(agent.sessionId, this.store.get(agent.sessionId));
    return { used: state.notes.length, limit: NOTES_LIMIT };
  }

  async memoryNotes(query, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    return this.memory.listNotes(agent.sessionId, this.store.get(agent.sessionId));
  }

  async mutateMemoryNote(query, id, options, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    if (profileId && this.store.get(agent.sessionId)?.profileId !== profileId) throw notOwner();
    const state = await this.memory.mutateNote(agent.sessionId, { ...options, id });
    return { ...state, text: this.memory.render(state) };
  }

  async memoryHistory(query, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    return { versions: await this.memory.history(agent.sessionId, this.store.get(agent.sessionId)) };
  }

  async memoryVersion(query, versionId, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    return this.memory.readVersion(agent.sessionId, versionId, this.store.get(agent.sessionId));
  }

  async deleteMemoryVersion(query, versionId, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const metadata = this.store.get(agent.sessionId);
    if (profileId && metadata?.profileId !== profileId) throw notOwner();
    return this.memory.deleteVersion(agent.sessionId, versionId, metadata);
  }

  async restoreMemory(query, versionId, { profileId = null, revision } = {}) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("Révision mémoire requise pour restaurer.");
    const agent = await this.resolve(query, { profileId });
    const metadata = this.store.get(agent.sessionId);
    if (profileId && metadata?.profileId !== profileId) throw notOwner();
    const version = await this.memory.readVersion(agent.sessionId, versionId, metadata);
    const state = await this.memory.writeNotes(agent.sessionId, { text: version.notes, revision, restore: true, restoreRecords: version.noteRecords, restoreArchive: version.archivedNotes });
    return { ...state, text: this.memory.render(state) };
  }

  async readMemory(query, { profileId = null } = {}) {
    if (!this.memory) throw new Error("Mémoire agent indisponible.");
    const agent = await this.resolve(query, { profileId });
    const metadata = this.store.get(agent.sessionId);
    await this.memory.prepare(agent.sessionId, metadata);
    const state = await this.memory.read(agent.sessionId, metadata);
    return { ...state, text: this.memory.render(state) };
  }

  async writeMemory(query, options, { profileId = null } = {}) {
    if (!this.memory) throw new Error("Mémoire agent indisponible.");
    const agent = await this.resolve(query, { profileId });
    if (profileId && this.store.get(agent.sessionId)?.profileId !== profileId) throw notOwner();
    let state;
    try { state = await this.memory.writeNotes(agent.sessionId, options); }
    catch (error) {
      // Note refusée car la mémoire est pleine: on la compacte puis on réessaie une fois.
      if (!options?.append || !/32 000/.test(error.message)) throw error;
      // Si le résumé échoue, la note passe quand même: les plus anciennes vont aux archives au lieu de tout refuser.
      if (this.memory.compactor) await this.memory.compactNotes(agent.sessionId).catch(() => {});
      state = await this.memory.writeNotes(agent.sessionId, { ...options, revision: undefined, archiveOverflow: true });
    }
    if (options?.append && this.memory.compactor && state.notes.length >= NOTES_LIMIT * 0.85) void this.memory.compactNotes(agent.sessionId).catch(() => {});
    return { ...state, text: this.memory.render(state) };
  }

  async compactMemory(query, { profileId = null } = {}) {
    if (!this.memory) throw new Error("Mémoire agent indisponible.");
    const agent = await this.resolve(query, { profileId });
    if (profileId && this.store.get(agent.sessionId)?.profileId !== profileId) throw notOwner();
    return this.memory.compactNotes(agent.sessionId, this.store.get(agent.sessionId), { minLength: 0 });
  }
}

export function worktreePrompt(isolated) {
  const lines = [`Tu travailles dans un dossier git séparé (${isolated.path}) sur la branche ${isolated.branch}${isolated.base ? `, créée depuis ${isolated.base}` : ""}. Commite sur cette branche ; ne touche pas au dossier principal du dépôt. Pour livrer, pousse la branche et préviens qui t'a lancé.`];
  if (isolated.repositories?.length > 1) lines.push(`Ce dossier regroupe ${isolated.repositories.length} dépôts, chacun sur la branche ${isolated.branch} : ${isolated.repositories.map((repo) => repo.rel && repo.rel !== "." ? repo.rel : repo.name).join(", ")}. Commite et pousse dans chaque dépôt modifié.`);
  if (isolated.scripts?.failed) lines.push(`Le script de préparation « ${isolated.scripts.failed.name} » a échoué (code ${isolated.scripts.failed.exitCode}) : vérifie-le avant de commencer.`);
  for (const warning of isolated.warnings || []) lines.push(warning);
  return lines.join("\n");
}

// git worktree frère du dépôt (.noyau-worktrees/<dépôt>-<agent>), branche agent/<agent> depuis HEAD.
export async function createAgentWorktree(cwd, name, run = execFileAsync) {
  const top = (await run("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 5000 }).catch(() => ({ stdout: "" }))).stdout.trim();
  if (!top) throw new Error("Dossier séparé impossible : ce dossier n'est pas un dépôt git.");
  const base = (await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: top, timeout: 5000 })).stdout.trim();
  const slug = String(name || "agent").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "agent";
  const root = path.join(path.dirname(top), ".noyau-worktrees");
  await fs.mkdir(root, { recursive: true });
  let suffix = "", attempt = 0, target, branch;
  while (true) {
    branch = `agent/${slug}${suffix}`; target = path.join(root, `${path.basename(top)}-${slug}${suffix}`);
    const taken = await fs.stat(target).then(() => true, () => false) || await run("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: top, timeout: 5000 }).then(() => true, () => false);
    if (!taken) break;
    suffix = `-${++attempt + 1}`;
    if (attempt > 20) throw new Error("Dossier séparé impossible : trop de dossiers du même nom.");
  }
  await run("git", ["worktree", "add", "-b", branch, target, "HEAD"], { cwd: top, timeout: 60000 });
  // Relu par l'écran de relecture: fusionner vers la branche d'origine, pas une devinée.
  await run("git", ["config", `branch.${branch}.noyauBase`, base], { cwd: top, timeout: 5000 }).catch(() => {});
  return { path: target, branch, base, cwd: path.join(target, path.relative(top, path.resolve(cwd))) };
}
