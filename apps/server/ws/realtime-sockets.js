// SPDX-License-Identifier: AGPL-3.0-only
import pty from "node-pty";
import { WebSocketServer } from "ws";
import { agentStatus, paneAgentState } from "../agent-status.js";
import { importChatSkill } from "../chat-skill-import.js";
import { probeSocket } from "../exposure-routes.js";
import { refuseUpgrade } from "../host-guard.js";
import { draftAfterInput } from "../input-gate.js";
import { NATIVE_ORIGINS } from "../native-websocket.js";
import { HOURLY, logEvent, logSwallowed, swallow } from "../observability.js";
import { parsePanePrompt } from "../pane-prompt.js";
import { SessionChangeHub } from "../session-change-hub.js";
import { sendNow } from "../sessions/send-now.js";
import { sameWebSocketOrigin } from "../security.js";
import { stillInInput, unstickPlan } from "../submit-confirm.js";
import { STEER_SETTLE_MS, steerKeys } from "../tmux-commands.js";
import { leftOpensMenu } from "../terminal-overlay.js";
import { TerminalScroller } from "../terminal-scroll.js";
import { batchTmuxCommands, literalKeyCommands, submitTextCommands } from "../tmux.js";
import { answerPings, guardSocket, startHeartbeat } from "../websocket-guards.js";
import { ensurePtyHelper } from "../pty-helper.js";
import { voiceClientId } from "../voice-holder.js";
import { readSocketCut } from "./socket-cut.js";
import { TerminalAttachment } from "./terminal-attachment.js";

// ws defaults to 100 MiB per message: a terminal prompt or an audio frame never comes near these.
const TERMINAL_MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
const VOICE_MAX_PAYLOAD_BYTES = 1024 * 1024;
// Another client of the same person started speaking: this microphone must stop, not reconnect.
const VOICE_MOVED_CLOSE_CODE = 4410;
const SMALL_WS_MAX_PAYLOAD_BYTES = 1024;
const SESSIONS_CACHE_FRESH_MS = 1_500;
const SESSIONS_CACHE_MAX_STALE_MS = 30_000;
const ACCESS_RECHECK_INTERVAL_MS = 2_000;
const SIGNED_OUT_CLOSE_CODE = 4401;
const SIGNED_OUT_GRACE_MS = 1_000;
const INPUT_SEQ_TTL_MS = 6 * 60 * 60 * 1_000;
const INPUT_SEQ_SWEEP_MS = 30 * 60 * 1_000;
const MAX_CLIENT_ID_CHARS = 80;
const MAX_INPUT_CHARS = 16_384;
const PREVIEW_TEXT_CHARS = 300;
const SNAPSHOT_PROMPT_CHARS = 400;
const PASTE_LONG_THRESHOLD_CHARS = 200;
const PASTE_LONG_DELAY_MS = 600;
const PASTE_SHORT_DELAY_MS = 350;
const MIN_COLS = 20;
const MAX_COLS = 300;
const DEFAULT_COLS = 100;
const MIN_ROWS = 5;
const MAX_ROWS = 120;
const DEFAULT_ROWS = 30;
const MAX_SCROLL_COUNT = 80;

const TERMINAL_SPECIAL_KEYS = {
  Enter: "C-m",
  Backspace: "BSpace",
  Escape: "Escape",
  Tab: "Tab",
  ArrowLeft: "Left",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowRight: "Right",
  Transcript: "C-t",
  PageUp: "PageUp",
  PageDown: "PageDown",
};

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

const clamp = (value, min, max, fallback) => {
  const numeric = Math.trunc(Number(value));
  return Math.max(min, Math.min(max, numeric || fallback));
};

