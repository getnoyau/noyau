// SPDX-License-Identifier: AGPL-3.0-only
import { antigravityFamily } from "../../../packages/shared/antigravity-family.js";
import { readAgentConversation, readMessagesAroundPin, liveActivity, codexPaneQuotaExhausted, paneQuotaError, paneEngineError } from "../agent-conversation.js";
import { agentStatus, paneAgentState } from "../agent-status.js";
import { phaseTimer, slowSummary } from "../conversation-timing.js";
import { engineSetupPending } from "../engine-setup.js";
import { deliveriesFromCalls, readFileDeliveries, readRelayedFiles } from "../file-deliveries.js";
import { parsePanePrompt } from "../pane-prompt.js";
import { withAsked } from "../permission-subject.js";
import { noteWait } from "../permission-waits.js";
import { detectSecretRequest } from "../secret-request.js";
import { followCodexThread } from "./codex-thread.js";
import { liveSubagents } from "./agent-stop.js";
import { IdleWatch, interruptRunning, withLastLine } from "../running-tools.js";
import { latestPlanSteps, parsePanePlanSteps, toolsForWindow } from "../tool-activity.js";

const CONVERSATION_PENDING_MAX_MS = 10_000;
const CONVERSATION_FRESH_MS = 1_500;
const MAX_CONVERSATION_CACHE_ENTRIES = 200;
const MAX_ANTIGRAVITY_MEMO_ENTRIES = 128;
const SLOW_CONVERSATION_MS = 3_000;
const SUBAGENTS_WAIT_MS = 300;
const TMUX_LIST_WAIT_MS = 500;
const ANTIGRAVITY_CACHE_MS = 20_000;
const ANTIGRAVITY_WAIT_MS = 3_000;
const CODEX_THREAD_WAIT_MS = 1_000;
const PANE_WAIT_MS = 2_500;
const PANE_ERROR_TAIL_LINES = 20;
const SUBAGENT_TEXT_MAX_CHARS = 300;
const QUOTA_PROVIDERS = new Set(["codex", "claude", "antigravity"]);

function rememberBounded(map, key, value, maxSize) {
  map.delete(key);
  map.set(key, value);
  if (map.size > maxSize) {
    map.delete(map.keys().next().value);
  }
}

// Builds and memoizes the live conversation view for an agent session.
export class ConversationService {
  constructor({
    browserAsk = () => null,
    CONTEXT_TRANSITION_MAX_MS,
    agentMap,
    autonomousAgents,
    dataDir,
    handover,
    mcpSignInPending,
    permissionWaits = null,
    personalClaude,
    projectVisible,
    projects,
    promptWatcher,
    providerState,
    recoverExpiredClaude = null,
    restartHelpsClaude = async () => false,
    store,
    subagentReader,
    tmux,
    usage,
  }) {
    this.browserAsk = browserAsk;
    this.contextTransitionMaxMs = CONTEXT_TRANSITION_MAX_MS;
    this.agentMap = agentMap;
    this.autonomousAgents = autonomousAgents;
    this.dataDir = dataDir;
    this.handover = handover;
    this.mcpSignInPending = mcpSignInPending;
    this.permissionWaits = permissionWaits;
    this.personalClaude = personalClaude;
    this.projectVisible = projectVisible;
    this.projects = projects;
    this.promptWatcher = promptWatcher;
    this.providerState = providerState;
    this.recoverExpiredClaude = recoverExpiredClaude;
    this.restartHelpsClaude = restartHelpsClaude;
    this.store = store;
    this.subagentReader = subagentReader;
    this.tmux = tmux;
    this.usage = usage;
    this.responses = new Map();
    this.antigravityMemo = new Map();
    this.knownTmuxList = null;
    this.idleWatch = new IdleWatch();
  }

  engineSetupView(setup, metadata) {
    if (setup?.engine !== "claude") return setup;
    return { ...setup, personal: this.personalClaude(metadata?.profileId, metadata) };
  }

  // Multiple screens watching the same agent share one in-flight or <1.5 s computation.
  // A stuck read never freezes the thread for all clients: past 10 s a fresh read starts.
  getMemoized({ profileId, sessionId, limit }) {
    const memoKey = `${profileId}|${sessionId}|${limit || ""}`;
    const memo = this.responses.get(memoKey);
    const now = Date.now();
    const reusable = memo && (
      (memo.pending && now - memo.at < CONVERSATION_PENDING_MAX_MS)
      || (!memo.pending && now - memo.at < CONVERSATION_FRESH_MS)
    );
    if (reusable) {
      return { promise: memo.promise, waited: performance.now() };
    }
    const promise = this.build({ profileId, sessionId, limit });
    rememberBounded(this.responses, memoKey, { promise, pending: true, at: now }, MAX_CONVERSATION_CACHE_ENTRIES);
    promise.then(() => {
      const item = this.responses.get(memoKey);
      if (item?.promise === promise) {
        Object.assign(item, { pending: false, at: Date.now() });
      }
    }, () => {
      this.responses.delete(memoKey);
    });
    return { promise, waited: 0 };
  }

