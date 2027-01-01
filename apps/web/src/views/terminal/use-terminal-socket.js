// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { tr } from "../../i18n.js";
import { nativeSocketUrl, openTerminalSocket } from "../../native-mobile.js";
import { reconnectDelay } from "../../reconnect-backoff.js";
import { RECONNECT_NOW_EVENT } from "../../server-link.js";
import { closedBySignOut } from "../../signed-out.js";
import { createSocketCut } from "../../socket-cut.js";
import { startSocketHeartbeat } from "../../socket-heartbeat.js";
import { stripTerminalReplies } from "../../terminal-replies.js";
import { shouldCopyTerminal } from "../../terminal-shortcuts.js";
import { TOUCH_MODE } from "../../app/preferences.js";
import { THEMES } from "../../app/theme.js";
import { attachTerminalTouchScroll } from "./terminal-touch-scroll.js";
import { findTerminalUrls } from "./terminal-links.js";

const RESIZE_DEBOUNCE_MS = 100;
const WATCHDOG_INTERVAL_MS = 2_000;
const WATCHDOG_STALE_MS = 6_000;
// A handshake lost on a flaky phone link can stay "connecting" for minutes: give up and retry.
const CONNECT_TIMEOUT_MS = 5_000;
const SPECIAL_KEYS = {
  Enter: "Enter", Backspace: "Backspace", Tab: "Tab", Escape: "Escape",
  ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight",
  PageUp: "PageUp", PageDown: "PageDown",
};
// Agents request mouse tracking, which hijacks text selection. Strip those escape sequences.
const MOUSE_TRACKING = /\u001b\[\?(?:1000|1001|1002|1003|1005|1006|1015|1016)[hl]/g;

function terminalTheme() {
  return (THEMES[document.documentElement.dataset.theme] || THEMES.noyau).terminal;
}

const isEditableTarget = (node) => node instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(node.tagName) || node.isContentEditable);
const isInTerminal = (node) => node instanceof HTMLElement && (node.closest(".terminal-frame, .terminal-controls, .terminal-page") || !node.closest(".ny-modal-layer, .palette-backdrop"));