// Manages all WebSocket endpoints: terminal PTY attach, session-change stream, voice dictation, and exposure probes.
export function createRealtimeSockets({
  TERMINAL_WRITE_TYPES,
  agentStop,
  app,
  authenticated,
  broadcastVoice,
  buildSessionsResponse,
  clearSkillsCache,
  connectionAllowed,
  heavyReads,
  hostAllowed,
  inputGate,
  instanceId,
  listModules,
  liveConnections,
  nativeWebSocketTickets,
  noteRefusedHost,
  onRemoteScreen = null,
  isProbeAllowed = () => true,
  noyauHome,
  primaryProfileId,
  profileService,
  profileUploadDir,
  projectOrderStore,
  promptTriage,
  promptWatcher,
  recordContextMarker,
  runnerHub,
  scopedProjects,
  messageOutbox,
  sendLedger,
  submitIds,
  onPersonMessage = () => {},
  serverConfig,
  sessionVisible,
  sessionWritable,
  setAgentState,
  signInScreen,
  skillsManager,
  snapshotSessionTurn,
  store,
  terminalClients,
  terminalPtys,
  textOnScreen,
  tmux,
  uploadsDir,
  voiceEvents,
  voiceHolder,
  voiceService,
  workspaceRoot,
}) {
  ensurePtyHelper();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: TERMINAL_MAX_PAYLOAD_BYTES });
  const sessionChangeSockets = new WebSocketServer({ noServer: true, maxPayload: SMALL_WS_MAX_PAYLOAD_BYTES });
  const voiceSockets = new WebSocketServer({ noServer: true, maxPayload: VOICE_MAX_PAYLOAD_BYTES });
  const probeSockets = new WebSocketServer({ noServer: true, maxPayload: SMALL_WS_MAX_PAYLOAD_BYTES });
  // Room for a pasted text of the screen's page.
  const remoteScreenSockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  const sessionChanges = new SessionChangeHub({
    active: (profileId) => profileService.isActive(profileId),
    read: async (profileId) => ({
      sessions: await heavyReads.get(
        `sessions|${profileId}`,
        () => buildSessionsResponse(profileId),
        { fresh: SESSIONS_CACHE_FRESH_MS, maxStale: SESSIONS_CACHE_MAX_STALE_MS },
      ),
      projects: scopedProjects(profileId),
      projectOrder: projectOrderStore.get(profileId),
      modules: await listModules(profileId),
    }),
    onError: (error) => logSwallowed("sessions.changeStream", error),
  });

  // A device signed out loses its open sockets at once. One that ignores the close frame is cut.
  function trackSocket(websocket, request) {
    websocket.once("close", liveConnections.add(request, () => {
      websocket.close(SIGNED_OUT_CLOSE_CODE, "signed-out");
      setTimeout(() => websocket.terminate(), SIGNED_OUT_GRACE_MS).unref();
    }));
  }

  sessionChangeSockets.on("connection", (websocket, request) => {
    guardSocket(websocket, "session changes");
    trackSocket(websocket, request);
    websocket.noyauProfileId = request.profileId;
    answerPings(websocket);
    sessionChanges.add(request.profileId, websocket);
  });

  startHeartbeat(sessionChangeSockets);
  startHeartbeat(sockets);
  startHeartbeat(voiceSockets);
  startHeartbeat(remoteScreenSockets);

  // Browser microphone stream: client streams audio, Noyau host transcribes.
  voiceSockets.on("connection", (websocket, request) => {
    guardSocket(websocket, "voix");
    trackSocket(websocket, request);
    websocket.noyauProfileId = request.profileId;
    const params = new URL(request.url || "/", "http://noyau").searchParams;
    const clientId = voiceClientId(params.get("client"));
    websocket.noyauVoiceClient = clientId;
    try {
      voiceHolder.claim(request.profileId, clientId);
    } catch {
      websocket.close(4409, "voice-busy");
      return;
    }
    const language = params.get("lang") || undefined;
    // The native app cannot reach the SSE stream: it asks for voice events on this socket (?events=1).
    if (params.get("events") === "1") {
      voiceEvents.addSocket(websocket, request.profileId, clientId);
      try {
        websocket.send(JSON.stringify({ type: "hello", state: voiceService.state() }));
        voiceEvents.replay({ profileId: request.profileId, clientId }, (text) => websocket.send(text));
      } catch {
        // closing
      }
    }
    voiceService.streamOpened();
    // The agent being dictated to comes with the socket: a link reopened after a server restart dictates again
    // instead of falling back to spoken commands, where the words would show and go nowhere.
    const sessionId = params.get("session") || "";
    const isCurrent = () => websocket.readyState === websocket.OPEN && voiceHolder.isHolder(request.profileId, clientId);
    void voiceService.startStream(language, { isDictating: Boolean(sessionId) }).then(async (opened) => {
      if (!isCurrent()) return;
      const isDictating = opened.listening && sessionId && !opened.dictation && sessionWritable(request.profileId, sessionId);
      broadcastVoice({ type: "state", state: isDictating ? await voiceService.startDictation(sessionId) : opened });
      if (!opened.listening) websocket.close();
    }).catch((error) => { logSwallowed("voice.startStream", error); websocket.close(); });
    websocket.on("message", (raw, isBinary) => {
      if (isBinary && voiceHolder.isHolder(request.profileId, clientId)) voiceService.pushAudio(raw);
    });
    // A dropped phone socket while dictating gets a grace period to reconnect before the mic is cut.
    websocket.on("close", () => {
      voiceService.streamClosed((state) => broadcastVoice({ type: "state", state }));
    });
  });

  function dropVoiceSockets(profileId, clientId) {
    for (const websocket of voiceSockets.clients) {
      if (websocket.noyauProfileId === profileId && websocket.noyauVoiceClient === clientId) websocket.close(VOICE_MOVED_CLOSE_CODE, "voice-moved");
    }
  }

  // Agents: token must remain valid (agents right, not archived); people: active account and visible agent.
  function terminalStillVisible(request) {
    if (!connectionAllowed(request) || !sessionVisible(request.profileId, request.sessionId)) {
      return false;
    }
    if (request.agentSessionId) {
      const entry = store.get(request.agentSessionId);
      return Boolean(
        entry
        && !entry.archived
        && entry.profileId === request.profileId
        && profileService.can(request.profileId, "agents"),
      );
    }
    return true;
  }

  // Output keeps flowing without client messages: close sockets that lost access right away.
  setInterval(() => {
    for (const websocket of sockets.clients) {
      if (websocket.noyauRequest && !terminalStillVisible(websocket.noyauRequest)) {
        websocket.close(4403, "access revoked");
      }
    }
  }, ACCESS_RECHECK_INTERVAL_MS).unref();

  // Last processed input sequence number per terminal client, to deduplicate replays after reconnect.
  const terminalInputSeq = new Map();
  setInterval(() => {
    const cutoff = Date.now() - INPUT_SEQ_TTL_MS;
    for (const [client, entry] of terminalInputSeq) {
      if (entry.at < cutoff) terminalInputSeq.delete(client);
    }
  }, INPUT_SEQ_SWEEP_MS).unref();

  async function handleUpgrade(request, socket, head) {
    const relayed = noyauHome.isRelayed(request);
    if (!relayed && !hostAllowed(request.headers.host)) {
      noteRefusedHost(request.headers.host);
      refuseUpgrade(socket);
      return;
    }
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    const trusted = serverConfig.behindProxy && app.get("trust proxy fn")?.(request.socket.remoteAddress || "", 0);
    const forwardedHttps = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
    const secure = relayed || Boolean(request.socket.encrypted) || Boolean(trusted && forwardedHttps);

    // Public exposure check probe: verifies WebSocket traversal through any reverse proxy.
    if (url.pathname === "/ws/exposure-probe") {
      probeSocket(probeSockets, request, socket, head, isProbeAllowed(request) ? instanceId : null);
      return;
    }
    // Runner tunnel: uses its own runner token over TLS (or loopback behind a TLS-terminating proxy).
    if (url.pathname === "/ws/runner") {
      if (!secure && !/^(?:127\.|::1$|::ffff:127\.)/.test(request.socket.remoteAddress || "")) {
        socket.write("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      runnerHub.handleUpgrade(request, socket, head);
      return;
    }

    const nativeTicket = secure && NATIVE_ORIGINS.has(request.headers.origin)
      ? nativeWebSocketTickets.take(url.searchParams.get("ticket"), url.pathname)
      : null;
    if (nativeTicket) Object.assign(request, nativeTicket.credential);
    const verified = nativeTicket || authenticated(request);
    const requestedProfileId = url.searchParams.get("profile");
    const resolved = verified ? profileService.resolve(nativeTicket?.profileId || request.sessionProfileId) : null;
    const profile = resolved && profileService.isActive(resolved.id) ? resolved : null;
    const profileMatches = Boolean(profile) && (!requestedProfileId || requestedProfileId === profile.id);
    const validOrigin = nativeTicket || sameWebSocketOrigin({ origin: request.headers.origin, host: request.headers.host, secure });

    // The computer's own screen: the owner signed in from a page, never an agent or an API token.
    if (url.pathname === "/ws/remote-screen" && onRemoteScreen) {
      // Not through the relay: it could see the screen and the keys of a plain browser.
      if (!(!relayed && secure && validOrigin && verified && !request.agentSessionId && !request.apiTokenId && profileMatches && profile.id === primaryProfileId)) {
        refuseUpgrade(socket);
        return;
      }
      request.profileId = profile.id;
      remoteScreenSockets.handleUpgrade(request, socket, head, (websocket) => {
        guardSocket(websocket, "remote screen");
        trackSocket(websocket, request);
        answerPings(websocket);
        onRemoteScreen(websocket, request);
      });
      return;
    }

    if (url.pathname === "/ws/voice") {
      if (!(secure && validOrigin && verified && !request.agentSessionId && profileMatches)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      request.profileId = profile.id;
      voiceSockets.handleUpgrade(request, socket, head, (websocket) => voiceSockets.emit("connection", websocket, request));
      return;
    }

    if (url.pathname === "/ws/session-changes") {
      if (!(secure && validOrigin && verified && !request.agentSessionId && profileMatches)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      request.profileId = profile.id;
      sessionChangeSockets.handleUpgrade(request, socket, head, (websocket) => sessionChangeSockets.emit("connection", websocket, request));
      return;
    }

    const match = url.pathname.match(/^\/ws\/terminal\/([a-zA-Z0-9_-]+)$/);
    // Agent tokens are deny-by-default: a terminal socket would give an agent raw keystrokes into any visible session.
    const refusal = !match ? "path"
      : !secure ? "insecure"
      : !validOrigin ? "origin"
      : !verified ? "unauthenticated"
      : request.agentSessionId ? "agent-token"
      : !profileMatches ? "profile"
      : !sessionVisible(profile.id, match[1]) ? "not-visible"
      : !(await tmux.exists(match[1])) ? "no-session"
      : null;
    if (refusal) {
      // The client retries forever on a refusal: the reason is the only trace of why a terminal stays on "Reconnecting".
      logEvent("warn", "terminal_socket_refused", {
        reason: refusal,
        sessionId: match?.[1] || null,
        origin: String(request.headers.origin || "").slice(0, 80),
        native: NATIVE_ORIGINS.has(request.headers.origin),
        ticket: url.searchParams.has("ticket") ? (nativeTicket ? "valid" : "invalid") : "none",
      });
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    request.sessionId = match[1];
    request.profileId = profile.id;
    request.readOnly = !sessionWritable(profile.id, match[1]);
    sockets.handleUpgrade(request, socket, head, (websocket) => sockets.emit("connection", websocket, request));
  }

  // An exception before the handshake answers must not become an unhandled rejection: close that one socket.
  async function upgradeTerminal(request, socket, head) {
    try {
      await handleUpgrade(request, socket, head);
    } catch (error) {
      logEvent("error", "websocket_upgrade_failed", {
        path: String(request.url || "").split("?")[0],
        message: error.message,
      });
      socket.destroy();
    }
  }

  sockets.on("connection", (websocket, request) => {
    guardSocket(websocket, "terminal");
    trackSocket(websocket, request);
    websocket.noyauProfileId = request.profileId;
    websocket.noyauRequest = request;
    // Phone terminals that keep reconnecting leave no other trace: log their opens and closes.
    const nativeClient = NATIVE_ORIGINS.has(request.headers.origin);
    const openedAtMs = Date.now();
    if (nativeClient) logEvent("info", "terminal_socket_open", { sessionId: request.sessionId, native: true });
    const terminalUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    const cut = nativeClient && readSocketCut(terminalUrl.searchParams);
    if (cut) logEvent("info", "terminal_socket_reopened", cut);
    const initialCols = clamp(terminalUrl.searchParams.get("cols"), MIN_COLS, MAX_COLS, DEFAULT_COLS);
    const initialRows = clamp(terminalUrl.searchParams.get("rows"), MIN_ROWS, MAX_ROWS, DEFAULT_ROWS);
    const reply = (payload) => websocket.readyState === websocket.OPEN && websocket.send(JSON.stringify(payload));
    const scroller = new TerminalScroller({
      run: (args) => tmux.run(args),
      target: request.sessionId,
      onState: (state) => reply({ type: "scroll-state", ...state }),
    });
    let keyQueue = tmux.run(["send-keys", "-X", "-t", request.sessionId, "cancel"]).catch(() => {});
    const terminal = new TerminalAttachment({
      websocket,
      size: { cols: initialCols, rows: initialRows },
      hidden: terminalUrl.searchParams.get("hidden") === "1",
      open: ({ cols, rows }) => terminalPtys.track(pty.spawn(tmux.binary, ["-u", ...tmux.socketArgs(), "attach-session", "-t", `=${request.sessionId}`], {
        name: "xterm-256color",
        cols,
        rows,
        cwd: workspaceRoot,
        // The attach client hands update-environment variables to the session: the allowlist, never Noyau's environment.
        env: { ...tmux.clientEnv(), TERM: "xterm-256color", COLORTERM: "truecolor" },
      })),
    });

    // Opening a sleeping agent says at once when its CLI is missing, before anything is typed.
    const opened = store.get(request.sessionId);
    if (opened?.hibernatedAt || opened?.launchError) void tmux.checkCli?.(request.sessionId).catch(swallow("agents.check-cli", { repeatMs: HOURLY }));

    let socketClosed = false;
    if (!terminalClients.has(request.sessionId)) terminalClients.set(request.sessionId, new Set());
    terminalClients.get(request.sessionId).add(websocket);
    if (inputGate.pending(request.sessionId)) {
      websocket.send(JSON.stringify({ type: "held", pending: inputGate.pending(request.sessionId) }));
    }

    // All typing goes through tmux send-keys in one ordered channel to prevent Enter from doubling trailing characters under load.
    const pendingTyping = [];
    // The submitId being typed from this socket (submit-ids.js).
    let claim = null;
    const drainTyping = async (leaveMobileCopyMode) => {
      const batch = pendingTyping.splice(0);
      if (socketClosed || !batch.length) return;
      const wakesAgent = batch.some(
        (message) => message.type === "submit"
          || message.type === "force-submit"
          || message.type === "unstick-auto"
          || message.type === "input"
          || (message.type === "key" && message.key === "Enter"),
      );
      if (store.get(request.sessionId)?.hibernatedAt && wakesAgent) {
        reply({ type: "waking" });
        try {
          await tmux.wakeIfAsleep(request.sessionId);
        } catch (error) {
          const failed = batch.find((message) => message.type === "submit")?.data || "";
          throw Object.assign(new Error(`Could not wake up: ${error.message}`), { failedPrompt: failed });
        }
      }

      let commands = [];
      let acks = [];
      let working = false;
      let lastSubmitText = "", submitStartedAt = 0;
      const flush = async () => {
        try {
          if (commands.length) {
            await leaveMobileCopyMode();
            if (working) await setAgentState(request.sessionId, "working");
            for (const args of batchTmuxCommands(commands)) await tmux.run(args);
          }
          // An acknowledgement means tmux accepted the input, not merely that it was attempted.
          for (const payload of acks) reply(payload);
        } finally {
          commands = [];
          acks = [];
          working = false;
        }
      };

      const bringComposerBack = async () => {
        await flush();
        const { ok, kind, closed } = await tmux.returnToComposer(request.sessionId);
        if (closed || !ok) console.log(`[composer] ${request.sessionId} ${ok ? "menu closed" : `covered: ${kind}`}`);
        return ok;
      };
      // Keys typed just before are sent first, so the screen shows what Left will act on.
      const leftWouldOpenMenu = async () => {
        const { assistant } = store.get(request.sessionId) || {};
        if (assistant !== "codex") return false;
        await flush();
        tmux.invalidateReads(["capture-pane", "-t", request.sessionId]);
        return leftOpensMenu(await tmux.captureVisible(request.sessionId), assistant);
      };

      // No shortcut to push a message (Codex, registry engines): the running turn is cut only when it is another one's.
      const pushNow = (data) => tmux.withSubmitLock(request.sessionId, async () => {
        const id = request.sessionId;
        const assistant = store.get(id)?.assistant;
        let check = null;
        const decision = await sendNow({
          assistant,
          text: data,
          capture: async () => { tmux.invalidateReads(["capture-pane", "-t", id]); return String(await tmux.captureVisible(id).catch(() => "") || ""); },
          hasArrived: () => messageOutbox.hasArrived(id, data).catch(() => null),
          hasRepliedSince: (sinceMs) => messageOutbox.hasWorkedSince(id, sinceMs),
          isSpent: () => messageOutbox.isSpent(id, data),
          onIdle: async () => { if (store.get(id)?.agentState === "working") await setAgentState(id, "available"); },
          press: async (key) => { await leaveMobileCopyMode(); await tmux.run(["send-keys", "-t", id, key]); },
          type: async () => {
            sendLedger.start(id, data);
            await leaveMobileCopyMode();
            for (const args of batchTmuxCommands(submitTextCommands(id, assistant, data))) await tmux.run(args);
            await wait(data.length > PASTE_LONG_THRESHOLD_CHARS ? PASTE_LONG_DELAY_MS : PASTE_SHORT_DELAY_MS);
          },
          enter: async () => {
            const startedAt = Date.now();
            messageOutbox.touch(id, data);
            inputGate.typed(id, false);
            await setAgentState(id, "working");
            await leaveMobileCopyMode();
            await tmux.run(["send-keys", "-t", id, "C-m"]);
            check = await tmux.confirmSubmit(id, data, { startedAt });
          },
        });
        if (check && !check.confirmed && (check.retries || check.blocked)) reply({ type: "submit-unconfirmed", text: data.slice(0, PREVIEW_TEXT_CHARS) });
        return decision;
      });

      for (const message of batch) {
        // What a forced send did, for the log: never its text.
        let decision = "push";
        let isTouched = false;
        // Numbered typing: after a disconnect the client replays unacknowledged items; skip already-seen sequences.
        const tracked = typeof message.client === "string"
          && message.client.length <= MAX_CLIENT_ID_CHARS
          && Number.isSafeInteger(message.seq);
        const seen = tracked ? terminalInputSeq.get(message.client) : null;
        if (seen && message.seq <= seen.seq) {
          acks.push({ type: "ack", client: message.client, seq: seen.seq });
          continue;
        }
        if (tracked) terminalInputSeq.set(message.client, { seq: message.seq, at: Date.now() });
        const ack = tracked ? { type: "ack", client: message.client, seq: message.seq } : null;
        if (message.type === "submit" || message.type === "force-submit") agentStop.release(request.sessionId);
        await claim?.settle(false);
        claim = null;
        if (message.type === "submit" && typeof message.data === "string" && message.data.length) {
          claim = await submitIds.claim(request.sessionId, message.submitId);
          // Already sent by HTTP while this socket was away: acknowledged, never typed a second time.
          if (!claim) {
            acks.push({ type: "key-ack", key: "Enter" });
            if (ack) acks.push(ack);
            continue;
          }
        }

        if ((message.type === "submit" || message.type === "force-submit") && typeof message.data === "string" && message.data.trim()) onPersonMessage(request, request.sessionId, request.profileId);

        if (message.type === "input" && typeof message.data === "string") {
          let data = message.data.slice(0, MAX_INPUT_CHARS);
          const sessionMeta = store.get(request.sessionId);
          if (sessionMeta?.assistant && sessionMeta.assistant !== "shell" && data.includes("\x03")) {
            data = data.replaceAll("\x03", "");
            if (!data) continue;
          }
          commands.push(...literalKeyCommands(request.sessionId, data));
          if (/[\r\n]/.test(data)) {
            working = true;
            agentStop.release(request.sessionId);
          }
          const draft = draftAfterInput(data);
          if (draft !== null) inputGate.typed(request.sessionId, draft);
        } else if (message.type === "key" && message.key === "ArrowLeft" && await leftWouldOpenMenu()) {
          // Phone key bar only: /agents still opens the command center on purpose.
          acks.push({ type: "key-ack", key: message.key });
        } else if (message.type === "key" && TERMINAL_SPECIAL_KEYS[message.key]) {
          commands.push(["send-keys", "-t", request.sessionId, TERMINAL_SPECIAL_KEYS[message.key]]);
          if (message.key === "Enter") working = true;
          if (message.key === "Enter") agentStop.release(request.sessionId);
          if (message.key === "Escape") {
            // Escape on an idle agent, or to close a menu, stops no work.
            if (paneAgentState(await tmux.capture(request.sessionId).catch(() => "")) === "working") agentStop.hold(request.sessionId);
            void setAgentState(request.sessionId, "available");
          }
          if (message.key === "Enter") inputGate.typed(request.sessionId, false);
          else if (message.key === "Backspace") inputGate.typed(request.sessionId, true);
          acks.push({ type: "key-ack", key: message.key });
        } else if ((message.type === "force-submit" || (message.type === "submit" && typeof message.data === "string" && message.data.length)) && !await bringComposerBack()) {
          // A menu or a question covers the composer: every letter would be one of its shortcuts.
          reply({ type: "submit-unconfirmed", text: String(message.data || "").slice(0, PREVIEW_TEXT_CHARS), blocked: true });
          acks.push({ type: "key-ack", key: message.type === "submit" ? "Enter" : "force-submit", blocked: true });
        } else if (message.type === "force-submit" && await signInScreen(request.sessionId)) {
          // Escape or Enter would answer the CLI's sign-in or trust question.
          reply({ type: "submit-unconfirmed", text: String(message.data || "").slice(0, PREVIEW_TEXT_CHARS), blocked: true });
          acks.push({ type: "key-ack", key: "force-submit", blocked: true });
        } else if (
          message.type === "force-submit"
          && store.get(request.sessionId)?.assistant === "antigravity"
          && /send immediately|alt\+m/i.test(await tmux.captureVisible(request.sessionId).catch(() => ""))
        ) {
          commands.push(["send-keys", "-t", request.sessionId, "M-m"]);
          working = true;
          inputGate.typed(request.sessionId, false);
          acks.push({ type: "key-ack", key: "force-submit" });
        } else if (message.type === "force-submit" && tmux.holdsPaste?.(request.sessionId, String(message.data || "").trim())) {
          await flush();
          await tmux.withSubmitLock(request.sessionId, () => tmux.settlePaste(request.sessionId));
          decision = "paste";
          acks.push({ type: "key-ack", key: "force-submit" });
        } else if (
          message.type === "force-submit"
          && typeof message.data === "string"
          && message.data.trim()
          && stillInInput(await tmux.captureVisible(request.sessionId), message.data)
        ) {
          // Unstick: text is already typed in the input box, only Enter was swallowed.
          decision = "enter";
          lastSubmitText = message.data.slice(0, MAX_INPUT_CHARS);
          submitStartedAt = Date.now();
          commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
          working = true;
          inputGate.typed(request.sessionId, false);
          acks.push({ type: "key-ack", key: "force-submit" });
        } else if (message.type === "force-submit" && !steerKeys(store.get(request.sessionId)?.assistant)) {
          const data = typeof message.data === "string" ? message.data.slice(0, MAX_INPUT_CHARS) : "";
          await flush();
          decision = data.trim() ? await pushNow(data) : "empty";
          isTouched = true;
          acks.push({ type: "key-ack", key: "force-submit", ...(decision === "blocked" ? { blocked: true } : {}) });
        } else if (
          message.type === "force-submit"
          && typeof message.data === "string"
          && message.data.trim()
          && !await textOnScreen(request.sessionId, message.data)
        ) {
          // "Send now" for a message lost from the CLI (e.g., typed while hibernated): re-send it.
          decision = "retype";
          const data = message.data.slice(0, MAX_INPUT_CHARS);
          const assistant = store.get(request.sessionId)?.assistant;
          lastSubmitText = data;
          submitStartedAt = Date.now();
          sendLedger.start(request.sessionId, data);
          commands.push(...submitTextCommands(request.sessionId, assistant, data));
          working = true;
          inputGate.typed(request.sessionId, false);
          await flush();
          await wait(data.length > PASTE_LONG_THRESHOLD_CHARS ? PASTE_LONG_DELAY_MS : PASTE_SHORT_DELAY_MS);
          commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
          const pushNowKeys = steerKeys(assistant);
          if (pushNowKeys) {
            await flush();
            await wait(STEER_SETTLE_MS);
            commands.push(["send-keys", "-t", request.sessionId, ...pushNowKeys]);
          }
          acks.push({ type: "key-ack", key: "force-submit" });
        } else if (message.type === "force-submit" && steerKeys(store.get(request.sessionId)?.assistant)) {
          // Claude (Ctrl+X Ctrl+S) and Antigravity (Alt+M) have shortcuts to push the queued message without Escape.
          const pushKeys = steerKeys(store.get(request.sessionId)?.assistant);
          commands.push(["send-keys", "-t", request.sessionId, ...pushKeys]);
          working = true;
          inputGate.typed(request.sessionId, false);
          acks.push({ type: "key-ack", key: "force-submit" });
        } else if (message.type === "unstick-auto" && typeof message.data === "string" && message.data.trim()) {
          // Automatic recovery requested by the thread: action is chosen on the live CLI screen (unstickPlan).
          await flush();
          const data = message.data.slice(0, MAX_INPUT_CHARS);
          const meta = store.get(request.sessionId);
          const isComposerCovered = !await bringComposerBack();
          const pane = await tmux.capture(request.sessionId).catch(() => null);
          const screen = await tmux.captureVisible(request.sessionId).catch(() => null);
          const busy = typeof pane === "string"
            && agentStatus(meta, meta, promptWatcher.isWaiting(request.sessionId), Date.now(), pane).state === "working";
          // A paste still to be drawn: typing it again now would double it.
          const outcome = tmux.holdsPaste?.(request.sessionId, data.trim()) ? "busy" : unstickPlan({
            screen,
            history: typeof pane === "string" ? pane : "",
            text: data,
            working: busy,
            menu: isComposerCovered || Boolean(pane && parsePanePrompt(pane)),
            typedRecently: sendLedger.inFlight(request.sessionId, data) || messageOutbox.isTyping(request.sessionId, data) || messageOutbox.isSpent(request.sessionId, data),
            held: agentStop.isHeld(request.sessionId),
            assistant: meta?.assistant,
          });
          if (outcome === "enter" || outcome === "resend") messageOutbox.touch(request.sessionId, data);
          if (outcome === "enter") {
            lastSubmitText = data;
            submitStartedAt = Date.now();
            commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
            working = true;
            inputGate.typed(request.sessionId, false);
          } else if (outcome === "resend") {
            lastSubmitText = data;
            submitStartedAt = Date.now();
            sendLedger.start(request.sessionId, data);
            commands.push(...submitTextCommands(request.sessionId, meta?.assistant, data));
            working = true;
            inputGate.typed(request.sessionId, false);
            await flush();
            await wait(data.length > PASTE_LONG_THRESHOLD_CHARS ? PASTE_LONG_DELAY_MS : PASTE_SHORT_DELAY_MS);
            commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
          }
          console.log(`[unstick] ${request.sessionId} ${outcome}`);
          acks.push({
            type: "unstick-result",
            submitId: typeof message.submitId === "string" ? message.submitId.slice(0, MAX_CLIENT_ID_CHARS) : "",
            outcome,
          });
        } else if (message.type === "submit" && typeof message.data === "string" && message.data.length && await signInScreen(request.sessionId)) {
          reply({ type: "submit-unconfirmed", text: message.data.slice(0, PREVIEW_TEXT_CHARS), blocked: true });
          acks.push({ type: "key-ack", key: "Enter", blocked: true });
        } else if (message.type === "submit" && typeof message.data === "string" && message.data.length) {
          const data = message.data.slice(0, MAX_INPUT_CHARS);
          lastSubmitText = data;
          submitStartedAt = Date.now();
          sendLedger.start(request.sessionId, data);
          const assistant = store.get(request.sessionId)?.assistant;
          const sentItem = assistant === "shell" ? null : messageOutbox.add(request.sessionId, data, { profileId: request.profileId });
          try {
            // On disk before it is typed, and before the device hears that it can forget it.
            if (sentItem) {
              await messageOutbox.saved();
              await claim.keep();
            }
            // An earlier paste is not drawn yet: this one waits behind it, in the outbox.
            const isDraft = Boolean(sentItem) && Boolean(await tmux.holdsDraft?.(request.sessionId, data));
            if (sentItem && (isDraft || tmux.holdsPaste?.(request.sessionId))) {
              messageOutbox.release(sentItem);
              await claim.settle(true);
              lastSubmitText = "";
              reply({ type: "submit-unconfirmed", text: data.slice(0, PREVIEW_TEXT_CHARS), waiting: true, ...(isDraft ? { draft: true } : {}) });
              acks.push({ type: "key-ack", key: "Enter" });
              if (ack) acks.push(ack);
              continue;
            }
            commands.push(...submitTextCommands(request.sessionId, assistant, data));
            working = true;
            inputGate.typed(request.sessionId, false);
            await flush();
          } catch (error) {
            error.failedPrompt = data;
            messageOutbox.remove(sentItem);
            await claim.settle(false);
            throw error;
          }
          // Same pause as handover: let the agent finish absorbing pasted text before Enter.
          await wait(data.length > PASTE_LONG_THRESHOLD_CHARS ? PASTE_LONG_DELAY_MS : PASTE_SHORT_DELAY_MS);
          // Not in the input: Enter would answer a menu. The outbox types it again once the input is back.
          const typed = sentItem && await tmux.checkTyped(request.sessionId, data.trim(), { onEnter: () => messageOutbox.entered(sentItem), onPaste: (paste) => messageOutbox.pasted(sentItem, paste), onLost: () => messageOutbox.lost(sentItem) });
          if (sentItem && typed !== "taken") {
            messageOutbox.release(sentItem);
            // Still in the outbox, which types it once the input is back.
            await claim.settle(true);
            lastSubmitText = "";
            working = false;
            void setAgentState(request.sessionId, "available");
            reply({ type: "submit-unconfirmed", text: data.slice(0, PREVIEW_TEXT_CHARS), ...(typed === "waiting" ? { waiting: true } : { blocked: true }) });
            acks.push({ type: "key-ack", key: "Enter", ...(typed === "waiting" ? {} : { blocked: true }) });
            if (ack) acks.push(ack);
            continue;
          }
          await messageOutbox.entered(sentItem);
          messageOutbox.release(sentItem);
          commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
          await claim.settle(true);
          const keys = message.steer === true && steerKeys(assistant);
          if (keys) {
            await flush();
            await wait(STEER_SETTLE_MS);
            commands.push(["send-keys", "-t", request.sessionId, ...keys]);
          }
          acks.push({ type: "key-ack", key: "Enter" });
        }
        const lastAck = acks.at(-1);
        if (message.type === "force-submit" && lastAck?.key === "force-submit") {
          if (!isTouched && !lastAck.blocked) messageOutbox.touch(request.sessionId, message.data);
          logEvent("info", "message_forced", { sessionId: request.sessionId, engine: store.get(request.sessionId)?.assistant || null, decision: lastAck.blocked ? "blocked" : decision });
        }
        if (ack) acks.push(ack);
      }

      try {
        await flush();
      } catch (error) {
        // One the outbox still follows is not handed back to the device: sent again by hand, it could go twice.
        if (lastSubmitText && !messageOutbox.isKept(request.sessionId, lastSubmitText)) error.failedPrompt = lastSubmitText;
        throw error;
      }
      if (lastSubmitText && !socketClosed) {
        const check = await tmux.confirmSubmit(request.sessionId, lastSubmitText, { startedAt: submitStartedAt });
        tmux.holdIfStuck?.(request.sessionId, lastSubmitText.trim(), check, { sinceMs: submitStartedAt });
        if (!check.confirmed && (check.retries || check.blocked)) {
          reply({ type: "submit-unconfirmed", text: lastSubmitText.slice(0, PREVIEW_TEXT_CHARS) });
        }
      }
    };

    websocket.on("message", (raw) => {
      try {
        const message = JSON.parse(raw.toString());
        if (message?.type === "ping") return reply({ type: "pong" });
        // Re-check permissions on every message so revoking a share takes effect on open sockets immediately.
        if (!terminalStillVisible(request)) return websocket.close(4403, "access revoked");
        request.readOnly = !sessionWritable(request.profileId, request.sessionId);
        if (request.readOnly && (TERMINAL_WRITE_TYPES.includes(message.type) || message.type === "resize")) {
          return reply({ type: "read-only" });
        }
        const leaveMobileCopyMode = () => scroller.typed();
        if (TERMINAL_WRITE_TYPES.includes(message.type)) {
          pendingTyping.push(message);
          if (pendingTyping.length === 1) {
            keyQueue = keyQueue
              .then(() => drainTyping(leaveMobileCopyMode).finally(() => { void claim?.settle(false); sendLedger.settle(request.sessionId); }))
              .catch((error) => {
                reply({
                  type: "input-error",
                  message: "Sending to the terminal failed. Check the terminal before retrying.",
                  text: error.failedPrompt || "",
                });
              });
          }
          if (message.type === "submit" && typeof message.data === "string" && message.data.length) {
            const meta = store.get(request.sessionId);
            if (meta?.cwd && meta.assistant !== "shell") {
              void snapshotSessionTurn(request.sessionId, meta.cwd, message.data.slice(0, SNAPSHOT_PROMPT_CHARS));
            }
            promptTriage.trackComposerPrompt(request.sessionId, request.profileId, message.data.slice(0, MAX_INPUT_CHARS));
            recordContextMarker(request.sessionId, message.data.slice(0, MAX_INPUT_CHARS));
            if (meta && meta.assistant !== "shell") {
              void importChatSkill({
                text: message.data,
                session: { id: request.sessionId, ...meta },
                skillsManager,
                uploadsDir: request.profileId === primaryProfileId ? uploadsDir : profileUploadDir(request.profileId),
                agentOnly: request.profileId !== primaryProfileId,
                store,
                clearSkillsCache,
                author: request.profile ? { addedBy: request.profile.id, addedByName: request.profile.name || request.profile.id } : null,
              }).then((skill) => {
                if (skill) reply({ type: "skill-added", skill });
              }).catch(() => {});
            }
          }
        }
        if (message.type === "scroll" && ["up", "down", "bottom"].includes(message.direction)) {
          const count = clamp(message.count, 1, MAX_SCROLL_COUNT, 1);
          keyQueue = keyQueue
            .then(() => (message.direction === "bottom" ? scroller.bottom() : scroller.scroll(message.direction, count)))
            .catch(() => {});
        }
        if (message.type === "view") terminal.setHidden(message.hidden === true);
        if (message.type === "resize") {
          terminal.resize(
            clamp(message.cols, MIN_COLS, MAX_COLS, DEFAULT_COLS),
            clamp(message.rows, MIN_ROWS, MAX_ROWS, DEFAULT_ROWS),
          );
        }
      } catch {
        websocket.send(JSON.stringify({ type: "error", message: "Invalid message." }));
      }
    });

    websocket.on("close", (code) => {
      socketClosed = true;
      if (nativeClient) logEvent("info", "terminal_socket_closed", { sessionId: request.sessionId, native: true, code, durationMs: Date.now() - openedAtMs });
      terminalClients.get(request.sessionId)?.delete(websocket);
      if (!terminalClients.get(request.sessionId)?.size) terminalClients.delete(request.sessionId);
      void scroller.leaveCopyMode();
      terminal.close();
    });
  });

  return {
    probeSockets,
    sessionChangeSockets,
    sessionChanges,
    sockets,
    dropVoiceSockets,
    voiceSockets,
    attach(server, secureServer) {
      server.on("upgrade", upgradeTerminal);
      secureServer?.on("upgrade", upgradeTerminal);
    },
  };
}
