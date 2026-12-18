// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { normalizeProjectLayout } from "../../../packages/shared/project-layout.js";
import { validPermissionMode } from "../../../packages/shared/permission-modes.js";
import { PRESET_PERMISSION_MODE, SECRET_MODES, autoModeRules, finishRules, nativeAutoMode, projectPreset, projectSecretMode, validPreset } from "../../../packages/shared/agent-guardrails.js";
import { isShared, normalizeSharing, sharingFromLegacy } from "../access-control.js";
import { folderName } from "../agent-directory.js";
import { repositoryStopHook } from "../agent-guardrails.js";
import { PROJECT_MODES } from "../own-agent-isolation.js";
import { strictSandboxOf } from "../net-gate.js";
import { TASK_MODES } from "../board-service.js";
import { IMAGE_EXTENSIONS } from "../project-logo.js";
import { insidePath } from "../real-path.js";
import { validPrefix } from "../task-lifecycle.js";
import { reviewSettings } from "../task-review.js";

const BUDGET_CADENCES = new Set(["monthly", "yearly", "weekly", "once"]);
const BUDGET_KINDS = new Set(["subscription", "recurring"]);
const MAX_BUDGET_NAME_CHARS = 100;
const MAX_BUDGET_CATEGORY_CHARS = 50;
const MAX_BUDGET_NOTES_CHARS = 200;
const MAX_PROJECT_NAME_CHARS = 80;
const MAX_MEMBER_FOLDER_ATTEMPTS = 100;

export const forbidden = (message) => Object.assign(new Error(message), { statusCode: 403 });

