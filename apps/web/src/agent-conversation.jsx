// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { UnstickBar } from "./unstick-bar.jsx";
import { DisplayLevelPicker, useDisplayLevel } from "./tool-activity.jsx";
import { ThreadFind, takeThreadFind } from "./thread-find.jsx";
import { ResyncIndicator } from "./resync-indicator.jsx";
import { callAskedAbout, mergeToolGroups, visibleCalls, visibleMessages } from "../../../packages/shared/tool-feed.js";
import { describePrompt } from "../../../packages/shared/approval-card.js";
import { askedOf } from "./asked-frame.jsx";
import { quoteReply } from "../../../packages/shared/conversation-timeline.js";
import { oneLine, splitInterAgent } from "../../../packages/shared/inter-agent-thread.js";
import { usePhone } from "./use-phone.js";
import { AppIcon } from "./app-icon.jsx";
import { Segmented } from "./ui/segmented.jsx";
import { OwnText } from "./conversation/chat-markdown.jsx";
import { CoreAgentStarters, shouldOfferCoreStarters } from "./core-agent-starters.jsx";
import { Modal } from "./ui/modal.jsx";
import { SubagentPromote } from "./subagent-promote.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { EnginePills } from "./conversation/engine-pills.jsx";
import { PermissionChip } from "./permission-modes.jsx";
import { COMPOSER_LIMIT, pasteDecision, pasteFileName, pasteSummary } from "../../../packages/shared/paste-attachment.js";
import { attachFileDeliveries, mergeFiles } from "./project-file-utils.js";
import { AutonomyBanner } from "./autonomy-banner.jsx";
import { ProjectFilePreviewModal, downloadProjectFile } from "./project-file-preview.jsx";
import { reformulateRequest, fallbackRecap, findMatchingTodo } from "./request-reformulate.js";
import { tr, LOCALE } from "./i18n.js";
import { conversationQuotaExhausted } from "./conversation-quota.js";
import { delegateMessage, parseDelegate } from "../../../packages/shared/delegate.js";
import { tagAtCaret, tagMatches, replaceTag } from "../../../packages/shared/tag-autocomplete.js";
import { fileReference, modelReference, rankFiles } from "../../../packages/shared/file-mention.js";
import { useMentionSources } from "./use-mention-sources.js";
import { PromptStash } from "./prompt-stash.jsx";
import { useNextPrompt } from "./use-next-prompt.js";
import { useFitRow } from "./use-fit-row.js";
import { hideMarkedCommands } from "../../../packages/shared/context-markers.js";
import { messageTime } from "../../../packages/shared/message-time.js";
import { draftChips, prReference, removeChip } from "../../../packages/shared/draft-chips.js";
import { usePrMentions } from "./use-pr-mentions.js";
import { ComposerPrPicker } from "./composer-pr-picker.jsx";
import { useLinkNotice } from "./link-notice.js";
import { mergePendingTimeline } from "../../../packages/shared/pending-prompts.js";
import { isSlashCommand, slashSuggestions } from "../../../packages/shared/slash-commands.js";
import { PLAN_APPROVED, planAwaiting, planRequest, stripPlanInstruction } from "../../../packages/shared/plan-mode.js";
import { JumpToLatest } from "./jump-to-latest.jsx";
import { ImageLightbox } from "./image-lightbox.jsx";
import { markPinned, withOlderWindow } from "../../../packages/shared/pinned-messages.js";
import { foldTurns } from "../../../packages/shared/turn-fold.js";
import { placeCards } from "../../../packages/shared/thread-cards.js";
import { ThreadMinimap } from "./thread-minimap.jsx";
import { uploadPreview } from "./message-attachments.js";
import { AttachmentChip } from "./attachment-chip.jsx";
import { ImageAnnotatorModal } from "./image-annotator.jsx";
import { matchesKeybinding } from "./keybindings.js";
import { stopAgentWork } from "./stop-agent.js";
import { useSortable } from "./ui/use-sortable.js";
import {
  CHIP_ICONS,
  COMPOSER_ORDER_KEY,
  COMPOSER_TOOLS_KEY,
  COMPOSER_TOOL_LABELS,
  MENTION_GROUPS,
  readComposerOrder,
  readComposerTools,
} from "./conversation/composer-tools-config.js";
import { ComposerToolsSheet } from "./conversation/composer-tools-sheet.jsx";
import {
  USER_SCROLL_MS,
  downloadUpload,
  keepPending,
  mergeContextEvents,
  stamp,
} from "./conversation/conversation-cache.js";
import { ConversationFeedItem } from "./conversation/conversation-message.jsx";
import { AgentThreadPane, RequestHistoryPane } from "./conversation/conversation-side-panel.jsx";
import { StepProgress } from "./ui/step-progress.jsx";
import { MissionStrip, StepsLine } from "./missions/mission-strip.jsx";
import { WorkbenchEssentials } from "./conversation/workbench-essentials.jsx";
import { ActivityPane, ConversationWorkbench, DiffPane, PendingPane, PlanPane, PlanSteps, useWorkbenchPane, useWorkbenchWidth } from "./conversation/conversation-workbench.jsx";
import { usePersona } from "./use-persona.js";
import { BrowserAskCard } from "./conversation/browser-ask-card.jsx";
import { ComputerSetupCard, waitingRequest } from "./screen-control/setup-card.jsx";
import { PausedCard, useStopNotice } from "./screen-control/paused-card.jsx";
import { UnaskedCard, useUnasked } from "./screen-control/unattended.jsx";
import { useComputer } from "./screen-control/setup-store.js";
import { MemoryRequestCard, useMemoryRequests } from "./conversation/memory-request-card.jsx";
import { PluginConnectCard, usePluginConnections } from "./conversation/plugin-connect-card.jsx";
import { useAgentRequests } from "./conversation/use-agent-requests.js";
import { lazyComponent } from "./lazy-component.jsx";
import { InlineLoadProblem } from "./load-problem.jsx";
import { ConversationStatusBanners } from "./conversation/conversation-status-banners.jsx";
import { LaunchErrorCard } from "./conversation/launch-error-card.jsx";
import { useGoogleApprovals } from "./google-approvals.jsx";
import { followEnd, followsAfterScroll } from "./conversation/stick-to-end.js";
import { useWaitingCardInView } from "./conversation/waiting-card.js";
import { useConversationFeed } from "./conversation/use-conversation-feed.js";
import { usePinnedMessages } from "./conversation/use-pinned-messages.js";
import { useConversationSideData } from "./conversation/use-conversation-side-data.js";
// Keep conversation stylesheets after component imports so they override shared UI rules in the same cascade order.
import "./agent-conversation.css";
import "./conversation-phone.css";
import "./conversation-canvas.css";
import "./composer-mentions.css";
import "./working-elapsed.css";
import "./composer-sheet-phone.css";
import "./conversation/composer-line.css";

export { reformulateRequest, fallbackRecap, findMatchingTodo };

// Closer than this to the end, the message field keeps showing what is inserted; further up, the person is reading back.
const ChangeRequestCard = lazyComponent(() => import("./conversation/change-request-card.jsx"), "ChangeRequestCard", null, InlineLoadProblem);
const INSERT_FOLLOW_PX = 40;
// Longest wait for the session list after a confirmed stop: past it, "working" is news again.
const STOP_CONFIRMED_MS = 10_000;
const EMPTY_ARRAY = Object.freeze([]);
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;


// A declined or answered secret request stays hidden when the conversation is reopened (terminal mode and back, reload).
const DISMISSED_SECRETS_KEY = "noyau:dismissed-secret-requests";
function readDismissedSecrets() {
  try { const ids = JSON.parse(localStorage.getItem(DISMISSED_SECRETS_KEY) || "[]"); return Array.isArray(ids) ? ids : []; } catch { return []; }
}
function rememberDismissedSecret(id) {
  const ids = [...readDismissedSecrets().filter((item) => item !== id), id].slice(-50);
  try { localStorage.setItem(DISMISSED_SECRETS_KEY, JSON.stringify(ids)); } catch { /* private mode: hidden for this view only */ }
  return ids;
}
const COMPOSER_PILLS = new Set(["engine", "permissions"]);

const chooseAgent = () => window.dispatchEvent(new Event("noyau:choose-agent"));

