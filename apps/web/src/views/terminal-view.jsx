// SPDX-License-Identifier: AGPL-3.0-only
import "./terminal-view.css";
import React, { useState, useRef, useEffect, useCallback } from "react";
import { useEscape } from "../use-dismiss.js";
import { tr, currentLanguage } from "../i18n.js";
import { noyauConfirm, noyauAlert } from "../dialog-host.jsx";
import { todoRef } from "../todo-refs.js";
import { Modal } from "../ui/modal.jsx";
import { agentsInSameProject, TerminalAgentSwitcher } from "../terminal-agent-switcher.jsx";
import { createTapGuard } from "../tap-guard.js";
import { directEditorUri, RemoteAccessDialog } from "../remote-access.jsx";
import { useBackLayer } from "../mobile/use-back-layer.js";
import { visibleClaudeAccounts, currentClaudeAccountOption, claudeAccountView, sameClaudeAccountAs } from "../claude-account-view.js";
import { useProjectInbox, ProjectInboxList, ProjectInbox } from "../command-palette.jsx";
import AgentMemory, { useMemoryUsage, MemoryWarning } from "../agent-memory.jsx";
import { quotaFallbacks } from "../quota-fallback.js";
import { AutonomousBadge } from "../autonomous-badge.jsx";
import { PrChips } from "../pr-chips.jsx";
import { AppIcon } from "../app-icon.jsx";
import { ThreadMenu } from "../threads/thread-menu.jsx";
import { EngineUpdateBar } from "../engine-controls.jsx";
import { BrowserPreviewPanel } from "../browser-preview-panel.jsx";
import { CreateFileModal } from "../create-file-modal.jsx";
import { api } from "../app/api.js";
import { closeAgent } from "../app/close-agent.jsx";
import { formatCommentDate } from "../app/comments.jsx";
import { assistantMeta, engineOffered } from "../app/engines.js";
import { TOUCH_MODE, confirmAction, wantsOnScreenKeyboard } from "../app/preferences.js";
import { ProjectFilesSection } from "../app/project-files-section.jsx";
import { AgentIcon } from "../app/project-icons.jsx";
import { providerQuota } from "../app/quotas.js";
import { TodoDetailOverlay } from "../app/todo-detail-overlay.jsx";
import { ViewBoundary } from "../app/view-boundary.jsx";
import { voiceCapture } from "../app/voice-capture.js";
import "@xterm/xterm/css/xterm.css";
import { AgentConversation } from "../agent-conversation.jsx";
import { EngineMark } from "../engine-mark.jsx";
import { WorkingElapsed } from "../working-elapsed.jsx";
import "../working-elapsed.css";
import "./conversation-phone-header.css";
import { usePhone } from "../use-phone.js";
import { PhoneKeyBar, nextModifier } from "../terminal/phone-keys.jsx";
import "../terminal/phone-keys.css";
import { ContextControl, ContextPanel, contextLeft } from "./terminal/context-control.jsx";
import { createTerminalClipboard } from "./terminal/terminal-clipboard.js";
import { TerminalKeyRow, buildPhoneKeyActions } from "./terminal/terminal-key-row.jsx";
import { TerminalSnapshotModal, extractLinks } from "./terminal/terminal-snapshot-modal.jsx";
import { TodoTagPicker } from "./terminal/todo-tag-picker.jsx";
import { useTerminalSocket } from "./terminal/use-terminal-socket.js";
import { useTerminalViewport } from "./terminal/use-terminal-viewport.js";

const GitPanel = React.lazy(() => import("../git-panel.jsx").then((module) => ({ default: module.GitPanel })));
const SplitNotesView = React.lazy(() => import("../notes.jsx").then((module) => ({ default: module.NotesView })));
const SplitTodosView = React.lazy(() => import("./todos-view.jsx").then((module) => ({ default: module.TodosView })));

const OFFLINE_BANNER_DELAY_MS = 2_500;
const CHANGES_POLL_MS = 45_000;
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const MAX_OUTBOX_ITEMS = 5_000;
const SNAPSHOT_MAX_ROWS = 600;

