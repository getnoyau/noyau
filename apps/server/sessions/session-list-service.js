// SPDX-License-Identifier: AGPL-3.0-only
import { engineOf } from "../agent-restrictions.js";
import { agentStatus, statusDetails, withSubagents } from "../agent-status.js";
import { missionActive, missionKind, missionStatus, reviewInProgress } from "../autonomy.js";
import { contextAdvice } from "../context-advice.js";

const CLAUDE_ASSISTANTS = new Set(["claude", "claude-design"]);

// Discovers and persists missing transcript/thread/conversation identifiers for a running session.
async function syncSessionIdentifiers(session, store, usage) {
  let metadata = store.get(session.id) || {};
  let updated = false;
  if (session.assistant === "codex" && !metadata.threadId) {
    const threadId = await usage.discoverCodexThread(session.panePid);
    if (threadId) {
      metadata = { ...metadata, threadId };
      updated = true;
    }
  }
  if (CLAUDE_ASSISTANTS.has(session.assistant) && !metadata.transcriptPath) {
    const transcriptPath = await usage.discoverClaudeTranscript(session.cwd, metadata.agentSessionId, metadata.claudeAccountId);
    if (transcriptPath) {
      metadata = { ...metadata, transcriptPath };
      updated = true;
    }
  }
  if (session.assistant === "antigravity") {
    const conversationId = await usage.discoverAntigravityConversation(session.panePid, session.cwd);
    if (conversationId && conversationId !== metadata.conversationId) {
      metadata = { ...metadata, conversationId };
      updated = true;
    }
  }
  if (updated) {
    await store.set(session.id, metadata);
  }
  return metadata;
}

// Preserves live account quotas when available; otherwise aggregates rate windows reported by Codex sessions.
async function syncCodexQuotaFromSessions(enriched, providerState) {
  let codexState = providerState.get("codex");
  if (codexState?.windows?.length && codexState.source !== "session") {
    return codexState;
  }
  const codexWindows = new Map();
  const mergeWindow = (window) => {
    const current = codexWindows.get(window.windowMinutes);
    const fresher = !current || String(window.resetsAt) > String(current.resetsAt);
    if (fresher) codexWindows.set(window.windowMinutes, window);
  };
  for (const session of enriched) {
    if (session.assistant !== "codex") continue;
    for (const window of session.usage?.rateWindows || []) {
      mergeWindow(window);
    }
  }
  for (const window of codexState?.windows || []) {
    mergeWindow(window);
  }
  const codexQuota = [...codexWindows.values()].sort((left, right) => (left.windowMinutes || 0) - (right.windowMinutes || 0));
  if (codexQuota.length && JSON.stringify(codexQuota) !== JSON.stringify(codexState?.windows || [])) {
    await providerState.set("codex", {
      windows: codexQuota,
      source: "session",
      ...(codexState?.plan ? { plan: codexState.plan } : {}),
      updatedAt: new Date().toISOString(),
    });
    codexState = providerState.get("codex");
  }
  return codexState;
}

// Builds the /api/sessions payload for a profile, enriching live sessions with status, usage, and quotas.
export function createSessionsView({
  adminDisabledEngines,
  engineUpdates,
  hostQuotas,
  screenControlEnabled = () => false,
  installedAssistants,
  logoUrl,
  missionOf = async () => null,
  primaryProfileId,
  profileService,
  projects,
  promptWatcher,
  providerState,
  sessionVisible,
  sessionWritable,
  store,
  subagentReader,
  subscriptions,
  threadPins,
  tmux,
  usage,
}) {
  async function enrichSession(session, profileId) {
    const metadata = await syncSessionIdentifiers(session, store, usage);
    const project = session.projectId ? projects.get(session.projectId) : null;
    const owner = profileService.resolve(session.profileId);
    const pane = await tmux.capture(session.id);
    const subagents = metadata.transcriptPath ? await subagentReader.list(metadata.transcriptPath) : [];
    const baseStatus = withSubagents(
      agentStatus(session, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane),
      subagents,
    );
    const enrichedSession = {
      ...session,
      ...threadPins.view(profileId, session.id, metadata),
      team: metadata?.team || null,
      canEdit: session.profileId === profileId,
      canDrive: sessionWritable(profileId, session.id),
      owner: { id: owner.id, name: owner.name },
      project: project ? { id: session.projectId, name: project.name } : null,
      logoUrl: logoUrl(session, profileId),
      agentStatus: baseStatus,
      usage: await usage.get({ ...session, ...metadata }, pane),
    };
    const updateEngine = engineOf(session.assistant);
    const updateState = updateEngine ? engineUpdates.view(updateEngine) : null;
    const engineUpdate = updateState
      ? {
        engine: updateEngine,
        label: updateState.label,
        latest: updateState.latest,
        available: updateState.available,
        updating: updateState.updating,
        canInstall: profileId === primaryProfileId,
        outdated: await engineUpdates.outdated(updateEngine, session.panePid),
      }
      : null;
    const showClaudeAccount = session.assistant === "claude"
      && profileId === primaryProfileId
      && session.profileId === profileId;
    const finalStatus = metadata.hibernatedAt && enrichedSession.agentStatus?.state !== "working"
      ? {
        ...enrichedSession.agentStatus,
        state: "available",
        label: "En veille",
        detail: "Wakes up on the next message.",
        hibernated: true,
      }
      : statusDetails(missionStatus(enrichedSession.agentStatus, metadata.autonomy), metadata, pane);
    return {
      ...enrichedSession,
      ...(showClaudeAccount ? { claudeAccountId: metadata.claudeAccountId || null } : {}),
      engineUpdate,
      agentStatus: finalStatus,
      autonomous: metadata.autonomy?.enabled
        ? { mission: missionActive(metadata.autonomy), isManager: missionActive(metadata.autonomy) && missionKind(metadata.autonomy) === "review", paused: Boolean(metadata.autonomy.paused), cycleRunning: Boolean(metadata.autonomy.mission?.current || reviewInProgress(metadata.autonomy)) }
        : null,
      restrictions: metadata.restrictions || null,
      autoFresh: metadata.autoFresh !== false,
      screenControl: screenControlEnabled(session.id),
      contextAdvice: contextAdvice(enrichedSession),
      lastAlert: metadata.lastAlert || null,
      mission: await missionOf(profileId, session, metadata),
    };
  }

  return async function buildSessionsResponse(profileId) {
    const sessions = (await tmux.list()).filter((session) => sessionVisible(profileId, session.id));
    const enriched = await Promise.all(sessions.map((session) => enrichSession(session, profileId)));
    const codexState = await syncCodexQuotaFromSessions(enriched, providerState);
    return {
      assistants: installedAssistants,
      disabledEngines: adminDisabledEngines(),
      disabledSubscriptions: subscriptions.disabledKeys(),
      sessions: enriched,
      quotas: hostQuotas(profileId, codexState),
    };
  };
}