  messagesAroundPin(sessionId, pin) {
    return readMessagesAroundPin(this.store.get(sessionId), pin, { handover: this.handover, agentMap: this.agentMap });
  }

  invalidate(sessionId) {
    if (!sessionId) return;
    const token = `|${sessionId}|`;
    for (const key of this.responses.keys()) {
      if (key.includes(token)) this.responses.delete(key);
    }
  }

  async resolveAntigravityConversation(timer, session, metadata) {
    if (session?.assistant !== "antigravity" || !session.panePid) return metadata;
    // Scanning agy processes is expensive: once per 20 s per pane is enough.
    const seen = this.antigravityMemo.get(session.panePid);
    const now = Date.now();
    const activeConv = seen && now - seen.at < ANTIGRAVITY_CACHE_MS
      ? seen.id
      : await timer.bounded(
        "antigravity",
        this.usage.discoverAntigravityConversation(session.panePid, session.cwd),
        ANTIGRAVITY_WAIT_MS,
        seen?.id || metadata?.conversationId || null,
      );
    if (!seen || now - seen.at >= ANTIGRAVITY_CACHE_MS) {
      rememberBounded(this.antigravityMemo, session.panePid, { id: activeConv, at: Date.now() }, MAX_ANTIGRAVITY_MEMO_ENTRIES);
    }
    if (!activeConv || activeConv === metadata?.conversationId) return metadata;
    const updated = { ...metadata, conversationId: activeConv };
    await this.store.set(session.id, updated);
    return updated;
  }

  quotaFor(session, metadata) {
    if (metadata?.claudeAccountId) {
      return this.providerState.get(`claude-account:${metadata.claudeAccountId}`) || null;
    }
    const provider = session?.assistant === "claude-design" ? "claude" : session?.assistant;
    if (!QUOTA_PROVIDERS.has(provider)) return null;
    const quota = this.providerState.get(provider) || null;
    return provider === "antigravity" ? antigravityFamily(quota, metadata?.model ?? session.model) : quota;
  }