export function LoadedTerminalView({ session, sessions, projects = [], onOpenMap, onSwitchAgent, onBack, onKilled, onMigrated, onRefresh, onEdit, quotas, assistants, voice, onVoice, onInteract, draftStore }) {
  const [forking, setForking] = useState(false);
  const [conversationMode, setConversationMode] = useState(session.assistant !== "shell");
  const [connected, setConnected] = useState(false);
  const [offline, setOffline] = useState(false);
  const [queued, setQueued] = useState(0);
  const [scrollAway, setScrollAway] = useState(false);
  const [held, setHeld] = useState(0);
  const [terminalLink, setTerminalLink] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [clearingConversation, setClearingConversation] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [todoPicker, setTodoPicker] = useState(false);
  const [projectFilesOpen, setProjectFilesOpen] = useState(false);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState(() => (Array.isArray(session.pinnedMessages) ? session.pinnedMessages : []));
  useEffect(() => {
    setPinnedMessages(Array.isArray(session.pinnedMessages) ? session.pinnedMessages : []);
    setPinsOpen(false);
  }, [session.id]);
  useEffect(() => {
    const onPins = (event) => {
      if (event?.detail?.sessionId === session.id && Array.isArray(event.detail.pinnedMessages)) {
        setPinnedMessages(event.detail.pinnedMessages);
      }
    };
    window.addEventListener("noyau:pins-changed", onPins);
    return () => window.removeEventListener("noyau:pins-changed", onPins);
  }, [session.id]);
  const [splitPane, setSplitPaneState] = useState(null);
  const autoFoldedSidebarRef = useRef(false);
  const setSplitPane = useCallback((next) => {
    setSplitPaneState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      if (value && !prev && window.innerWidth < 1480) {
        autoFoldedSidebarRef.current = true;
        window.dispatchEvent(new CustomEvent("noyau:sidebar-fold", { detail: true }));
      } else if (!value && prev && autoFoldedSidebarRef.current) {
        autoFoldedSidebarRef.current = false;
        window.dispatchEvent(new CustomEvent("noyau:sidebar-fold", { detail: false }));
      }
      return value;
    });
  }, []);
  useEffect(() => () => {
    if (autoFoldedSidebarRef.current) {
      autoFoldedSidebarRef.current = false;
      window.dispatchEvent(new CustomEvent("noyau:sidebar-fold", { detail: false }));
    }
  }, []);
  const [changesOpen, setChangesOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [changeCount, setChangeCount] = useState(0);
  const [isRepo, setIsRepo] = useState(false);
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
  const showAgentSwitcher = agentsInSameProject(session, sessions).length > 1;
  const attachedProject = projects.find((project) => project.id === session.projectId);
  const phoneActions = Boolean(menuAnchor);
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
    if (connected) { setOffline(false); return undefined; }
    const timer = setTimeout(() => setOffline(true), OFFLINE_BANNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [connected, session.id]);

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
        .then((value) => { if (alive) { setIsRepo(Boolean(value.repo)); setChangeCount(value.repo ? value.files : 0); } })
        .catch(() => { if (alive) { setIsRepo(false); setChangeCount(0); } });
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

  async function toggleDictation() {
    const enabled = voice?.dictation !== session.id;
    if (enabled) onInteract?.();
    try {
      if (!enabled) { voiceCapture.stop(); onVoice?.(await api("/api/voice/stop", { method: "POST" })); return; }
      let micError = null;
      if (!voiceCapture.active) await voiceCapture.start().catch((error) => { micError = error; });
      const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: session.id, enabled, language: currentLanguage() }) });
      onVoice?.(state);
      if (!state.listening) noyauAlert(state.error || micError?.message || tr("common.microphoneUnavailable"));
      else if (micError) noyauAlert(tr("terminal.browsersMicrophoneWasDeniedNoyau", micError.message));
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

  function pressSpecial(key) { sendSpecial(key); focusKeyboard(); }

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
  const inboxProjectId = attachedProject?.id || session.projectId || null;
  const inboxItems = useProjectInbox(api, inboxProjectId, session.id);
  const memoryState = useMemoryUsage(session, api, memoryOpen);

  const engineValue = session.assistant === "claude" && engineClaudeAccounts.length > 1 ? `claude:${currentClaudeOption}` : session.assistant;
  const claudeAccountQuotaDetail = (account) => {
    const windows = claudeAccountView(account).windows;
    return windows.length ? tr("terminal.quotaLeft", Math.min(...windows.map((w) => w.remainingPercent))) : "";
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

  const threadMenuGroups = [
    { id: "quick", label: tr("common.shortcuts"), tiles: true, items: [
      sessions.length > 1 && { id: "switch", icon: "swap", label: tr("terminal.switchAgent"), phoneOnly: true, onSelect: () => window.dispatchEvent(new Event("noyau:choose-agent")) },
      notShell && { id: "view", icon: conversationMode ? "terminal" : "chat", label: conversationMode ? tr("common.terminal") : tr("common.conversation"), ariaLabel: conversationMode ? tr("terminal.showTerminal") : tr("terminal.showConversation"), phoneOnly: isRepo || !conversationMode, onSelect: () => (conversationMode ? showTerminal() : setConversationMode(true)) },
      attachedProject && { id: "files", icon: "folder", label: tr("common.files"), ariaLabel: tr("common.projectFiles"), phoneOnly: true, onSelect: () => setProjectFilesOpen(true) },
      notShell && isRepo && { id: "changes", icon: "code", label: tr("common.changes"), ariaLabel: tr("terminal.agentChanges"), badge: changeCount || null, badgeTone: "accent", phoneOnly: true, onSelect: () => setChangesOpen({ tab: "changes" }) },
      inboxProjectId && { id: "inbox", icon: "inbox", label: tr("common.handle"), badge: inboxItems.length || null, badgeTone: inboxItems.some((item) => item.kind !== "reply") ? "warning" : "", panel: "inbox", phoneOnly: true },
      notShell && { id: "find", icon: "search", label: tr("common.search"), ariaLabel: tr("common.searchConversation"), phoneOnly: true, onSelect: () => { setConversationMode(true); requestAnimationFrame(() => window.dispatchEvent(new Event("noyau:open-find"))); } },
    ] },
    { id: "agent", label: tr("common.agent"), items: [
      hasEngine && { id: "engine", icon: "robot", label: tr("common.engine"), detail: migrating ? tr("common.switching") : [engineCurrent?.label, engineCurrent?.detail].filter(Boolean).join(" · "), title: tr("terminal.switchProviderWhileKeepingContext"), choice: { label: tr("common.engine"), ariaLabel: tr("common.provider"), value: engineValue, options: engineOptions, onChange: migrate } },
      notShell && { id: "context", icon: "gauge", label: tr("common.context"), detail: contextPercent == null ? tr("common.unknown") : tr("terminal.free", contextPercent), badge: contextLevel === "ok" ? null : tr("terminal.needsTrimming"), badgeTone: "warning", panel: "context", phoneOnly: true },
      notShell && { id: "memory", icon: "memory", label: tr("terminal.agentMemory"), title: tr("terminal.agentsSharedMemoryAcrossEngines"), badge: memoryState === "full" ? tr("terminal.full") : memoryState === "near" ? tr("terminal.almostFull") : null, badgeTone: "warning", onSelect: () => setMemoryOpen(true) },
      notShell && { id: "skills", icon: "sliders", label: tr("common.manageSkills"), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: `agent:${session.agentId || session.id}` } })) },
      session.managed && session.canEdit !== false && onEdit && { id: "settings", icon: "settings", label: tr("terminal.agentSettings"), onSelect: onEdit },
      session.managed && session.canEdit !== false && { id: "share", icon: "share", label: tr("terminal.shareAgentStraightApostrophe"), detail: attachedProject ? tr("common.project3", attachedProject.name) : session.shared ? tr("common.shared3") : null, disabled: Boolean(attachedProject && attachedProject.canEdit === false), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:share-agent", { detail: { session } })) },
      !phone && { id: "desc", icon: "info", label: tr("common.agentDescription"), onSelect: () => setDescOpen(true) },
    ] },
    { id: "thread", label: tr("terminal.thread"), items: [
      notShell && { id: "timeline", icon: "task", label: tr("common.requestSummary"), phoneOnly: true, onSelect: () => { setConversationMode(true); window.dispatchEvent(new Event("noyau:open-timeline")); } },
      notShell && { id: "browser", icon: "globe", label: tr("common.builtBrowser"), title: tr("terminal.multiViewportBrowserPreviewElement"), onSelect: () => setBrowserOpen(true) },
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
    inbox: { title: tr("common.handle"), render: ({ close }) => <div className="ny-tmenu-inbox"><ProjectInboxList items={inboxItems} projectName={attachedProject?.name} projectLogoUrl={attachedProject?.logoUrl || null} onOpenAgent={onSwitchAgent} onDone={close} role="list" /></div> },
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

  return (
    <div className={`terminal-page ${showAgentSwitcher ? "has-agent-switcher" : ""} ${conversationMode ? "conversation-mode" : ""}`}>
      <div className="terminal-toolbar">
        {/* Desktop keeps the sidebar to move around: the back arrow only led home. */}
        {phone && <button className="icon-button terminal-back" onClick={onBack} aria-label={tr("common.back")}><span className="ny-m-desk-glyph" aria-hidden="true">‹</span><span className="ny-m-phone-glyph" aria-hidden="true"><AppIcon name="chevron-left" size={22} /></span></button>}
        <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />
        <div className="terminal-identity">
          <strong>
            <i className={`agent-state-dot ${session.agentStatus?.state || "available"}`} />
            {phone
              ? <span role="button" tabIndex={0} aria-haspopup="dialog" title={tr("common.agentDescription")} onClick={() => setDescOpen(true)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setDescOpen(true); } }}>{session.name}</span>
              : <span>{session.name}</span>}
            {phoneLogo ? <span className="ny-m-thead-logo"><AgentIcon assistant={session.assistant} logoUrl={phoneLogo} small />{hasEngine && <EngineMark id={session.assistant} size={12} className="ny-m-thead-engine-badge" />}</span>
              : hasEngine && <EngineMark id={session.assistant} className="small ny-m-thead-engine" />}
            <AutonomousBadge autonomous={session.autonomous} withLabel />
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
          <small>{tr(session.agentStatus?.label || "Available")}<span className={offline ? "ny-sub-connection offline" : "ny-sub-connection"}> · {offline ? tr("terminal.reconnecting") : connected ? tr("common.connected") : tr("common.signing2")}</span><span className="ny-sub-cwd"> · {session.cwd}</span><span className="ny-sub-project"> · {attachedProject?.name || tr("common.noProject")}</span></small>
          <span className="ny-m-thead-meta">
            {attachedProject?.name && <span className="ny-m-thead-project">{attachedProject.name}</span>}
            <span className={`ny-m-thead-state ${session.agentStatus?.state || "available"}`}><i aria-hidden="true" />{tr(session.agentStatus?.label || "Available")}</span>
            {offline && <span className="ny-m-thead-offline">{tr("terminal.reconnecting")}</span>}
            <WorkingElapsed working={session.agentStatus?.state === "working"} lastPromptAt={session.agentStatus?.since} />
          </span>
          {notShell && isRepo && <PrChips api={api} sessionId={session.id} />}
        </div>
        {sessions.length > 1 && <button type="button" className="ny-thread-files ny-thread-switch" aria-label={tr("terminal.switchAgent")} title={tr("terminal.switchAgent")} onClick={() => window.dispatchEvent(new Event("noyau:choose-agent"))}><AppIcon name="search" size={20} /></button>}
        {attachedProject && <button type="button" className="ny-thread-files" data-tour="files" aria-label={tr("common.projectFiles")} title={tr("common.projectFiles")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={20} /></button>}
        {notShell && <button type="button" className="ny-thread-files ny-thread-chat" aria-label={conversationMode ? tr("terminal.showTerminal") : tr("terminal.backConversation")} title={conversationMode ? tr("terminal.showTerminal") : tr("terminal.backConversation")} onClick={() => (conversationMode ? showTerminal() : setConversationMode(true))}><AppIcon name={conversationMode ? "terminal" : "chat"} size={19} /></button>}
        <button type="button" className="ny-thread-more" data-tour="thread-more" aria-label={tr("terminal.threadActions")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => setMenuAnchor(event.currentTarget)}><AppIcon name="more" size={20} /></button>
        <div className="terminal-actions">
          {notShell && conversationMode && <button type="button" className="ny-thead-btn" aria-label={tr("common.searchConversation")} title={tr("agent.searchConversationCtrlF")} onClick={() => window.dispatchEvent(new Event("noyau:open-find"))}><AppIcon name="search" size={18} /></button>}
          {notShell && conversationMode && !phone && <button type="button" className={`ny-thead-btn ny-split-toggle${splitPane ? " active" : ""}`} aria-pressed={Boolean(splitPane)} aria-label={`${tr("common.files")} · ${tr("common.notes")} · ${tr("common.tasks")}`} title={`${tr("common.files")} · ${tr("common.notes")} · ${tr("common.tasks")}`} onClick={() => setSplitPane((prev) => (prev ? null : (attachedProject ? "files" : "notes")))}><AppIcon name="sidebar" size={18} /></button>}
          {notShell && isRepo && <button type="button" className="ny-thead-btn agent-project-files-button" aria-label={changeCount > 0 ? `${changeCount} · ${tr("terminal.agentChanges")}` : tr("terminal.agentChanges")} title={tr("terminal.reviewAgentsDiffCommentMerge")} onClick={() => setChangesOpen({ tab: "changes" })}><AppIcon name="code" size={18} />{changeCount > 0 && <b className="changes-count">{changeCount}</b>}</button>}
          {attachedProject && <button type="button" className="ny-thead-btn agent-project-files-button" data-tour="files" aria-label={tr("common.projectFiles")} title={tr("common.projectFiles")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={18} /></button>}
          {notShell && (isRepo || !conversationMode) && <button type="button" className="ny-thead-btn agent-chat-toggle" data-tour="view-toggle" aria-label={conversationMode ? tr("terminal.showTerminal") : tr("terminal.showConversation")} title={conversationMode ? tr("terminal.showTerminal") : tr("terminal.showConversation")} onClick={() => (conversationMode ? showTerminal() : setConversationMode(true))}><AppIcon name={conversationMode ? "terminal" : "chat"} size={18} /></button>}
          <ProjectInbox api={api} projectId={inboxProjectId} projectName={attachedProject?.name} projectLogoUrl={attachedProject?.logoUrl || null} currentId={session.id} onOpenAgent={onSwitchAgent} />
          <MemoryWarning session={session} api={api} memoryOpen={memoryOpen} onOpen={() => setMemoryOpen(true)} />
          {held > 0 && <span className="terminal-held-pill" title={tr("terminal.messageAnotherAgentPendingWill")}> {held}</span>}
          {!connected && <span className="terminal-link-pill" title={tr("terminal.connectionLostInputKeptWill")}>{queued ? tr("common.pending2", queued) : "⟳"}</span>}
          <ContextControl session={session} onRefresh={onRefresh} />
          <button type="button" className="ny-thead-btn ny-tmenu-trigger" data-tour="thread-more" aria-label={tr("terminal.agentActions")} title={tr("terminal.moreActionsCurlyApostrophe")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => (phoneActions ? setPhoneActions(false) : setMenuAnchor(event.currentTarget))}><AppIcon name="more" size={18} /></button>
        </div>
        <ThreadMenu open={phoneActions} anchor={menuAnchor} onClose={() => setPhoneActions(false)} label={tr("terminal.threadActions")} title={session.name} subtitle={[tr(session.agentStatus?.label || "Available"), assistantMeta[session.assistant]?.label, attachedProject?.name].filter(Boolean).join(" · ")} groups={threadMenuGroups} panels={threadMenuPanels} />
      </div>

      {(showAgentSwitcher || notShell) && (
        <TerminalAgentSwitcher
          session={session}
          sessions={sessions}
          onOpen={onSwitchAgent}
          rightSlot={notShell ? (
            <div className="terminal-pins-wrap">
              {pinnedMessages.length > 0 && (
                <div className="terminal-pins-inline" aria-label={tr("conversation.pinnedMessagesCount", pinnedMessages.length)}>
                  {pinnedMessages.slice(0, 3).map((pin) => (
                    <span key={pin.id} className="terminal-pin-chip">
                      <button
                        type="button"
                        className="terminal-pin-chip-jump"
                        title={pin.preview || tr("conversation.pinnedMessage")}
                        onClick={() => {
                          if (!conversationMode) setConversationMode(true);
                          window.dispatchEvent(new CustomEvent("noyau:jump-pin", { detail: { sessionId: session.id, pinId: pin.id } }));
                        }}
                      >
                        <AppIcon name="pin" size={11} />
                        <span>{pin.preview || tr("conversation.pinnedMessage")}</span>
                      </button>
                      {session.canEdit !== false && (
                        <button
                          type="button"
                          className="terminal-pin-chip-rm"
                          aria-label={tr("conversation.unpinMessage")}
                          onClick={() => window.dispatchEvent(new CustomEvent("noyau:remove-pin", { detail: { sessionId: session.id, pinId: pin.id } }))}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
              <button
                type="button"
                className={`terminal-pins-btn${pinnedMessages.length > 0 ? " has-pins" : ""}${pinsOpen ? " is-open" : ""}`}
                aria-expanded={pinsOpen}
                aria-label={tr("conversation.pinnedMessagesCount", pinnedMessages.length)}
                title={tr("conversation.pinnedMessagesCount", pinnedMessages.length)}
                onClick={() => setPinsOpen((prev) => !prev)}
              >
                <AppIcon name="pin" size={14} />
                {pinnedMessages.length > 0 && <span>{pinnedMessages.length}</span>}
              </button>
              {pinsOpen && (
                <>
                  <div className="terminal-pins-backdrop" onClick={() => setPinsOpen(false)} />
                  <div className="terminal-pins-popover" role="dialog" aria-label={tr("conversation.pinnedMessagesCount", pinnedMessages.length)}>
                    <div className="terminal-pins-popover-head">
                      <strong><AppIcon name="pin" size={14} />{tr("conversation.pinnedMessagesCount", pinnedMessages.length)}</strong>
                      <button type="button" onClick={() => setPinsOpen(false)} aria-label={tr("common.close")}><AppIcon name="close" size={14} /></button>
                    </div>
                    {pinnedMessages.length === 0 ? (
                      <p className="terminal-pins-empty">{tr("conversation.noPinnedMessagesYet")}</p>
                    ) : (
                      <ul className="terminal-pins-list">
                        {pinnedMessages.map((pin) => (
                          <li key={pin.id}>
                            <button
                              type="button"
                              className="terminal-pin-jump"
                              onClick={() => {
                                setPinsOpen(false);
                                if (!conversationMode) setConversationMode(true);
                                window.dispatchEvent(new CustomEvent("noyau:jump-pin", { detail: { sessionId: session.id, pinId: pin.id } }));
                              }}
                            >
                              <span className="terminal-pin-who">{pin.direction === "in" ? tr("common.you") : session.name}</span>
                              <span className="terminal-pin-text">{pin.preview || tr("conversation.pinnedMessage")}</span>
                            </button>
                            {session.canEdit !== false && (
                              <button
                                type="button"
                                className="terminal-pin-remove"
                                aria-label={tr("conversation.unpinMessage")}
                                title={tr("conversation.unpinMessage")}
                                onClick={() => window.dispatchEvent(new CustomEvent("noyau:remove-pin", { detail: { sessionId: session.id, pinId: pin.id } }))}
                              >
                                <AppIcon name="close" size={13} />
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : null}
        />
      )}

      <div className={`agent-workspace${!phone && conversationMode && splitPane ? " has-split-pane" : ""}`}>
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
              api={api}
              onOpenTodoRef={openTodoByRef}
              onOpenChanges={() => setChangesOpen({ tab: "changes" })}
              quotaAlternatives={quotaAlternatives}
              onQuotaMigrate={migrate}
              engineCards={session.managed && session.canEdit !== false && !migrating ? engineCards : []}
              gitRepo={notShell && isRepo}
              onSubmit={(text, submitId) => { onInteract?.(); transmit({ type: "submit", data: text, submitId }); }}
              onForceSubmit={(text) => { onInteract?.(); transmit({ type: "force-submit", data: typeof text === "string" ? text : "" }); }}
              onAutoUnstick={(text, submitId) => { transmit({ type: "unstick-auto", data: typeof text === "string" ? text : "", submitId }); }}
              onStop={() => sendSpecial("Escape")}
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
              dictating={Boolean(voice?.listening && voice?.dictation === session.id)}
              onDictation={async () => {
                const enabled = !(voice?.listening && voice?.dictation === session.id);
                try {
                  if (!enabled) { voiceCapture.stop(); onVoice?.(await api("/api/voice/stop", { method: "POST" })); return; }
                  if (!voiceCapture.active) await voiceCapture.start();
                  const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: session.id, enabled, language: currentLanguage() }) });
                  onVoice?.(state);
                  if (enabled && !state.listening) noyauAlert(state.error || tr("common.microphoneUnavailable"));
                } catch (error) { noyauAlert(error.message); }
              }}
            />
          </ViewBoundary>
        )}
        {!phone && conversationMode && splitPane && (
          <aside className="ny-split-pane" aria-label={`${tr("common.files")} · ${tr("common.notes")} · ${tr("common.tasks")}`}>
            <div className="ny-split-head">
              <div className="ny-split-tabs" role="tablist">
                {attachedProject && (
                  <button type="button" role="tab" aria-selected={splitPane === "files"} onClick={() => setSplitPane("files")}>
                    <AppIcon name="folder" size={14} /><span>{tr("common.files")}</span>
                  </button>
                )}
                <button type="button" role="tab" aria-selected={splitPane === "notes"} onClick={() => setSplitPane("notes")}>
                  <AppIcon name="note" size={14} /><span>{tr("common.notes")}</span>
                </button>
                <button type="button" role="tab" aria-selected={splitPane === "todos"} onClick={() => setSplitPane("todos")}>
                  <AppIcon name="task" size={14} /><span>{tr("common.tasks")}</span>
                </button>
              </div>
              <button type="button" className="ny-split-close" aria-label={tr("common.close")} onClick={() => setSplitPane(null)}>×</button>
            </div>
            <div className={`ny-split-body ny-split-${splitPane}`}>
              {splitPane === "files" && attachedProject && (
                <ProjectFilesSection project={attachedProject} agents={sessions.filter((agent) => agent.projectId === attachedProject.id)} onOpenAgent={onSwitchAgent} startOpen />
              )}
              {splitPane === "notes" && (
                <React.Suspense fallback={null}><SplitNotesView api={api} sessions={sessions} projects={projects} onOpenSession={onSwitchAgent} /></React.Suspense>
              )}
              {splitPane === "todos" && (
                <React.Suspense fallback={null}><SplitTodosView projects={projects} onOpenAgent={onSwitchAgent} /></React.Suspense>
              )}
            </div>
          </aside>
        )}
      </div>

      {changesOpen && <React.Suspense fallback={null}><GitPanel session={session} api={api} initialPath={changesOpen.path} initialTab={changesOpen.tab} initialPr={changesOpen.pr} initialShip={Boolean(changesOpen.ship)} request={changesOpen.request} onClose={() => setChangesOpen(false)} onInsert={insertConversation} onSend={(text) => { onInteract?.(); transmit({ type: "submit", data: text }); }} /></React.Suspense>}
      {browserOpen && <BrowserPreviewPanel session={session} api={api} onClose={() => setBrowserOpen(false)} onInsert={(text) => { insertConversation(text); }} />}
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