export function normalizeBudgetItem(item) {
  if (!item || typeof item !== "object") return null;
  const name = String(item.name || "").trim().slice(0, MAX_BUDGET_NAME_CHARS);
  if (!name) return null;
  const amount = Math.max(0, Math.round((Number(item.amount) || 0) * 100) / 100);
  const cadence = BUDGET_CADENCES.has(item.cadence) ? item.cadence : "monthly";
  const kind = BUDGET_KINDS.has(item.kind) ? item.kind : "recurring";
  const defaultCategory = kind === "subscription" ? "SaaS subscription" : "Hosting / Cloud";
  const category = String(item.category || defaultCategory).trim().slice(0, MAX_BUDGET_CATEGORY_CHARS);
  const billingDay = item.billingDay ? Math.min(31, Math.max(1, Number.parseInt(item.billingDay, 10))) : null;
  const notes = String(item.notes || "").trim().slice(0, MAX_BUDGET_NOTES_CHARS);
  const active = item.active !== false;
  const id = item.id && /^item-[a-z0-9-]+$/.test(item.id)
    ? item.id
    : `item-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const createdAt = item.createdAt || new Date().toISOString();
  return { id, name, amount, cadence, kind, category, billingDay, notes, active, createdAt };
}

export function normalizeProjectBudget(raw) {
  if (!raw || typeof raw !== "object") return { items: [] };
  const items = Array.isArray(raw.items) ? raw.items.map(normalizeBudgetItem).filter(Boolean) : [];
  return { items };
}

// Project serialization, input validation, and member project root allocation.
export function createProjectPayloadService({
  managerView,
  primaryProfileId,
  profileService,
  projectAccessLevel,
  projectImages,
  workspaceRoot,
}) {
  function projectPayload(id, project, profileId = project.profileId || primaryProfileId) {
    const owner = profileService.resolve(project.profileId);
    const version = project.updatedAt ? `&v=${encodeURIComponent(project.updatedAt)}` : "";
    const ownerId = project.profileId || primaryProfileId;
    return {
      id,
      ...project,
      budget: project.budget || { items: [] },
      layouts: undefined,
      layout: project.layouts?.[profileId] ? normalizeProjectLayout(project.layouts[profileId]) : null,
      canEdit: ownerId === profileId,
      trustedCommands: project.trustedCommands === true,
      agentIsolation: PROJECT_MODES.includes(project.agentIsolation) ? project.agentIsolation : null,
      strictSandbox: strictSandboxOf(project),
      permissionPreset: projectPreset(project),
      nativeAutoMode: nativeAutoMode({}, project),
      agentSecrets: projectSecretMode(project),
      finishRules: finishRules(project.finishRules),
      // The rules may describe the owner's infrastructure: people the project is shared with do not see them.
      autoMode: ownerId === profileId ? autoModeRules(project.autoMode) : undefined,
      // Only the owner edits guardrails; the check reads the repository's Claude settings.
      ownStopHook: ownerId === profileId ? repositoryStopHook(project.rootPath) : undefined,
      manager: managerView(id),
      access: projectAccessLevel(profileId, id),
      sharing: ownerId === profileId ? project.sharing : undefined,
      owner: { id: owner.id, name: owner.name },
      logoUrl: `/api/projects/${encodeURIComponent(id)}/logo?profile=${encodeURIComponent(ownerId)}&s=192${version}`,
    };
  }

  // Member project directory: keep existing root or allocate a fresh folder under workspaceRoot.
  // An existing folder may belong to another account; adopting it would expose its files to the member's agent.
  async function memberProjectRoot(requested, current, name) {
    const kept = current.rootPath ? path.resolve(current.rootPath) : null;
    if (requested && requested === kept) return kept;
    if (!requested && kept) return kept;
    if (requested) {
      if (requested === workspaceRoot || !insidePath(requested, workspaceRoot)) {
        throw forbidden("Un projet de membre vit dans un dossier neuf du dossier projets.");
      }
      if (await fs.lstat(requested).catch(() => null)) {
        throw forbidden("This folder already exists. Choose a new folder name for this project.");
      }
      await fs.mkdir(requested, { recursive: true });
      return requested;
    }
    const base = path.join(workspaceRoot, folderName(name) || "projet");
    for (let index = 1; index < MAX_MEMBER_FOLDER_ATTEMPTS; index += 1) {
      const candidate = index === 1 ? base : `${base}-${index}`;
      if (await fs.lstat(candidate).catch(() => null)) continue;
      await fs.mkdir(candidate, { recursive: true });
      return candidate;
    }
    throw new Error("No available folder for this project.");
  }

  async function projectInput(body, current = {}, { projectId = null } = {}) {
    const name = body?.name === undefined ? current.name : String(body.name).trim().slice(0, MAX_PROJECT_NAME_CHARS);
    if (!name) throw new Error("Project name required.");
    const requestedRoot = body?.rootPath === undefined ? current.rootPath : body.rootPath;
    const member = !profileService.isAdmin(current.profileId || body?.profileId || primaryProfileId);
    // Relative names and ~/... are resolved against workspaceRoot and created when missing inside it.
    const wantedRoot = requestedRoot
      ? path.resolve(workspaceRoot, String(requestedRoot).trim().replace(/^~(?=$|\/)/, os.homedir()))
      : null;
    const rootPath = member ? await memberProjectRoot(wantedRoot, current, name) : wantedRoot;
    if (rootPath) {
      let stat = await fs.stat(rootPath).catch(() => null);
      if (!stat && (rootPath === workspaceRoot || rootPath.startsWith(`${workspaceRoot}${path.sep}`))) {
        await fs.mkdir(rootPath, { recursive: true });
        stat = await fs.stat(rootPath);
      }
      if (!stat) throw new Error(`Folder not found: ${rootPath}`);
      if (!stat.isDirectory()) throw new Error("Invalid project folder.");
    }
    const ownerId = current.profileId || body?.profileId || null;
    let sharing = current.sharing || { mode: "private", users: [] };
    if (body?.sharing !== undefined) {
      sharing = normalizeSharing(body.sharing, { ownerId, knownProfile: (id) => Boolean(profileService.get(id)) });
    } else if (body?.shared !== undefined && Boolean(body.shared) !== isShared(sharing)) {
      const activeIds = profileService.list().filter((profile) => !profile.disabled).map((profile) => profile.id);
      sharing = sharingFromLegacy(Boolean(body.shared), ownerId, activeIds);
    }
    const shared = isShared(sharing);
    const todoTracking = body?.todoTracking === undefined ? current.todoTracking !== false : Boolean(body.todoTracking);
    let logoPath = current.logoPath || null;
    if (body?.logoPath !== undefined) {
      if (body.logoPath === null || body.logoPath === "") {
        logoPath = null;
      } else {
        const resolvedLogo = path.resolve(String(body.logoPath));
        // Only image files from the project are allowed: logos are served directly.
        if (!IMAGE_EXTENSIONS.has(path.extname(resolvedLogo).toLowerCase())) {
          throw new Error("The logo must be an image.");
        }
        const allowed = [rootPath, ...(projectId ? projectImages.roots(projectId) : [])].filter(Boolean);
        if (member && !allowed.some((dir) => insidePath(resolvedLogo, dir))) {
          throw forbidden("The logo must be an image in the project folder.");
        }
        const stat = await fs.stat(resolvedLogo);
        if (!stat.isFile()) throw new Error("Logo file not found.");
        logoPath = resolvedLogo;
      }
    }
    const budget = body?.budget !== undefined ? normalizeProjectBudget(body.budget) : (current.budget || { items: [] });
    // A preset sets the default mode of new agents; the mode alone is still accepted from older clients.
    const permissionPreset = body?.permissionPreset === undefined ? validPreset(current.permissionPreset) : validPreset(body.permissionPreset);
    const defaultPermissionMode = body?.permissionPreset !== undefined && permissionPreset
      ? PRESET_PERMISSION_MODE[permissionPreset]
      : body?.defaultPermissionMode === undefined
        ? validPermissionMode(current.defaultPermissionMode)
        : validPermissionMode(body.defaultPermissionMode);
    const agentSecrets = SECRET_MODES.includes(body?.agentSecrets) ? body.agentSecrets : projectSecretMode(current);
    const projectFinishRules = body?.finishRules === undefined ? (current.finishRules ? finishRules(current.finishRules) : null) : finishRules(body.finishRules);
    const autoMode = body?.autoMode === undefined ? (current.autoMode ? autoModeRules(current.autoMode) : null) : autoModeRules(body.autoMode);
    const taskMode = body?.taskMode === undefined
      ? current.taskMode ?? null
      : body.taskMode === null || TASK_MODES.includes(body.taskMode)
        ? body.taskMode
        : current.taskMode ?? null;
    const prefix = body?.ticketPrefix === undefined
      ? current.ticketPrefix ?? null
      : body.ticketPrefix ? String(body.ticketPrefix).trim().toUpperCase() : null;
    if (prefix && !validPrefix(prefix)) {
      throw new Error("Invalid ticket prefix. Use 1 to 10 letters or digits, starting with a letter.");
    }
    const taskReview = body?.taskReview === undefined ? current.taskReview ?? null : body.taskReview === null ? null : reviewSettings({ ...(current.taskReview || {}), ...body.taskReview });
    return {
      ...current,
      name,
      rootPath,
      sharing,
      shared,
      todoTracking,
      logoPath,
      budget,
      defaultPermissionMode,
      permissionPreset,
      agentSecrets,
      finishRules: projectFinishRules,
      autoMode,
      taskMode,
      ticketPrefix: prefix,
      taskReview,
      updatedAt: new Date().toISOString(),
    };
  }

  return { memberProjectRoot, projectInput, projectPayload };
}