  async build({ profileId, sessionId, limit: rawLimit }) {
    const timer = phaseTimer();
    let metadata = this.store.get(sessionId);
    // tmux answers late under load: the last list still holding this agent stands in past 500 ms, never a list without it.
    const listed = this.tmux.list().then((list) => {
      this.knownTmuxList = list;
      return list;
    });
    const stale = this.knownTmuxList?.find((item) => item.id === sessionId);
    const sessions = stale
      ? await timer.bounded("tmux-list", listed, TMUX_LIST_WAIT_MS, this.knownTmuxList)
      : await timer.step("tmux-list", listed);
    const session = sessions.find((item) => item.id === sessionId);

    metadata = await this.resolveAntigravityConversation(timer, session, metadata);
    if (session?.assistant === "codex") {
      const followed = followCodexThread({ session, metadata, store: this.store, usage: this.usage }).catch(() => metadata);
      metadata = await timer.bounded("codex-thread", followed, CODEX_THREAD_WAIT_MS, metadata);
    }

    // Independent reads in parallel: bounded captures and subagent lists never hold up the thread.
    const reads = Promise.all([
      timer.bounded("pane", this.tmux.capture(sessionId).catch(() => ""), PANE_WAIT_MS, ""),
      session?.assistant === "codex"
        ? timer.bounded("pane-visible", this.tmux.captureVisible(sessionId).catch(() => ""), PANE_WAIT_MS, "")
        : "",
      metadata?.transcriptPath
        ? timer.bounded(
          "subagents",
          this.subagentReader.list(metadata.transcriptPath).catch(() => []),
          SUBAGENTS_WAIT_MS,
          this.subagentReader.known(metadata.transcriptPath) || [],
        )
        : [],
    ]);
    const statePromise = reads.then(([pane]) => agentStatus(metadata, metadata, this.promptWatcher.isWaiting(sessionId), Date.now(), pane).state);
    const parsedLimit = Number.parseInt(rawLimit, 10);
    const transcriptPromise = timer.step(
      "transcript",
      readAgentConversation(metadata, {
        handover: this.handover,
        agentMap: this.agentMap,
        tools: true,
        depth: parsedLimit || undefined,
      }),
    );

    const [[pane, visiblePane, subagentList], state, { calls: readCalls, transcript, ...result }] = await Promise.all([reads, statePromise, transcriptPromise]);
    if (timer.total() > SLOW_CONVERSATION_MS) {
      console.warn(`[conversation lente] ${sessionId} ${slowSummary(timer.phases(), timer.total())}`);
    }

    // An empty screen or an unlisted session is a doubt, not an idle agent.
    const isIdle = Boolean(session) && state === "available" && Boolean(pane.trim()) && !subagentList.some((item) => item.running);
    const isSettled = this.idleWatch.isSettled(sessionId, { isIdle, writtenAtMs: transcript?.writtenAtMs });
    const calls = readCalls && isSettled ? interruptRunning(readCalls) : readCalls;
    const panePrompt = parsePanePrompt(pane);
    if (panePrompt) {
      noteWait(panePrompt, calls || []);
      this.permissionWaits?.follow(sessionId);
    }
    const isClaude = ["claude", "claude-design"].includes(metadata?.assistant);

    const paneTail = visiblePane || pane.split("\n").slice(-PANE_ERROR_TAIL_LINES).join("\n");
    const paneQuotaDetail = state !== "working" ? paneQuotaError(paneTail) : null;
    const paneQuotaExhausted = Boolean(paneQuotaDetail) || (paneAgentState(visiblePane) !== "working" && codexPaneQuotaExhausted(visiblePane));
    const paneError = state !== "working" ? paneEngineError(paneTail) : null;
    const total = result.messages.length;
    const messages = parsedLimit > 0 ? result.messages.slice(-parsedLimit) : result.messages;
    const subagents = liveSubagents(subagentList, metadata).map(({ prompt, ...item }) => ({
      ...item,
      lastText: String(item.lastText || "").slice(0, SUBAGENT_TEXT_MAX_CHARS),
    }));
    const sessionProjectId = session?.projectId || metadata?.projectId || null;
    const ownDeliveries = await readFileDeliveries(this.dataDir, metadata?.agentId || sessionId, {
      allowProject: (projectId) => this.projectVisible(profileId, projectId),
      extra: deliveriesFromCalls(calls, {
        projects: this.projects.all(),
        defaultProjectId: sessionProjectId,
      }),
    });
    const relayedFiles = await readRelayedFiles(this.dataDir, {
      messages: result.messages,
      projectIds: [sessionProjectId, ...Object.keys(this.projects.all())].filter((projectId) => projectId && this.projectVisible(profileId, projectId)),
      own: ownDeliveries,
    });
    const transitionAgeMs = Date.now() - Date.parse(metadata.contextTransition?.startedAt || 0);
    const contextTransition = transitionAgeMs < this.contextTransitionMaxMs ? metadata.contextTransition : null;

    const rawSetup = this.engineSetupView(engineSetupPending(pane, session?.assistant || metadata?.assistant), metadata);
    const lastMessageAt = Date.parse(result.messages.at(-1)?.at || "");
    const recoveredAt = Date.parse(metadata?.claudeAuthRecoveredAt || "");
    const expiredAlreadyRecovered = rawSetup?.engine === "claude" && rawSetup.step === "expired"
      && Number.isFinite(recoveredAt) && (!Number.isFinite(lastMessageAt) || recoveredAt >= lastMessageAt);
    const engineSetup = expiredAlreadyRecovered ? null : rawSetup;
    const effectivePaneError = expiredAlreadyRecovered && paneError?.kind === "auth" ? null : paneError;
    if (engineSetup?.engine === "claude" && engineSetup.refused && typeof this.recoverExpiredClaude === "function") {
      engineSetup.restartHelps = await this.restartHelpsClaude(sessionId).catch(() => false);
      void this.recoverExpiredClaude(sessionId, metadata);
    }

    return {
      ...result,
      messages,
      total,
      tools: calls ? toolsForWindow(isClaude ? await Promise.all(calls.map((call) => withLastLine(call, calls, { transcript: transcript?.file }))) : calls, messages) : [],
      planSteps: (calls ? latestPlanSteps(calls, messages, { working: state === "working" }) : null) || parsePanePlanSteps(visiblePane || pane),
      secretRequest: detectSecretRequest(messages, state === "working"),
      browserAsk: this.browserAsk(sessionId),
      quota: this.quotaFor(session, metadata),
      paneQuotaExhausted,
      paneQuotaDetail,
      paneError: effectivePaneError,
      subagents,
      autonomy: this.autonomousAgents.view(sessionId),
      panePrompt: withAsked(panePrompt, calls || []),
      mcpSignIn: this.mcpSignInPending(pane),
      engineSetup,
      addedSkills: Array.isArray(metadata?.addedSkills) ? metadata.addedSkills : [],
      pinnedMessages: Array.isArray(metadata?.pinnedMessages) ? metadata.pinnedMessages : [],
      fileDeliveries: [...ownDeliveries, ...relayedFiles],
      contextEvents: metadata.contextEvents || [],
      contextTransition,
      activity: state === "working" ? liveActivity(pane) : "",
      timing: timer.header(),
    };
  }
}
