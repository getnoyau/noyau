// SPDX-License-Identifier: AGPL-3.0-only
import "./terminal-view.css";
import { lazyPart } from "../lazy-component.jsx";
import { useIsPaused } from "../screen-control/paused-card.jsx";
import { ScreenPillSlot } from "../screen-control/pill-slot.jsx";
import React, { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { useEscape } from "../use-dismiss.js";
import { tr } from "../i18n.js";
import { noyauConfirm, noyauAlert } from "../dialog-host.jsx";
import { todoRef } from "../todo-refs.js";
import { Modal } from "../ui/modal.jsx";
import { agentsInSameProject, TerminalAgentSwitcher } from "../terminal-agent-switcher.jsx";
import { createTapGuard } from "../tap-guard.js";
import { directEditorUri, RemoteAccessDialog } from "../remote-access.jsx";
import { useBackLayer } from "../mobile/use-back-layer.js";
import { visibleClaudeAccounts, currentClaudeAccountOption, claudeAccountView, sameClaudeAccountAs } from "../claude-account-view.js";
import { NotificationBell, useInboxSections } from "../notification-center.jsx";
import AgentMemory, { useMemoryUsage, MemoryWarning } from "../agent-memory.jsx";
import { quotaFallbacks } from "../quota-fallback.js";
import { AutonomousBadge } from "../autonomous-badge.jsx";
import { IsolatedBadge } from "../isolated-badge.jsx";
import { PrChips } from "../pr-chips.jsx";
import { AppIcon } from "../app-icon.jsx";
import { PinnedSheet, PinnedStrip, usePins } from "../conversation/pinned-strip.jsx";
import { ThreadMenu } from "../threads/thread-menu.jsx";
import { THREAD_TOAST_EVENT } from "../threads/thread-actions.js";
import { EngineUpdateBar } from "../engine-controls.jsx";
import { BrowserPreviewPanel } from "../browser-preview-panel.jsx";
import { MissionBrowserPanel } from "../mission-browser/mission-browser-panel.jsx";
import { CreateFileModal } from "../create-file-modal.jsx";
import { api } from "../app/api.js";
import { closeAgent } from "../app/close-agent.jsx";
import { formatCommentDate } from "../app/comments.jsx";
import { assistantMeta, engineOffered } from "../app/engines.js";
import { TOUCH_MODE, confirmAction, wantsOnScreenKeyboard } from "../app/preferences.js";
import { ProjectFilesSection } from "../app/project-files-section.jsx";
import { AgentIcon } from "../app/project-icons.jsx";
import { projectManagerAction } from "../app/project-manager.js";
import { providerQuota, readingAge } from "../app/quotas.js";
import { TodoDetailOverlay } from "../app/todo-detail-overlay.jsx";
import { ViewBoundary } from "../app/view-boundary.jsx";
import { startDictation, stopVoice } from "../app/voice-control.js";
import "@xterm/xterm/css/xterm.css";
import { AgentConversation } from "../agent-conversation.jsx";
import { EngineMark } from "../engine-mark.jsx";
import { ATTENTION_STATES, sessionState } from "../shell/relative-time.js";
import { WorkingElapsed } from "../working-elapsed.jsx";
import "../working-elapsed.css";
import "./conversation-phone-header.css";
import { usePhone } from "../use-phone.js";
import { lacksAppSockets } from "../native-mobile.js";
import { serverTypesOnce } from "../server-types-once.js";
import { rescueOutbox } from "../outbox-rescue.js";
import { useLinkNotice } from "../link-notice.js";
import { PhoneKeyBar, nextModifier } from "../terminal/phone-keys.jsx";
import "../terminal/phone-keys.css";
import { ContextControl, ContextPanel, contextLeft } from "./terminal/context-control.jsx";
import { createTerminalClipboard } from "./terminal/terminal-clipboard.js";
import { TerminalKeyRow, buildPhoneKeyActions } from "./terminal/terminal-key-row.jsx";
import { TerminalSnapshotModal, extractLinks } from "./terminal/terminal-snapshot-modal.jsx";
import { TodoTagPicker } from "./terminal/todo-tag-picker.jsx";
import { useTerminalSocket } from "./terminal/use-terminal-socket.js";
import { useTerminalViewport } from "./terminal/use-terminal-viewport.js";
import { visibleStateLabel } from "../shell/state-words.js";
import { stopAgentOrFail } from "../stop-agent.js";

const ScreenPanel = lazyPart(() => import("../screen-control/screen-panel.jsx").then((module) => ({ default: module.ScreenPanel })));
const GitPanel = lazyPart(() => import("../git-panel.jsx").then((module) => ({ default: module.GitPanel })));
const SplitNotesView = lazyPart(() => import("../notes.jsx").then((module) => ({ default: module.NotesView })));
const SplitTodosView = lazyPart(() => import("./todos-view.jsx").then((module) => ({ default: module.TodosView })));

const OFFLINE_BANNER_DELAY_MS = 2_500;
const CHANGES_POLL_MS = 45_000;
const NO_REPO = { sessionId: null, isRepo: false, changeCount: 0, branch: null };
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const MAX_OUTBOX_ITEMS = 5_000;
const SNAPSHOT_MAX_ROWS = 600;

const RESCUE_RETRY_MS = 10_000;

export function LoadedTerminalView({ session, sessions, projects = [], onOpenMap, onSwitchAgent, onBack, onKilled, onMigrated, onRefresh, onEdit, quotas, assistants, voice, onVoice, onInteract, draftStore }) {
  const [forking, setForking] = useState(false);
  const [conversationMode, setConversationMode] = useState(session.assistant !== "shell");
  const [connected, setConnected] = useState(false);
  const [isSocketDown, setSocketDown] = useState(false);
  // A cut link leaves the socket "open" for a long time: the conversation notices first.
  const [linkLostSinceMs, setLinkLostSinceMs] = useState(null);
  const isLinkLost = Boolean(linkLostSinceMs);
  const [socketDownSinceMs, setSocketDownSinceMs] = useState(null);
  const [wasConnected, setWasConnected] = useState(false);
  const isOldAndroidApp = lacksAppSockets();
  // The server answers but the live link does not open: nothing to announce as lost, messages go by HTTP.
  const isWithoutLiveLink = isOldAndroidApp && isSocketDown && !isLinkLost;
  // The safety net whatever keeps the live link shut: a message goes by HTTP while the server answers. Null while the
  // link is open, so it never takes both ways; the submitId covers the one resent after a cut.
  const postMessage = useMemo(() => (!connected && !isLinkLost
    ? (text, submitId, { steer = false } = {}) => api(`/api/sessions/${encodeURIComponent(session.id)}/message`, { method: "POST", body: JSON.stringify({ text, submitId, steer }) }).then((result) => {
        if (result?.waiting) window.dispatchEvent(new CustomEvent("noyau:submit-unconfirmed", { detail: { sessionId: session.id, text, waiting: true, draft: Boolean(result.draft) } }));
        return result;
      })
    : null), [connected, isLinkLost, session.id, api]);
  const [queued, setQueued] = useState(0);
  const downSinceMs = socketDownSinceMs && linkLostSinceMs ? Math.min(socketDownSinceMs, linkLostSinceMs) : socketDownSinceMs || linkLostSinceMs;
  const downNotice = useLinkNotice(downSinceMs, queued > 0);
  const linkNotice = isWithoutLiveLink ? "" : downNotice;
  const [scrollAway, setScrollAway] = useState(false);
  const [held, setHeld] = useState(0);
  const [terminalLink, setTerminalLink] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [clearingConversation, setClearingConversation] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [todoPicker, setTodoPicker] = useState(false);
  const [projectFilesOpen, setProjectFilesOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [repo, setRepo] = useState(NO_REPO);
  // Another agent: nothing of the previous one's repository until its own answer comes.
  const { changeCount, isRepo, branch } = repo.sessionId === session.id ? repo : NO_REPO;
  const [todoDetail, setTodoDetail] = useState(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [createFileModal, setCreateFileModal] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [conversationInsert, setConversationInsert] = useState(null);
  const [oskEnabled, setOskEnabled] = useState(wantsOnScreenKeyboard);
  const [ctrl, setCtrl] = useState(false);
  const [alt, setAlt] = useState(false);
  const [ctrlLock, setCtrlLock] = useState(false);
  const [altLock, setAltLock] = useState(false);
  const [keyboardActive, setKeyboardActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [migrating, setMigrating] = useState(session.migrationState === "summarizing");
  const [descOpen, setDescOpen] = useState(false);
  const [isPinsOpen, setIsPinsOpen] = useState(false);
  // Where the phone header shows the second line of an agent that works on its own; null until it is on the page.
  const [headSlot, setHeadSlot] = useState(null);
  const [menuAnchor, setMenuAnchor] = useState(null);

  const conversationModeRef = useRef(conversationMode);
  conversationModeRef.current = conversationMode;
  const terminalNode = useRef(null);
  const terminalRef = useRef(null);
  const socketRef = useRef(null);
  const keyboardRef = useRef(null);
  const touchRef = useRef(null);
  const momentumRafRef = useRef(null);
  const cancelScrollRef = useRef(() => {});
  const migrationRef = useRef(session.migrationState === "summarizing");
  const snapBottomRef = useRef(true);
  const ctrlRef = useRef(false);
  const altRef = useRef(false);
  const ctrlLockRef = useRef(false);
  const altLockRef = useRef(false);
  const viewportRefreshRef = useRef(() => {});
  const tapRef = useRef(null);
  const tapGuardRef = useRef(null);
  if (!tapGuardRef.current) tapGuardRef.current = createTapGuard();
  const clipboardBusyRef = useRef(false);
  const outboxRef = useRef(null);
  const sendQueuedRef = useRef(() => {});
  const fieldSentRef = useRef("");
  const insertSeq = useRef(0);
  const todoLinkRef = useRef(null);
  const oskEnabledRef = useRef(oskEnabled);
  oskEnabledRef.current = oskEnabled;
  const handlersRef = useRef({});

  const phone = usePhone();
  // Same condition as the calm sidebar: it lists the agents, and the side panel holds the tools.
  const isCalm = !phone && !TOUCH_MODE;
  const [isSidePanelOpen, setIsSidePanelOpen] = useState(false);
  const showAgentSwitcher = agentsInSameProject(session, sessions).length > 1;
  const attachedProject = projects.find((project) => project.id === session.projectId);
  const phoneActions = Boolean(menuAnchor);
  // Phone: no agent strip, so the back button says how many other agents wait for an answer.
  const waitingElsewhere = phone ? sessions.filter((item) => item.id !== session.id && ATTENTION_STATES.includes(sessionState(item))).length : 0;
  const setPhoneActions = (value) => { if (!value) setMenuAnchor(null); };

  useEscape(descOpen, () => setDescOpen(false));
  useBackLayer(phoneActions, () => setPhoneActions(false));
  useTerminalViewport({ keyboardRef, viewportRefreshRef, setKeyboardActive });

  function showTerminal() {
    setConversationMode(false);
    // Desktop: switching views leaves focus on the toolbar, not in xterm.
    if (!(TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches)) requestAnimationFrame(() => terminalRef.current?.focus());
  }

  const scrollToBottom = () => {
    setScrollAway(false);
    cancelScrollRef.current();
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "scroll", direction: "bottom" }));
  };

  useEffect(() => { setConversationMode(session.assistant !== "shell"); }, [session.id, session.assistant]);
  useEffect(() => { setProjectFilesOpen(false); }, [session.id]);

  // Only show a real outage: the socket is still opening for a moment after each agent opens.
  useEffect(() => {
    if (connected) { setSocketDown(false); setSocketDownSinceMs(null); setWasConnected(true); return undefined; }
    setSocketDownSinceMs(Date.now());
    const timer = setTimeout(() => setSocketDown(true), OFFLINE_BANNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [connected, session.id]);

  // Messages left on a link that dropped right after sending: the server types each submitId once.
  const [rescueTurn, setRescueTurn] = useState(0);
  const rescueTimer = useRef(0);
  useEffect(() => {
    const again = () => setRescueTurn((turn) => turn + 1);
    window.addEventListener("noyau:network-return", again);
    window.addEventListener("online", again);
    return () => { clearTimeout(rescueTimer.current); window.removeEventListener("noyau:network-return", again); window.removeEventListener("online", again); };
  }, []);
  useEffect(() => {
    const box = outboxRef.current;
    if (!isSocketDown || !postMessage || box?.session !== session.id) return;
    // No answer or a refusal is tried again even if no network event says so.
    const later = () => { clearTimeout(rescueTimer.current); rescueTimer.current = setTimeout(() => setRescueTurn((turn) => turn + 1), RESCUE_RETRY_MS); };
    void rescueOutbox(box, { post: postMessage, typesOnce: serverTypesOnce, later, changed: setQueued, release: (item) => sendQueuedRef.current(item.raw, item) });
  }, [isSocketDown, postMessage, session.id, rescueTurn]);

  useEffect(() => {
    if (!projectFilesOpen) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(".project-file-preview-modal, .nysh-dialog, .ny-menu-select-list, .pf-menu")) return;
      setProjectFilesOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [projectFilesOpen]);

  useEffect(() => {
    const open = (event) => {
      if (event.detail?.sessionId === session.id) {
        setChangesOpen({ path: event.detail.path || null, tab: event.detail.tab || "changes", pr: event.detail.pr || null, request: Date.now() });
      }
    };
    window.addEventListener("noyau:open-diff", open);
    return () => window.removeEventListener("noyau:open-diff", open);
  }, [session.id]);

  useEffect(() => {
    if (session.assistant === "shell") return undefined;
    let alive = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      api(`/api/sessions/${encodeURIComponent(session.id)}/changes?summary=1`)
        .then((value) => { if (alive) setRepo({ sessionId: session.id, isRepo: Boolean(value.repo), changeCount: value.repo ? value.files : 0, branch: value.repo && value.branch && value.branch !== "HEAD" ? value.branch : null }); })
        .catch(() => { if (alive) setRepo(NO_REPO); });
    };
    load();
    const timer = setInterval(load, CHANGES_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [session.id, session.assistant, changesOpen]);

  useEffect(() => {
    if (session.migrationState === "summarizing") migrationRef.current = true;
    setMigrating(session.migrationState === "summarizing");
    if (session.migrationState === "complete" && migrationRef.current) {
      migrationRef.current = false;
      if (session.migratedTo) onMigrated(session.migratedTo);
    }
    if (session.migrationState === "failed" && migrationRef.current) {
      migrationRef.current = false;
      setMigrating(false);
      if (session.migrationError) noyauAlert(tr("terminal.cantSwitch", session.migrationError));
    }
  }, [session.migrationState, session.migratedTo, session.migrationError, onMigrated]);

  const insertConversation = (text, { focus = true, submit = false } = {}) => {
    const seq = (insertSeq.current += 1);
    setConversationInsert((pending) => {
      const chunks = pending?.sessionId === session.id && pending.chunks ? pending.chunks : [];
      return { id: `insert-${seq}`, sessionId: session.id, chunks: [...chunks, { seq, text, focus, submit }] };
    });
  };
  const insertConsumed = useCallback((id) => setConversationInsert((current) => (current && current.id === id ? null : current)), []);

  // Reliable input: every keystroke stays queued until acknowledged by the server, even across disconnects.
  function transmit(message) {
    const box = outboxRef.current;
    if (!box) return;
    const seq = ++box.seq;
    const item = { seq, raw: JSON.stringify({ ...message, client: box.client, seq }), sentAt: 0 };
    box.items.push(item);
    if (box.items.length > MAX_OUTBOX_ITEMS) box.items.shift();
    sendQueuedRef.current(item.raw, item);
  }

  function send(data) { onInteract?.(); transmit({ type: "input", data }); }
  function releaseModifiers() {
    if (!ctrlLockRef.current) { ctrlRef.current = false; setCtrl(false); }
    if (!altLockRef.current) { altRef.current = false; setAlt(false); }
  }
  function sendSpecial(key) { onInteract?.(); transmit({ type: "key", key }); releaseModifiers(); }

  function focusKeyboard(force = false) {
    if (!force && !oskEnabled) {
      if (!(TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches)) terminalRef.current?.focus();
      return;
    }
    if (force || TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches) {
      const input = keyboardRef.current;
      if (input) input.inputMode = "text";
      try { input?.focus({ preventScroll: true }); } catch { input?.focus(); }
      const end = input?.value.length || 0;
      input?.setSelectionRange(end, end);
      setKeyboardActive(true);
      return;
    }
    terminalRef.current?.focus();
  }

  function sendKeyboardData(data) {
    let output = data;
    if (ctrlRef.current && data.length === 1) output = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
    if (altRef.current) output = `\x1b${output}`;
    send(output);
    releaseModifiers();
  }

  async function sendFile(file, { submit = true } = {}) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { noyauAlert(tr("terminal.fileTooLargeMaximumAllowed")); return; }
    onInteract?.();
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("sessionId", session.id);
      const uploaded = await api("/api/uploads/file", { method: "POST", body: form });
      const insertedPath = uploaded.path.includes(" ") ? `"${uploaded.path}" ` : `${uploaded.path} `;
      transmit(submit
        ? { type: "submit", data: tr("terminal.attachedReview", uploaded.image ? tr("common.image") : tr("common.file"), uploaded.path) }
        : { type: "input", data: insertedPath });
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setUploading(false);
    }
  }

  const { pasteImageOnly, pasteClipboard, copyText, copyTerminal } = createTerminalClipboard({
    terminalRef, clipboardBusyRef, sendFile, sendKeyboardData,
  });

  handlersRef.current = { transmit, send, sendSpecial, sendFile, releaseModifiers, focusKeyboard, copyTerminal, onInteract };

  useTerminalSocket({
    session, terminalNode, terminalRef, socketRef, keyboardRef, touchRef, momentumRafRef,
    cancelScrollRef, snapBottomRef, ctrlRef, altRef, oskEnabled, oskEnabledRef, setOskEnabled,
    outboxRef, sendQueuedRef, fieldSentRef, todoLinkRef, setTerminalLink, setConnected, setQueued, setScrollAway, setHeld, handlersRef,
    hidden: conversationMode,
  });

  const handleInsertRawFiles = (createdFiles) => {
    if (!createdFiles?.length) return;
    const pathsStr = `${createdFiles.map((file) => (file.path.includes(" ") ? `"${file.path}"` : file.path)).join(" ")} `;
    if (conversationMode) {
      setConversationInsert({ id: globalThis.crypto?.randomUUID?.() || Math.random(), sessionId: session.id, text: "", attachments: createdFiles.map((file) => ({ path: file.path, name: file.name, image: false })) });
    } else {
      transmit({ type: "input", data: pathsStr });
      focusKeyboard();
    }
  };

  const openVsCode = (event) => {
    const uri = !event?.shiftKey && directEditorUri(session.cwd);
    if (uri) window.location.href = uri;
    else setRemoteOpen(true);
  };

  const dictating = Boolean(voice?.listening && voice?.dictation === session.id);

  async function toggleDictation({ hostFallback = true } = {}) {
    if (!dictating) onInteract?.();
    try {
      if (dictating) { onVoice?.(await stopVoice()); return; }
      const { state, micError } = await startDictation(session.id, { hostFallback });
      onVoice?.(state);
      if (micError) noyauAlert(tr("terminal.browsersMicrophoneWasDeniedNoyau", micError.message));
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  function cycleModifier(kind) {
    const [ref, lockRef, set, setLock] = kind === "ctrl" ? [ctrlRef, ctrlLockRef, setCtrl, setCtrlLock] : [altRef, altLockRef, setAlt, setAltLock];
    const next = nextModifier(ref.current ? (lockRef.current ? "lock" : "once") : "off");
    ref.current = next !== "off";
    lockRef.current = next === "lock";
    set(ref.current);
    setLock(lockRef.current);
    focusKeyboard();
  }

  function toggleModifier(kind) {
    if (kind === "ctrl") { ctrlLockRef.current = false; setCtrlLock(false); setCtrl((value) => { ctrlRef.current = !value; return !value; }); }
    else { altLockRef.current = false; setAltLock(false); setAlt((value) => { altRef.current = !value; return !value; }); }
    focusKeyboard();
  }

  function pressSpecial(key) {
    // Esc on the key bar of a working agent means "stop": one raw key is lost on queued messages and subagents.
    if (key === "Escape" && session.assistant !== "shell" && session.agentStatus?.state === "working") {
      onInteract?.();
      releaseModifiers();
      void stopAgentOrFail(api, session).catch((error) => noyauAlert(error.message));
    } else sendSpecial(key);
    focusKeyboard();
  }

  // iOS swallows click on buttons inside horizontal scrollbars: validate taps on pointerup.
  function tapKey(action) {
    return {
      onPointerDown: (event) => { if (event.pointerType !== "mouse") tapRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; },
      onPointerUp: (event) => {
        if (event.pointerType === "mouse") return;
        const tap = tapRef.current;
        tapRef.current = null;
        if (!tap || tap.id !== event.pointerId || Math.abs(event.clientX - tap.x) > 12 || Math.abs(event.clientY - tap.y) > 12) return;
        tapGuardRef.current.run(event.currentTarget, action);
      },
      onPointerCancel: () => { tapRef.current = null; },
      onClick: (event) => { if (tapGuardRef.current.allowClick(event.currentTarget)) tapGuardRef.current.run(event.currentTarget, action); },
    };
  }

  async function attachFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await sendFile(file, { submit: false });
    focusKeyboard();
  }

  function resetKeyboardField(field) { if (field) field.value = ""; fieldSentRef.current = ""; }
  function syncKeyboardField(field) {
    if (!field) return;
    const value = Array.from(field.value);
    const previous = Array.from(fieldSentRef.current);
    let common = 0;
    while (common < value.length && common < previous.length && value[common] === previous[common]) common += 1;
    for (let index = common; index < previous.length; index += 1) sendSpecial("Backspace");
    const added = value.slice(common).join("");
    if (added) sendKeyboardData(added);
    fieldSentRef.current = field.value;
    if (value.length > 60 && field.value.endsWith(" ")) resetKeyboardField(field);
  }

  function nativeInput(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.nativeEvent.inputType === "deleteContentBackward" && !fieldSentRef.current && !event.currentTarget.value) { sendSpecial("Backspace"); return; }
    syncKeyboardField(event.currentTarget);
  }

  function nativePaste(event) {
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find((item) => item.type && item.type.startsWith("image/"));
    const file = (imageItem ? imageItem.getAsFile() : null)
      || Array.from(event.clipboardData?.files || []).find((item) => item.type && item.type.startsWith("image/"))
      || Array.from(event.clipboardData?.files || [])[0];
    if (file) { event.preventDefault(); sendFile(file, { submit: false }); return; }
    const data = event.clipboardData?.getData("text");
    if (!data) return;
    event.preventDefault();
    sendKeyboardData(data);
  }

  function nativeKeyDown(event) {
    if (event.key === "Enter") { event.preventDefault(); syncKeyboardField(event.currentTarget); resetKeyboardField(event.currentTarget); sendSpecial("Enter"); }
    else if (event.key === "Backspace" && !event.nativeEvent.isComposing && !event.currentTarget.value) { event.preventDefault(); sendSpecial("Backspace"); }
  }

  const openTodoByRef = useCallback(async (reference) => {
    try {
      const result = await api("/api/todos");
      const todo = (result.todos || []).find((item) => todoRef(item.id) === String(reference).toUpperCase());
      if (!todo) { noyauAlert(tr("terminal.taskNotFound", reference)); return; }
      setTodoDetail(todo);
      await api("/api/todos/seen", { method: "POST", body: JSON.stringify({ ids: [todo.id] }) }).catch(() => {});
      window.dispatchEvent(new Event("noyau:todos"));
    } catch (error) {
      noyauAlert(error.message);
    }
  }, []);

  useEffect(() => { todoLinkRef.current = openTodoByRef; }, [openTodoByRef]);

  useEffect(() => {
    const dictate = (event) => {
      const detail = typeof event.detail === "string" ? { text: event.detail, sessionId: null } : event.detail;
      if (!detail?.text && !detail?.send) return;
      if (detail.sessionId && detail.sessionId !== session.id) return;
      // Tells use-voice.js that the words have a place on screen.
      event.preventDefault();
      const text = detail.text ? `${String(detail.text)}${detail.send ? "" : " "}` : "";
      if (conversationModeRef.current) insertConversation(text, { focus: false, submit: Boolean(detail.send) });
      else {
        if (text) sendKeyboardData(text);
        if (detail.send) sendSpecial("Enter");
      }
    };
    window.addEventListener("noyau:dictate", dictate);
    return () => window.removeEventListener("noyau:dictate", dictate);
  }, [session.id]);

  function tagTodo(todo) {
    const comments = (todo.comments || []).slice(-3)
      .map((comment) => `${formatCommentDate(comment.createdAt)}${comment.author ? ` ${comment.author}` : ""}: ${comment.text.replace(/\s+/g, " ")}`)
      .join(" · ");
    const block = tr("terminal.text", todoRef(todo.id), todo.text, todo.status || "todo", todo.dueDate ? tr("terminal.due", todo.dueDate) : "", comments ? ` — derniers commentaires: ${comments}` : "");
    setTodoPicker(false);
    if (conversationMode) insertConversation(block);
    else { sendKeyboardData(block); focusKeyboard(); }
  }

  function openSnapshot() {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const buffer = terminal.buffer.active;
    const rows = [];
    const first = Math.max(0, buffer.length - SNAPSHOT_MAX_ROWS);
    for (let row = first; row < buffer.length; row += 1) rows.push(buffer.getLine(row)?.translateToString(true) || "");
    setSnapshot({ text: rows.join("\n").replace(/\n{3,}/g, "\n\n").trim(), links: extractLinks(rows, terminal.cols) });
  }

  async function forkConversation() {
    if (forking) return;
    setForking(true);
    try {
      const result = await api("/api/agent-tools/agents/create", { method: "POST", body: JSON.stringify({ fork: session.id, name: `${session.name || assistantMeta[session.assistant]?.label || "Agent"} · fork`.slice(0, 60) }) });
      onMigrated?.(result.agent.sessionId);
    } catch (error) { noyauAlert(error.message); } finally { setForking(false); }
  }

  async function restart() {
    if (restarting || !(await confirmAction(tr("terminal.restartAgentResumeCurrentConversation")))) return;
    setRestarting(true);
    try {
      const result = await api(`/api/sessions/${session.id}/restart`, { method: "POST" });
      if (!result?.resumed) noyauAlert(tr("terminal.agentRestartedNoPreviousConversation"));
      onRefresh?.();
    } catch (error) { noyauAlert(error.message); } finally { setRestarting(false); }
  }

  async function clearConversation() {
    if (clearingConversation || !(await confirmAction(tr("terminal.clearConversationMessagesTerminalWill", session.name)))) return;
    setClearingConversation(true);
    try {
      await api(`/api/sessions/${session.id}/clear-conversation`, { method: "POST" });
      terminalRef.current?.reset();
      terminalRef.current?.clear();
      window.dispatchEvent(new CustomEvent("noyau:conversation-cleared", { detail: { sessionId: session.id } }));
      onRefresh?.();
    } catch (error) { noyauAlert(error.message); } finally { setClearingConversation(false); }
  }

  async function kill() {
    try { if (await closeAgent(session)) onKilled(); } catch (error) { noyauAlert(error.message); }
  }

  async function deleteAgentPermanently() {
    try {
      const confirmed = await noyauConfirm(tr("common.permanentlyDeleteTerminalThreadWill", session.name), {
        title: tr("common.deleteAgent"),
        confirmLabel: tr("common.delete"),
        tone: "danger",
        rememberKey: "noyau:skip-confirm-delete-agent",
      });
      if (!confirmed) return;
      await api(`/api/sessions/${encodeURIComponent(session.id)}?archive=0`, { method: "DELETE" });
      window.dispatchEvent(new Event("noyau:archives"));
      onKilled();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  const engineClaudeAccounts = visibleClaudeAccounts(quotas.claudeAccounts);
  const currentClaudeOption = currentClaudeAccountOption(quotas.claudeAccounts, session.claudeAccountId);
  const inboxNeeds = useInboxSections(api).needs.length;
  const memoryState = useMemoryUsage(session, api, memoryOpen);

  const engineValue = session.assistant === "claude" && engineClaudeAccounts.length > 1 ? `claude:${currentClaudeOption}` : session.assistant;
  const claudeAccountQuotaDetail = (account) => {
    const { windows, lastWindows, readAgeMs } = claudeAccountView(account);
    const shown = windows.length ? windows : lastWindows;
    if (!shown.length) return "";
    const left = tr("terminal.quotaLeft", Math.min(...shown.map((w) => w.remainingPercent)));
    return windows.length ? left : `${left} · ${tr("quota.readAgo", readingAge(readAgeMs))}`;
  };
  const engineOptions = ["codex", "claude", "antigravity"]
    .filter((id) => id === session.assistant || (engineOffered(assistants, id) && (!session.restrictions || session.restrictions.engines.includes(id))))
    .flatMap((id) => {
      const quota = providerQuota(quotas, id);
      const detail = quota ? tr("terminal.quotaLeft", quota.percent) : "";
      if (id === "claude" && engineClaudeAccounts.length > 1) {
        return engineClaudeAccounts.map((account, index) => ({
          value: `claude:${account.id}`,
          label: `Claude ${index + 1} · ${account.id === "primary" ? tr("common.primary") : account.name}`,
          detail: [sameClaudeAccountAs(engineClaudeAccounts, account) ? tr("common.text", sameClaudeAccountAs(engineClaudeAccounts, account)) : "", account.connected || account.id === currentClaudeOption ? claudeAccountQuotaDetail(account) : tr("common.notConnected")].filter(Boolean).join(" · "),
          disabled: !account.connected && account.id !== currentClaudeOption,
        }));
      }
      return [{ value: id, label: assistantMeta[id].label, detail }];
    });
  const quotaAlternatives = session.managed && (session.canEdit !== false || session.canDrive) ? quotaFallbacks({ assistant: session.assistant, assistants, restrictions: session.restrictions, quotas }) : [];
  const engineCurrent = engineOptions.find((option) => option.value === engineValue);
  const engineCards = ["claude", "codex", "antigravity"]
    .filter((id) => id === session.assistant || (engineOffered(assistants, id) && (!session.restrictions || session.restrictions.engines.includes(id))))
    .map((id) => {
      const quota = providerQuota(quotas, id);
      return { id, label: assistantMeta[id].label, used: quota ? Math.max(0, Math.min(100, 100 - quota.percent)) : null };
    });

  const hasEngine = ["codex", "claude", "antigravity"].includes(session.assistant);
  const phoneLogo = session.logoUrl || attachedProject?.logoUrl || null;
  const contextPercent = contextLeft(session);
  const contextLevel = session.contextAdvice?.level || "ok";
  const notShell = session.assistant !== "shell";
  // A paused agent keeps its tab, where “Let it continue” is, even with its setting off.
  const isScreenPaused = useIsPaused(session.id);
  const canWatchScreen = notShell && Boolean(session.screenControl || isScreenPaused) && session.canEdit !== false;
  // Project-level tabs of the conversation's right-hand panel.
  const workbenchSlots = [
    attachedProject && { id: "files", icon: "folder", label: tr("common.files"), render: () => <ProjectFilesSection project={attachedProject} agents={sessions.filter((agent) => agent.projectId === attachedProject.id)} onOpenAgent={onSwitchAgent} startOpen /> },
    notShell && { id: "browser", icon: "globe", label: tr("common.builtBrowser"), render: () => <MissionBrowserPanel session={session} api={api} onInsert={insertConversation} localPreview={() => <BrowserPreviewPanel inline session={session} api={api} onInsert={insertConversation} />} /> },
    canWatchScreen && { id: "screen", icon: "screen", label: tr("screenControl.title"), render: () => <React.Suspense fallback={null}><ScreenPanel session={session} api={api} /></React.Suspense> },
    { id: "notes", icon: "note", label: tr("common.notes"), render: () => <React.Suspense fallback={null}><SplitNotesView api={api} sessions={sessions} projects={projects} onOpenSession={onSwitchAgent} /></React.Suspense> },
    { id: "todos", icon: "task", label: tr("common.tasks"), render: () => <React.Suspense fallback={null}><SplitTodosView projects={projects} onOpenAgent={onSwitchAgent} /></React.Suspense> },
  ].filter(Boolean);

  // The browser and the screen live in the conversation's right panel: show the conversation, then open that tab once it is mounted.
  function openSidePane(pane) {
    setConversationMode(true);
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane } })));
  }

  async function migrate(selection, options = {}) {
    const [target, selectedAccount] = selection.split(":");
    const accountId = selectedAccount && selectedAccount !== "primary" ? selectedAccount : null;
    if (!target) return;
    if (target === session.assistant) {
      if (target !== "claude" || !selectedAccount || selectedAccount === currentClaudeOption) return;
      if (!(await confirmAction(tr("common.agentWillResumeNewClaude")))) return;
      setMigrating(true);
      try { await api(`/api/sessions/${session.id}/claude-account`, { method: "POST", body: JSON.stringify({ accountId }) }); onRefresh(); }
      catch (error) { noyauAlert(error.message); } finally { setMigrating(false); }
      return;
    }
    if (!(await confirmAction(tr("terminal.switchConversationContextPassedNew", session.name, assistantMeta[target]?.label || target), { title: tr("common.switchProvider"), confirmLabel: tr("common.switch") }))) return;
    setMigrating(true);
    try {
      window.dispatchEvent(new CustomEvent("noyau:context-transition", { detail: { kind: "switch", from: session.assistant, to: target, sessionId: session.id } }));
      const result = await api(`/api/sessions/${session.id}/migrate`, {
        method: "POST",
        body: JSON.stringify({
          target,
          ...(target === "claude" ? { claudeAccountId: accountId } : {}),
          ...(options.model ? { model: options.model } : {}),
          ...(options.effort ? { effort: options.effort } : {}),
        }),
      });
      if (result?.mode === "transcript" && result.session?.id) {
        migrationRef.current = false;
        setMigrating(false);
        if (!result.history) noyauAlert(tr("common.noReadableHistoryNewAgent"));
        onMigrated(result.session.id);
        return;
      }
      migrationRef.current = true;
      onRefresh();
    } catch (error) {
      setMigrating(false);
      noyauAlert(error.message);
    }
  }

  // The side panel of the conversation holds changes and files: the header does not repeat them.
  // The "•••" menu lists them for everyone: the panel does not show the changes to a non-technical profile.
  const hasPanel = isCalm && notShell && conversationMode;
  const pins = usePins(session);
  const managerAction = projectManagerAction(session, attachedProject, api);
  // On a phone the line under the name is the manager's: a tap on both opens its sheet. Without it, the name changes agent.
  const hasHeadLine = phone && conversationMode && Boolean(session.autonomous);
  const isNameSwitch = sessions.length > 1;
  const chooseAgent = () => window.dispatchEvent(new Event("noyau:choose-agent"));
  const onName = () => (isNameSwitch ? chooseAgent() : setDescOpen(true));
  const threadMenuGroups = [
    { id: "quick", label: tr("common.shortcuts"), tiles: true, items: [
      sessions.length > 1 && { id: "switch", icon: "swap", label: tr("terminal.switchAgent"), phoneOnly: true, onSelect: chooseAgent },
      notShell && { id: "view", icon: conversationMode ? "terminal" : "chat", label: conversationMode ? tr("common.terminal") : tr("common.conversation"), ariaLabel: conversationMode ? tr("terminal.showTerminal") : tr("terminal.showConversation"), phoneOnly: isCalm || isRepo || !conversationMode, onSelect: () => (conversationMode ? showTerminal() : setConversationMode(true)) },
      attachedProject && { id: "files", icon: "folder", label: tr("common.files"), ariaLabel: tr("common.projectFiles"), phoneOnly: !hasPanel, onSelect: () => setProjectFilesOpen(true) },
      notShell && isRepo && { id: "changes", icon: "code", label: tr("common.changes"), ariaLabel: tr("terminal.agentChanges"), badge: changeCount || null, badgeTone: "accent", phoneOnly: !hasPanel, onSelect: () => setChangesOpen({ tab: "changes" }) },
      { id: "inbox", icon: "bell", label: tr("inbox.title"), badge: inboxNeeds || null, badgeTone: "warning", phoneOnly: true, onSelect: () => window.dispatchEvent(new Event("noyau:open-inbox")) },
      notShell && { id: "find", icon: "search", label: tr("common.search"), ariaLabel: tr("common.searchConversation"), phoneOnly: true, onSelect: () => { setConversationMode(true); requestAnimationFrame(() => window.dispatchEvent(new Event("noyau:open-find"))); } },
    ] },
    { id: "agent", label: tr("common.agent"), items: [
      hasEngine && { id: "engine", icon: "robot", label: tr("common.engine"), detail: migrating ? tr("common.switching") : [engineCurrent?.label, engineCurrent?.detail].filter(Boolean).join(" · "), title: tr("terminal.switchProviderWhileKeepingContext"), choice: { label: tr("common.engine"), ariaLabel: tr("common.provider"), value: engineValue, options: engineOptions, onChange: migrate } },
      notShell && { id: "context", icon: "gauge", label: tr("common.context"), detail: contextPercent == null ? tr("common.unknown") : tr("terminal.free", contextPercent), badge: contextLevel === "ok" ? null : tr("terminal.needsTrimming"), badgeTone: "warning", panel: "context", phoneOnly: true },
      notShell && { id: "memory", icon: "memory", label: tr("terminal.agentMemory"), title: tr("terminal.agentsSharedMemoryAcrossEngines"), badge: memoryState === "full" ? tr("terminal.full") : memoryState === "near" ? tr("terminal.almostFull") : null, badgeTone: "warning", onSelect: () => setMemoryOpen(true) },
      notShell && { id: "skills", icon: "sliders", label: tr("common.manageSkills"), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: `agent:${session.agentId || session.id}` } })) },
      session.managed && session.canEdit !== false && onEdit && { id: "settings", icon: "settings", label: tr("terminal.agentSettings"), onSelect: onEdit },
      session.managed && session.canEdit !== false && { id: "share", icon: "share", label: tr("terminal.shareAgentStraightApostrophe"), detail: attachedProject ? tr("common.project3", attachedProject.name) : session.shared ? tr("common.shared3") : null, disabled: Boolean(attachedProject && attachedProject.canEdit === false), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:share-agent", { detail: { session } })) },
      managerAction && { id: "manager", icon: "manager", label: managerAction.label, onSelect: async () => {
        try { const message = await managerAction.save(); window.dispatchEvent(new CustomEvent(THREAD_TOAST_EVENT, { detail: { message } })); onRefresh?.(); } catch (error) { noyauAlert(error.message); }
      } },
      { id: "desc", icon: "info", label: tr("common.agentDescription"), onSelect: () => setDescOpen(true) },
    ] },
    { id: "thread", label: tr("terminal.thread"), items: [
      notShell && pins.length > 0 && { id: "pins", icon: "pin", label: tr("conversation.pinnedMessages", pins.length), phoneOnly: true, onSelect: () => setIsPinsOpen(true) },
      notShell && { id: "timeline", icon: "task", label: tr("conversation.sidePanel"), phoneOnly: true, onSelect: () => { setConversationMode(true); window.dispatchEvent(new Event("noyau:open-timeline")); } },
      notShell && { id: "browser", icon: "globe", label: tr("common.builtBrowser"), title: tr("terminal.multiViewportBrowserPreviewElement"), onSelect: () => openSidePane("browser") },
      canWatchScreen && { id: "screen", icon: "screen", label: tr("screenControl.title"), onSelect: () => openSidePane("screen") },
      onOpenMap && { id: "room", icon: "people", label: tr("common.exchangesBetweenAgents"), onSelect: () => onOpenMap(attachedProject?.id || projects[0]?.id || null, "room") },
      onOpenMap && attachedProject && { id: "map", icon: "map", label: tr("terminal.projectMap"), onSelect: () => onOpenMap(attachedProject.id) },
      (isRepo || session.assistant === "shell") && { id: "remote", icon: "external", label: tr("common.work"), detail: tr("common.editorSshClone"), onSelect: () => setRemoteOpen(true) },
    ] },
    { id: "manage", label: tr("common.conversation"), items: [
      ["claude", "codex"].includes(session.assistant) && { id: "fork", icon: "copy", label: forking ? tr("terminal.duplicating") : tr("terminal.duplicateConversation"), detail: tr("terminal.newAgentFullHistory"), disabled: forking, onSelect: forkConversation },
      session.managed && { id: "restart", icon: "refresh", label: restarting ? tr("common.restarting") : tr("terminal.restartAgentCurlyApostrophe"), disabled: restarting, onSelect: restart },
      notShell && { id: "clear", icon: "trash", label: clearingConversation ? tr("common.deleting") : tr("common.clearConversation"), tone: "danger", disabled: clearingConversation, onSelect: clearConversation },
      session.managed && !session.core && session.canEdit !== false && { id: "archive", icon: "archive", label: tr("terminal.archiveAgent"), detail: tr("terminal.closesAgentKeepsThread"), tone: "danger", onSelect: kill },
      session.managed && !session.core && session.canEdit !== false && { id: "delete", icon: "trash", label: tr("common.deleteAgent"), detail: tr("terminal.permanentDeletionNoArchive"), tone: "danger", onSelect: deleteAgentPermanently },
    ] },
  ];

  const threadMenuPanels = {
    context: {
      title: tr("common.context"),
      render: ({ close }) => (
        <>
          <p className="ny-tmenu-note">{contextPercent == null ? tr("terminal.contextSizeUnknownAgent") : tr("terminal.contextStillFree", contextPercent)}</p>
          {contextPercent != null && <div className={`ny-tmenu-meter ${contextLevel}`} aria-hidden="true"><i style={{ width: `${contextPercent}%` }} /></div>}
          <ContextPanel session={session} onRefresh={onRefresh} onDone={close} className="ny-tmenu-context" />
        </>
      ),
    },
  };

  const stateWord = tr(session.agentStatus?.label || "Available");
  // The dot beside the name already says working or available: that word is for screen readers only.
  const stateShown = visibleStateLabel(session.agentStatus?.state || "available", session.agentStatus?.label || "Available");

  return (
    <div className={`terminal-page ${showAgentSwitcher || (notShell && !phone) ? "has-agent-switcher" : ""}${isCalm ? " is-calm" : ""} ${conversationMode ? "conversation-mode" : ""}`}>
      <div className="terminal-toolbar">
        {/* Desktop keeps the sidebar to move around: the back arrow only led home. */}
        {phone && <button className="icon-button terminal-back" onClick={onBack} aria-label={waitingElsewhere ? `${tr("common.back")} · ${tr("shell.review", waitingElsewhere)}` : tr("common.back")}><span className="ny-m-desk-glyph" aria-hidden="true">‹</span><span className="ny-m-phone-glyph" aria-hidden="true"><AppIcon name="chevron-left" size={22} /></span>{waitingElsewhere > 0 && <b className="ny-m-thead-waiting" aria-hidden="true">{waitingElsewhere}</b>}</button>}
        <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />
        <div className={`terminal-identity${hasHeadLine ? " has-line" : ""}`}>
          <strong>
            <i className={`agent-state-dot ${session.agentStatus?.state || "available"}`} />
            {phone && !hasHeadLine
              ? <span role="button" tabIndex={0} aria-haspopup="dialog" title={tr(isNameSwitch ? "terminal.switchAgent" : "common.agentDescription")} onClick={onName} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onName(); } }}>{session.name}</span>
              : <span>{session.name}</span>}
            {phoneLogo ? <span className="ny-m-thead-logo"><AgentIcon assistant={session.assistant} logoUrl={phoneLogo} small /></span>
              : hasEngine && <EngineMark id={session.assistant} className="small ny-m-thead-engine" />}
            {hasHeadLine ? <span className="ny-m-thead-line" ref={setHeadSlot} /> : <AutonomousBadge autonomous={session.autonomous} withLabel />}
            {!phone && <IsolatedBadge isolated={session.isolated} />}
          </strong>
          {descOpen && (
            <>
              <div className="agent-desc-backdrop" onClick={() => setDescOpen(false)} />
              <div className="agent-desc-popover terminal-desc-popover" onClick={(event) => event.stopPropagation()}>
                <div className="agent-desc-popover-head">
                  <strong>{session.name}</strong>
                  <button type="button" onClick={() => setDescOpen(false)} aria-label={tr("common.close")}>×</button>
                </div>
                <p>{session.description || tr("common.noDescriptionSetAgent")}</p>
              </div>
            </>
          )}
          <small className={stateShown ? undefined : "is-calm"}>{stateShown ? tr(stateShown) : <span className="ny-sr-only">{stateWord}</span>}<span className={linkNotice ? `ny-sub-connection offline${linkNotice === "lost" ? " is-lost" : ""}` : "ny-sub-connection"}><span className="ny-sub-sep"> · </span>{downNotice ? tr("terminal.reconnecting") : connected || wasConnected ? tr("common.connected") : tr("common.signing2")}</span><span className="ny-sub-cwd"> · {session.cwd}</span><span className="ny-sub-project"><span className="ny-sub-sep"> · </span>{attachedProject?.name || tr("common.noProject")}</span></small>
          <span className="ny-m-thead-meta">
            <span className={`ny-m-thead-state ${session.agentStatus?.state || "available"}`}><i aria-hidden="true" />{stateShown ? tr(stateShown) : <span className="ny-sr-only">{stateWord}</span>}</span>
            {phone && <IsolatedBadge isolated={session.isolated} />}
            {linkNotice && <span className={`ny-m-thead-offline${linkNotice === "lost" ? " is-lost" : ""}`}>{tr("terminal.reconnecting")}</span>}
            <WorkingElapsed working={session.agentStatus?.state === "working"} lastPromptAt={session.agentStatus?.since} isLinkLost={Boolean(linkNotice)} />
          </span>
          {notShell && isRepo && <PrChips api={api} sessionId={session.id} />}
        </div>
        {sessions.length > 1 && <button type="button" className="ny-thread-files ny-thread-switch" aria-label={tr("terminal.switchAgent")} title={tr("terminal.switchAgent")} onClick={() => window.dispatchEvent(new Event("noyau:choose-agent"))}><AppIcon name="search" size={20} /></button>}
        {attachedProject && <button type="button" className="ny-thread-files" data-tour="files" aria-label={tr("common.projectFiles")} title={tr("common.projectFiles")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={20} /></button>}
        <ScreenPillSlot />
        {notShell && <button type="button" className="ny-thread-files ny-thread-chat" aria-label={conversationMode ? tr("terminal.showTerminal") : tr("terminal.backConversation")} title={conversationMode ? tr("terminal.showTerminal") : tr("terminal.backConversation")} onClick={() => (conversationMode ? showTerminal() : setConversationMode(true))}><AppIcon name={conversationMode ? "terminal" : "chat"} size={19} /></button>}
        <button type="button" className="ny-thread-more" data-tour="thread-more" aria-label={tr("terminal.threadActions")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => setMenuAnchor(event.currentTarget)}><AppIcon name="more" size={20} /></button>
        <div className="terminal-actions">
          {notShell && conversationMode && <button type="button" className="ny-thead-btn" aria-label={tr("common.searchConversation")} title={tr("agent.searchConversationCtrlF")} onClick={() => window.dispatchEvent(new Event("noyau:open-find"))}><AppIcon name="search" size={18} /></button>}
          {notShell && isRepo && !hasPanel && <button type="button" className="ny-thead-btn agent-project-files-button" aria-label={changeCount > 0 ? `${changeCount} · ${tr("terminal.agentChanges")}` : tr("terminal.agentChanges")} title={tr("terminal.reviewAgentsDiffCommentMerge")} onClick={() => setChangesOpen({ tab: "changes" })}><AppIcon name="code" size={18} />{changeCount > 0 && <b className="changes-count">{changeCount}</b>}</button>}
          {attachedProject && !hasPanel && <button type="button" className="ny-thead-btn agent-project-files-button" data-tour="files" aria-label={tr("common.projectFiles")} title={tr("common.projectFiles")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={18} /></button>}
          <NotificationBell api={api} listen />
          <MemoryWarning session={session} api={api} memoryOpen={memoryOpen} onOpen={() => setMemoryOpen(true)} />
          {held > 0 && <span className="terminal-held-pill" title={tr("terminal.messageAnotherAgentPendingWill")}> {held}</span>}
          {!connected && linkNotice && <span className="terminal-link-pill" title={tr("terminal.connectionLostInputKeptWill")}>{queued ? tr("common.pending2", queued) : "⟳"}</span>}
          {!conversationMode && <ContextControl session={session} onRefresh={onRefresh} />}
          {hasPanel && <button type="button" className="ny-thead-btn" aria-expanded={isSidePanelOpen} aria-label={isSidePanelOpen ? tr("workbench.hide") : tr("workbench.show")} title={isSidePanelOpen ? tr("workbench.hide") : tr("workbench.show")} onClick={() => window.dispatchEvent(new Event("noyau:toggle-timeline"))}><AppIcon name="sidebar" size={18} /></button>}
          {/* Computer: one button that stays in place and is on while the terminal shows. */}
          {notShell && isCalm && <button type="button" className={`ny-thead-btn agent-chat-toggle${conversationMode ? "" : " active"}`} data-tour="view-toggle" aria-label={tr("terminal.showTerminal")} aria-pressed={!conversationMode} title={conversationMode ? tr("terminal.showTerminal") : tr("terminal.showConversation")} onClick={() => (conversationMode ? showTerminal() : setConversationMode(true))}><AppIcon name="terminal" size={18} /></button>}
          {notShell && !isCalm && <button type="button" className="ny-thead-btn agent-chat-toggle" data-tour="view-toggle" aria-label={conversationMode ? tr("terminal.showTerminal") : tr("terminal.showConversation")} title={conversationMode ? tr("terminal.showTerminal") : tr("terminal.showConversation")} onClick={() => (conversationMode ? showTerminal() : setConversationMode(true))}><AppIcon name={conversationMode ? "terminal" : "chat"} size={18} /></button>}
          <button type="button" className="ny-thead-btn ny-tmenu-trigger" data-tour="thread-more" aria-label={tr("terminal.agentActions")} title={tr("terminal.moreActionsCurlyApostrophe")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => (phoneActions ? setPhoneActions(false) : setMenuAnchor(event.currentTarget))}><AppIcon name="more" size={18} /></button>
        </div>
        <ThreadMenu open={phoneActions} anchor={menuAnchor} onClose={() => setPhoneActions(false)} label={tr("terminal.threadActions")} title={session.name} subtitle={[tr(session.agentStatus?.label || "Available"), assistantMeta[session.assistant]?.label, attachedProject?.name, phone && branch].filter(Boolean).join(" · ")} groups={threadMenuGroups} panels={threadMenuPanels} />
      </div>

      {(showAgentSwitcher || (notShell && !phone)) && (
        <TerminalAgentSwitcher
          session={session}
          sessions={sessions}
          onOpen={onSwitchAgent}
          isListHidden={isCalm || phone}
          rightSlot={notShell && !phone ? <PinnedStrip isHiddenWhenEmpty={isCalm} session={session} onReveal={() => setConversationMode(true)} /> : null}
        />
      )}

      {isWithoutLiveLink && <p className="ny-live-needs-app" role="status">{tr("terminal.messagesWorkWithoutLive")}</p>}

      <div className="agent-workspace">
        <EngineUpdateBar session={session} api={api} onDone={onRefresh} />
        <div className="terminal-frame" ref={terminalNode} />
        {terminalLink && !conversationMode && (
          <a className="terminal-open-link" href={terminalLink} target="_blank" rel="noopener noreferrer" title={terminalLink}>
            <AppIcon name="external" size={16} /><span>{terminalLink.includes("accounts.google.com") ? tr("terminal.openSignInPage") : tr("terminal.openLink")}</span>
          </a>
        )}
        {scrollAway && !conversationMode && (
          <button type="button" className="terminal-bottom-button" aria-label={tr("terminal.backBottom")} title={tr("terminal.backBottom")} onPointerDown={(event) => { event.preventDefault(); scrollToBottom(); }} onClick={(event) => { if (event.detail === 0) scrollToBottom(); }}>
            <AppIcon name="chevron-down" size={18} /><span>{tr("terminal.backBottom")}</span>
          </button>
        )}
        {conversationMode && (
          <ViewBoundary viewKey={`${session.id}:conv`} onTerminal={showTerminal}>
            <AgentConversation
              session={session}
              connected={connected}
              onLinkLost={setLinkLostSinceMs}
              isLinkLossShown={Boolean(linkNotice)}
              postMessage={postMessage}
              isOldAndroidApp={isOldAndroidApp}
              api={api}
              onOpenTodoRef={openTodoByRef}
              onOpenChanges={(options) => setChangesOpen({ tab: "changes", ...options })}
              workbenchSlots={workbenchSlots}
              project={attachedProject}
              onSidePanelChange={isCalm ? setIsSidePanelOpen : undefined}
              contextPercent={contextPercent}
              contextPanel={<ContextPanel session={session} onRefresh={onRefresh} className="context-control-inline" />}
              headSlot={phone ? headSlot : undefined}
              branch={notShell && isRepo ? branch : null}
              changeCount={changeCount}
              contextControl={<ContextControl session={session} onRefresh={onRefresh} compact />}
              quotaAlternatives={quotaAlternatives}
              onQuotaMigrate={migrate}
              engineCards={session.managed && session.canEdit !== false && !migrating ? engineCards : []}
              gitRepo={notShell && isRepo}
              onSubmit={(text, submitId, { steer = false } = {}) => { onInteract?.(); transmit({ type: "submit", data: text, submitId, steer }); }}
              onForceSubmit={(text) => { onInteract?.(); transmit({ type: "force-submit", data: typeof text === "string" ? text : "" }); }}
              onAutoUnstick={(text, submitId) => { transmit({ type: "unstick-auto", data: typeof text === "string" ? text : "", submitId }); }}
              onRestart={restart}
              onClear={clearConversation}
              onTerminal={showTerminal}
              agents={sessions}
              renderAgentIcon={(agent) => {
                const match = sessions.find((item) => item.id === (agent.sessionId || agent.id) || item.agentId === agent.id) || agent;
                return <AgentIcon assistant={match.assistant} logoUrl={match.logoUrl || projects.find((project) => project.id === match.projectId)?.logoUrl} small />;
              }}
              restarting={restarting}
              onTagTodo={() => setTodoPicker(true)}
              onCreateNote={() => setCreateFileModal(true)}
              insertRequest={conversationInsert}
              onInsertConsumed={insertConsumed}
              draftStore={draftStore}
              held={held}
              queued={queued}
              dictating={dictating}
              onDictation={() => toggleDictation({ hostFallback: false })}
            />
          </ViewBoundary>
        )}
      </div>

      {isPinsOpen && <PinnedSheet session={session} pins={pins} onClose={() => setIsPinsOpen(false)} onReveal={() => setConversationMode(true)} />}
      {changesOpen && <React.Suspense fallback={null}><GitPanel session={session} api={api} initialPath={changesOpen.path} initialTab={changesOpen.tab} initialPr={changesOpen.pr} initialShip={Boolean(changesOpen.ship)} request={changesOpen.request} onClose={() => setChangesOpen(false)} onInsert={insertConversation} onSend={(text) => { onInteract?.(); transmit({ type: "submit", data: text }); }} /></React.Suspense>}
      {projectFilesOpen && attachedProject && <Modal onClose={() => setProjectFilesOpen(false)} size="lg" phone="full" className="agent-project-files-modal" title={`${tr("common.projectFiles")} · ${attachedProject.name}`}><ProjectFilesSection project={attachedProject} agents={sessions.filter((agent) => agent.projectId === attachedProject.id)} onOpenAgent={(id) => { setProjectFilesOpen(false); onSwitchAgent(id); }} startOpen /></Modal>}
      {snapshot !== null && <TerminalSnapshotModal snapshot={snapshot} onClose={() => setSnapshot(null)} onCopyText={copyText} />}
      {todoPicker && <TodoTagPicker onPick={tagTodo} onClose={() => setTodoPicker(false)} projectId={session.projectId || null} projectName={session.project?.name || null} />}
      {todoDetail && <TodoDetailOverlay todo={todoDetail} onClose={() => setTodoDetail(null)} onTag={tagTodo} />}
      {remoteOpen && <RemoteAccessDialog api={api} kind="session" id={session.id} onClose={() => setRemoteOpen(false)} onShip={() => setChangesOpen({ tab: "changes", ship: true, request: Date.now() })} />}
      {createFileModal && <CreateFileModal session={session} api={api} onClose={() => setCreateFileModal(false)} onSend={handleInsertRawFiles} />}
      {memoryOpen && <AgentMemory session={session} api={api} onClose={() => setMemoryOpen(false)} />}

      <div className={`terminal-controls ${keyboardActive ? "keyboard-active" : ""}`} hidden={conversationMode}>
        <input
          ref={keyboardRef}
          className="terminal-keyboard-capture"
          type="text"
          onInput={nativeInput}
          onPaste={nativePaste}
          onKeyDown={nativeKeyDown}
          onCompositionEnd={(event) => syncKeyboardField(event.currentTarget)}
          onFocus={() => { setKeyboardActive(true); viewportRefreshRef.current(true); }}
          onBlur={() => { setKeyboardActive(false); viewportRefreshRef.current(true); }}
          aria-label={tr("terminal.terminalKeyboard")}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck="false"
          inputMode="text"
          enterKeyHint="enter"
          autoFocus={new URLSearchParams(location.search).get("reply") === "1"}
        />
        {phone ? (
          <PhoneKeyBar
            ctrl={ctrl ? (ctrlLock ? "lock" : "once") : "off"}
            alt={alt ? (altLock ? "lock" : "once") : "off"}
            onModifier={cycleModifier}
            onKey={pressSpecial}
            onText={(char) => { sendKeyboardData(char); focusKeyboard(); }}
            keyboardOpen={keyboardActive}
            onKeyboard={() => { if (keyboardActive) keyboardRef.current?.blur(); else { setOskEnabled(true); focusKeyboard(true); } }}
            actions={buildPhoneKeyActions({
              session, voice, uploading, restarting, attachFile, pasteClipboard, toggleDictation,
              copyTerminal, openSnapshot, pasteImageOnly, onOpenTodoPicker: () => setTodoPicker(true),
              restart, openVsCode, onOpenCreateFile: () => setCreateFileModal(true),
            })}
          />
        ) : (
          <TerminalKeyRow
            session={session}
            voice={voice}
            uploading={uploading}
            restarting={restarting}
            ctrl={ctrl}
            alt={alt}
            tapKey={tapKey}
            openVsCode={openVsCode}
            toggleDictation={toggleDictation}
            onShowKeyboard={() => { setOskEnabled(true); focusKeyboard(true); }}
            attachFile={attachFile}
            onOpenCreateFile={() => setCreateFileModal(true)}
            pasteImageOnly={pasteImageOnly}
            restart={restart}
            onOpenTodoPicker={() => setTodoPicker(true)}
            openSnapshot={openSnapshot}
            copyTerminal={copyTerminal}
            pasteClipboard={pasteClipboard}
            pressSpecial={pressSpecial}
            toggleModifier={toggleModifier}
          />
        )}
      </div>
    </div>
  );
}
