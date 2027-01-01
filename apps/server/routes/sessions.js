// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isShared, normalizeSharing } from "../access-control.js";
import { suggestAgentDescription } from "../agent-description.js";
import { resolveAgentDirectory } from "../agent-directory.js";
import { allowedLevels, assertEngineAllowed, closestLevel, normalizeRestrictions } from "../agent-restrictions.js";
import { worktreePrompt } from "../agent-tools.js";
import { AUTONOMY_ASSISTANTS, missionActive, newAutonomy } from "../autonomy.js";
import { validSessionId } from "../tmux.js";
import { effectivePermissionMode, permissionModeOf, resolvePermissionMode, validPermissionMode } from "../../../packages/shared/permission-modes.js";
import { PRESET_PERMISSION_MODE, validPreset } from "../../../packages/shared/agent-guardrails.js";

const GUARDRAIL_REFUSAL = "Only a person can change an agent's guardrails, from Noyau.";
import { assistantLabel } from "../sessions/assistants.js";
import { createRouter } from "./router.js";

const SESSIONS_CACHE_FRESH_MS = 1_500;
const SESSIONS_CACHE_MAX_STALE_MS = 30_000;
const MAX_SESSION_NAME_CHARS = 60;
const MAX_SESSION_DESCRIPTION_CHARS = 1_000;
const CONVERSATIONAL_ASSISTANTS = new Set(["codex", "claude", "antigravity"]);
const PERMISSION_ASSISTANTS = new Set(["codex", "claude", "claude-design", "antigravity"]);

// Fields a caller may set on creation; the rest (resumed thread, transcript, engine account, alias...) is internal.
const SESSION_CREATE_FIELDS = [
  "assistant",
  "name",
  "description",
  "model",
  "cwd",
  "prompt",
  "permissionMode",
  "permissionPreset",
  "yolo",
  "customCommand",
  "projectLogo",
  "projectId",
  "scratch",
  "favorite",
  "shared",
  "autonomy",
  "restrictions",
  "worktree",
  "replaceId",
  "todoId",
];

function pickCreateFields(body) {
  return Object.fromEntries(
    SESSION_CREATE_FIELDS
      .filter((key) => body?.[key] !== undefined)
      .map((key) => [key, body[key]]),
  );
}