export function AgentConversation({ session, headSlot, connected, onLinkLost, isLinkLossShown = null, api, dictating = false, quotaAlternatives = [], onQuotaMigrate, engineCards = [], onSubmit, onForceSubmit, onAutoUnstick, onTerminal, onOpenChanges, agents = [], renderAgentIcon, onTagTodo, onCreateNote, onDictation, insertRequest, onInsertConsumed, draftStore, held = 0, queued = 0, onClear, gitRepo = false, onOpenTodoRef, workbenchSlots = EMPTY_ARRAY, project = null, contextPercent = null, contextPanel = null, onSidePanelChange, branch = null, changeCount = 0, contextControl = null, variant = "page", postMessage = null, isOldAndroidApp = false }) {
  // "cell": one tile of the Multichat grid, without the side panel.
  const cell = variant === "cell";
  const [accountSwitch, setAccountSwitch] = useState({ busy: false, error: "" });
  const [dismissedWait, setDismissedWait] = useState(false);
  const [panePromptBusy, setPanePromptBusy] = useState(false);
  const [panePromptError, setPanePromptError] = useState("");
  const [panePromptSent, setPanePromptSent] = useState(null);
  const [submitError, setSubmitError] = useState("");
  const [draft, setDraft] = useState("");
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [annotatingIndex, setAnnotatingIndex] = useState(null);
  const [queue, setQueue] = useState([]);
  // postMessage stands in for the live link where it cannot open (terminal-view.jsx).
  const canSend = connected || Boolean(postMessage);
  const [isPosting, setPosting] = useState(false);
  const refusedSend = useRef(null);
  const [queuePaused, setQueuePaused] = useState(false);
  const [markdownPreview, setMarkdownPreview] = useState(false);
  const [visibleTools, setVisibleTools] = useState(() => readComposerTools());
  const [toolOrder, setToolOrder] = useState(() => readComposerOrder());
  const [manageToolsOpen, setManageToolsOpen] = useState(false);
  const [queueTick, setQueueTick] = useState(0);
  const [agentPicker, setAgentPicker] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [agentQuery, setAgentQuery] = useState("");
  const [chosenLevel, setDisplayLevel] = useDisplayLevel();
  const [findOpen, setFindOpen] = useState(false);
  const [findRequest, setFindRequest] = useState(null);
  const [previewingFile, setPreviewingFile] = useState(null);
  const [forcedIds, setForcedIds] = useState(new Set());
  const [expandedId, setExpandedId] = useState(null);
  const [showRawText, setShowRawText] = useState({});
  const [timelineOpen, setTimelineOpenState] = useState(() => {
    if (typeof window === "undefined") return true;
    if (window.innerWidth <= 900) return false;
    try { const saved = localStorage.getItem("noyau:timeline-open"); if (saved === "0") return false; if (saved === "1") return true; } catch { /* ignore */ }
    return true;
  });
  const setTimelineOpen = useCallback((next) => {
    setTimelineOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : Boolean(next);
      if (typeof window !== "undefined" && window.innerWidth > 900) {
        try { localStorage.setItem("noyau:timeline-open", value ? "1" : "0"); } catch { /* ignore */ }
      }
      return value;
    });
  }, []);
  useEffect(() => { onSidePanelChange?.(timelineOpen); }, [timelineOpen, onSidePanelChange]);
  const [narrowSide, setNarrowSide] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.("(max-width: 900px)").matches));
  const [sidePane, setSidePane] = useWorkbenchPane();
  const [workbenchWidth, setWorkbenchWidth] = useWorkbenchWidth();
  const { technical } = usePersona();
  const [tagCaret, setTagCaret] = useState(null);
  const [tagAgents, setTagAgents] = useState([]);
  const [tagIndex, setTagIndex] = useState(0);
  const [tagSkills, setTagSkills] = useState(null);
  const [addedSkills, setAddedSkills] = useState([]);
  const [prPicker, setPrPicker] = useState(false);
  const [dictatedSubmit, setDictatedSubmit] = useState(0);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashClosed, setSlashClosed] = useState("");
  const [commandNotice, setCommandNotice] = useState("");
  const [fallback, setFallback] = useState(null);
  const [localTransition, setLocalTransition] = useState(null);
  const [openTurns, setOpenTurns] = useState(() => new Set());
  const [stopping, setStopping] = useState(false);
  // The server confirmed the stop, the session list has not said it yet.
  const [stopConfirmed, setStopConfirmed] = useState(false);
  const [leftRunning, setLeftRunning] = useState(0);
  const [freshBusy, setFreshBusy] = useState(false);
  const [delegating, setDelegating] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [rewinding, setRewinding] = useState(null);
  const [rewindBusy, setRewindBusy] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [hasCamera, setHasCamera] = useState(false);

  const planKey = `noyau:plan-first:${session.id}`;
  const [planFirst, setPlanFirstState] = useState(() => { try { return localStorage.getItem(planKey) === "1"; } catch { return false; } });
  useEffect(() => { try { setPlanFirstState(localStorage.getItem(planKey) === "1"); } catch { setPlanFirstState(false); } }, [planKey]);
  const setPlanFirst = (on) => { setPlanFirstState(on); try { if (on) localStorage.setItem(planKey, "1"); else localStorage.removeItem(planKey); } catch {} };

  const answeredPromptRef = useRef(null);
  const dragDepth = useRef(0);
  const input = useRef(null);
  const inlinePaste = useRef(false);
  const sendTouch = useRef(null);
  const scroll = useRef(null);
  const bottomAnchor = useRef(null);
  const stick = useRef(true);
  const drainingRef = useRef(false);
  const timelineListRef = useRef(null);
  const timelineStick = useRef(true);
  const currentSession = useRef(session.id);
  currentSession.current = session.id;
  const savedDrafts = useRef(new Map());
  const lastInsert = useRef(null);
  const lastInsertSeq = useRef(0);
  const sectionRef = useRef(null);
  const composeForm = useRef(null);
  const lastUserScroll = useRef(0);
  const touching = useRef(false);
  const lastScrollTop = useRef(0);
  const lastScrollHeight = useRef(0);
  const composerBlurTimer = useRef(0);
  const actionsRow = useRef(null);
  const recall = useRef({ index: -1, shown: "", original: "" });

  const store = draftStore || savedDrafts.current;
  const projectId = session.projectId || session.project?.id || "";
  // During a find session, show the whole thread so nothing is hidden from matches.
  const displayLevel = findOpen ? "all" : chosenLevel;
  const phone = usePhone();

  const feed = useConversationFeed({
    session, api, scrollRef: scroll, stickRef: stick, answeredPromptRef, setLocalTransition, setAddedSkills,
  });

  const closePrPicker = useCallback(() => setPrPicker(false), []);
  const noteUserScroll = () => { lastUserScroll.current = Date.now(); };

  const switchToOtherAccount = async () => {
    setAccountSwitch({ busy: true, error: "" });
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/claude-account`, { method: "POST", body: JSON.stringify({ accountId: "auto" }) });
      setAccountSwitch({ busy: false, error: "" });
    } catch (reason) {
      setAccountSwitch({ busy: false, error: reason.message });
    }
  };

  async function answerPanePrompt(option, text = "") {
    setPanePromptBusy(true);
    setPanePromptError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/prompt-answer`, {
        method: "POST",
        body: JSON.stringify({ fingerprint: feed.panePrompt.fingerprint, asked: feed.panePrompt.asked?.key, option: option.index, text, labels: feed.panePrompt.options.map((item) => item.label) }),
      });
      const card = describePrompt(feed.panePrompt);
      setPanePromptSent({ label: text || option.label, approval: card.kind === "approval", asked: askedOf(feed.panePrompt, card) });
      if (!feed.panePrompt.multi) answeredPromptRef.current = { fingerprint: feed.panePrompt.fingerprint, at: Date.now() };
      feed.setPanePrompt(null);
    } catch (reason) {
      setPanePromptError(reason.message);
      feed.refreshNow.current?.();
    } finally {
      setPanePromptBusy(false);
    }
  }

  function toggleVisibleTool(key) {
    setVisibleTools((old) => {
      const next = { ...old, [key]: !old[key] };
      try { localStorage.setItem(COMPOSER_TOOLS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }

  const toolSort = useSortable({
    order: toolOrder,
    grip: ".agent-chat-tool-grip",
    actions: null,
    label: (key) => tr(COMPOSER_TOOL_LABELS[key] || key),
    onCommit: (next) => { setToolOrder(next); try { localStorage.setItem(COMPOSER_ORDER_KEY, JSON.stringify(next)); } catch {} },
  });

  function updateDraft(value) { setDraft(value); store.set(session.id, { ...(store.get(session.id) || {}), draft: value }); }
  useEffect(() => {
    const onInsertPrompt = (event) => {
      const snippet = String(event.detail?.text || "").trim();
      if (!snippet) return;
      setDraft((prev) => {
        const next = prev ? `${prev}\n\n${snippet}` : snippet;
        store.set(session.id, { ...(store.get(session.id) || {}), draft: next });
        return next;
      });
      input.current?.focus();
    };
    window.addEventListener("noyau:insert-prompt", onInsertPrompt);
    return () => window.removeEventListener("noyau:insert-prompt", onInsertPrompt);
  }, [session.id]);
  const shownSession = useRef(session.id);
  shownSession.current = session.id;
  function updateAttachments(value) { setAttachments((old) => { const next = typeof value === "function" ? value(old) : value; store.set(session.id, { ...(store.get(session.id) || {}), attachments: next }); return next; }); }
  function updateQueue(value) { setQueue((old) => { const next = typeof value === "function" ? value(old) : value; store.set(session.id, { ...(store.get(session.id) || {}), queue: next }); return next; }); }
  function updateQueuePaused(value) { setQueuePaused((old) => { const next = typeof value === "function" ? value(old) : Boolean(value); store.set(session.id, { ...(store.get(session.id) || {}), queuePaused: next }); return next; }); }

  function scrollToBottom(smooth = false) {
    stick.current = true;
    if (scroll.current) {
      if (smooth && typeof scroll.current.scrollTo === "function") scroll.current.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" });
      else scroll.current.scrollTop = scroll.current.scrollHeight;
    }
    // A Multichat cell must not drag its grid or swipe along: scrollTop is enough there.
    if (!cell && bottomAnchor.current?.scrollIntoView) {
      try { bottomAnchor.current.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "end" }); } catch {}
    }
  }

  function registerPendingPrompt(rawText, { steer = false, delivered = false } = {}) {
    feed.setPaneQuotaExhausted(false);
    feed.setMcpSignIn(false);
    setStopConfirmed(false);
    const text = parseDelegate(rawText).text;
    const existingCount = feed.messages.filter((m) => m.direction === "in" && m.text?.trim() === text.trim()).length;
    const newMsg = {
      id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      direction: "in",
      from: tr("common.you"),
      text,
      at: new Date().toISOString(),
      pending: true,
      isBehindTurn: session.agentStatus?.state === "working",
      createdAt: Date.now(),
      existingCount,
      // Exact text typed into the CLI (delegation wrapper included): "send now" and automatic resend must retype this.
      ...(rawText !== text ? { sent: rawText } : {}),
    };
    feed.setPendingMessages((old) => keepPending(session.id, [...old, { ...newMsg, existingCount: existingCount + old.filter((item) => item.text?.trim() === text.trim()).length }]));
    if (!delivered && !connected && postMessage) {
      postMessage(rawText, newMsg.id, { steer }).catch((error) => {
        feed.setPendingMessages((old) => keepPending(session.id, old.filter((item) => item.id !== newMsg.id)));
        setSubmitError(error.message);
        if (!store.get(session.id)?.draft) updateDraft(rawText);
      });
    } else if (!delivered) onSubmit(rawText, newMsg.id, { steer });
    scrollToBottom(false);
    requestAnimationFrame(() => {
      scrollToBottom(false);
      setTimeout(() => scrollToBottom(false), 50);
      setTimeout(() => scrollToBottom(false), 220);
    });
  }

  // Reset per-session composer and UI state when switching agents.
  useEffect(() => {
    const saved = store.get(session.id);
    setDraft(saved?.draft || "");
    setAttachments(saved?.attachments || []);
    setQueue(saved?.queue || []);
    setQueuePaused(Boolean(saved?.queuePaused));
    setMarkdownPreview(false);
    setSubmitError("");
    setAgentPicker(false);
    setAgentQuery("");
    setTagSkills(null);
    setAddedSkills([]);
    setOpenTurns(new Set());
    setDelegating(false);
    setReplyTo(null);
    setRewinding(null);
    setLocalTransition(null);
    setDismissedWait(false);
    feed.setPanePrompt(null);
    setPanePromptSent(null);
    setPanePromptError("");
    recall.current = { index: -1, shown: "", original: "" };
    stick.current = true;
  }, [session.id, store]);

  useEffect(() => {
    const open = (event) => { if (event.detail?.pane) setSidePane(event.detail.pane); setTimelineOpen(true); };
    const openFind = (event) => {
      if (event?.detail?.sessionId && event.detail.sessionId !== session.id) return;
      const request = takeThreadFind(session.id) || (event?.detail?.query ? { ...event.detail } : null);
      if (event?.mount && !request) return;
      if (request) setFindRequest(request);
      setFindOpen(true);
    };
    openFind({ detail: { sessionId: session.id }, mount: true });
    // A "Your turn" notification lands here with ?browser=1 or ?screen=1: open that pane once.
    const params = new URLSearchParams(window.location.search);
    const wantedPane = ["browser", "screen"].find((pane) => params.get(pane) === "1");
    if (wantedPane && params.get("session") === session.id) {
      params.delete(wantedPane);
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
      open({ detail: { pane: wantedPane } });
    }
    // A notification about this agent's settings lands here with ?edit=agent: open its edit window once.
    if (params.get("edit") === "agent" && params.get("session") === session.id) {
      params.delete("edit");
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
      window.dispatchEvent(new CustomEvent("noyau:edit-agent", { detail: { sessionId: session.id } }));
    }
    // The browser pane's "Back to the conversation": on a narrow screen the pane covers the thread.
    const closeNarrow = () => { if (window.innerWidth <= 900) setTimelineOpen(false); };
    const toggle = () => setTimelineOpen((value) => !value);
    window.addEventListener("noyau:toggle-timeline", toggle);
    window.addEventListener("noyau:open-timeline", open);
    window.addEventListener("noyau:close-timeline", closeNarrow);
    window.addEventListener("noyau:open-find", openFind);
    return () => {
      window.removeEventListener("noyau:toggle-timeline", toggle);
      window.removeEventListener("noyau:open-timeline", open);
      window.removeEventListener("noyau:close-timeline", closeNarrow);
      window.removeEventListener("noyau:open-find", openFind);
    };
  }, [session.id]);

  useEffect(() => { if (!panePromptSent) return undefined; const timer = setTimeout(() => setPanePromptSent(""), 15_000); return () => clearTimeout(timer); }, [panePromptSent]);
  useEffect(() => {
    if (!toolsOpen) return undefined;
    const onKey = (event) => { if (event.key !== "Escape" || event.defaultPrevented) return; event.preventDefault(); setToolsOpen(false); setManageToolsOpen(false); if (phone) composeForm.current?.querySelector(".agent-chat-more-tools")?.focus({ preventScroll: true }); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [phone, toolsOpen]);

  useEffect(() => {
    const query = window.matchMedia?.("(max-width: 900px)");
    if (!query) return undefined;
    const sync = () => setNarrowSide(query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  // Closes the side panel when the screen turns narrow; on a first render already narrow, a pane opened by the URL
  // (a "Your turn in the browser" notification) stays open.
  const wasNarrowRef = useRef(null);
  useEffect(() => {
    const wasNarrow = wasNarrowRef.current;
    wasNarrowRef.current = narrowSide;
    if (narrowSide && wasNarrow === false) setTimelineOpen(false);
  }, [narrowSide]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onSkillAdded = (event) => {
      const detail = event.detail;
      if (!detail || detail.sessionId !== session.id || !detail.skill?.name) return;
      setAddedSkills((old) => [...old.filter((item) => item.name !== detail.skill.name), detail.skill].slice(-10));
      setTagSkills(null);
    };
    window.addEventListener("noyau:skill-added", onSkillAdded);
    return () => window.removeEventListener("noyau:skill-added", onSkillAdded);
  }, [session.id]);

  useEffect(() => {
    const failed = (event) => {
      const detail = event.detail || {};
      if (detail.sessionId !== session.id) return;
      if (detail.text) {
        setDraft((old) => { const next = old ? `${detail.text}\n\n${old}` : detail.text; store.set(session.id, { ...(store.get(session.id) || {}), draft: next }); return next; });
        feed.setPendingMessages((old) => keepPending(session.id, old.filter((item) => item.text !== detail.text)));
      }
      setSubmitError(tr("agent.sendingTerminalFailedCheckTerminal"));
    };
    const written = (event) => {
      const detail = event.detail || {};
      if (session.assistant !== "antigravity" || detail.sessionId !== session.id || !detail.id) return;
      feed.setPendingMessages((old) => keepPending(session.id, old.map((item) => (item.id === detail.id ? { ...item, terminalSent: true } : item))));
    };
    window.addEventListener("noyau:submit-failed", failed);
    window.addEventListener("noyau:submit-written", written);
    return () => {
      window.removeEventListener("noyau:submit-failed", failed);
      window.removeEventListener("noyau:submit-written", written);
    };
  }, [session.id, session.assistant, store]);

  useEffect(() => {
    if (!insertRequest || insertRequest.sessionId !== session.id || lastInsert.current === insertRequest.id) return;
    lastInsert.current = insertRequest.id;
    const chunks = insertRequest.chunks ? insertRequest.chunks.filter((chunk) => chunk.seq > lastInsertSeq.current) : [insertRequest];
    if (insertRequest.chunks?.length) lastInsertSeq.current = Math.max(lastInsertSeq.current, ...insertRequest.chunks.map((chunk) => chunk.seq));
    const text = chunks.map((chunk) => chunk.text || "").join("");
    const field = input.current;
    followInsert.current = Boolean(text && field && field.scrollHeight - field.scrollTop - field.clientHeight < INSERT_FOLLOW_PX);
    if (text) setDraft((old) => { const next = `${old}${old && !/\s$/.test(old) ? " " : ""}${text}`; store.set(session.id, { ...(store.get(session.id) || {}), draft: next }); return next; });
    if (insertRequest.attachments?.length) updateAttachments((old) => [...old, ...insertRequest.attachments]);
    if (chunks.some((chunk) => chunk.focus !== false)) input.current?.focus();
    if (chunks.some((chunk) => chunk.submit)) setDictatedSubmit((tick) => tick + 1);
    onInsertConsumed?.(insertRequest.id);
  }, [insertRequest, session.id, store, onInsertConsumed]);

  useEffect(() => {
    if (!dictatedSubmit) return;
    const form = composeForm.current;
    if (form?.requestSubmit) form.requestSubmit();
    else send();
  }, [dictatedSubmit]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => clearTimeout(composerBlurTimer.current), []);
  useEffect(() => { setStopping(false); setStopConfirmed(false); setLeftRunning(0); }, [session.id]);
  useEffect(() => { if (!stopConfirmed) return undefined; const timer = setTimeout(() => setStopConfirmed(false), STOP_CONFIRMED_MS); return () => clearTimeout(timer); }, [stopConfirmed]);
  useEffect(() => { if (session.agentStatus?.state !== "working") { setStopping(false); setStopConfirmed(false); } else setLeftRunning(0); }, [session.agentStatus?.state]);
  useEffect(() => { setDismissedWait(false); }, [session.id, session.agentStatus?.state]);
  useEffect(() => {
    const started = (event) => { if (event.detail?.sessionId === session.id) { setLocalTransition({ ...event.detail, startedAt: new Date().toISOString() }); stick.current = true; } };
    window.addEventListener("noyau:context-transition", started);
    return () => window.removeEventListener("noyau:context-transition", started);
  }, [session.id]);
  useEffect(() => { if (!localTransition) return undefined; const timer = setTimeout(() => setLocalTransition(null), 12_000); return () => clearTimeout(timer); }, [localTransition]);
  useEffect(() => {
    // Known before the sheet opens, so its tiles do not move when the camera is found.
    if (!phone) return undefined;
    let live = true;
    navigator.mediaDevices?.enumerateDevices?.().then((devices) => { if (live) setHasCamera(devices.some((device) => device.kind === "videoinput")); }).catch(() => {});
    return () => { live = false; };
  }, [phone, toolsOpen]);

  // Placed in the same commit as the new draft: a frame later, keys typed right after Enter/Tab would land before the caret move.
  const pendingCaret = useRef(null);
  const followInsert = useRef(false);
  // Text inserted without focus (dictation) does not scroll the field by itself: past its maximum height, new words would land out of sight.
  useLayoutEffect(() => { const field = input.current; if (!followInsert.current || !field) return; followInsert.current = false; field.scrollTop = field.scrollHeight; }, [draft]);
  useLayoutEffect(() => { const position = pendingCaret.current; const field = input.current; if (position === null || !field) return; pendingCaret.current = null; field.focus(); field.setSelectionRange(position, position); }, [draft]);
  // Another conversation opens at its end: a scroll in the one before says nothing about it.
  useLayoutEffect(() => { stick.current = true; lastUserScroll.current = 0; lastScrollTop.current = 0; if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [session.id]);
  useWaitingCardInView(session.id, scroll, stick);
  useEffect(() => (scroll.current ? followEnd(scroll.current, () => stick.current && !touching.current) : undefined), []);

  const { displayMessages, gapAt } = useMemo(() => {
    const offset = Math.max(0, feed.messagesTotal - feed.messages.length);
    const withoutPlan = (message) => (message.direction === "in" && typeof message.text === "string" ? stripPlanInstruction(message.text) : {});
    const loaded = mergePendingTimeline(feed.messages, [
      ...feed.pendingMessages,
      ...queue.map((item, index) => ({ id: item.id || `queued-${index}`, direction: "in", from: tr("common.you"), text: parseDelegate(item.text).text, at: item.createdAt, queuedItem: true, queueIndex: index })),
    ]).map((message, idx) => ({
      ...message,
      ...withoutPlan(message),
      stableId: message.id || `msg-${message.direction || "u"}-${idx + offset}-${String(message.at ?? "").replace(/[^a-zA-Z0-9]/g, "_")}`,
    }));
    const older = feed.pinWindow.map((message, index) => ({ ...message, ...withoutPlan(message), stableId: `window-${message.direction}-${index}-${stamp(message.at)}` }));
    const { messages, gapAt } = withOlderWindow(older, loaded);
    return { displayMessages: markPinned(messages, feed.pinnedMessages), gapAt };
  }, [feed.messages, feed.pendingMessages, feed.messagesTotal, feed.pinWindow, feed.pinnedMessages, queue]);

  const transitionCandidate = feed.contextTransition || localTransition;
  const transition = transitionCandidate && !feed.contextEvents.some((event) => (
    event.kind === transitionCandidate.kind
    && (event.kind !== "switch" || (event.from === transitionCandidate.from && event.to === transitionCandidate.to))
    && stamp(event.at) >= Date.parse(transitionCandidate.startedAt || "")
  )) ? transitionCandidate : null;

  const { main: splitMessages, exchanges: receivedExchanges, founderMessages } = useMemo(
    () => splitInterAgent(hideMarkedCommands(displayMessages, feed.contextEvents)),
    [displayMessages, feed.contextEvents],
  );
  const contextFeed = useMemo(
    () => mergeContextEvents(splitMessages, [
      ...(gapAt ? [{ kind: "gap", manual: true, at: gapAt }] : []),
      ...feed.contextEvents,
      ...(transition ? [{ ...transition, at: transition.startedAt, loading: true }] : []),
    ]),
    [splitMessages, feed.contextEvents, transition, gapAt],
  );
  const shownTools = useMemo(() => visibleCalls(feed.tools, displayLevel), [feed.tools, displayLevel]);
  const toggleTurn = useCallback((id) => setOpenTurns((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; }), []);
  const feedMessages = useMemo(
    () => foldTurns(visibleMessages(mergeToolGroups(contextFeed, shownTools), displayLevel), { open: openTurns, disabled: findOpen || displayLevel === "zen" }),
    [contextFeed, shownTools, displayLevel, openTurns, findOpen],
  );
  const pendingIds = useMemo(() => feedMessages.filter((message) => message.pending && !message.queuedItem && message.id).map((message) => message.id), [feedMessages]);
  const lastPendingId = pendingIds.at(-1) ?? null;

  const side = useConversationSideData({
    session,
    api,
    projectId,
    fileDeliveries: feed.fileDeliveries,
    founderMessages,
    receivedExchanges,
    timelineOpen,
    sidePane,
    hasPanel: !cell,
    onOpenTodoRef,
    showOlder: feed.showOlder,
  });

  const messageFiles = useMemo(() => {
    const delivered = attachFileDeliveries(splitMessages, feed.fileDeliveries, side.projectFiles);
    return new Map(splitMessages.filter((message) => message.direction === "out").map((message) => [message.stableId, mergeFiles([], delivered.get(message.stableId))]));
  }, [splitMessages, feed.fileDeliveries, side.projectFiles]);

  useEffect(() => { if (stick.current) scrollToBottom(); }, [displayMessages.length, session.agentStatus?.state, queue.length, feed.activity, feed.panePrompt?.fingerprint]);

  const scrollTimelineToBottom = useCallback(() => { if (timelineListRef.current) timelineListRef.current.scrollTop = timelineListRef.current.scrollHeight; }, []);
  useEffect(() => {
    timelineStick.current = true;
    const raf = requestAnimationFrame(() => { scrollTimelineToBottom(); setTimeout(scrollTimelineToBottom, 80); });
    return () => cancelAnimationFrame(raf);
  }, [session.id, scrollTimelineToBottom]);
  useEffect(() => {
    if (!timelineStick.current) return undefined;
    const raf = requestAnimationFrame(scrollTimelineToBottom);
    return () => cancelAnimationFrame(raf);
  }, [displayMessages.length, timelineOpen, scrollTimelineToBottom]);

  // Automatically drain queued messages as soon as the agent becomes idle.
  useEffect(() => {
    if (!queuePaused && !["working", "limited"].includes(session.agentStatus?.state) && !session.agentStatus?.blocked && canSend && queue.length > 0 && !feed.pendingMessages.length && !drainingRef.current) {
      drainingRef.current = true;
      const nextItem = queue[0];
      updateQueue((old) => old.slice(1));
      registerPendingPrompt(nextItem.text);
      setTimeout(() => { drainingRef.current = false; setQueueTick((tick) => tick + 1); }, 1200);
    }
  }, [queuePaused, session.agentStatus?.state, session.agentStatus?.blocked, canSend, queue.length, onSubmit, feed.messages, feed.pendingMessages.length, queueTick]);

  // Tag & slash autocomplete.
  const tag = tagCaret === null ? null : tagAtCaret(draft, tagCaret);
  useEffect(() => {
    if (tag?.kind !== "agent") return undefined;
    let active = true;
    api("/api/agent-tools/agents").then((result) => { if (active) setTagAgents(result.agents || []); }).catch(() => { if (active) setTagAgents([]); });
    return () => { active = false; };
  }, [api, tag?.kind]);
  useEffect(() => {
    if (tag?.kind !== "skill" || tagSkills) return undefined;
    let active = true;
    api(`/api/sessions/${encodeURIComponent(session.id)}/skills`).then((result) => { if (active) setTagSkills(result.skills || []); }).catch(() => { if (active) setTagSkills([]); });
    return () => { active = false; };
  }, [api, tag?.kind, tagSkills, session.id]);
  useEffect(() => { setTagIndex(0); }, [tag?.kind, tag?.query]);

  const prMentions = usePrMentions({ api, sessionId: session.id, active: gitRepo && tag?.kind === "pr", query: tag?.kind === "pr" ? tag.query : "" });
  const mentionSources = useMentionSources({ api, sessionId: session.id, active: tag?.kind === "agent", query: tag?.query || "" });
  const draftChipList = useMemo(() => draftChips(draft, { skillTokens: (tagSkills || []).map((item) => item.token) }), [draft, tagSkills]);
  const slashCommandsFor = useMemo(() => slashSuggestions(session.assistant, "/"), [session.assistant]);
  const slashResults = useMemo(() => slashSuggestions(session.assistant, draft), [session.assistant, draft]);
  useEffect(() => { setSlashIndex(0); }, [draft]);
  useEffect(() => { if (!commandNotice) return undefined; const timer = setTimeout(() => setCommandNotice(""), 6_000); return () => clearTimeout(timer); }, [commandNotice]);
  const slashOpen = slashResults.length > 0 && slashClosed !== draft;

  function mentionResults(query) {
    const agentItems = tagAgents.filter((item) => item.sessionId !== session.id && item.assistant !== "shell" && tagMatches(`${item.name} ${item.projectName || ""} ${item.projectName || ""}.${item.name} ${item.id}`, query)).slice(0, 5).map((item) => ({ id: item.id, group: "agent", agent: item, label: item.name, detail: item.projectName || tr("common.noProject"), reference: `@${item.name} (agent Noyau : ${item.id})` }));
    const fileItems = rankFiles(mentionSources.files, query, 6).map((file) => ({ id: `file-${file}`, group: "file", icon: "file", label: file.slice(file.lastIndexOf("/") + 1), detail: file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : tr("agent.projectRoot"), reference: fileReference(file) }));
    const modelItems = !query ? [] : mentionSources.models.filter((model) => tagMatches(`${model.id} ${model.label} ${model.engineLabel} ${model.label}:${model.engine}`, query)).slice(0, 4).map((model) => ({ id: `model-${model.engine}-${model.id}`, group: "model", icon: "memory", label: model.label, detail: tr("agent.modelMentionedAgentsModelStays", model.engineLabel), reference: modelReference(model) }));
    return /[/.]/u.test(query) ? [...fileItems, ...agentItems, ...modelItems] : [...agentItems, ...fileItems, ...modelItems];
  }

  const tagResults = !tag ? [] : tag.kind === "skill"
    ? (tagSkills || []).filter((item) => tagMatches(`${item.name} ${item.description}`, tag.query)).slice(0, 8).map((item) => ({ id: `skill-${item.name}`, label: `$${item.name}`, detail: item.description || (item.scope === "project" ? tr("agent.projectSkill") : tr("agent.installedSkill")), reference: item.token }))
    : tag.kind === "agent"
      ? mentionResults(tag.query)
      : tag.kind === "pr"
        ? prMentions.map((pr) => ({ id: `pr-${pr.number}`, icon: "swap", label: `#${pr.number}`, detail: [pr.title, pr.state === "MERGED" ? tr("agent.merged") : pr.state === "CLOSED" ? tr("agent.closed") : pr.draft ? tr("common.draft") : ""].filter(Boolean).join(" · "), reference: prReference(pr) }))
        : side.todos.filter((item) => tagMatches(`*${String(item.id || "").split("-").pop().slice(-4).toUpperCase()} ${item.text}`, tag.query)).slice(0, 8).map((item) => ({ id: item.id, label: `*${String(item.id || "").split("-").pop().slice(-4).toUpperCase()}`, detail: item.text, reference: `*${String(item.id || "").split("-").pop().slice(-4).toUpperCase()} « ${item.text} »` }));

  function selectTag(item) {
    if (!tag || !item) return;
    const next = replaceTag(draft, tag, item.reference);
    const position = tag.start + item.reference.length + 1;
    pendingCaret.current = position;
    updateDraft(next);
    setTagCaret(null);
  }

  function insertPr(pr) {
    const reference = prReference(pr);
    updateDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}${reference} `);
    setPrPicker(false);
    requestAnimationFrame(() => input.current?.focus());
  }

  function selectSlash(item) { updateDraft(`${item.name}${item.args ? " " : ""}`); input.current?.focus(); }

  const quotaExhausted = conversationQuotaExhausted({ session, messages: feed.messages, activity: feed.activity, quota: feed.quota, paneQuotaExhausted: feed.paneQuotaExhausted, paneLimitedAt: feed.paneLimitedAt, pending: feed.pendingMessages.length > 0 });
  const quotaBack = !quotaExhausted && (session.canEdit !== false || session.canDrive) && !feed.pendingMessages.length && (session.agentStatus?.state === "limited" || feed.paneQuotaExhausted);
  useEffect(() => {
    let active = true;
    setFallback(null);
    if (!quotaExhausted || session.assistant !== "claude") return () => { active = false; };
    const check = () => api(`/api/sessions/${encodeURIComponent(session.id)}/claude-account-fallback`).then((result) => { if (active) setFallback((current) => (current?.available === result?.available && current?.autoSwitch === result?.autoSwitch ? current : result)); }).catch(() => {});
    check();
    const timer = setInterval(check, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [quotaExhausted, session.id, session.assistant, api]);

  // The header of the page says the same thing as the steps, from the same reading and at the same moment.
  const { lostSinceMs } = feed;
  const isLinkLost = Boolean(lostSinceMs);
  const ownNotice = useLinkNotice(lostSinceMs);
  const isLossShown = isLinkLossShown ?? Boolean(ownNotice);
  const shownLostSinceMs = isLossShown ? lostSinceMs : null;
  useEffect(() => {
    if (!isLinkLost || !onLinkLost) return undefined;
    onLinkLost(lostSinceMs);
    return () => onLinkLost(null);
  }, [isLinkLost, lostSinceMs, onLinkLost]);

  const agentBusy = ["working", "limited"].includes(session.agentStatus?.state);
  const toolRunning = shownTools.some((call) => call.status === "running");
  const waitingCallId = feed.panePrompt?.asked?.callId || callAskedAbout(feed.tools, feed.panePrompt)?.id || null;
  const streamingId = agentBusy ? feedMessages.findLast((message) => message.direction === "out" && typeof message.text === "string")?.stableId ?? null : null;
  const lastUserMsgIndex = feedMessages.map((m) => (m.queuedItem ? null : m.direction)).lastIndexOf("in");
  const isWorkingOnLastMsg = session.agentStatus?.state === "working" && lastUserMsgIndex !== -1 && lastUserMsgIndex > feedMessages.map((m) => (m.final === false ? "note" : m.direction)).lastIndexOf("out");
  const awaitingPlan = session.agentStatus?.state !== "working" && !feed.pendingMessages.length && !queue.length && planAwaiting(displayMessages);
  const rewindCut = rewinding ? stamp(rewinding.at) : null;
  const roundStop = phone && session.agentStatus?.state === "working" && !stopConfirmed && !draft.trim() && !attachments.length;
  const runningSubagents = feed.subagents.filter((item) => item.running).length;
  const shownSubagents = runningSubagents ? feed.subagents.filter((item) => item.running || Date.now() - Date.parse(item.updatedAt) < 3_600_000) : [];

  const lastMain = splitMessages.filter((message) => !(message.direction === "in" && message.kind === "incident")).at(-1);
  const answerKey = lastMain?.direction === "out" && lastMain.final !== false && !lastMain.pending ? `${lastMain.at}:${String(lastMain.text || "").length}` : null;
  const { suggestion: nextPrompt, dismiss: dismissNextPrompt } = useNextPrompt({
    api, sessionId: session.id, answerKey,
    enabled: !draft && !attachments.length && !agentBusy && !queue.length && !rewinding && !replyTo && !delegating && session.assistant !== "shell",
  });
  // Desktop: the message takes one line, and what it will be sent with sits under it. A multichat cell is too narrow for it.
  const isLine = !phone && !cell;
  const compactActions = useFitRow(actionsRow, [Boolean(draft.trim() || attachments.length), agentBusy, Boolean(nextPrompt && !draft), queue.length > 0, planFirst, delegating, Boolean(gitRepo), agents.length > 1, draft.length > COMPOSER_LIMIT * 0.8, Object.entries(visibleTools).filter(([, v]) => v).map(([k]) => k).join(",")].join("|"));

  const skillAnchorMap = useMemo(() => {
    const map = new Map();
    if (!addedSkills.length || !feedMessages.length) return map;
    const toMs = (value) => (typeof value === "number" && Number.isFinite(value) ? value : Date.parse(value) || 0);
    const dated = feedMessages.map((message, idx) => ({ idx, at: toMs(message.at) })).filter((item) => item.at > 0);
    for (const skill of addedSkills) {
      const skillAt = toMs(skill.at);
      let targetIdx = feedMessages.length - 1;
      if (skillAt > 0 && dated.length) {
        const match = [...dated].reverse().find((item) => item.at <= skillAt + 2000);
        targetIdx = match ? match.idx : (!feed.olderMessages ? dated[0].idx : -1);
      }
      if (targetIdx >= 0) map.set(targetIdx, [...(map.get(targetIdx) || []), skill]);
    }
    return map;
  }, [addedSkills, feedMessages, feed.olderMessages]);

  function removeAttachment(index) {
    updateAttachments((old) => { const gone = old[index]; if (gone?.preview) URL.revokeObjectURL(gone.preview); return old.filter((_, n) => n !== index); });
  }

  async function replaceAnnotatedAttachment(index, file) {
    const form = new FormData();
    form.append("file", file);
    form.append("sessionId", session.id);
    const result = await api("/api/uploads/file", { method: "POST", body: form });
    const preview = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
    updateAttachments((old) => old.map((item, i) => {
      if (i !== index) return item;
      if (item?.preview) URL.revokeObjectURL(item.preview);
      return { name: file.name, path: result.path, ...(preview ? { preview } : {}) };
    }));
  }

  async function addFiles(files, meta = {}) {
    if (!files.length || uploading) return;
    const uploadSession = session.id;
    setUploading(true);
    feed.setError("");
    try {
      for (const file of files) {
        if (file.size > MAX_UPLOAD_BYTES) {
          if (session.yolo || session.permissionMode === "full") {
            const mb = Math.max(1, Math.round(file.size / (1024 * 1024)));
            const note = `[Large local file: ${file.name} (${mb} MB)]`;
            updateDraft((old) => (old.trim() ? `${old.replace(/\s+$/, "")}\n\n${note}` : note));
            continue;
          }
          throw new Error(tr("common.fileTooLarge500Mb"));
        }
        const form = new FormData();
        form.append("file", file);
        form.append("sessionId", session.id);
        const result = await api("/api/uploads/file", { method: "POST", body: form });
        if (currentSession.current !== uploadSession) break;
        const preview = /^image\//.test(file.type) && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
        updateAttachments((old) => [...old, { name: file.name, path: result.path, ...(preview ? { preview } : {}), ...(meta.pasted ? { pasted: meta.pasted } : {}) }]);
      }
    } catch (reason) {
      feed.setError(reason.message);
    } finally {
      setUploading(false);
    }
  }

  function editQueueItem(index) {
    const item = queue[index];
    if (!item) return;
    updateQueue((old) => old.filter((_, i) => i !== index));
    const parsed = parseDelegate(item.text);
    updateDraft(parsed.text);
    setDelegating(parsed.delegated);
    input.current?.focus();
  }

  function cancelQueueItem(index) { updateQueue((old) => old.filter((_, i) => i !== index)); }

  function sendQueueItemNow(index) {
    const item = queue[index];
    if (!item) return;
    updateQueue((old) => old.filter((_, i) => i !== index));
    registerPendingPrompt(item.text, { steer: agentBusy });
  }

  function enqueueDraft() {
    const attachmentText = attachments.map((file) => tr("common.attachedFile", file.path)).join("\n");
    const body = draft.replace(/^\r?\n+/, "").replace(/\s+$/, "");
    const request = [body, attachmentText].filter(Boolean).join("\n\n");
    const quoted = replyTo && request ? quoteReply(replyTo, request) : request;
    const text = delegating && quoted ? delegateMessage(quoted) : quoted;
    if (!text || text.length > COMPOSER_LIMIT) return;
    setDelegating(false);
    setReplyTo(null);
    updateQueue((old) => [...old, { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() }]);
    updateDraft("");
    updateAttachments([]);
    input.current?.blur();
    stick.current = true;
  }

  // Nothing to preview in an empty field: the request leads back to writing, never to an empty box.
  const previewing = markdownPreview && Boolean(draft.trim());
  useEffect(() => { if (markdownPreview && !draft.trim()) setMarkdownPreview(false); }, [markdownPreview, draft]);
  function toggleMarkdownPreview() {
    if (!draft.trim()) { input.current?.focus(); return; }
    setMarkdownPreview((on) => !on);
  }
  function backToWriting() {
    setMarkdownPreview(false);
    requestAnimationFrame(() => input.current?.focus());
  }

  // The words stay in the field until the server has them.
  async function sendByPost(text, { command = "" } = {}) {
    const sessionId = session.id;
    const sentDraft = draft;
    // Retried with the same words: if the server took them before its answer was lost, they are not typed again.
    const last = refusedSend.current;
    const id = last?.sessionId === sessionId && last.text === text ? last.id : `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPosting(true);
    setSubmitError("");
    try {
      await postMessage(text, id, { steer: agentBusy });
    } catch (error) {
      refusedSend.current = { sessionId, text, id };
      if (shownSession.current === sessionId) setSubmitError(error.message);
      return;
    } finally {
      setPosting(false);
    }
    refusedSend.current = null;
    const saved = store.get(sessionId) || {};
    if (shownSession.current !== sessionId) { if (saved.draft === sentDraft) store.set(sessionId, { ...saved, draft: "", attachments: [] }); return; }
    if (command) setCommandNotice(command);
    else registerPendingPrompt(text, { delivered: true });
    setMarkdownPreview(false);
    setDelegating(false);
    setReplyTo(null);
    if (saved.draft === sentDraft) updateDraft("");
    updateAttachments([]);
  }

  function send(event) {
    event?.preventDefault?.();
    const attachmentText = attachments.map((file) => tr("common.attachedFile", file.path)).join("\n");
    const body = draft.replace(/^\r?\n+/, "").replace(/\s+$/, "");
    const request = [body, attachmentText].filter(Boolean).join("\n\n");
    const quoted = replyTo && request ? quoteReply(replyTo, request) : request;
    const planned = planFirst && !delegating && quoted ? planRequest(quoted) : quoted;
    const text = delegating && quoted ? delegateMessage(quoted) : planned;
    if (!text || text.length > COMPOSER_LIMIT || !canSend || isPosting || uploading) return;
    if (isSlashCommand(draft) && !attachments.length && slashCommandsFor.length) {
      if (!connected) { void sendByPost(draft.trim(), { command: draft.trim().split(/\s/)[0] }); return; }
      setSubmitError("");
      setReplyTo(null);
      setDelegating(false);
      onSubmit(draft.trim(), `command-${Date.now()}`);
      setCommandNotice(draft.trim().split(/\s/)[0]);
      updateDraft("");
      return;
    }
    const freeOption = feed.panePrompt?.options.find((option) => option.freeText);
    if (freeOption && request && !delegating) {
      void answerPanePrompt(freeOption, request);
      updateDraft("");
      return;
    }
    if (!connected) { void sendByPost(text); return; }
    input.current?.blur();
    setMarkdownPreview(false);
    setSubmitError("");
    setDelegating(false);
    setReplyTo(null);
    registerPendingPrompt(text, { steer: agentBusy });
    updateDraft("");
    updateAttachments([]);
  }

  async function submitRewind() {
    const attachmentText = attachments.map((file) => tr("common.attachedFile", file.path)).join("\n");
    const body = draft.replace(/^\r?\n+/, "").replace(/\s+$/, "");
    const text = [body, attachmentText].filter(Boolean).join("\n\n");
    if (!text || text.length > COMPOSER_LIMIT || uploading || rewindBusy || !rewinding) return;
    setRewindBusy(true);
    setSubmitError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/rewind`, { method: "POST", body: JSON.stringify({ at: rewinding.at, original: rewinding.text, text }) });
      setRewinding(null);
      updateDraft("");
      updateAttachments([]);
      input.current?.blur();
      stick.current = true;
      void feed.refreshNow.current?.();
    } catch (reason) {
      setSubmitError(reason?.message || tr("agent.couldNotRestartConversationMessage"));
    } finally {
      setRewindBusy(false);
    }
  }

  function startRewind(message) {
    setReplyTo(null);
    setDelegating(false);
    setSubmitError("");
    setRewinding({ at: message.at, text: message.text });
    updateDraft(message.text);
    requestAnimationFrame(() => { const field = input.current; if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); } });
  }

  async function startFresh() {
    if (!(await noyauConfirm(tr("common.restartCleanContextResumesOwn", session.name), { confirmLabel: tr("common.restart") }))) return;
    setFreshBusy(true);
    setLocalTransition({ kind: "fresh", sessionId: session.id });
    try { await api(`/api/sessions/${encodeURIComponent(session.id)}/fresh`, { method: "POST" }); } catch (reason) { setSubmitError(reason.message); } finally { setFreshBusy(false); }
  }

  function quoteMessage(message) {
    const selected = String(window.getSelection?.()?.toString() || "").trim();
    const body = selected && String(message.text).includes(selected.slice(0, 40)) ? selected : String(message.text || "").trim();
    const short = body.length > 600 ? `${body.slice(0, 597)}…` : body;
    const author = message.direction === "in" ? tr("common.me") : session.name;
    const quote = `> **${author}** :\n${short.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    setDraft((old) => { const next = `${quote}${old || ""}`; store.set(session.id, { ...(store.get(session.id) || {}), draft: next }); return next; });
    requestAnimationFrame(() => { const node = input.current; if (node) { node.focus(); node.selectionStart = node.selectionEnd = node.value.length; } });
  }

  function restoreStashed(entry) {
    const text = draft.trim() ? `${draft.replace(/\s+$/u, "")}\n\n${entry.text}` : entry.text;
    updateDraft(text);
    updateAttachments((old) => [...old, ...(entry.attachments || []).filter((file) => !old.some((item) => item.path === file.path))]);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(text.length, text.length); });
  }

  function recallPrompt(event) {
    const state = recall.current;
    const browsing = state.index >= 0 && draft === state.shown;
    if (!browsing && draft) return;
    const up = event.key === "ArrowUp";
    if (!browsing && !up) return;
    const history = founderMessages.filter((message) => message.direction === "in" && !message.pending && !message.queuedItem).map((message) => message.text).reverse();
    const index = browsing ? state.index + (up ? 1 : -1) : 0;
    if (index >= history.length) return;
    event.preventDefault();
    if (index < 0) { recall.current = { index: -1, shown: "", original: "" }; updateDraft(""); return; }
    recall.current = { index, shown: history[index], original: "" };
    updateDraft(history[index]);
  }

  function openExchange(id) {
    side.setPeerFilter(null);
    setSidePane("agents");
    setTimelineOpen(true);
    side.setFocusedExchange(id);
    side.setThreadLimit((value) => Math.max(value, side.filteredThread.findIndex((item) => item.id === id) + 1));
    requestAnimationFrame(() => document.querySelector(`[data-exchange-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }));
  }

  function reactToExchange(item) {
    const quote = tr(item.incoming ? "conversation.aboutMessageReceived" : "conversation.aboutYourMessageTo", item.peer, oneLine(item.text, 90));
    updateDraft(`${draft}${draft && !/\s$/.test(draft) ? "\n" : ""}${quote}`);
    if (window.innerWidth <= 900) setTimelineOpen(false);
    requestAnimationFrame(() => document.querySelector(".agent-conversation textarea")?.focus());
  }

  const scrollToMessage = useCallback((id) => {
    if (!scroll.current || !id) return;
    stick.current = false;
    const target = [...scroll.current.querySelectorAll("article[data-chat-id]")].find((art) => art.getAttribute("data-chat-id") === String(id));
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.remove("highlight-targeted");
    void target.offsetWidth;
    target.classList.add("highlight-targeted");
    setTimeout(() => target.classList.remove("highlight-targeted"), 1000);
  }, []);

  const stopAgent = async () => {
    const { id } = session;
    const isHere = () => shownSession.current === id;
    setStopping(true);
    setSubmitError("");
    // The queue would send its next message as soon as the agent is idle.
    if (queue.length) updateQueuePaused(true);
    try {
      const result = await stopAgentWork(api, id, { pending: feed.pendingMessages.map((item) => item.sent || item.text) });
      if (!isHere()) return;
      if (result?.stopped === false) { setStopping(false); setSubmitError(tr("conversation.stopFailed", session.name)); return; }
      if (result?.restored?.length) takeBackMessages(result.restored);
      setLeftRunning(result?.background || 0);
      setStopping(false);
      setStopConfirmed(true);
    } catch (error) {
      if (isHere()) { setStopping(false); setSubmitError(error.message); }
    }
  };
  // Stopped before the agent answered: the message goes back to the field, to edit or send again.
  const takeBackMessages = (texts) => {
    const back = feed.pendingMessages.filter((item) => texts.includes(item.sent || item.text));
    if (!back.length) return;
    feed.setPendingMessages((old) => keepPending(session.id, old.filter((item) => !back.some((taken) => taken.id === item.id))));
    setDraft((old) => { const next = [...back.map((item) => item.text), old].filter((text) => text?.trim()).join("\n\n"); store.set(session.id, { ...(store.get(session.id) || {}), draft: next }); return next; });
  };
  const stopLeftRunning = async () => {
    setLeftRunning(0);
    try { setLeftRunning((await stopAgentWork(api, session.id, { background: true }))?.background || 0); } catch (error) { setSubmitError(error.message); }
  };
  // Typing Enter or Escape for a waiting message needs the live link.
  const needsLiveLink = isOldAndroidApp && !connected && Boolean(postMessage);
  const handleForceSend = (msg) => { if (needsLiveLink) { setSubmitError(tr("terminal.needsLiveLink")); return; } if (!msg?.id || forcedIds.has(msg.id)) return; setForcedIds((prev) => new Set([...prev, msg.id])); onForceSubmit?.(msg.sent || msg.text); };
  const replyToQuestion = (question) => { setReplyTo(question); if (window.innerWidth <= 800) setTimelineOpen(false); input.current?.focus(); };
  const answerQuestion = (question, answer) => { if (!canSend) return; stick.current = true; registerPendingPrompt(quoteReply(question, answer)); };
  const approvePlan = () => { if (!canSend) return; stick.current = true; registerPendingPrompt(PLAN_APPROVED); };
  const [dismissedSecrets, setDismissedSecrets] = useState(readDismissedSecrets);
  const activeSecretRequest = feed.secretRequest && !dismissedSecrets.includes(feed.secretRequest.id) ? feed.secretRequest : null;
  const googleApprovals = useGoogleApprovals(api, session.id, { enabled: session.canEdit !== false });
  const pluginConnections = usePluginConnections(api, session.id, { enabled: session.canEdit !== false });
  const changeRequests = useAgentRequests(api, "/api/change-requests", session.id, { enabled: session.canEdit !== false });
  const memoryRequests = useMemoryRequests(api, session.id, { enabled: session.canEdit !== false });
  const dismissSecret = (id) => { if (id) setDismissedSecrets(rememberDismissedSecret(id)); };
  const handleSecretSaved = (prompt, id) => {
    dismissSecret(id);
    if (canSend && prompt) { stick.current = true; registerPendingPrompt(prompt); }
  };
  const { togglePin, pinNotice } = usePinnedMessages({
    session, api, feed, messages: displayMessages, scrollRef: scroll, stickRef: stick,
    onJumpStart: () => { if (narrowSide) setTimelineOpen(false); },
    onError: setSubmitError,
  });
  const composerFocus = (event) => { clearTimeout(composerBlurTimer.current); if (event.target.tagName === "TEXTAREA") setComposerFocused(true); };
  // A pill's menu is drawn outside the form: the composer must not collapse under it.
  const composerBlur = (event) => { if (event.currentTarget.contains(event.relatedTarget) || event.relatedTarget?.closest?.(".ny-dropup")) return; clearTimeout(composerBlurTimer.current); composerBlurTimer.current = setTimeout(() => setComposerFocused(false), 250); };
  const hasDroppedFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");

  const itemActionsRef = useRef({});
  itemActionsRef.current = {
    toggleTurn, openExchange, setPreviewingFile, openTodoRef: side.openTodoRef,
    answerQuestion, replyToQuestion, flagNotQuestion: side.flagNotQuestion, dismissQuestion: side.dismissQuestion,
    quoteMessage, handleForceSend,
    removePending: (id) => feed.setPendingMessages((old) => keepPending(session.id, old.filter((item) => item.id !== id))),
    sendQueueItemNow, editQueueItem, cancelQueueItem, startRewind,
    reuseMessage: (text) => { updateDraft(text); input.current?.focus(); },
    togglePin,
  };
  const stableActions = useMemo(() => ({
    toggleTurn: (...a) => itemActionsRef.current.toggleTurn(...a),
    openExchange: (...a) => itemActionsRef.current.openExchange(...a),
    setPreviewingFile: (...a) => itemActionsRef.current.setPreviewingFile(...a),
    openTodoRef: (...a) => itemActionsRef.current.openTodoRef(...a),
    answerQuestion: (...a) => itemActionsRef.current.answerQuestion(...a),
    replyToQuestion: (...a) => itemActionsRef.current.replyToQuestion(...a),
    flagNotQuestion: (...a) => itemActionsRef.current.flagNotQuestion(...a),
    dismissQuestion: (...a) => itemActionsRef.current.dismissQuestion(...a),
    quoteMessage: (...a) => itemActionsRef.current.quoteMessage(...a),
    handleForceSend: (...a) => itemActionsRef.current.handleForceSend(...a),
    removePending: (...a) => itemActionsRef.current.removePending(...a),
    sendQueueItemNow: (...a) => itemActionsRef.current.sendQueueItemNow(...a),
    editQueueItem: (...a) => itemActionsRef.current.editQueueItem(...a),
    cancelQueueItem: (...a) => itemActionsRef.current.cancelQueueItem(...a),
    startRewind: (...a) => itemActionsRef.current.startRewind(...a),
    reuseMessage: (...a) => itemActionsRef.current.reuseMessage(...a),
    togglePin: (...a) => itemActionsRef.current.togglePin(...a),
  }), []);

  // Inter-agent messages carry only the sender's name: its session gives the logo. An agent of this project wins a shared name, then one with a logo or core mark.
  // Keyed on what the avatars show, so the sessions poll does not re-render the thread.
  const senderKey = agents.map((agent) => `${agent.name}\t${agent.projectId || ""}\t${agent.logoUrl || ""}\t${agent.core ? 1 : 0}`).join("\n");
  const agentsByName = useMemo(() => {
    const rank = (agent) => (agent.projectId === projectId ? 2 : 0) + (agent.logoUrl || agent.core ? 1 : 0);
    const byName = new Map();
    for (const agent of agents) {
      if (!agent?.name) continue;
      const current = byName.get(agent.name);
      if (!current || rank(agent) > rank(current)) byName.set(agent.name, { name: agent.name, projectId: agent.projectId, logoUrl: agent.logoUrl || null, core: Boolean(agent.core) });
    }
    return byName;
  }, [senderKey, projectId]);

  // Memoize the rendered message list independently of composer draft/caret so typing never re-renders the thread.
  const renderedFeedItems = useMemo(() => feedMessages.map((message, index) => (
    <ConversationFeedItem
      key={message.stableId}
      message={message}
      session={session}
      api={api}
      connected={canSend}
      activity={feed.activity}
      lostSinceMs={shownLostSinceMs}
      waitingCallId={waitingCallId}
      findOpen={findOpen}
      isCurrentExecutingPrompt={isWorkingOnLastMsg && index === lastUserMsgIndex}
      skillsAfterHere={skillAnchorMap.get(index) || EMPTY_ARRAY}
      streamingId={streamingId}
      rewindCut={rewindCut}
      rewinding={rewinding}
      focusedExchange={side.focusedExchange}
      sidePane={sidePane}
      timelineOpen={timelineOpen}
      projectId={projectId}
      projectFiles={side.projectFiles}
      mentionedFiles={messageFiles.get(message.stableId) || EMPTY_ARRAY}
      todoRefs={side.todoRefs}
      questions={side.questionsByMessage.get(message.stableId)}
      agentsByName={agentsByName}
      forcedIds={forcedIds}
      lastPendingId={lastPendingId}
      pendingCount={pendingIds.length}
      onToggleTurn={stableActions.toggleTurn}
      onOpenExchange={stableActions.openExchange}
      onPreviewFile={stableActions.setPreviewingFile}
      onOpenTodoRef={stableActions.openTodoRef}
      onAnswerQuestion={stableActions.answerQuestion}
      onReplyToQuestion={stableActions.replyToQuestion}
      onFlagNotQuestion={stableActions.flagNotQuestion}
      onDismissQuestion={stableActions.dismissQuestion}
      onQuoteMessage={stableActions.quoteMessage}
      onForceSend={stableActions.handleForceSend}
      onRemovePending={stableActions.removePending}
      onSendQueueItemNow={stableActions.sendQueueItemNow}
      onEditQueueItem={stableActions.editQueueItem}
      onCancelQueueItem={stableActions.cancelQueueItem}
      onStartRewind={stableActions.startRewind}
      onReuseMessage={stableActions.reuseMessage}
      isPinned={Boolean(message.pinId)}
      onTogglePin={session.canEdit !== false ? stableActions.togglePin : null}
    />
  )), [
    feedMessages, session, api, connected, canSend, agentBusy, feed.activity, shownLostSinceMs, waitingCallId, findOpen,
    isWorkingOnLastMsg, lastUserMsgIndex, skillAnchorMap, streamingId, rewindCut,
    rewinding, side.focusedExchange, sidePane, timelineOpen, projectId, side.projectFiles,
    messageFiles, side.todoRefs, side.questionsByMessage, forcedIds, lastPendingId,
    pendingIds.length, stableActions, agentsByName,
  ]);

  // Each ask stays where the agent asked: later messages push it up like any other.
  const { pending: connectPending, failed: connectFailed, deciding: connectDeciding, errors: connectErrors } = pluginConnections;
  const { pending: changePending, failed: changeFailed, deciding: changeDeciding, errors: changeErrors } = changeRequests;
  const { pending: memoryPending, deciding: memoryDeciding, errors: memoryErrors, decide: decideMemory } = memoryRequests;
  const isWaitingForScreen = Boolean(waitingRequest(useComputer(), session.id));
  const hasStopNotice = useStopNotice(session.id);
  const unaskedAtMs = useUnasked(session.id)?.atMs;
  const feedWithAsk = useMemo(() => {
    if (session.canEdit === false) return renderedFeedItems;
    const ask = feed.browserAsk;
    const asks = [
      ...(ask ? [{ atMs: ask.atMs, card: <BrowserAskCard key="browser-ask" ask={ask} api={api} sessionId={session.id} /> }] : []),
      ...[...connectPending, ...connectFailed].map((request) => ({ atMs: request.createdAt, card: <PluginConnectCard key={request.id} request={request} isBusy={connectDeciding === request.id} error={connectErrors[request.id]} onDecide={pluginConnections.decide} onClose={pluginConnections.close} /> })),
      ...[...changePending, ...changeFailed].map((request) => ({ atMs: request.createdAt, card: <ChangeRequestCard key={`${request.id}:${request.digest}`} request={request} isBusy={changeDeciding === request.id} error={changeErrors[request.id]} onDecide={changeRequests.decide} onClose={changeRequests.close} /> })),
      ...(isWaitingForScreen ? [{ atMs: 0, card: <ComputerSetupCard key="computer-setup" name={session.name} /> }] : []),
      ...(hasStopNotice ? [{ atMs: 0, card: <PausedCard key="screen-paused" closable api={api} sessionId={session.id} name={session.name} /> }] : []),
      ...(unaskedAtMs ? [{ atMs: unaskedAtMs, isRecord: true, card: <UnaskedCard key="screen-unasked" api={api} sessionId={session.id} /> }] : []),
      ...memoryPending.map((item) => ({ atMs: Date.parse(item.request.at), card: <MemoryRequestCard key={item.id} item={item} isBusy={memoryDeciding === item.id} error={memoryErrors[item.id]} onDecide={decideMemory} /> })),
    ];
    return placeCards(renderedFeedItems, feedMessages, asks, { hasOlder: feed.olderMessages > 0 });
  }, [renderedFeedItems, feedMessages, feed.browserAsk, connectPending, connectFailed, connectDeciding, connectErrors, changePending, changeFailed, changeDeciding, changeErrors, memoryPending, memoryDeciding, memoryErrors, decideMemory, session.canEdit, session.id, session.name, isWaitingForScreen, hasStopNotice, unaskedAtMs, feed.olderMessages, api]);

  const pendingQuestions = useMemo(() => [...side.questionsByMessage.values()].flat().filter((item) => !item.answered), [side.questionsByMessage]);
  const pendingCount = (feed.panePrompt ? 1 : 0) + (activeSecretRequest ? 1 : 0) + googleApprovals.pending.length + connectPending.length + changePending.length + memoryPending.length + pendingQuestions.length;
  const leaveNarrowSide = () => { if (narrowSide) setTimelineOpen(false); };
  const showPrompt = () => { leaveNarrowSide(); scrollToBottom(true); };
  const workbenchTabs = [
    // Overview modules (stack: true), in reading order. On a phone the terminal, the diff and the history are modules too.
    { id: "pending", stack: true, icon: "bell", label: tr("workbench.pending"), badge: pendingCount || null, tone: "attention", empty: pendingCount ? null : tr("workbench.nothingPending"), render: () => <PendingPane prompt={feed.panePrompt} onTerminal={onTerminal} secretRequest={activeSecretRequest} googleApprovals={googleApprovals.pending} pluginConnections={connectPending} changeRequests={changePending} memoryRequests={memoryPending} questions={pendingQuestions} onShowPrompt={showPrompt} onReply={replyToQuestion} onDismiss={side.dismissQuestion} onLocate={(id) => { leaveNarrowSide(); scrollToMessage(id); }} /> },
    feed.planSteps?.steps?.length > 0 && { id: "plan", stack: true, icon: "list", label: tr("workbench.plan"), badge: `${feed.planSteps.done}/${feed.planSteps.total}`, render: () => <PlanPane planSteps={feed.planSteps} /> },
    { id: "activity", stack: phone, icon: "terminal", label: technical ? tr("common.terminal") : tr("workbench.activity"), onOpen: technical && !phone ? onTerminal : null, render: () => <ActivityPane activity={feed.activity} tools={feed.tools} technical={technical} working={session.agentStatus?.state === "working"} onTerminal={onTerminal} /> },
    technical && gitRepo && { id: "diff", stack: phone, icon: "gitBranch", label: tr("conversation.diffGit"), render: () => <DiffPane api={api} sessionId={session.id} onOpenChanges={onOpenChanges} /> },
    // Less used panes keep an icon and take the whole column.
    ...workbenchSlots,
    side.threadItems.length > 0 && { id: "agents", icon: "people", label: tr("conversation.interAgent"), badge: side.threadItems.length, render: () => (
      <AgentThreadPane sessionName={session.name} threadPeers={side.threadPeers} peerFilter={side.peerFilter} setPeerFilter={side.setPeerFilter} shownThread={side.shownThread} focusedExchange={side.focusedExchange} showMoreThread={side.showMoreThread} reactToExchange={reactToExchange} />
    ) },
    { id: "history", stack: phone, icon: "clock", label: tr("workbench.history"), render: () => (
      <RequestHistoryPane
        timelineItems={side.timelineItems}
        founderMessagesCount={founderMessages.length}
        olderMessages={feed.olderMessages}
        setTimelineLimit={side.setTimelineLimit}
        showOlder={feed.showOlder}
        timelineListRef={timelineListRef}
        timelineStick={timelineStick}
        expandedId={expandedId}
        setExpandedId={setExpandedId}
        recaps={side.recaps}
        loadRecap={side.loadRecap}
        showRawText={showRawText}
        setShowRawText={setShowRawText}
        scrollToMessage={scrollToMessage}
        onLeave={leaveNarrowSide}
        replyToQuestion={replyToQuestion}
        openTodoInView={side.openTodoInView}
        onTagTodo={onTagTodo}
      />
    ) },
  ].filter(Boolean);
  const moreTools = <button type="button" className={`agent-chat-tool agent-chat-more-tools${toolsOpen ? " active" : ""}`} aria-expanded={toolsOpen} aria-label={toolsOpen ? tr("agent.hideTools") : tr("agent.moreTools")} title={toolsOpen ? tr("agent.hideTools") : tr("agent.moreTools")} onClick={() => { if (!toolsOpen) input.current?.blur(); setManageToolsOpen(false); setToolsOpen((open) => !open); }}>
              <AppIcon name={phone || isLine ? (toolsOpen ? "close" : "plus") : "more"} size={phone ? 22 : 20} />
            </button>;
  const pills = {
    engine: () => <EnginePills key="engine" session={session} api={api} engines={engineCards} onEngineSwitch={onQuotaMigrate} />,
    permissions: () => <PermissionChip key="permissions" session={session} api={api} />,
  };
  const sidePanel = <ConversationWorkbench tabs={workbenchTabs} pane={sidePane} setPane={setSidePane} open={timelineOpen} setOpen={setTimelineOpen} narrow={narrowSide} width={workbenchWidth} onResize={setWorkbenchWidth} hasToggle={!onSidePanelChange} isTabbed={phone}
    essentials={<WorkbenchEssentials api={api} session={session} hasGit={technical && gitRepo} project={project} contextPercent={contextPercent} contextPanel={contextPanel} onOpenChanges={onOpenChanges} onSelect={setSidePane} />} />;

  return (
    <section
      ref={sectionRef}
      className={`agent-conversation${cell ? " is-cell" : ""}${dragOver ? " is-drag-over" : ""}`}
      style={{ "--agent-workbench-width": `${workbenchWidth}px` }}
      aria-label={tr("agent.conversation2", session.name)}
      onDragEnter={(event) => { if (!hasDroppedFiles(event) || session.canEdit === false) return; event.preventDefault(); dragDepth.current += 1; setDragOver(true); }}
      onDragOver={(event) => { if (!hasDroppedFiles(event) || session.canEdit === false) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"; }}
      onDragLeave={(event) => { if (!hasDroppedFiles(event)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDragOver(false); }}
      onDrop={(event) => { if (!hasDroppedFiles(event)) return; event.preventDefault(); dragDepth.current = 0; setDragOver(false); if (session.canEdit === false) return; const files = [...(event.dataTransfer?.files || [])]; if (files.length) void addFiles(files); }}
    >
      {dragOver && <div className="agent-chat-dropzone" aria-live="polite"><div className="agent-chat-dropzone-card"><AppIcon name="paperclip" size={26} /><strong>{tr("agent.dropFilesHere")}</strong><span>{tr("agent.theyWillAttachedNextMessage", session.name)}</span></div></div>}
      {!cell && !phone && <MissionStrip mission={session.mission} api={api} />}
      {feed.autonomy && <AutonomyBanner headSlot={cell ? undefined : headSlot} onSwitchAgent={agents.length > 1 ? chooseAgent : null} session={session} autonomy={feed.autonomy} api={api} onChange={feed.setAutonomy} messages={splitMessages} onShowMessage={scrollToMessage} />}
      {/* Conversation column (thread + composer) beside the side panel, which runs the full height. */}
      <div className="agent-chat-split">
      <div className="agent-chat-column">
      <div className="agent-chat-layout">
        <NoyauLoading overlay size={48} loading={feed.available === null && displayMessages.length === 0 && !feed.error} label={tr("agent.loadingConversation")} />
        <div
          className="agent-chat-feed"
          ref={scroll}
          onWheel={(event) => { noteUserScroll(); if (event.deltaY < 0) stick.current = false; }}
          onPointerDown={noteUserScroll}
          onKeyDown={noteUserScroll}
          onTouchStart={() => { touching.current = true; noteUserScroll(); }}
          onTouchMove={noteUserScroll}
          onTouchEnd={() => { touching.current = false; noteUserScroll(); }}
          onTouchCancel={() => { touching.current = false; }}
          onScroll={(event) => {
            const el = event.currentTarget;
            const byUser = Date.now() - lastUserScroll.current < USER_SCROLL_MS;
            stick.current = followsAfterScroll(el, { isFollowing: stick.current, isByReader: byUser, lastTop: lastScrollTop.current, lastHeight: lastScrollHeight.current });
            lastScrollTop.current = el.scrollTop;
            lastScrollHeight.current = el.scrollHeight;
            if (byUser && el.scrollTop < 300) feed.showOlder();
          }}
        >
          <ResyncIndicator state={feed.resync} onJump={() => { feed.setResync(null); scrollToBottom(true); }} />
          <ThreadFind scope={sectionRef} feed={scroll} open={findOpen} onOpenChange={setFindOpen} request={findRequest} />
          {feed.available && displayMessages.length > 0 && (
            <div className="agent-chat-history-note">
              {feed.partial && <span>{tr("agent.recentHistoryOlderMessagesMay")}</span>}
              <DisplayLevelPicker level={chosenLevel} onChange={setDisplayLevel} />
              <button type="button" className="agent-chat-clear-btn" onClick={() => setFindOpen(true)} title={tr("agent.searchConversationCtrlF")} aria-label={tr("common.searchConversation")}><AppIcon name="search" size={13} /></button>
              {onClear && <button type="button" className="agent-chat-clear-btn" onClick={onClear} title={tr("agent.clearConversationResetTerminalZero")}><AppIcon name="trash" size={13} /> <span>{tr("common.clearConversation")}</span></button>}
            </div>
          )}
          {feed.available !== null && displayMessages.length === 0 && <div className="agent-chat-empty"><b>{tr("agent.conversation")}{" "}{session.name}</b><p>{tr("agent.sendMessageGetStarted")}</p></div>}
          {feed.olderMessages > 0 && <button type="button" className="agent-chat-older" onClick={feed.showOlder}>{tr("agent.show20MoreMessages")}</button>}
          {feedWithAsk}
          <ConversationStatusBanners
            session={session}
            api={api}
            connected={canSend}
            isLinkLost={isLossShown && (isLinkLost || !canSend)}
            quotaExhausted={quotaExhausted}
            paneQuotaDetail={feed.paneQuotaDetail}
            quotaBack={quotaBack}
            fallback={fallback}
            quotaAlternatives={quotaAlternatives}
            onQuotaMigrate={onQuotaMigrate}
            accountSwitch={accountSwitch}
            onSwitchToOtherAccount={switchToOtherAccount}
            onResumeAfterQuota={() => registerPendingPrompt(tr("agent.quotaAvailableAgainResumeInterrupted"))}
            paneError={feed.paneError}
            onTerminal={onTerminal}
            stopping={stopping}
            stopConfirmed={stopConfirmed}
            roundStop={roundStop}
            onStopAgent={stopAgent}
            lastPromptAt={lastUserMsgIndex >= 0 ? feedMessages[lastUserMsgIndex]?.at : null}
            activity={feed.activity}
            toolRunning={toolRunning}
            displayLevel={displayLevel}
            awaitingPlan={awaitingPlan}
            onCorrectPlan={() => { updateDraft(tr("agent.planCorrections")); input.current?.focus(); }}
            onApprovePlan={approvePlan}
            mcpSignIn={feed.mcpSignIn}
            engineSetup={feed.engineSetup}
            onRefreshNow={() => feed.refreshNow.current?.()}
            panePrompt={feed.panePrompt}
            secretRequest={activeSecretRequest}
            onSecretSaved={handleSecretSaved}
            onSecretDecline={dismissSecret}
            googleApprovals={googleApprovals}
            panePromptBusy={panePromptBusy}
            panePromptError={panePromptError}
            panePromptSent={panePromptSent}
            onAnswerPanePrompt={answerPanePrompt}
            dismissedWait={dismissedWait}
            onDismissWait={async () => {
              setDismissedWait(true);
              try { await api(`/api/sessions/${encodeURIComponent(session.id)}/dismiss-waiting`, { method: "POST", body: "{}" }); }
              catch (err) { setDismissedWait(false); feed.setError(err.message); }
            }}
          />
          <div ref={bottomAnchor} className="agent-chat-anchor" aria-hidden="true" />
          <ImageLightbox />
          <JumpToLatest feed={scroll} count={feedMessages.length} working={session.agentStatus?.state === "working"} onJump={() => scrollToBottom(true)} />
        </div>
        <ThreadMinimap feed={scroll} count={feedMessages.length} />
      </div>

      <div className="agent-chat-bottom">
        {phone && !cell && <StepsLine key={session.id} mission={session.mission} planSteps={feed.planSteps} api={api} />}
        {(!phone || cell) && feed.planSteps?.steps?.length > 0 && (
          <details className="agent-chat-steps" open={feed.planSteps.done < feed.planSteps.total || session.agentStatus?.state === "working"}>
            <summary className="agent-chat-steps-head">
              <AppIcon name="list" size={14} />
              <strong>{`${feed.planSteps.done}/${feed.planSteps.total} ${tr("conversation.steps")}`}</strong>
              <StepProgress done={feed.planSteps.done} total={feed.planSteps.total} />
              {feed.planSteps.steps.find((step) => step.status === "in_progress") && (
                <span className="agent-chat-steps-current">{feed.planSteps.steps.find((step) => step.status === "in_progress").title}</span>
              )}
              <span className="agent-chat-subagents-chevron" aria-hidden="true"><AppIcon name="chevron-down" size={14} /></span>
            </summary>
            <PlanSteps steps={feed.planSteps.steps} />
          </details>
        )}
        {session.contextAdvice?.level === "saturated" && <div className="agent-chat-saturated" role="status"><i aria-hidden="true" /><span>{tr("agent.contextFullAgentHasNo")}</span><button type="button" disabled={freshBusy} onClick={startFresh}>{freshBusy ? tr("agent.restartingRelaunch") : tr("common.restartWithoutLosingAnything")}</button></div>}
        {shownSubagents.length > 0 && (
          <details className={`agent-chat-subagents${runningSubagents ? " running" : ""}`}>
            <summary>
              {runningSubagents > 0 ? <i className="agent-chat-exchange-working" aria-hidden="true" /> : <AppIcon name="check" size={14} />}
              <b>{tr(runningSubagents > 1 ? "{0} subagents running" : "{0} subagent running", runningSubagents)}</b>
              {runningSubagents > 0 && shownSubagents.length > runningSubagents && <small>{tr(shownSubagents.length - runningSubagents > 1 ? "misc.finishedPlural" : "{0} finished", shownSubagents.length - runningSubagents)}</small>}
              <span className="agent-chat-subagents-chevron" aria-hidden="true"><AppIcon name="chevron-down" size={14} /></span>
            </summary>
            <ul>
              {shownSubagents.map((item) => (
                <li key={item.id} className={item.running ? "running" : item.interrupted ? "interrupted" : "done"}>
                  <span className="agent-chat-subagent-state" aria-hidden="true">{item.running ? <i className="agent-chat-exchange-working" /> : <AppIcon name={item.interrupted ? "stop" : "check"} size={12} />}</span>
                  <div className="agent-chat-subagent-body">
                    <strong title={item.description || item.type || item.id}>{item.description || item.type || item.id}</strong>
                    <small>{item.running ? (item.lastTool ? tr("agent.running", item.lastTool) : tr("common.progress")) : item.interrupted ? tr("agent.interrupted") : tr("common.done")} · {messageTime(item.updatedAt, LOCALE)}</small>
                    {item.lastText && <p>{oneLine(item.lastText, 220)}</p>}
                  </div>
                  {(session.canEdit !== false || session.canDrive) && <SubagentPromote api={api} session={session} item={item} />}
                </li>
              ))}
            </ul>
          </details>
        )}
        {held > 0 && <div className="agent-chat-held-notice"><AppIcon name="chat" size={14} /> {held} {tr(held > 1 ? "messages" : "message")}{" "}{tr("agent.pendingInterAgent")}</div>}
        {(session.canEdit !== false || session.canDrive) && !needsLiveLink && <UnstickBar sessionId={session.id} pending={feed.pendingMessages} queued={queued} working={session.agentStatus?.state === "working"} onUnstick={(text) => onForceSubmit?.(text)} onAutoUnstick={onAutoUnstick} />}
        {queued > 0 && <div className="agent-chat-held-notice"><AppIcon name="refresh" size={14} /> {queued} {tr(queued > 1 ? "messages" : "message")}{" "}{tr("agent.waitingSent")}</div>}
        {session.agentStatus?.launchError && <LaunchErrorCard session={session} api={api} engines={engineCards} onEngineSwitch={onQuotaMigrate} />}
        {leftRunning > 0 && <div className="agent-chat-held-notice agent-chat-unstick" role="status"><AppIcon name="terminal" size={14}/><span>{tr(leftRunning > 1 ? "conversation.commandsLeftRunning" : "conversation.commandLeftRunning", leftRunning)}</span><button type="button" className="agent-chat-unstick-btn" onClick={stopLeftRunning}><span>{tr("conversation.stopCommands")}</span></button></div>}
        {(submitError || feed.error) && <p className="agent-chat-error" role="status">{submitError || feed.error}</p>}
        {draftChipList.length > 0 && (
          <div className="agent-chat-context-chips" aria-label={tr("agent.contextAttachedMessage")}>
            {draftChipList.map((chip) => (
              <span key={`${chip.kind}-${chip.start}`} className={`agent-chat-chip ${chip.kind}`} title={chip.title || undefined}>
                <AppIcon name={CHIP_ICONS[chip.kind]} size={12} />
                <span>{chip.kind === "quote" ? (chip.label ? tr("agent.quote", chip.label) : tr("common.quote")) : chip.label}</span>
                <button type="button" aria-label={tr("common.remove2", chip.kind === "quote" ? tr("agent.quote2") : chip.label)} onClick={() => { updateDraft(removeChip(draft, chip)); input.current?.focus(); }}>×</button>
              </span>
            ))}
          </div>
        )}
        {attachments.length > 0 && (
          <div className={`agent-chat-attachments${attachments.length > 1 ? " many" : ""}`}>
            {attachments.map((file, i) => {
              const preview = uploadPreview(file.path);
              return <AttachmentChip key={`${file.path}-${i}`} className={`agent-chat-attachment${file.pasted ? " pasted" : ""}`} name={file.name} path={file.path} local={file.preview} preview={preview && { ...preview, name: file.name }} detail={file.pasted ? tr("agent.lines", file.pasted.lines.toLocaleString(LOCALE)) : null} title={file.pasted ? tr("agent.longPasteAttachedFileLines", file.pasted.lines.toLocaleString(LOCALE), file.pasted.characters.toLocaleString(LOCALE)) : undefined} onOpen={setPreviewingFile} onAnnotate={() => setAnnotatingIndex(i)} onRemove={() => removeAttachment(i)} />;
            })}
          </div>
        )}
        {annotatingIndex != null && attachments[annotatingIndex] && (
          <ImageAnnotatorModal
            src={attachments[annotatingIndex].preview || uploadPreview(attachments[annotatingIndex].path)?.src || ""}
            name={attachments[annotatingIndex].name}
            onSave={(file) => replaceAnnotatedAttachment(annotatingIndex, file)}
            onClose={() => setAnnotatingIndex(null)}
          />
        )}
        {tag && tagResults.length > 0 && (
          <div className="agent-tag-panel agent-tag-autocomplete" role="listbox" aria-label={tag.kind === "agent" ? tr("agent.agentsFilesModels") : tag.kind === "pr" ? tr("common.pullRequests") : tag.kind === "skill" ? tr("agent.agentSkills") : tr("agent.taskSuggestions")}>
            <div className="agent-tag-list">
              {tagResults.map((item, index) => (
                <React.Fragment key={item.id}>
                  {item.group && item.group !== tagResults[index - 1]?.group && <div className="agent-tag-group" role="presentation">{tr(MENTION_GROUPS[item.group])}</div>}
                  <button type="button" role="option" aria-selected={index === tagIndex} className={item.group ? `mention-${item.group}` : undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => selectTag(item)}>
                    {item.agent ? renderAgentIcon?.(item.agent) : item.icon && <AppIcon name={item.icon} size={14} />}
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        )}
        {slashOpen && (
          <div className="agent-tag-panel agent-tag-autocomplete agent-slash-menu" role="listbox" aria-label={tr("agent.terminalCommands")}>
            <div className="agent-tag-list">
              {slashResults.map((item, index) => (
                <button type="button" role="option" aria-selected={index === Math.min(slashIndex, slashResults.length - 1)} key={item.name} onMouseDown={(event) => event.preventDefault()} onClick={() => selectSlash(item)}>
                  <strong>{item.name}{item.args && <em> {tr(item.args)}</em>}</strong>
                  <small>{tr(item.description)}</small>
                </button>
              ))}
            </div>
          </div>
        )}
        {pinNotice && <div className="agent-chat-held-notice" role="status"><AppIcon name="pin" size={14} /> {pinNotice}</div>}
        {commandNotice && <div className="agent-chat-held-notice" role="status"><AppIcon name="terminal" size={14} /> {tr("agent.commandSentTerminalReplyAppears", commandNotice)}</div>}
        {!nextPrompt && feed.available !== null && shouldOfferCoreStarters({ session, lastAt: stamp(displayMessages.at(-1)?.at), draft, busy: agentBusy }) && <CoreAgentStarters personal={Boolean(session.corePersonal)} onPick={(text) => { updateDraft(text); input.current?.focus(); }} />}
        {nextPrompt && !draft && <div className="agent-chat-next-chip"><button type="button" className="agent-chat-next-use" aria-label={tr("agent.useSuggestion", nextPrompt.text)} onClick={() => { updateDraft(nextPrompt.text); input.current?.focus(); }}><AppIcon name="edit" size={14} /><span>{nextPrompt.text}</span></button><button type="button" className="agent-chat-next-dismiss" aria-label={tr("agent.dismissSuggestion")} onClick={dismissNextPrompt}>×</button></div>}
        {prPicker && <ComposerPrPicker api={api} sessionId={session.id} onPick={insertPr} onClose={closePrPicker} />}
        {agentPicker && (
          <div className="agent-tag-panel" role="dialog" aria-label={tr("common.mentionAgent")}>
            <header><strong>{tr("common.mentionAgent")}</strong><button type="button" aria-label={tr("common.close")} onClick={() => setAgentPicker(false)}>×</button></header>
            <input aria-label={tr("agent.searchAgentMention")} placeholder={tr("agent.searchAgent")} value={agentQuery} onChange={(event) => setAgentQuery(event.target.value)} />
            <small>{tr("agent.addsReferenceMessageWithoutAutomatically")}</small>
            <div className="agent-tag-list">
              {agents.filter((item) => item.id !== session.id && `${item.name} ${item.project?.name || ""}`.toLocaleLowerCase("fr").includes(agentQuery.trim().toLocaleLowerCase("fr"))).slice(0, 30).map((item) => (
                <button key={item.id} type="button" onClick={() => { const reference = `@${item.name} (agent Noyau : ${item.agentId || item.id})`; updateDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}${reference} `); setAgentPicker(false); setAgentQuery(""); input.current?.focus(); }}>
                  {renderAgentIcon?.(item)}<strong>{item.name}</strong><small>{item.project?.name || tr("common.noProject")}</small>
                </button>
              ))}
            </div>
          </div>
        )}
        {replyTo && <div className="agent-chat-replying"><AppIcon name="edit" size={13} /><span><strong>{tr("agent.replying")}</strong> {replyTo}</span><button type="button" aria-label={tr("agent.cancelReplyingQuestion")} onClick={() => setReplyTo(null)}>×</button></div>}
        {rewinding && <div className="agent-chat-replying agent-chat-rewinding" role="status"><AppIcon name="rewind" size={13} /><span><strong>{tr("agent.editHere")}</strong> {tr("agent.whenSentAgentStartsAgain")}</span><button type="button" aria-label={tr("common.cancelEdit")} title={`${tr("common.cancelEdit")} (Échap)`} onClick={() => { setRewinding(null); updateDraft(""); }}>×</button></div>}
        {queue.length > 0 && <div className={`agent-chat-queue-bar${queuePaused ? " paused" : ""}`} role="status"><AppIcon name={queuePaused ? "pause" : "refresh"} size={14} /><span>{queuePaused ? tr("agent.queuePausedWaiting", queue.length) : tr("agent.queued", queue.length)}</span><button type="button" onClick={() => updateQueuePaused((paused) => !paused)}><AppIcon name={queuePaused ? "play" : "pause"} size={13} />{queuePaused ? tr("agent.resumeQueue") : tr("common.snooze")}</button></div>}

        {branch && technical && !isLine && !phone && (
          <div className="agent-chat-branch-row">
            <button type="button" className="agent-chat-branch-chip" title={tr("composer.branchTitle", branch)} onClick={() => onOpenChanges?.({})}>
              <AppIcon name="gitBranch" size={13} /><code>{branch}</code>
              {changeCount > 0 && <small>{tr(changeCount > 1 ? "composer.changedFiles" : "composer.changedFile", changeCount)}</small>}
            </button>
          </div>
        )}
        <form ref={composeForm} data-tour="composer" className={`agent-chat-compose${isLine ? " is-line" : ""}${!composerFocused && !draft.trim() && !attachments.length && !toolsOpen && !rewinding && !delegating && !previewing ? " idle" : ""}`} onFocus={composerFocus} onBlur={composerBlur} onSubmit={(event) => { if (rewinding) { event.preventDefault(); void submitRewind(); } else send(event); }}>
          {previewing && <div className="agent-chat-markdown-preview" onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "m") { event.preventDefault(); backToWriting(); } }}>
            <Segmented size="sm" label={tr("common.markdownPreview")} value="preview" options={[{ value: "write", label: tr("composer.write") }, { value: "preview", label: tr("common.preview") }]} onChange={(value) => { if (value === "write") backToWriting(); }} />
            <div className="agent-chat-markdown-preview-body agent-chat-markdown" role="region" aria-label={tr("common.markdownPreview")} tabIndex={0}><OwnText text={draft} sessionId={session.id} projectId={projectId} projectFiles={side.projectFiles} onPreview={stableActions.setPreviewingFile} todoRefs={side.todoRefs} onOpenTodo={onOpenTodoRef} /></div>
          </div>}
          {isLine && moreTools}
          <textarea
            ref={input}
            // Kept in place under the preview: the draft, the caret and the undo history stay as they were.
            hidden={previewing}
            writingsuggestions="false"
            value={draft}
            onChange={(event) => {
              const nextVal = event.target.value;
              updateDraft(nextVal);
              if (nextVal.includes("@") || nextVal.startsWith("/")) setTagCaret(event.target.selectionStart);
            }}
            onSelect={(event) => setTagCaret(event.currentTarget.selectionStart)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "v") { inlinePaste.current = true; setTimeout(() => { inlinePaste.current = false; }, 1000); }
              if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "m") { event.preventDefault(); toggleMarkdownPreview(); return; }
              if (slashOpen) {
                if (event.key === "Escape") { event.preventDefault(); setSlashClosed(draft); return; }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setSlashIndex((i) => (i + (event.key === "ArrowDown" ? 1 : -1) + slashResults.length) % slashResults.length); return; }
                const chosen = slashResults[Math.min(slashIndex, slashResults.length - 1)];
                if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !event.nativeEvent?.isComposing && (chosen.args || chosen.name !== draft))) { event.preventDefault(); if (chosen.args || chosen.name !== draft) { selectSlash(chosen); return; } }
              }
              if (tag && tagResults.length) {
                if (event.key === "Escape") { event.preventDefault(); setTagCaret(null); return; }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setTagIndex((i) => (i + (event.key === "ArrowDown" ? 1 : -1) + tagResults.length) % tagResults.length); return; }
                if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.nativeEvent?.isComposing) { event.preventDefault(); selectTag(tagResults[Math.min(tagIndex, tagResults.length - 1)]); return; }
              }
              if (nextPrompt && !draft && event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); updateDraft(nextPrompt.text); return; }
              if (nextPrompt && !draft && event.key === "Escape") { event.preventDefault(); dismissNextPrompt(); return; }
              if (event.key === "Escape" && rewinding && !event.defaultPrevented) { event.preventDefault(); setRewinding(null); updateDraft(""); return; }
              if (matchesKeybinding(event, "composer.sendAndNext") && !event.nativeEvent?.isComposing) {
                event.preventDefault();
                send(event);
                const idx = agents.findIndex((a) => a.id === session.id);
                const next = agents.length > 1 ? agents[(idx + 1) % agents.length] : null;
                if (next && next.id !== session.id) window.dispatchEvent(new CustomEvent("noyau:open-session", { detail: { sessionId: next.id } }));
                return;
              }
              if (event.key === "Enter" && (!event.shiftKey || event.ctrlKey || event.metaKey) && !event.nativeEvent?.isComposing) {
                event.preventDefault();
                if (rewinding) { void submitRewind(); return; }
                if ((event.ctrlKey || event.metaKey) && event.shiftKey) sendQueueItemNow(0);
                else send(event);
                return;
              }
              if (event.key === "ArrowUp" && event.altKey && queue.length && !draft.trim()) { event.preventDefault(); editQueueItem(queue.length - 1); return; }
              if (event.key === "ArrowUp" || event.key === "ArrowDown") recallPrompt(event);
            }}
            onPaste={(event) => {
              const files = [...(event.clipboardData?.files || [])];
              const text = event.clipboardData?.getData("text/plain") || "";
              const field = event.currentTarget;
              const decision = pasteDecision(text, { draftLength: field.value.length, selectionLength: Math.abs(field.selectionEnd - field.selectionStart), inline: inlinePaste.current });
              inlinePaste.current = false;
              if (decision === "attach") {
                event.preventDefault();
                addFiles([...files, new File([text], pasteFileName(text, new Date(), tr("common.paste2")), { type: "text/plain" })], { pasted: pasteSummary(text) });
              } else if (files.length) {
                if (!text) event.preventDefault();
                addFiles(files);
              }
            }}
            placeholder={delegating ? tr("agent.requestNewAgentCreated", session.name) : nextPrompt ? nextPrompt.text : tr("agent.write", session.name)}
            aria-label={tr("agent.messageAgent")}
            rows={isLine ? 1 : 2}
            maxLength={COMPOSER_LIMIT}
          />
          <div ref={actionsRow} className={`agent-chat-actions${toolsOpen ? " tools-open" : ""}${compactActions ? " compact" : ""}`}>
            {!visibleTools.stash && <PromptStash formRef={composeForm} draft={draft} attachments={attachments} uploading={uploading} origin={session.name} onRestore={restoreStashed} onStashed={() => { updateDraft(""); updateAttachments([]); }} button={false} />}
            {/* Icon tools first, then the pills (model, reasoning, permissions) side by side. */}
            {[...toolOrder.filter((key) => !COMPOSER_PILLS.has(key)), ...toolOrder.filter((key) => COMPOSER_PILLS.has(key))].map((key) => {
              if (!visibleTools[key]) return null;
              if (key === "dictate") return onDictation ? <button key={key} type="button" className={`agent-chat-tool agent-chat-dictate${dictating ? " on" : ""}`} aria-pressed={Boolean(dictating)} aria-label={dictating ? tr("common.stopDictation") : tr("agent.dictateMessage")} title={dictating ? tr("common.stopDictation") : tr("agent.dictateMessage")} onPointerDown={(event) => { if (event.pointerType === "touch") event.preventDefault(); }} onClick={() => { if (window.matchMedia?.("(pointer: coarse)").matches) input.current?.blur(); onDictation(); }}><AppIcon name={dictating ? "stop" : "microphone"} size={18} /></button> : null;
              // On a computer, pasting, dropping and "+" → File attach already.
              if (key === "attach") return isLine ? null : <label key={key} className="agent-chat-attach" title={tr("common.attachFileImageMessage")} aria-label={tr("agent.attachFiles")}><input type="file" multiple disabled={uploading} onChange={(event) => { addFiles([...event.target.files]); event.target.value = ""; }} /><span>{uploading ? "…" : <AppIcon name="paperclip" size={18} />}</span></label>;
              if (pills[key]) return isLine ? null : pills[key]();
              if (key === "task") return onTagTodo ? <button key={key} type="button" className="agent-chat-tool" aria-label={tr("common.tagTask")} title={tr("common.tagTask")} onClick={onTagTodo}><AppIcon name="task" size={18} /></button> : null;
              if (key === "note") return onCreateNote ? <button key={key} type="button" className="agent-chat-tool" aria-label={tr("composer.writeFile")} title={tr("common.writePasteTextTokenConfig")} onClick={onCreateNote}><AppIcon name="file" size={18} /></button> : null;
              if (key === "mention") return agents.length > 1 ? <button key={key} type="button" className="agent-chat-tool" aria-label={tr("common.mentionAgent")} title={tr("common.mentionAgent")} onClick={() => setAgentPicker((open) => !open)}><span className="agent-chat-at">@</span></button> : null;
              if (key === "pr") return gitRepo ? <button key={key} type="button" className={`agent-chat-tool agent-chat-pr-tool${prPicker ? " active" : ""}`} aria-expanded={prPicker} aria-label={tr("common.citePullRequest")} title={tr("common.citePullRequestType")} onClick={() => setPrPicker((open) => !open)}><span className="agent-chat-at">#</span></button> : null;
              if (key === "stash") return <PromptStash key={key} formRef={composeForm} draft={draft} attachments={attachments} uploading={uploading} origin={session.name} onRestore={restoreStashed} onStashed={() => { updateDraft(""); updateAttachments([]); }} />;
              if (key === "markdown") return <button key={key} type="button" className={`agent-chat-tool${markdownPreview ? " active" : ""}`} aria-pressed={markdownPreview} aria-label={tr("common.markdownPreview")} title={tr("common.liveMarkdownPreviewCtrlShift")} onClick={toggleMarkdownPreview}><AppIcon name="eye" size={18} /></button>;
              if (key === "later") return <button key={key} type="button" className="agent-chat-tool agent-chat-later" disabled={!draft.trim() && attachments.length === 0} aria-label={tr("common.queueLater")} title={tr("common.laterMessageWaitsUntilAgent")} onClick={enqueueDraft}><AppIcon name="clock" size={18} /></button>;
              if (key === "plan") return <button key={key} type="button" className={`agent-chat-tool agent-chat-plan-toggle${planFirst ? " active" : ""}`} aria-pressed={planFirst} aria-label={tr("common.planFirst")} title={planFirst ? tr("common.planFirstWillProposePlan", session.name) : tr("common.planFirstWillProposePlanApprove", session.name)} onClick={() => setPlanFirst(!planFirst)}><AppIcon name="list" size={18} /></button>;
              if (key === "delegate") return <button key={key} type="button" className={`agent-chat-tool agent-chat-delegate${delegating ? " active" : ""}`} aria-pressed={delegating} aria-label={tr("common.handOffNewAgent")} title={delegating ? tr("common.willCreateDedicatedAgentMessage", session.name) : tr("common.handMessageNewDedicatedAgent", session.name)} onClick={() => { setDelegating((on) => !on); input.current?.focus(); }}><AppIcon name="robot" size={18} /></button>;
              return null;
            })}
            {!isLine && moreTools}
            {toolsOpen && (
              <ComposerToolsSheet
                composeForm={composeForm}
                sessionName={session.name}
                phone={phone}
                hasCamera={hasCamera}
                manageToolsOpen={manageToolsOpen}
                setManageToolsOpen={setManageToolsOpen}
                setToolsOpen={setToolsOpen}
                toolSort={toolSort}
                visibleTools={visibleTools}
                toggleVisibleTool={toggleVisibleTool}
                uploading={uploading}
                addFiles={addFiles}
                onTagTodo={onTagTodo}
                onCreateNote={onCreateNote}
                agentsCount={agents.length}
                setAgentPicker={setAgentPicker}
                gitRepo={gitRepo}
                prPicker={prPicker}
                setPrPicker={setPrPicker}
                draft={draft}
                attachments={attachments}
                restoreStashed={restoreStashed}
                onStashed={() => { updateDraft(""); updateAttachments([]); }}
                markdownPreview={previewing}
                setMarkdownPreview={toggleMarkdownPreview}
                enqueueDraft={enqueueDraft}
                planFirst={planFirst}
                setPlanFirst={setPlanFirst}
                delegating={delegating}
                onToggleDelegate={() => { setDelegating((on) => !on); input.current?.focus(); }}
              />
            )}
            {nextPrompt && !draft && <span className={`agent-chat-next-prompt source-${nextPrompt.source}`} title={nextPrompt.source === "ai" ? tr("agent.suggestedLocalModelLastAnswer") : tr("agent.suggestedEndLastAnswer")}><kbd>Tab</kbd><span className="agent-chat-next-label">{tr("agent.useSuggestion2")}</span><button type="button" aria-label={tr("agent.dismissSuggestion")} title={`${tr("agent.dismissSuggestion")} (Échap)`} onClick={() => { dismissNextPrompt(); input.current?.focus(); }}>×</button></span>}
            {draft.length > COMPOSER_LIMIT * 0.8 && <span className={`agent-chat-counter${draft.length >= COMPOSER_LIMIT ? " full" : ""}`} aria-live="polite" title={tr("agent.pastPasteTextWillAttached")}>{tr("agent.characters2", draft.length.toLocaleString(LOCALE), COMPOSER_LIMIT.toLocaleString(LOCALE))}</span>}
            {!isLine && contextControl}
            {roundStop && <button type="button" className="agent-chat-stop-round" aria-label={tr("common.stopReply")} title={tr("common.stopReply")} disabled={stopping} onClick={stopAgent}><i aria-hidden="true" /></button>}
            <button className="agent-chat-send" type="submit" aria-label={tr("common.send")} title={isLine ? tr("agent.enterSendShiftEnterNew") : tr("common.send")} onPointerDown={(event) => { event.preventDefault(); }} onTouchStart={(event) => { const touch = event.changedTouches[0]; sendTouch.current = touch ? { x: touch.clientX, y: touch.clientY } : null; }} onTouchCancel={() => { sendTouch.current = null; }} onTouchEnd={(event) => { const start = sendTouch.current; const touch = event.changedTouches[0]; sendTouch.current = null; if (!start || !touch || Math.abs(touch.clientX - start.x) > 12 || Math.abs(touch.clientY - start.y) > 12 || event.currentTarget.disabled) return; event.preventDefault(); send(); }} disabled={!canSend || isPosting || uploading || (!draft.trim() && !attachments.length)}><AppIcon name="arrowUp" size={19} /></button>
          </div>
        </form>
        {isLine && <div className="composer-meta">
          {branch && technical && <button type="button" className="agent-chat-branch-chip" title={tr("composer.branchTitle", branch)} onClick={() => onOpenChanges?.({})}><AppIcon name="gitBranch" size={13} /><code>{branch}</code></button>}
          <span className="composer-meta-pills">{toolOrder.filter((key) => pills[key] && visibleTools[key]).map((key) => pills[key]())}{contextControl}</span>
        </div>}
        {((!canSend && isLossShown) || (!cell && !isLine)) && <small>{!canSend && isLossShown ? tr("agent.connectionLostMessageKeptHere") : tr("agent.enterSendShiftEnterNew")}</small>}
      </div>
      </div>
        {!cell && (narrowSide && timelineOpen
          ? <Modal variant="drawer" size="sm" phone="full" noBody as="aside" icon="sidebar" title={tr("conversation.sidePanel")} className="agent-chat-timeline-sidebar agent-workbench open agent-chat-timeline-drawer" onClose={() => setTimelineOpen(false)}>{sidePanel}</Modal>
          : <aside className={`agent-chat-timeline-sidebar agent-workbench ${timelineOpen ? "open" : "collapsed"}`} aria-label={tr("conversation.sidePanel")}>{sidePanel}</aside>)}
      </div>

      {previewingFile && (
        <ProjectFilePreviewModal
          file={previewingFile}
          files={previewingFile.src ? [] : side.projectFiles.filter((file) => (file.projectId || projectId) === (previewingFile.projectId || projectId))}
          project={previewingFile.projectId || projectId}
          onClose={() => setPreviewingFile(null)}
          onSelectFile={setPreviewingFile}
          onDownload={(filename) => (previewingFile.src ? downloadUpload(previewingFile) : downloadProjectFile(previewingFile.projectId || projectId, filename))}
        />
      )}
    </section>
  );
}