// Mounts xterm, wires WebSocket I/O with reconnect + outbox acks, touch scroll, copy/paste and file drops.
export function useTerminalSocket({
  session,
  terminalNode,
  terminalRef,
  socketRef,
  keyboardRef,
  touchRef,
  momentumRafRef,
  cancelScrollRef,
  snapBottomRef,
  ctrlRef,
  altRef,
  oskEnabled,
  oskEnabledRef,
  setOskEnabled,
  outboxRef,
  sendQueuedRef,
  fieldSentRef,
  todoLinkRef,
  setTerminalLink = () => {},
  setConnected,
  setQueued,
  setScrollAway,
  setHeld,
  handlersRef,
  hidden = false,
}) {
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  useEffect(() => {
    const node = terminalNode.current;
    if (!node) return undefined;
    const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
    const isTouchDevice = TOUCH_MODE || coarsePointer;
    const touchTerminal = isTouchDevice && oskEnabled;
    const captureMode = isTouchDevice && !oskEnabled;

    const terminal = new Terminal({
      cursorBlink: true,
      disableStdin: touchTerminal || captureMode,
      fontSize: 13,
      fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
      scrollback: isTouchDevice ? 0 : 5000,
      macOptionClickForcesSelection: true,
      rightClickSelectsWord: true,
      altClickMovesCursor: false,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(node);
    fit.fit();
    terminalRef.current = terminal;

    let wheelDelta = 0;
    terminal.attachCustomWheelEventHandler?.((event) => {
      if (terminal.buffer.active.type !== "alternate") return true;
      event.preventDefault?.();
      wheelDelta += event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
      if (Math.abs(wheelDelta) >= 160) {
        handlersRef.current.transmit({ type: "key", key: wheelDelta < 0 ? "PageUp" : "PageDown" });
        wheelDelta = 0;
      }
      return false;
    });

    terminal.attachCustomKeyEventHandler?.((event) => {
      const isCopyKey = String(event?.key || "").toLowerCase() === "c";
      const hasModifier = Boolean(event?.metaKey || event?.ctrlKey);
      if (isCopyKey && hasModifier && !event?.altKey && session.assistant !== "shell") {
        if (event.type === "keydown" && terminal.getSelection()) void handlersRef.current.copyTerminal();
        return false;
      }
      return true;
    });

    // Clickable *XXXX task references in terminal output open the task detail overlay.
    terminal.registerLinkProvider({
      provideLinks(lineNumber, callback) {
        const line = terminal.buffer.active.getLine(lineNumber - 1)?.translateToString(true) || "";
        const links = [];
        for (const match of line.matchAll(/\*[0-9A-Fa-f]{4}\b/g)) {
          const start = match.index + 1;
          links.push({
            range: { start: { x: start, y: lineNumber }, end: { x: start + match[0].length - 1, y: lineNumber } },
            text: match[0],
            activate: () => todoLinkRef.current?.(match[0].toUpperCase()),
          });
        }
        callback(links.length ? links : undefined);
      },
    });

    const rowText = (y) => terminal.buffer.active.getLine(y)?.translateToString(true) || "";
    const urlsAround = (y) => {
      const from = Math.max(0, y - 12);
      const rows = Array.from({ length: 25 }, (_, index) => rowText(from + index));
      return findTerminalUrls(rows, terminal.cols).map((link) => ({ ...link, start: { x: link.start.x, y: link.start.y + from }, end: { x: link.end.x, y: link.end.y + from } }));
    };
    const openUrl = (url) => { if (/^https?:\/\//.test(url)) window.open(url, "_blank", "noopener,noreferrer"); };
    // Long URLs (engine sign-in) are wrapped over several rows: the whole URL opens, not its first row.
    terminal.registerLinkProvider({
      provideLinks(lineNumber, callback) {
        const y = lineNumber - 1;
        const links = urlsAround(y)
          .filter((link) => link.start.y <= y && link.end.y >= y)
          .map((link) => ({
            range: { start: { x: link.start.x + 1, y: link.start.y + 1 }, end: { x: link.end.x + 1, y: link.end.y + 1 } },
            text: link.url,
            activate: () => openUrl(link.url),
          }));
        callback(links.length ? links : undefined);
      },
    });
    // A tap on the terminal opens the keyboard, never a link: the last URL on screen is offered as a button.
    let linkScanTimer = null;
    let shownLink = "";
    const scanLinks = () => {
      linkScanTimer = null;
      const buffer = terminal.buffer.active;
      const rows = Array.from({ length: terminal.rows }, (_, index) => rowText(buffer.viewportY + index));
      const url = findTerminalUrls(rows, terminal.cols).at(-1)?.url || "";
      if (url !== shownLink) { shownLink = url; setTerminalLink(url); }
    };
    const renderDisposable = terminal.onRender(() => { if (!linkScanTimer) linkScanTimer = setTimeout(scanLinks, 400); });

    if (touchTerminal || captureMode) {
      const helper = node.querySelector(".xterm-helper-textarea");
      if (helper) { helper.readOnly = true; helper.inputMode = "none"; helper.tabIndex = -1; }
    }

    if (outboxRef.current?.session !== session.id) {
      outboxRef.current = {
        session: session.id,
        client: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        seq: 0,
        items: [],
      };
      setQueued(0);
      fieldSentRef.current = "";
      if (keyboardRef.current) keyboardRef.current.value = "";
    }
    const outbox = outboxRef.current;
    setScrollAway(false);

    let socket = null;
    let reconnectTimer = null;
    let resizeTimer = null;
    let isDisposed = false;

    const resize = () => {
      try {
        const buffer = terminal.buffer.active;
        const wasAtBottom = buffer.viewportY >= buffer.baseY;
        const viewportLine = buffer.viewportY;
        const previousCols = terminal.cols;
        const previousRows = terminal.rows;
        fit.fit();
        if (wasAtBottom) terminal.scrollToBottom();
        else terminal.scrollToLine(Math.min(viewportLine, terminal.buffer.active.baseY));
        if ((terminal.cols !== previousCols || terminal.rows !== previousRows) && socketRef.current?.readyState === WebSocket.OPEN) {
          socketRef.current.send(JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
        }
      } catch { /* terminal disposed */ }
    };
    const scheduleResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, RESIZE_DEBOUNCE_MS); };
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(node);

    const keyDisposable = terminal.onKey(({ domEvent }) => {
      if (domEvent && ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(domEvent.key)) return;
      handlersRef.current.onInteract?.();
    });

    const inputDisposable = terminal.onData((raw) => {
      const data = stripTerminalReplies(raw);
      if (!data) return;
      if (data === "\r") { handlersRef.current.transmit({ type: "key", key: "Enter" }); return; }
      if (data === "\x7f") { handlersRef.current.transmit({ type: "key", key: "Backspace" }); return; }
      let output = data;
      if (ctrlRef.current && data.length === 1) output = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
      if (altRef.current) output = `\x1b${output}`;
      handlersRef.current.releaseModifiers();
      handlersRef.current.transmit({ type: "input", data: output });
    });

    const cleanupTouch = attachTerminalTouchScroll({
      node, terminal, socketRef, touchRef, momentumRafRef, cancelScrollRef, oskEnabledRef,
      isTouchDevice, captureMode, setOskEnabled,
      focusKeyboard: (force) => handlersRef.current.focusKeyboard(force),
    });

    const captureKey = (event) => {
      if (!captureMode || event.metaKey || event.defaultPrevented || isEditableTarget(event.target)) return;
      if (document.querySelector(".agent-conversation") || !window.getSelection()?.isCollapsed) return;
      if (SPECIAL_KEYS[event.key]) { event.preventDefault(); handlersRef.current.sendSpecial(SPECIAL_KEYS[event.key]); return; }
      if (event.ctrlKey && /^[a-zA-Z]$/.test(event.key)) { event.preventDefault(); handlersRef.current.send(String.fromCharCode(event.key.toLowerCase().charCodeAt(0) - 96)); return; }
      if (event.ctrlKey || event.altKey || event.key.length !== 1) return;
      event.preventDefault();
      handlersRef.current.send(event.key);
    };

    const copyShortcut = (event) => {
      const selection = terminalRef.current?.getSelection?.() || "";
      if (!shouldCopyTerminal({ event, targetInField: isEditableTarget(event.target), browserSelectionCollapsed: window.getSelection()?.isCollapsed !== false, terminalSelection: selection, assistant: session.assistant })) return;
      event.preventDefault();
      event.stopPropagation();
      if (selection) void handlersRef.current.copyTerminal();
    };

    const nativeCopy = (event) => {
      if (isEditableTarget(event.target) || !window.getSelection()?.isCollapsed) return;
      const selection = terminalRef.current?.getSelection?.();
      if (!selection || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", selection);
      event.preventDefault();
    };

    const pasteFile = (event) => {
      if (event.target instanceof HTMLElement && event.target.closest(".agent-conversation")) return false;
      if (isEditableTarget(event.target) && !isInTerminal(event.target)) return false;
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find((item) => item.type && item.type.startsWith("image/"));
      const file = (imageItem ? imageItem.getAsFile() : null)
        || Array.from(event.clipboardData?.files || []).find((item) => item.type && item.type.startsWith("image/"))
        || Array.from(event.clipboardData?.files || [])[0]
        || items.filter((item) => item.kind === "file").map((item) => item.getAsFile()).find(Boolean);
      if (!file) return false;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      handlersRef.current.sendFile(file, { submit: false });
      return true;
    };

    const dropFile = (event) => {
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      event.preventDefault();
      handlersRef.current.sendFile(file, { submit: false });
    };
    const allowDrop = (event) => event.preventDefault();
    const capturePaste = (event) => {
      if (pasteFile(event)) return;
      if (!captureMode || isEditableTarget(event.target)) return;
      const text = event.clipboardData?.getData("text");
      if (!text) return;
      event.preventDefault();
      handlersRef.current.send(text);
    };

    window.addEventListener("keydown", copyShortcut, true);
    window.addEventListener("copy", nativeCopy);
    window.addEventListener("keydown", captureKey);
    window.addEventListener("paste", capturePaste, true);
    node.addEventListener("dragover", allowDrop);
    node.addEventListener("drop", dropFile);

    let pendingEscape = "";
    const withoutMouseTracking = (chunk) => {
      const data = pendingEscape + chunk;
      pendingEscape = "";
      const start = data.lastIndexOf("\u001b[?");
      if (start >= 0 && data.length - start < 10 && !/[hl]/.test(data.slice(start + 3))) {
        pendingEscape = data.slice(start);
        return data.slice(0, start).replace(MOUSE_TRACKING, "");
      }
      return data.replace(MOUSE_TRACKING, "");
    };

    let heartbeat = null;
    const handleMessage = (event) => {
      const message = JSON.parse(event.data);
      if (heartbeat?.heard(message.type)) return;
      if (message.type === "input-error") { window.dispatchEvent(new CustomEvent("noyau:submit-failed", { detail: { sessionId: session.id, text: message.text || "", message: message.message || "" } })); return; }
      if (message.type === "scroll-state") { setScrollAway(Boolean(message.away)); return; }
      if (message.type === "unstick-result") { window.dispatchEvent(new CustomEvent("noyau:unstick-result", { detail: { sessionId: session.id, submitId: message.submitId || "", outcome: message.outcome || "busy" } })); return; }
      if (message.type === "submit-unconfirmed") { window.dispatchEvent(new CustomEvent("noyau:submit-unconfirmed", { detail: { sessionId: session.id, text: message.text || "", waiting: Boolean(message.waiting), draft: Boolean(message.draft) } })); return; }
      if (message.type === "skill-added" && message.skill) { window.dispatchEvent(new CustomEvent("noyau:skill-added", { detail: { sessionId: session.id, skill: message.skill } })); return; }
      if (message.type === "waking") { terminal.write(`\r\n\x1b[2m  ${tr("terminal.wakingAgentUpMessageGoes")}\x1b[0m\r\n`); return; }
      if (message.type === "held") { setHeld(Number(message.pending) || 0); return; }
      if (message.type === "ack" && message.client === outbox.client) {
        for (const item of outbox.items) {
          if (item.seq > message.seq) continue;
          try {
            const sent = JSON.parse(item.raw);
            if (sent.type === "submit" && sent.submitId) window.dispatchEvent(new CustomEvent("noyau:submit-written", { detail: { sessionId: session.id, id: sent.submitId } }));
          } catch { /* ignore invalid queued input */ }
        }
        outbox.items = outbox.items.filter((item) => item.seq > message.seq);
        setQueued((count) => (count ? outbox.items.length : 0));
        return;
      }
      if (message.type === "output") {
        terminal.write(withoutMouseTracking(message.data), () => {
          if (snapBottomRef.current) { terminal.scrollToBottom(); snapBottomRef.current = false; }
        });
      }
    };

    let isNativeConnecting = false;
    let reconnectAttempt = 0;
    const cut = createSocketCut();
    const scheduleReconnect = (baseMs) => {
      if (isDisposed) return;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, reconnectDelay(reconnectAttempt, { baseMs }));
      reconnectAttempt += 1;
    };

    const connect = async () => {
      if (isDisposed || socketRef.current?.readyState === WebSocket.OPEN || socketRef.current?.readyState === WebSocket.CONNECTING || isNativeConnecting) return;
      isNativeConnecting = true;
      clearTimeout(reconnectTimer);
      const terminalSize = new URLSearchParams({ cols: String(terminal.cols), rows: String(terminal.rows), ...(hiddenRef.current ? { hidden: "1" } : {}), ...cut.query() });
      let socketUrl;
      try { socketUrl = await nativeSocketUrl(`/ws/terminal/${session.id}`, String(terminalSize)); }
      catch { isNativeConnecting = false; scheduleReconnect(3000); return; }
      isNativeConnecting = false;
      if (isDisposed) return;
      const ws = openTerminalSocket(socketUrl);
      socket = ws;
      socketRef.current = ws;
      let hasOpened = false;
      // The iOS pinned socket and the relay socket fire no "close" on close(): drop and retry here, not in the close handler.
      const connectTimer = setTimeout(() => {
        if (socketRef.current !== ws || ws.readyState !== WebSocket.CONNECTING) return;
        socketRef.current = null;
        try { ws.close(); } catch {}
        scheduleReconnect(1000);
      }, CONNECT_TIMEOUT_MS);
      ws.addEventListener("open", () => {
        clearTimeout(connectTimer);
        if (socketRef.current !== ws) return;
        reconnectAttempt = 0;
        hasOpened = true;
        cut.end();
        heartbeat?.stop();
        heartbeat = startSocketHeartbeat({ send: (data) => ws.send(data), onDead: () => { if (socketRef.current === ws) reconnectNow("heartbeat"); } });
        snapBottomRef.current = true;
        setConnected(true);
        resize();
        ws.send(JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
        ws.send(JSON.stringify({ type: "view", hidden: hiddenRef.current }));
        const now = Date.now();
        for (const item of outbox.items) { if (item.isHeld) continue; item.sentAt = now; ws.send(item.raw); }
        if (!captureMode && !coarsePointer && document.activeElement !== keyboardRef.current) terminal.focus();
      });
      ws.addEventListener("message", (event) => { if (socketRef.current === ws) handleMessage(event); });
      ws.addEventListener("close", (event) => {
        clearTimeout(connectTimer);
        if (socketRef.current !== ws) return;
        heartbeat?.stop();
        if (hasOpened) cut.begin("network");
        setConnected(false);
        setQueued(outbox.items.length);
        if (closedBySignOut(event)) return;
        scheduleReconnect(outbox.items.length ? 300 : 1000);
      });
      ws.addEventListener("error", () => ws.close());
    };

    const reconnectNow = (cause) => {
      const stale = socketRef.current;
      if (cause && stale?.readyState === WebSocket.OPEN) cut.begin(cause);
      socketRef.current = null;
      heartbeat?.stop();
      setConnected(false);
      setQueued(outbox.items.length);
      try { stale?.close(); } catch {}
      connect();
    };

    const watchdog = setInterval(() => {
      const first = outbox.items[0];
      if (first?.sentAt && socketRef.current?.readyState === WebSocket.OPEN && Date.now() - first.sentAt > WATCHDOG_STALE_MS) reconnectNow("unacked");
    }, WATCHDOG_INTERVAL_MS);

    sendQueuedRef.current = (raw, item) => {
      if (socketRef.current?.readyState !== WebSocket.OPEN) {
        setQueued(outbox.items.length);
        if (!socketRef.current || socketRef.current.readyState === WebSocket.CLOSED) { clearTimeout(reconnectTimer); connect(); }
        return;
      }
      item.sentAt = Date.now();
      socketRef.current.send(raw);
    };

    const resumeConnection = (event) => {
      if (document.visibilityState !== "visible") cut.hidden();
      if (document.visibilityState !== "visible" || isDisposed) return;
      if (socketRef.current?.readyState === WebSocket.OPEN) cut.begin(event.type === "online" ? "network" : "background");
      cut.visible();
      reconnectAttempt = 0;
      clearTimeout(reconnectTimer);
      if ([WebSocket.OPEN, WebSocket.CONNECTING].includes(socketRef.current?.readyState)) reconnectNow();
      else connect();
    };
    // The server answers again: an open socket proves itself, anything else starts over now.
    const onReconnectNow = () => {
      if (socketRef.current?.readyState === WebSocket.OPEN) { heartbeat?.check(); return; }
      reconnectAttempt = 0;
      reconnectNow();
    };
    window.addEventListener(RECONNECT_NOW_EVENT, onReconnectNow);
    // A tab frozen while visible (memory pressure, sleep) resumes without a visibilitychange.
    document.addEventListener("resume", resumeConnection);
    document.addEventListener("visibilitychange", resumeConnection);
    window.addEventListener("online", resumeConnection);
    connect();

    return () => {
      isDisposed = true;
      clearTimeout(reconnectTimer);
      clearInterval(watchdog);
      sendQueuedRef.current = () => {};
      cleanupTouch();
      heartbeat?.stop();
      window.removeEventListener(RECONNECT_NOW_EVENT, onReconnectNow);
      document.removeEventListener("resume", resumeConnection);
      document.removeEventListener("visibilitychange", resumeConnection);
      window.removeEventListener("online", resumeConnection);
      observer.disconnect();
      clearTimeout(resizeTimer);
      window.removeEventListener("keydown", copyShortcut, true);
      window.removeEventListener("copy", nativeCopy);
      window.removeEventListener("keydown", captureKey);
      window.removeEventListener("paste", capturePaste, true);
      node.removeEventListener("dragover", allowDrop);
      node.removeEventListener("drop", dropFile);
      inputDisposable.dispose();
      keyDisposable.dispose();
      renderDisposable.dispose();
      clearTimeout(linkScanTimer);
      setTerminalLink("");
      socket?.close();
      socketRef.current = null;
      terminal.dispose();
      terminalRef.current = null;
    };
  // Activating the software keyboard must not remount xterm: its helper textarea
  // otherwise takes focus back from the mobile input while the user is typing.
  }, [session.id, session.assistant]);

  // Conversation mode covers the terminal: the server keeps its output until it is shown.
  useEffect(() => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "view", hidden }));
  }, [hidden]);
}