// Core session lifecycle routes: listing, conversation view, creation, metadata updates, logo, and interrupt.
export function sessionRoutes({
  FULL_ACCESS_REFUSAL,
  assertDirectoryAllowed,
  assertProfileLimits,
  assertSessionOwned,
  assertSessionWritable,
  buildSessionsResponse,
  conversationService,
  dataDir,
  engineEntry,
  heavyReads,
  installedAssistants,
  agentStop,
  localLlm,
  logoUrl,
  profileService,
  projectImages,
  projectLogos,
  projectSetup,
  projectVisible,
  projectWritable,
  projects,
  refusal,
  reviveAgent,
  scratchDirectory,
  sessionHandover,
  sessionOwned,
  sessionVisible,
  signInScreen,
  submitIds,
  onPersonMessage = () => {},
  store,
  taskLifecycle,
  ticketToStart,
  tmux,
  usage,
  workspaceRoot,
}) {
  const router = createRouter();

  router.get("/api/sessions/:id/conversation", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) {
        return response.status(404).json({ error: "Agent not found." });
      }
      const { promise, waited } = conversationService.getMemoized({
        profileId: request.profile.id,
        sessionId: id,
        limit: request.query.limit,
      });
      const { timing, ...body } = await promise;
      response.set("Cache-Control", "no-store");
      response.set("Server-Timing", waited ? `memo;dur=${(performance.now() - waited).toFixed(1)}` : timing);
      response.json(body);
    } catch (error) {
      next(error);
    }
  });

  // Save a user-provided secret into a 0600 private file (24h TTL) so it never enters chat history.
  router.post("/api/sessions/:id/secret-input", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) {
        return response.status(404).json({ error: "Agent not found." });
      }
      assertSessionWritable(request.profile.id, id);
      const value = typeof request.body?.value === "string" ? request.body.value.trim() : "";
      if (!value || value.length > 16_384) {
        return response.status(400).json({ error: "Invalid secret value." });
      }
      const dir = path.join(dataDir, "secret-inputs");
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      // Best-effort 24h TTL pruning of older secret files.
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      const existing = await fs.readdir(dir).catch(() => []);
      await Promise.all(existing.map(async (name) => {
        const full = path.join(dir, name);
        const stat = await fs.stat(full).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) await fs.unlink(full).catch(() => {});
      }));
      const file = path.join(dir, `${id}-${crypto.randomBytes(6).toString("hex")}.secret`);
      await fs.writeFile(file, `${value}\n`, { mode: 0o600 });
      const label = typeof request.body?.label === "string" ? request.body.label.trim().slice(0, 80) : "";
      const prompt = label
        ? `Saved "${label}" securely to private file ${file} (chmod 0600, auto-deleted in 24h). Read it from there and never display its value.`
        : `Saved secret securely to private file ${file} (chmod 0600, auto-deleted in 24h). Read it from there and never display its value.`;
      response.set("Cache-Control", "no-store").json({ ok: true, path: file, prompt });
    } catch (error) {
      next(error);
    }
  });

  // Send without an open conversation (incoming shares or the crash screen).
  router.post("/api/sessions/:id/message", async (request, response, next) => {
    try {
      let id = request.params.id;
      // Archived for inactivity while its conversation was still on this screen: the message brings it back.
      if (validSessionId(id)) id = await reviveAgent(id, request.profile.id) || id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) {
        return response.status(404).json({ error: "Agent not found." });
      }
      assertSessionWritable(request.profile.id, id);
      const text = typeof request.body?.text === "string" ? request.body.text.trim() : "";
      if (!text || text.length > 20_000) return response.status(400).json({ error: "Invalid message." });
      if (await signInScreen?.(id)) return response.status(409).json({ error: "Finish signing in to the agent before sending a message." });
      // The same submitId as on the live link: a message that reached both ways is typed once.
      const claim = await submitIds.claim(id, request.body?.submitId);
      let isWaiting = false;
      let isDraft = false;
      if (claim) {
        onPersonMessage(request, id, request.profile.id);
        try {
          const outcome = await tmux.submit(id, text, { force: true, byPerson: true, durable: true, sender: { profileId: request.profile.id }, steer: request.body?.steer === true, onSaved: claim.keep });
          isWaiting = Boolean(outcome?.isWaiting);
          isDraft = Boolean(outcome?.isDraft);
          await claim.settle(true);
        } catch (error) {
          await claim.settle(false);
          throw error;
        }
      }
      response.set("Cache-Control", "no-store").json({ ok: true, ...(isWaiting ? { waiting: true } : {}), ...(isDraft ? { draft: true } : {}), ...(id === request.params.id ? {} : { sessionId: id }) });
    } catch (error) {
      next(error);
    }
  });

  // Pin or unpin a message in a conversation (persisted on session metadata, synced across devices).
  router.post("/api/sessions/:id/pins", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) {
        return response.status(404).json({ error: "Agent not found." });
      }
      assertSessionWritable(request.profile.id, id);
      const session = store.get(id);
      if (!session) return response.status(404).json({ error: "Agent not found." });
      const messageId = String(request.body?.messageId || "").trim().slice(0, 120);
      if (!messageId) return response.status(400).json({ error: "Invalid message id." });
      const current = Array.isArray(session.pinnedMessages) ? session.pinnedMessages : [];
      const exists = current.some((item) => item.id === messageId);
      let nextPins;
      if (exists) {
        nextPins = current.filter((item) => item.id !== messageId);
      } else {
        const entry = {
          id: messageId,
          at: request.body?.at || null,
          direction: request.body?.direction === "in" ? "in" : "out",
          preview: String(request.body?.preview || "").replace(/\s+/g, " ").trim().slice(0, 220),
          pinnedAt: new Date().toISOString(),
        };
        nextPins = [entry, ...current].slice(0, 50);
      }
      await store.set(id, { ...session, pinnedMessages: nextPins });
      conversationService.invalidate(id);
      response.json({ pinnedMessages: nextPins, pinned: !exists });
    } catch (error) {
      next(error);
    }
  });

  // The pinned message with its neighbours, for a pin older than what the conversation loads.
  router.get("/api/sessions/:id/pins/:pinId/messages", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) {
        return response.status(404).json({ error: "Agent not found." });
      }
      const pin = (store.get(id)?.pinnedMessages || []).find((item) => item.id === request.params.pinId);
      response.set("Cache-Control", "no-store").json({ messages: pin ? await conversationService.messagesAroundPin(id, pin) : [] });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/sessions/:id/pins/:pinId", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) {
        return response.status(404).json({ error: "Agent not found." });
      }
      assertSessionWritable(request.profile.id, id);
      const session = store.get(id);
      if (!session) return response.status(404).json({ error: "Agent not found." });
      const pinId = String(request.params.pinId || "");
      const current = Array.isArray(session.pinnedMessages) ? session.pinnedMessages : [];
      const nextPins = current.filter((item) => item.id !== pinId);
      await store.set(id, { ...session, pinnedMessages: nextPins });
      conversationService.invalidate(id);
      response.json({ pinnedMessages: nextPins });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/sessions", async (request, response, next) => {
    try {
      const payload = await heavyReads.get(
        `sessions|${request.profile.id}`,
        () => buildSessionsResponse(request.profile.id),
        { fresh: SESSIONS_CACHE_FRESH_MS, maxStale: SESSIONS_CACHE_MAX_STALE_MS },
      );
      response.json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/sessions/suggest-description", async (request, response, next) => {
    try {
      const name = String(request.query?.name || "").trim();
      const assistant = String(request.query?.assistant || "").trim();
      const cwd = String(request.query?.cwd || "").trim();
      const projectId = String(request.query?.projectId || "").trim();
      const project = projectId && projectVisible(request.profile?.id, projectId) ? projects.get(projectId) : null;
      const description = await suggestAgentDescription({
        name,
        assistant,
        cwd,
        projectName: project?.name || null,
        localLlm,
      });
      response.json({ description });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const body = pickCreateFields(request.body);
      request.body = body;
      // Replacing an agent means taking it over (id, memory, conversation): only its owner may do so.
      if (body.replaceId !== undefined) {
        const isOwned = typeof body.replaceId === "string"
          && validSessionId(body.replaceId)
          && sessionOwned(profileId, body.replaceId);
        if (!isOwned) {
          const seen = typeof body.replaceId === "string"
            && validSessionId(body.replaceId)
            && sessionVisible(profileId, body.replaceId);
          return response.status(seen ? 403 : 404).json({
            error: seen ? "Only the agent's owner can replace it." : "Agent not found.",
          });
        }
      }
      // Agent started on a ticket: works on the ticket branch and binds the task from the first turn.
      const ticket = body.todoId ? await ticketToStart(request, body.todoId) : null;
      if (ticket && !body.projectId) body.projectId = ticket.todo.projectId;
      if (ticket && !String(body.prompt || "").trim()) body.prompt = ticket.prompt;
      if (body.projectId && !projectVisible(profileId, body.projectId)) {
        throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      }
      const replacedProject = body.replaceId ? store.get(body.replaceId)?.projectId || null : undefined;
      if (body.projectId && body.projectId !== replacedProject && !projectWritable(profileId, body.projectId)) {
        throw refusal(projectVisible(profileId, body.projectId), "This project is shared with you as read-only.", "Project not found.");
      }
      assertProfileLimits(profileId, body.assistant, body.replaceId);
      if ((body.permissionMode === "full" || body.yolo === true) && !profileService.can(profileId, "fullAccess")) {
        throw Object.assign(new Error(FULL_ACCESS_REFUSAL), { statusCode: 403 });
      }
      // An agent must not start another agent with looser guardrails than its project's.
      if (body.permissionPreset != null && (request.agentSessionId || request.apiTokenId)) throw Object.assign(new Error(GUARDRAIL_REFUSAL), { statusCode: 403 });
      const permissionPreset = validPreset(body.permissionPreset);
      if (permissionPreset && !validPermissionMode(body.permissionMode)) body.permissionMode = PRESET_PERMISSION_MODE[permissionPreset];
      if (body.cwd) {
        const resolvedCwd = path.resolve(workspaceRoot, String(body.cwd).trim().replace(/^~(?=$|\/)/, os.homedir()));
        assertDirectoryAllowed(profileId, resolvedCwd);
      }
      if (installedAssistants[body.assistant] === false) {
        throw new Error(`${assistantLabel(body.assistant)} is not installed on this machine.`);
      }
      const project = body.projectId ? projects.get(body.projectId) : null;
      const shared = body.shared === undefined ? Boolean(project?.shared) : Boolean(body.shared);
      // Instant description via heuristics: the local LLM refines it after the response instead of delaying creation.
      const typedDescription = body.description?.trim();
      const describe = (llm) => suggestAgentDescription({
        name: body.name,
        assistant: body.assistant,
        model: body.model,
        cwd: body.cwd,
        projectName: project?.name || null,
        localLlm: llm,
      });
      const description = typedDescription || await describe(null);
      const projectLogo = body.projectLogo !== undefined ? Boolean(body.projectLogo) : Boolean(body.projectId);
      // Thread without a project: separate scratch directory, convertible into a project later.
      // Without a project or directory, a non-admin member starts in a scratch directory so they never land in another user's folder.
      const memberScratch = !project && !body.cwd && !profileService.isAdmin(profileId);
      const cwd = (body.scratch || memberScratch) && !project && !body.cwd
        ? await scratchDirectory(dataDir, body.name, undefined, undefined, profileService.isAdmin(profileId) ? null : profileId)
        : await resolveAgentDirectory({ cwd: body.cwd, name: body.name, project, workspaceRoot });
      // Check the resolved directory as well, not only the typed one.
      assertDirectoryAllowed(profileId, cwd);

      const wantsAutonomy = body.autonomy?.enabled === true;
      if (wantsAutonomy && !AUTONOMY_ASSISTANTS.includes(body.assistant)) {
        throw new Error("Autonomy is available only for Claude and Codex agents.");
      }
      if (wantsAutonomy && body.autonomy.watch?.projectIds?.some((id) => !projectVisible(profileId, id))) {
        throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      }
      const restrictions = normalizeRestrictions(body.restrictions);
      assertEngineAllowed(restrictions, body.assistant);
      if (wantsAutonomy && body.autonomy.level !== undefined && !allowedLevels(restrictions, body.assistant).includes(body.autonomy.level)) {
        throw new Error(`Niveau interdit pour cet agent : ${body.autonomy.level}.`);
      }
      if (wantsAutonomy && body.autonomy.mission?.text?.trim() && !body.projectId) {
        throw new Error("A mission must belong to a project: its progress and figures live there.");
      }
      // Missing level falls back to the closest allowed level to "normal"; mission runs its first cycle right away.
      const autonomy = wantsAutonomy
        ? newAutonomy(
          { ...body.autonomy, level: closestLevel(restrictions, body.assistant, body.autonomy.level) },
          Date.now(),
          { firstCycleAt: Date.now() },
        )
        : null;
      const resolvedMode = resolvePermissionMode({
        permissionMode: body.permissionMode,
        yolo: typeof body.yolo === "boolean" ? body.yolo : undefined,
        projectDefault: project?.defaultPermissionMode,
        assistant: body.assistant,
        fallback: "supervised",
      });
      // Shared project defaulting to full access: a member without that right starts supervised.
      const permissionMode = resolvedMode === "full" && !profileService.can(profileId, "fullAccess") ? "supervised" : resolvedMode;
      // Isolated worktree: requested explicitly, or from project defaultWorktree setting when omitted.
      const wantWorktree = typeof body.worktree === "boolean"
        ? body.worktree
        : await projectSetup.defaultWorktree({ projectId: body.projectId || null, cwd });
      const isolated = wantWorktree && !body.replaceId
        ? await projectSetup.createWorktree({
          projectId: body.projectId || null,
          cwd,
          name: body.name || body.assistant || "agent",
          prompt: body.prompt || "",
          branch: ticket?.branch || null,
        })
        : null;
      const ticketNote = ticket && !isolated
        ? `Travaille sur la branche \`${ticket.branch}\` : \`git switch ${ticket.branch} 2>/dev/null || git switch -c ${ticket.branch}\` avant de modifier quoi que ce soit.`
        : null;
      const prompt = isolated
        ? [body.prompt, worktreePrompt(isolated)].filter(Boolean).join("\n\n")
        : [body.prompt, ticketNote].filter(Boolean).join("\n\n") || body.prompt;
      const session = await tmux.create({
        ...body,
        prompt,
        permissionMode,
        permissionPreset: permissionPreset || undefined,
        yolo: permissionMode === "full",
        claudeAccountId: null,
        newClaudeSessionId: null,
        cwd: isolated?.cwd || cwd,
        projectLogo,
        description,
        profileId,
        shared,
        autonomy,
        restrictions,
      });
      if (isolated) {
        projectSetup.adopt(isolated.scope, session.id);
        const record = store.get(session.id);
        if (record) {
          await store.set(session.id, {
            ...record,
            worktree: { path: isolated.path, branch: isolated.branch, base: isolated.base, repositories: isolated.repositories },
          });
        }
      }
      if (body.scratch && !project && store.get(session.id)) {
        await store.set(session.id, { ...store.get(session.id), scratch: true });
      }
      if (ticket) {
        await taskLifecycle
          .take(ticket.runtime.todoService, ticket.runtime.profileId, ticket.todo, session.id, { branch: isolated?.branch || ticket.branch })
          .catch((error) => console.warn(`Ticket ${ticket.todo.id}: ${error.message}`));
      }
      response.status(201).json({
        session: { ...session, scratch: Boolean(store.get(session.id)?.scratch) },
        ...(isolated ? { worktree: { path: isolated.path, branch: isolated.branch, scripts: isolated.scripts, warnings: isolated.warnings } } : {}),
      });
      if (!typedDescription && localLlm) {
        describe(localLlm).then(async (better) => {
          const record = store.get(session.id);
          if (better && better !== description && record?.description === description) {
            await store.set(session.id, { ...record, description: better });
          }
        }).catch(() => {});
      }
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/sessions/:id/logo", async (request, response, next) => {
    try {
      const session = store.get(request.params.id);
      if (!session?.projectLogo || !sessionVisible(request.profile.id, request.params.id)) {
        return response.status(404).end();
      }
      const file = (session.projectId ? await projectImages.logoFile(session.projectId) : null)
        || await projectLogos.find(session.cwd).catch(() => null);
      if (!file) return response.status(204).end();
      // Revalidated each time (304 when unchanged): a logo found in the repository changes without the project changing.
      response.setHeader("Cache-Control", "private, no-cache");
      response.vary("Cookie");
      response.vary("Authorization");
      const roots = session.projectId ? projectImages.logoRoots(session.projectId, file) : [session.cwd];
      if (!await projectImages.sendLogo(response, file, roots)) {
        response.status(204).end();
      }
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/sessions/:id", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const id = request.params.id;
      assertSessionOwned(profileId, id);
      const session = (await tmux.list()).find((item) => item.id === id);
      const current = store.get(id);
      if (!session?.managed || !current) throw new Error("Noyau session not found.");
      const name = request.body?.name === undefined ? current.name : String(request.body.name).trim().slice(0, MAX_SESSION_NAME_CHARS);
      if (!name) throw new Error("Name required.");
      const yoloCapable = PERMISSION_ASSISTANTS.has(session.assistant) || Boolean(engineEntry(session.assistant)?.capabilities?.yolo);
      const presetChange = request.body?.permissionPreset !== undefined;
      if (presetChange && (request.agentSessionId || request.apiTokenId)) throw Object.assign(new Error(GUARDRAIL_REFUSAL), { statusCode: 403 });
      const permissionPreset = presetChange ? validPreset(request.body.permissionPreset) : validPreset(current.permissionPreset);
      // Picking a preset without a mode sets the matching mode; null goes back to the project's preset.
      if (presetChange && permissionPreset && !validPermissionMode(request.body?.permissionMode)) request.body.permissionMode = PRESET_PERMISSION_MODE[permissionPreset];
      const requestedMode = validPermissionMode(request.body?.permissionMode)
        || (request.body?.yolo === undefined
          ? permissionModeOf(current)
          : (request.body.yolo ? "full" : (permissionModeOf(current) === "full" ? "supervised" : permissionModeOf(current))));
      const explicitFull = request.body?.permissionMode === "full" || request.body?.yolo === true;
      if (explicitFull && !profileService.can(profileId, "fullAccess")) {
        throw Object.assign(new Error(FULL_ACCESS_REFUSAL), { statusCode: 403 });
      }
      const allowedMode = requestedMode === "full" && !profileService.can(profileId, "fullAccess") ? "supervised" : requestedMode;
      const permissionMode = session.assistant === "shell"
        ? "supervised"
        : effectivePermissionMode(session.assistant, allowedMode, { yolo: yoloCapable });
      const yolo = permissionMode === "full";
      const projectLogo = request.body?.projectLogo === undefined ? Boolean(current.projectLogo) : Boolean(request.body.projectLogo);
      const projectId = request.body?.projectId === undefined ? current.projectId || null : request.body.projectId || null;
      const favorite = request.body?.favorite === undefined ? Boolean(current.favorite) : Boolean(request.body.favorite);
      // Agents outside a project carry their own sharing (people and access level); `shared` mirrors it for older clients.
      const sharing = request.body?.sharing !== undefined
        ? normalizeSharing(request.body.sharing, { ownerId: current.profileId, knownProfile: (pid) => Boolean(profileService.get(pid)) })
        : request.body?.shared !== undefined
          ? (request.body.shared ? { mode: "everyone", access: "write", users: [] } : { mode: "private", users: [] })
          : current.sharing;
      const shared = sharing ? isShared(sharing) : Boolean(current.shared);
      const todoTracking = request.body?.todoTracking === undefined ? current.todoTracking !== false : Boolean(request.body.todoTracking);
      const description = request.body?.description === undefined
        ? (current.description || null)
        : (String(request.body.description).trim().slice(0, MAX_SESSION_DESCRIPTION_CHARS) || null);
      if (projectId && !projectVisible(profileId, projectId)) {
        throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      }
      if (projectId && projectId !== (current.projectId || null) && !projectWritable(profileId, projectId)) {
        throw refusal(projectVisible(profileId, projectId), "This project is shared with you as read-only.", "Project not found.");
      }
      if (current.core && projectId !== (current.projectId || null)) {
        throw new Error("This core Noyau agent stays in its project. Disable it in Settings to move it.");
      }
      if (!projectId && missionActive(current.autonomy)) {
        throw new Error("A mission must stay linked to a project, which holds its progress and figures.");
      }
      const assistant = request.body?.assistant;
      if (assistant && assistant !== session.assistant) {
        if (!CONVERSATIONAL_ASSISTANTS.has(assistant) || !CONVERSATIONAL_ASSISTANTS.has(session.assistant)) {
          throw new Error("Switching is limited to conversational agents.");
        }
        if (installedAssistants[assistant] === false) {
          throw new Error(`${assistantLabel(assistant)} is not installed on this machine.`);
        }
        assertEngineAllowed(current.restrictions, assistant);
        const metadata = { ...current, name, description, yolo, permissionMode, projectLogo, projectId, favorite, shared, todoTracking };
        const { prompt, history, packet } = await sessionHandover.prompt({ session, metadata, target: assistant });
        const created = await sessionHandover.spawn({ sessionId: session.id, session, metadata, target: assistant, prompt, replace: true, carried: history ? "history" : "none", packet });
        return response.json({ session: { ...created, logoUrl: logoUrl(created) }, switched: true, history, restarted: true, pending: false });
      }
      const autoFresh = request.body?.autoFresh === undefined ? current.autoFresh !== false : Boolean(request.body.autoFresh);
      const autoCompactTokens = request.body?.autoCompactTokens === undefined
        ? current.autoCompactTokens
        : Number(request.body.autoCompactTokens) > 0 ? Number(request.body.autoCompactTokens) : undefined;
      let nextRecord = {
        ...current,
        name,
        description,
        yolo,
        permissionMode,
        permissionPreset,
        projectLogo,
        projectId,
        favorite,
        shared,
        ...(sharing ? { sharing } : {}),
        todoTracking,
        autoFresh,
        autoCompactTokens,
        scratch: projectId ? false : Boolean(current.scratch),
      };
      const runningMode = validPermissionMode(current.runningPermissionMode) || (current.runningYolo ? "full" : "supervised");
      // Guardrails live in the Claude settings written at launch: a new preset needs a restart too.
      const guardrailsChanged = ["claude", "claude-design"].includes(session.assistant) && permissionPreset !== validPreset(current.permissionPreset);
      const permissionChanged = PERMISSION_ASSISTANTS.has(session.assistant) && (permissionMode !== runningMode || guardrailsChanged);
      let restarted = false;
      if (permissionChanged) {
        let threadId = session.assistant === "codex" ? current.threadId : current.agentSessionId;
        if (session.assistant === "codex" && !threadId) {
          threadId = await usage.discoverCodexThread(session.panePid, current);
        }
        nextRecord.permissionRestartPending = true;
        if (threadId && session.assistant === "codex") nextRecord.threadId = threadId;
        await store.set(session.id, nextRecord);
        await tmux.restartAgent({ id: session.id, assistant: session.assistant, cwd: session.cwd, threadId, yolo });
        nextRecord = {
          ...store.get(session.id),
          runningYolo: yolo,
          runningPermissionMode: permissionMode,
          permissionRestartPending: false,
          permissionRestartError: null,
        };
        restarted = true;
      } else {
        nextRecord.permissionRestartPending = false;
      }
      await store.set(session.id, nextRecord);
      response.json({
        session: { ...session, ...nextRecord, logoUrl: logoUrl({ ...session, ...nextRecord }) },
        restarted,
        pending: Boolean(nextRecord.permissionRestartPending),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions/:id/interrupt", async (request, response, next) => {
    try {
      assertSessionWritable(request.profile.id, request.params.id);
      const { id } = request.params;
      const pending = Array.isArray(request.body?.pending) ? request.body.pending.filter((text) => typeof text === "string").slice(0, 20) : [];
      const result = request.body?.background === true ? await agentStop.stopBackground(id) : await agentStop.stop(id, { byPerson: true, pending });
      response.set("Cache-Control", "no-store").json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
