// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { pendingAfterRefresh } from "../../../../packages/shared/pending-prompts.js";
import { newMessageCount } from "../../../../packages/shared/resync.js";
import { countFreshChecks } from "../../../../packages/shared/submit-watch.js";
import { tr } from "../i18n.js";
import { ALARM_AFTER_MS } from "../link-notice.js";
import { activeIds, createRunningWatch, remember, withLatest } from "./running-watch.js";
import {
  FEED_PAGE,
  FRESH_CACHE_MS,
  PENDING_TTL_MS,
  PROMPT_REDRAW_MS,
  RESYNC_SHOWN_MS,
  STALE_CACHE_MS,
  conversationMemory,
  keepIfSame,
  keepPending,
  persistConversations,
  rememberConversation,
  storedPending,
} from "./conversation-cache.js";

const POLL_INTERVAL_MS = 3_500;
const REQUEST_TIMEOUT_MS = 15_000;
const FAILURES_BEFORE_ERROR = 3;
// The server shares one answer for 1.5 s: asked at the very end of a turn, it may be the one from before.
const SHARED_ANSWER_MS = 1_600;

// Polls /api/sessions/:id/conversation, maintains local cache + resync pill + pagination + pane state.
export function useConversationFeed({ session, api, scrollRef, stickRef, answeredPromptRef, setLocalTransition, setAddedSkills }) {
  const cachedInit = conversationMemory.get(session.id);
  const feedLimit = useRef(cachedInit?.limit || FEED_PAGE);
  const olderAnchor = useRef(null);
  const refreshNow = useRef(null);
  const resyncTimer = useRef(null);

  const [messagesTotal, setMessagesTotal] = useState(() => cachedInit?.total || 0);
  // The server read only the end of a long transcript: scrolling up asks it to read further back.
  const [moreOnServer, setMoreOnServer] = useState(() => cachedInit?.more === true);
  const [messages, setMessages] = useState(() => cachedInit?.messages || []);
  // Page size of the messages shown (0 before the first answer); it differs from feedLimit while older ones load.
  const [loadedLimit, setLoadedLimit] = useState(0);
  // Messages around a pin older than the server's window, shown before the loaded ones.
  const [pinWindow, setPinWindow] = useState([]);
  const [pendingMessages, setPendingMessages] = useState(() => storedPending(session.id));
  const [available, setAvailable] = useState(null);
  const [partial, setPartial] = useState(() => cachedInit?.partial ?? true);
  const [resync, setResync] = useState(null);
  const [error, setError] = useState("");
  const [activity, setActivity] = useState(() => cachedInit?.activity || "");
  const [paneQuotaExhausted, setPaneQuotaExhausted] = useState(false);
  const [paneQuotaDetail, setPaneQuotaDetail] = useState(null);
  // When the limit appeared here: a quota reading older than that must not claim the quota is back.
  const paneLimitedAt = useMemo(() => (paneQuotaExhausted ? Date.now() : null), [paneQuotaExhausted]);
  const [paneError, setPaneError] = useState(null);
  const [mcpSignIn, setMcpSignIn] = useState(false);
  const [engineSetup, setEngineSetup] = useState(null);
  const [quota, setQuota] = useState(null);
  const [autonomy, setAutonomy] = useState(null);
  const [subagents, setSubagents] = useState(() => cachedInit?.subagents || []);
  const [contextEvents, setContextEvents] = useState([]);
  const [contextTransition, setContextTransition] = useState(null);
  const [panePrompt, setPanePrompt] = useState(null);
  const [planSteps, setPlanSteps] = useState(null);
  const [secretRequest, setSecretRequest] = useState(null);
  const [browserAsk, setBrowserAsk] = useState(null);
  const [pinnedMessages, setPinnedMessages] = useState([]);
  const [fileDeliveries, setFileDeliveries] = useState([]);
  const [tools, setTools] = useState([]);
  const [lostSinceMs, setLostSinceMs] = useState(null);
  const toolsRef = useRef(tools);
  toolsRef.current = tools;
  const latestCalls = useRef(new Map());

  useEffect(() => {
    const cached = conversationMemory.get(session.id);
    setMessages(cached?.messages || []);
    setMessagesTotal(cached?.total || 0);
    setMoreOnServer(cached?.more === true);
    setLoadedLimit(0);
    setPinWindow([]);
    feedLimit.current = cached?.limit || FEED_PAGE;
    olderAnchor.current = null;
    setQuota(null);
    setAutonomy(null);
    setPendingMessages(storedPending(session.id));
    setAvailable(cached?.available ?? null);
    setPartial(cached?.partial ?? true);
    setError("");
    // Keep last known live activity while switching back until the next poll arrives.
    setActivity(cached?.activity || "");
    setSubagents(cached?.subagents || []);
    setPaneQuotaExhausted(false);
    setPaneQuotaDetail(null);
    setMcpSignIn(false);
    setTools([]);
    latestCalls.current = new Map();
    setLostSinceMs(null);
    setContextEvents([]);
    setContextTransition(null);
  }, [session.id]);

  const agentStateRef = useRef(session.agentStatus?.state);
  agentStateRef.current = session.agentStatus?.subagents ? "working" : session.agentStatus?.state;
  // Sent message not yet seen in the transcript: poll every tick (3.5 s) to detect stuck sends quickly.
  const awaitingRef = useRef(false);
  awaitingRef.current = pendingMessages.some((item) => !item.queuedItem);

  useEffect(() => {
    let isAlive = true;
    let pending = null;
    let runAgain = false;
    let failures = 0;
    let failingSinceMs = 0;
    let retry = null;
    const cached = conversationMemory.get(session.id);
    const cachedMessages = cached?.messages || [];
    if (cached && Date.now() - (cached.savedAt || 0) > STALE_CACHE_MS) feedLimit.current = FEED_PAGE;
    const isFresh = cached && Date.now() - (cached.savedAt || 0) < FRESH_CACHE_MS;
    let syncingAt = cachedMessages.length ? Date.now() : 0;
    clearTimeout(resyncTimer.current);
    setResync(syncingAt && !isFresh ? { phase: "syncing" } : null);

    const settle = (serverList) => {
      const wasShown = Date.now() - syncingAt > RESYNC_SHOWN_MS;
      syncingAt = 0;
      const count = newMessageCount(cachedMessages, serverList);
      const next = count ? { phase: "new", count } : wasShown && !isFresh ? { phase: "done" } : null;
      setResync(next);
      if (next) resyncTimer.current = setTimeout(() => setResync(null), count ? 6_000 : 1_400);
    };

    async function refresh() {
      if (pending) { runAgain = true; return; }
      const controller = new AbortController();
      pending = controller;
      const deadline = setTimeout(() => controller.abort(new DOMException("The request timed out", "TimeoutError")), REQUEST_TIMEOUT_MS);
      const limit = feedLimit.current;
      const startedAt = Date.now();
      try {
        const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/conversation?limit=${limit}`, { signal: controller.signal });
        if (pending !== controller) return;
        if (isAlive && limit !== feedLimit.current) runAgain = true;
        else if (isAlive) {
          const serverList = result.messages || [];
          setMessages(keepIfSame(serverList));
          if (syncingAt) settle(serverList);
          setMessagesTotal(result.total ?? serverList.length);
          setMoreOnServer(result.more === true);
          setLoadedLimit(limit);
          rememberConversation(session.id, {
            messages: serverList,
            available: result.available,
            partial: result.partial !== false,
            more: result.more === true,
            limit,
            total: result.total ?? serverList.length,
            activity: result.activity || "",
            subagents: Array.isArray(result.subagents) ? result.subagents.slice(0, 20) : [],
          });
          requestAnimationFrame(() => { olderAnchor.current = null; });
          setAvailable(result.available);
          setPartial(result.partial !== false);
          setActivity(result.activity || "");
          setPaneQuotaExhausted(result.paneQuotaExhausted === true);
          setPaneQuotaDetail(result.paneQuotaDetail || null);
          setPaneError(keepIfSame(result.paneError || null));
          setMcpSignIn(result.mcpSignIn === true);
          setEngineSetup(result.engineSetup || null);
          setQuota(keepIfSame(result.quota || null));
          setAutonomy(keepIfSame(result.autonomy || null));
          setSubagents(keepIfSame(Array.isArray(result.subagents) ? result.subagents : []));
          setContextEvents(keepIfSame(Array.isArray(result.contextEvents) ? result.contextEvents : []));
          setContextTransition(keepIfSame(result.contextTransition || null));
          const answered = answeredPromptRef.current;
          const justAnswered = answered?.fingerprint === result.panePrompt?.fingerprint && Date.now() - answered?.at < PROMPT_REDRAW_MS;
          setPanePrompt(keepIfSame(justAnswered ? null : result.panePrompt || null));
          setPlanSteps(keepIfSame(result.planSteps || null));
          setSecretRequest(keepIfSame(result.secretRequest || null));
          setBrowserAsk(keepIfSame(result.browserAsk || null));
          setPinnedMessages(keepIfSame(Array.isArray(result.pinnedMessages) ? result.pinnedMessages : []));
          setAddedSkills(keepIfSame(Array.isArray(result.addedSkills) ? result.addedSkills : []));
          setFileDeliveries(keepIfSame(Array.isArray(result.fileDeliveries) ? result.fileDeliveries : []));
          setTools(keepIfSame(withLatest(Array.isArray(result.tools) ? result.tools : [], latestCalls.current)));
          if (result.contextTransition) setLocalTransition(null);
          setError("");
          failures = 0;
          failingSinceMs = 0;
          setPendingMessages((prev) => (prev.length
            ? keepPending(session.id, countFreshChecks(pendingAfterRefresh(prev, serverList).filter((item) => Date.now() - (item.createdAt || 0) < PENDING_TTL_MS), startedAt))
            : prev));
        }
      } catch (reason) {
        if (pending !== controller) return;
        olderAnchor.current = null;
        failures += 1;
        failingSinceMs ||= Date.now();
        const isTimeout = reason?.name === "TimeoutError" || reason?.name === "AbortError" || /timed out|aborted/i.test(reason?.message || "");
        // A restart refuses every read at once: red waits as long here as for the word of the header.
        const isQuiet = reason?.network && Date.now() - failingSinceMs < ALARM_AFTER_MS;
        if (isAlive && failures >= FAILURES_BEFORE_ERROR && !isQuiet) {
          setError(isTimeout ? tr("conversation.slowConnectionConversationUpdatesSoon") : reason.message);
        }
        if (isAlive && syncingAt && failures < FAILURES_BEFORE_ERROR) {
          clearTimeout(retry);
          retry = setTimeout(() => void refresh(), 1200 * failures);
        }
        if (isAlive && syncingAt && failures >= FAILURES_BEFORE_ERROR) {
          syncingAt = 0;
          setResync(null);
        }
      } finally {
        clearTimeout(deadline);
        if (pending === controller) {
          pending = null;
          if (runAgain && isAlive) { runAgain = false; void refresh(); }
        }
      }
    }

    refreshNow.current = refresh;
    // What was asked before the link was lost, or before the phone was locked, may never be answered.
    const restart = () => {
      const old = pending;
      pending = null;
      failingSinceMs = 0;
      old?.abort();
      runAgain = false;
      void refresh();
    };
    const watch = createRunningWatch({
      ids: () => activeIds(toolsRef.current),
      isHidden: () => document.visibilityState === "hidden",
      ask: (ids, signal) => api(`/api/sessions/${encodeURIComponent(session.id)}/running-tools?ids=${ids.map(encodeURIComponent).join(",")}`, { signal }),
      onCalls: (calls) => {
        if (!isAlive || !calls.length) return;
        latestCalls.current = remember(latestCalls.current, calls);
        const hasEnded = calls.some((call) => !["running", "background"].includes(call.status));
        setTools((shown) => withLatest(shown, latestCalls.current));
        // What the agent does next is in the conversation.
        if (hasEnded) void refresh();
      },
      onLost: (sinceMs) => { if (isAlive) setLostSinceMs(sinceMs); },
      onBack: () => { if (isAlive) restart(); },
    });
    // Hidden tab: no polling. Idle agent: one poll in three is enough.
    let tick = 0;
    const poll = () => {
      tick += 1;
      if (document.visibilityState === "hidden") return;
      if (agentStateRef.current !== "working" && !awaitingRef.current && tick % 3 !== 0) return;
      void refresh();
    };
    const onVisible = () => { if (document.visibilityState === "visible") watch.wake(); };
    document.addEventListener("visibilitychange", onVisible);
    refresh();
    const timer = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      isAlive = false;
      watch.stop();
      pending?.abort();
      clearInterval(timer);
      clearTimeout(retry);
      clearTimeout(resyncTimer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [session.id, api]);

  // Immediate refresh on agent state change (task finished, waiting) without duplicating the initial read.
  const seenStateRef = useRef(`${session.id}|${session.agentStatus?.state}`);
  useEffect(() => {
    const key = `${session.id}|${session.agentStatus?.state}`;
    const changed = seenStateRef.current !== key && seenStateRef.current.startsWith(`${session.id}|`);
    seenStateRef.current = key;
    if (!changed) return undefined;
    refreshNow.current?.();
    const again = setTimeout(() => refreshNow.current?.(), SHARED_ANSWER_MS);
    return () => clearTimeout(again);
  }, [session.id, session.agentStatus?.state]);

  useEffect(() => {
    const onCleared = (event) => {
      if (event.detail?.sessionId !== session.id) return;
      conversationMemory.delete(session.id);
      persistConversations();
      setMessages([]);
      setMessagesTotal(0);
      setPinWindow([]);
      setPendingMessages([]);
      setAvailable(true);
      refreshNow.current?.();
    };
    window.addEventListener("noyau:conversation-cleared", onCleared);
    return () => window.removeEventListener("noyau:conversation-cleared", onCleared);
  }, [session.id]);

  const olderMessages = Math.max(0, messagesTotal - messages.length) || (moreOnServer && messages.length >= feedLimit.current ? FEED_PAGE : 0);
  const growTo = (limit) => {
    if (!olderMessages || olderAnchor.current !== null) return;
    olderAnchor.current = scrollRef.current?.scrollHeight ?? 0;
    feedLimit.current = limit;
    stickRef.current = false;
    refreshNow.current?.();
  };
  const showOlder = () => growTo(feedLimit.current + FEED_PAGE);
  // Looking for one message far back: doubling keeps it to a few requests.
  const showManyOlder = () => growTo(feedLimit.current * 2);
  const sessionIdRef = useRef(session.id);
  sessionIdRef.current = session.id;
  const loadPinWindow = async (pinId) => {
    const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/pins/${encodeURIComponent(pinId)}/messages`, { signal: AbortSignal.timeout?.(REQUEST_TIMEOUT_MS) });
    const found = Array.isArray(result?.messages) ? result.messages : [];
    if (found.length && sessionIdRef.current === session.id) setPinWindow(found);
    return found;
  };

  useLayoutEffect(() => {
    if (olderAnchor.current === null || !scrollRef.current) return;
    scrollRef.current.scrollTop += scrollRef.current.scrollHeight - olderAnchor.current;
    olderAnchor.current = null;
  }, [messages]);

  return {
    messages,
    messagesTotal,
    pendingMessages,
    setPendingMessages,
    available,
    partial,
    resync,
    setResync,
    error,
    setError,
    activity,
    paneQuotaExhausted,
    paneQuotaDetail,
    paneLimitedAt,
    setPaneQuotaExhausted,
    paneError,
    mcpSignIn,
    setMcpSignIn,
    engineSetup,
    quota,
    autonomy,
    setAutonomy,
    subagents,
    contextEvents,
    contextTransition,
    panePrompt,
    planSteps,
    secretRequest,
    browserAsk,
    pinnedMessages,
    setPinnedMessages,
    setPanePrompt,
    fileDeliveries,
    tools,
    lostSinceMs,
    olderMessages,
    showOlder,
    showManyOlder,
    isLoadingOlder: loadedLimit !== feedLimit.current,
    pinWindow,
    loadPinWindow,
    refreshNow,
  };
}
