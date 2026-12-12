// SPDX-License-Identifier: AGPL-3.0-only
import os from "node:os";
import path from "node:path";
import { folderName } from "../agent-directory.js";
import { createDirectoryAllowed } from "../directory-access.js";
import { matchProject } from "../project-sandbox.js";
import { assistantLabel } from "../sessions/assistants.js";
import { opensShell } from "../tmux.js";
import { PROJECT_PATTERN } from "./project-id.js";

export const FULL_ACCESS_REFUSAL = "Full access (no command approval) is for administrators or accounts they allow.";

// Seen but not changeable answers 403; unseen stays 404 so the caller never learns it exists.
export function refusal(visible, refused, hidden) {
  return Object.assign(new Error(visible ? refused : hidden), { statusCode: visible ? 403 : 404 });
}

// Workspace, project, module, and session access assertions, plus project command-sandbox policy and profile limits.
export function createWorkspacePolicy({
  adminDisabledEngines,
  dataDir,
  getGitRemote,
  moduleStore,
  profileService,
  projectOwned,
  projectSetup,
  projectVisible,
  projectWritable,
  projectIsolated = () => false,
  projects,
  scopedProjects,
  scratchOwner,
  sessionOwned,
  sessionVisible,
  sessionWritable,
  store,
  workspaceRoot,
}) {
  const pendingClones = new Map();

  function moduleOwned(profileId, moduleId) {
    const mod = moduleStore.get(moduleId);
    return Boolean(mod && projectVisible(profileId, mod.projectId));
  }

  // Starting, configuring, or removing a module requires write access to its project; read access is enough to view it.
  function moduleWritable(profileId, moduleId) {
    const mod = moduleStore.get(moduleId);
    return Boolean(mod && projectWritable(profileId, mod.projectId));
  }

  function assertSessionWritable(profileId, id) {
    if (!sessionWritable(profileId, id)) {
      throw refusal(sessionVisible(profileId, id), "This agent is shared with you as read-only.", "Agent not found.");
    }
  }

  function assertSessionOwned(profileId, id) {
    if (!sessionOwned(profileId, id)) {
      throw refusal(sessionVisible(profileId, id), "Only the agent owner can modify it.", "Agent not found.");
    }
  }

  function assertModuleWritable(profileId, id) {
    if (!moduleWritable(profileId, id)) {
      throw refusal(moduleOwned(profileId, id), "This module is shared with you as read-only.", "Module not found.");
    }
  }

  function assertProjectOwned(profileId, id) {
    if (!PROJECT_PATTERN.test(id) || !projectOwned(profileId, id)) {
      throw refusal(
        PROJECT_PATTERN.test(id) && projectVisible(profileId, id),
        "Only the project's owner can modify it.",
        "Project not found.",
      );
    }
  }

  function projectRootOf(project) {
    if (project.rootPath) return project.rootPath;
    if (profileService.isAdmin(project.profileId) && folderName(project.name)) {
      return path.join(workspaceRoot, folderName(project.name));
    }
    return null;
  }

  // Project whose folders hold `dir` (root, agents' folders, worktrees), for command isolation. Broad folders never count.
  function commandPolicy(dir) {
    const broad = new Set([os.homedir(), workspaceRoot, dataDir, path.parse(dataDir).root].map((item) => path.resolve(item)));
    const entries = new Map();
    for (const [id, project] of Object.entries(projects.all())) {
      const rootPath = projectRootOf(project);
      const folders = projectSetup.commandFolders(id).filter((item) => !broad.has(item));
      entries.set(id, {
        id,
        project,
        rootPath,
        folders,
        dirs: [rootPath, ...folders].filter((item) => item && !broad.has(path.resolve(item))),
      });
    }
    for (const session of Object.values(store.all())) {
      const entry = session.projectId && session.cwd ? entries.get(session.projectId) : null;
      if (entry && !broad.has(path.resolve(session.cwd))) entry.dirs.push(session.cwd);
    }
    // A repository being cloned for a new project: not saved yet, untrusted like every new project.
    for (const [rootPath, id] of pendingClones) {
      entries.set(id, { id, project: { trustedCommands: false }, rootPath, folders: [], dirs: [rootPath] });
    }
    const match = matchProject([...entries.values()], dir);
    if (!match) return null;
    const { entry, base } = match;
    return {
      // Isolated agents write this project's hooks and scripts: running those on the machine would undo their isolation.
      trusted: entry.project.trustedCommands === true && !projectIsolated(entry.id),
      rootPath: entry.rootPath,
      extra: [base, ...entry.folders],
      readable: [getGitRemote().mirrorOf(entry.id)],
    };
  }

  // Working directory for an agent: a member stays inside writable projects, their own agents, and scratch folders.
  function directoryAllowed(profileId, directory) {
    return createDirectoryAllowed({
      isAdmin: (id) => profileService.isAdmin(id),
      allProjects: () => projects.all(),
      projectRootOf,
      projectWritable,
      allSessions: () => store.all(),
      dataDir,
      scratchOwner,
      workspaceRoot,
    })(profileId, directory);
  }

  // An agent of this account may (re)start here: the folder is still allowed, and so is write access to the project.
  function launchAllowed(profileId, { cwd = null, projectId = null } = {}) {
    if (profileService.isAdmin(profileId)) return true;
    if (projectId && projects.get(projectId) && !projectWritable(profileId, projectId)) return false;
    return directoryAllowed(profileId, cwd);
  }

  function assertLaunchAllowed(profileId, target) {
    if (!launchAllowed(profileId, target)) {
      throw Object.assign(
        new Error("This folder or project is no longer open to your account: the agent cannot restart."),
        { statusCode: 403 },
      );
    }
  }

  function assertDirectoryAllowed(profileId, directory) {
    if (directoryAllowed(profileId, directory)) return;
    throw Object.assign(
      new Error("This folder is not in your projects. Choose a folder in a project you can edit."),
      { statusCode: 403 },
    );
  }

  function writableProjects(profileId) {
    return Object.fromEntries(Object.entries(scopedProjects(profileId)).filter(([id]) => projectWritable(profileId, id)));
  }

  // Allowed engines and max agent count configured by the admin for this account (replacing an agent does not add one).
  function assertProfileLimits(profileId, assistant, replaceId = null) {
    const fail = (message) => {
      throw Object.assign(new Error(message), { statusCode: 403 });
    };
    const engine = assistant === "claude-design" ? "claude" : assistant;
    if (!profileService.can(profileId, "agents")) {
      fail("Agents are not enabled for your account: an administrator has to allow them.");
    }
    if (opensShell(assistant) && !profileService.can(profileId, "terminal")) {
      fail("The machine terminal is for administrators only.");
    }
    if (!profileService.engineAllowed(profileId, engine)) {
      fail(`${assistantLabel(assistant)} is not allowed for your account. Ask an administrator.`);
    }
    if (!replaceId && engine !== "shell" && adminDisabledEngines().includes(engine)) {
      fail(`${assistantLabel(assistant)} is disabled on this instance. An administrator can enable it again in Administration > Engines.`);
    }
    const max = profileService.get(profileId)?.limits?.maxAgents;
    if (max === null || max === undefined) return;
    const owned = Object.entries(store.all())
      .filter(([id, entry]) => id !== replaceId && entry?.profileId === profileId && !entry.archived)
      .length;
    if (owned >= max) {
      fail(`Limit reached: ${max} agent${max === 1 ? "" : "s"} for your account. Archive an agent or ask an administrator.`);
    }
  }

  return {
    assertDirectoryAllowed,
    assertLaunchAllowed,
    assertModuleWritable,
    assertProfileLimits,
    assertProjectOwned,
    assertSessionOwned,
    assertSessionWritable,
    commandPolicy,
    directoryAllowed,
    launchAllowed,
    moduleOwned,
    moduleWritable,
    pendingClones,
    projectRootOf,
    writableProjects,
  };
}
