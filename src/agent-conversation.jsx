// SPDX-License-Identifier: AGPL-3.0-only
import { createPortal } from "react-dom";
import { PanePromptCard } from "./pane-prompt-card.jsx";
import { UnstickBar } from "./unstick-bar.jsx";
import { McpSignInCard } from "./mcp-sign-in.jsx";
import { DisplayLevelPicker, ToolGroup, useDisplayLevel } from "./tool-activity.jsx";
import { ThreadFind } from "./thread-find.jsx";
import { ResyncIndicator } from "./resync-indicator.jsx";
import { newMessageCount } from "../shared/resync.js";
import { BUSY_MODES, composeIntent } from "../shared/compose-intent.js";
import { mergeToolGroups, visibleCalls, visibleMessages } from "../shared/tool-feed.js";
import { buildConversationTimeline, conversationQuestions, isYesNoQuestion, normalizeQuestion, obviouslyAnsweredIds, quoteReply, splitQuote } from "../shared/conversation-timeline.js";
import { oneLine, splitInterAgent } from "../shared/inter-agent-thread.js";
import { FileTypeIcon } from "./file-type-icon.jsx";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";

import remarkGfm from "remark-gfm";
import "./agent-conversation.css";
import "./conversation-canvas.css";
import { AppIcon } from "./app-icon.jsx";
import { Modal } from "./ui/modal.jsx";
import { SubagentPromote } from "./subagent-promote.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { noyauConfirm, noyauAlert } from "./dialog-host.jsx";
import { ClaudeSignInCard } from "./claude-sign-in.jsx";
import { CopyBlock } from "./copy-block.jsx";
import { EnginePicker } from "./engine-controls.jsx";
import { PermissionChip } from "./permission-modes.jsx";
import { COMPOSER_LIMIT, pasteDecision, pasteFileName, pasteSummary } from "../shared/paste-attachment.js";
import { attachFileDeliveries, mergeFiles } from "./project-file-utils.js";
import { AutonomyBanner } from "./autonomy-banner.jsx";
import {
  ProjectFilePreviewModal,
  getFileCategory,
  getFileBadgeClass,
  formatFileBytes,
  downloadProjectFile
} from "./project-file-preview.jsx";
import { reformulateRequest, fallbackRecap, findMatchingTodo } from "./request-reformulate.js";
import { tr, LOCALE } from "./i18n.js";
import { conversationQuotaExhausted } from "./conversation-quota.js";
import { delegateMessage, parseDelegate } from "../shared/delegate.js";
import { tagAtCaret, tagMatches, replaceTag } from "../shared/tag-autocomplete.js";
import { fileReference, modelReference, rankFiles } from "../shared/file-mention.js";
import { useMentionSources } from "./use-mention-sources.js";
import { PromptStash } from "./prompt-stash.jsx";
import { useNextPrompt } from "./use-next-prompt.js";
import { useFitRow } from "./use-fit-row.js";
import { hideMarkedCommands } from "../shared/context-markers.js";
import { messageTime, messageTimeFull, messageTimeIso } from "../shared/message-time.js";
import "./composer-mentions.css";
import { draftChips, prReference, removeChip } from "../shared/draft-chips.js";
import { usePrMentions } from "./use-pr-mentions.js";
import { ComposerPrPicker } from "./composer-pr-picker.jsx";

const CHIP_ICONS = { quote: "chat", agent: "robot", todo: "task", skill: "code", file: "file", model: "memory", pr: "swap" };
const MENTION_GROUPS = { agent: "Agents", file: "Fichiers", model: "Modèles" };
const COMPOSER_TOOLS_KEY = "noyau:composer-tools-v2";
const COMPOSER_ORDER_KEY = "noyau:composer-tools-order-v1";
const COMPOSER_TOOLS_META = [
  ["dictate", "Micro"],
  ["attach", "Pièce jointe"],
  ["engine", "Modèle"],
  ["permissions", "Permissions"],
  ["task", "Tâche"],
  ["note", "Texte joint"],
  ["mention", "Mentionner"],
  ["pr", "PR"],
  ["stash", "Réserve"],
  ["markdown", "Markdown"],
  ["later", "Plus tard"],
  ["plan", "Plan d'abord"],
  ["delegate", "Nouvel agent"],
];
const COMPOSER_TOOL_LABELS = Object.fromEntries(COMPOSER_TOOLS_META);
const DEFAULT_COMPOSER_ORDER = COMPOSER_TOOLS_META.map(([key]) => key);
const DEFAULT_COMPOSER_TOOLS = { dictate: true, attach: true, engine: true, permissions: true, task: false, note: false, mention: false, pr: false, stash: false, markdown: false, later: false, plan: false, delegate: false };
function readComposerTools() {
  try {
    const saved = JSON.parse(localStorage.getItem(COMPOSER_TOOLS_KEY) || "null");
    return saved && typeof saved === "object" ? { ...DEFAULT_COMPOSER_TOOLS, ...saved } : { ...DEFAULT_COMPOSER_TOOLS };
  } catch {
    return { ...DEFAULT_COMPOSER_TOOLS };
  }
}
function readComposerOrder() {
  try {
    const saved = JSON.parse(localStorage.getItem(COMPOSER_ORDER_KEY) || "null");
    if (!Array.isArray(saved)) return [...DEFAULT_COMPOSER_ORDER];
    const valid = saved.filter((key) => key in COMPOSER_TOOL_LABELS);
    const missing = DEFAULT_COMPOSER_ORDER.filter((key) => !valid.includes(key));
    return [...valid, ...missing];
  } catch {
    return [...DEFAULT_COMPOSER_ORDER];
  }
}
import { pendingAfterRefresh, mergePendingTimeline } from "../shared/pending-prompts.js";
import { countFreshChecks } from "../shared/submit-watch.js";
import { isSlashCommand, slashSuggestions } from "../shared/slash-commands.js";
import { PLAN_APPROVED, planAwaiting, planRequest, stripPlanInstruction } from "../shared/plan-mode.js";
import { JumpToLatest } from "./jump-to-latest.jsx";
import { WorkingElapsed } from "./working-elapsed.jsx";
import "./working-elapsed.css";
import { MarkdownBlockquote } from "./markdown-callout.jsx";
import { MarkdownTable } from "./markdown-table.jsx";
import { FoldedText } from "./folded-text.jsx";
import { ImageLightbox, MarkdownImage } from "./image-lightbox.jsx";
import { TurnFold } from "./turn-fold.jsx";
import { foldTurns } from "../shared/turn-fold.js";
import { CopyMessageButton } from "./copy-message-button.jsx";
import { useMath } from "./use-math.js";
import { useStreamFade } from "./use-stream-fade.js";
import { ThreadMinimap } from "./thread-minimap.jsx";
import { attachmentName, isImagePath, splitAttachments, uploadPreview } from "./message-attachments.js";

// Non-inline URL: the server answers with an attachment disposition, so the browser saves it under its readable name.
function downloadUpload(file) {
  const profile = localStorage.getItem("noyau:profile") || "";
  const link = document.createElement("a"); link.href = `${file.src}?profile=${encodeURIComponent(profile)}`; link.download = file.name; link.rel = "noopener";
  document.body.append(link); link.click(); link.remove();
}
import { remarkTodoRefs, todoRef, todoRefFromHref } from "./todo-refs.js";
import { useSortable } from "./ui/use-sortable.js";
import { AvatarFace } from "./user-avatar.jsx";
import { profileAvatarUrl } from "./assignees.jsx";

export { reformulateRequest, fallbackRecap, findMatchingTodo };

const RECAP_STORE = "noyau-recaps-v2";
const RECAP_STORE_MAX = 300;
const recapKey = (text) => { let hash = 5381; for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) | 0; return `${text.length}:${hash}`; };
function readRecapStore() { try { return JSON.parse(localStorage.getItem(RECAP_STORE)) || {}; } catch { return {}; } }
function recalledRecap(text) { return readRecapStore()[recapKey(text)] || null; }
function rememberRecap(text, { title, bullets }) {
  try {
    const entries = Object.entries(readRecapStore()).slice(-(RECAP_STORE_MAX - 1));
    localStorage.setItem(RECAP_STORE, JSON.stringify(Object.fromEntries([...entries, [recapKey(text), { title, bullets }]])));
  } catch { /* Private mode or full storage: the server cache still answers. */ }
}
function agentReplyTitle(text, questions = []) {
  if (questions.length) return questions[0];
  const line = String(text || "").split("\n").map((part) => part.replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, "").trim()).find(Boolean) || "";
  return line.length > 110 ? `${line.slice(0, 107)}…` : line;
}

// A request whose task is finished must stop spinning, even while the agent moves on to other work.
const todoClosed = (todo) => ["done", "review"].includes(todo?.status);

// The server answers { pending: true } while the LLM works, so no browser connection stays held.
async function pollAi(api, url, body, isActive = () => true) {
  for (let delay = 2000; delay <= 16000; delay *= 1.3) {
    const result = await api(url, { method: "POST", body: JSON.stringify(body) });
    if (!result?.pending) return result;
    await new Promise((resolve) => { setTimeout(resolve, delay); });
    if (!isActive()) return null;
  }
  return null;
}

const ASSISTANT_NAMES = { codex: "Codex", claude: "Claude", "claude-design": "Claude Design", antigravity: "Antigravity" };
const assistantName = (id) => ASSISTANT_NAMES[id] || id || "";

// Keeps restarts and provider switches at their place in the conversation.
const stamp = (at) => (typeof at === "number" ? at : Date.parse(at || "") || 0);

function mergeContextEvents(messages, events) {
  if (!events.length) return messages;
  const time = (value) => (typeof value === "number" ? value : Date.parse(value) || 0);
  const merged = [...messages];
  for (const event of events) {
    const index = merged.findIndex((message) => time(message.at) > time(event.at));
    merged.splice(index < 0 ? merged.length : index, 0, { ...(event.loading ? { contextLoading: event } : { contextEvent: event }), stableId: `context-${event.kind}-${event.at}`, at: event.at });
  }
  return merged;
}

// Back on a conversation already read, its messages show at once while the refresh runs.
// Gardée aussi sur l'appareil: à l'ouverture ou après un rechargement, le fil s'affiche avant la réponse du serveur.
const STORED_CONVERSATIONS = 12;
const STORED_MESSAGES = 40;
const PENDING_TTL = 30 * 60_000;
function conversationStoreKey() { try { return `noyau:conversations:${localStorage.getItem("noyau:profile") || "default"}`; } catch { return "noyau:conversations"; } }
function readStoredConversations() { try { return JSON.parse(localStorage.getItem(conversationStoreKey()) || "{}") || {}; } catch { return {}; } }
const conversationMemory = new Map(Object.entries(readStoredConversations()).sort((a, b) => (a[1]?.savedAt || 0) - (b[1]?.savedAt || 0)));
let persistTimer = null;
function persistConversations() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const entries = [...conversationMemory.entries()].slice(-STORED_CONVERSATIONS).map(([id, value]) => [id, {
      ...value,
      messages: (value.messages || []).slice(-STORED_MESSAGES).map((message) => message.text?.length > 6000 ? { ...message, text: `${message.text.slice(0, 6000)}…` } : message),
      limit: Math.min(value.limit || STORED_MESSAGES, STORED_MESSAGES),
      pending: (value.pending || []).filter((item) => Date.now() - (item.createdAt || 0) < PENDING_TTL),
    }]);
    try { localStorage.setItem(conversationStoreKey(), JSON.stringify(Object.fromEntries(entries))); }
    catch { try { localStorage.setItem(conversationStoreKey(), JSON.stringify(Object.fromEntries(entries.slice(-4)))); } catch { /* stockage plein: mémoire seule */ } }
  }, 400);
}
function rememberConversation(id, value) {
  const previous = conversationMemory.get(id);
  conversationMemory.delete(id);
  conversationMemory.set(id, { pending: previous?.pending || [], ...value, savedAt: Date.now() });
  if (conversationMemory.size > 30) conversationMemory.delete(conversationMemory.keys().next().value);
  persistConversations();
}
// Messages envoyés pas encore dans le transcript (agent occupé, file de l'outil): survivent au changement de vue et au rechargement.
function rememberPending(id, pending) {
  const previous = conversationMemory.get(id) || { messages: [], total: 0 };
  conversationMemory.set(id, { ...previous, pending, savedAt: previous.savedAt || Date.now() });
  persistConversations();
}
function keepPending(id, pending) { rememberPending(id, pending); return pending; }
function storedPending(id) { return (conversationMemory.get(id)?.pending || []).filter((item) => Date.now() - (item.createdAt || 0) < PENDING_TTL); }

// Analyser le Markdown de chaque message à chaque frappe ou rafraîchissement bloquait l'app sur les longues conversations.
const ChatMarkdown = React.memo(function ChatMarkdown({ text, projectFiles, onPreview, todoRefs, onOpenTodo }) {
  const components = useMemo(() => ({
                      pre: CopyBlock,
                      blockquote: MarkdownBlockquote,
                      table: MarkdownTable,
                      img: MarkdownImage,
                      a: ({ node, ...props }) => {
                        const href = props.href || "";
                        const ref = todoRefFromHref(href);
                        if (ref && onOpenTodo) {
                          return <button type="button" className="todo-ref-pill agent-chat-todo-ref" onClick={() => onOpenTodo(ref)} title={tr("Ouvrir la tâche {0}", ref)}>{ref}</button>;
                        }
                        const text = typeof props.children === "string" ? props.children : "";
                        const matchingFile = projectFiles.find((f) => {
                          if (!f?.name) return false;
                          const lowerName = f.name.toLowerCase();
                          // Lien externe vers un homonyme (index.html, logo.png...) : ce n'est pas le fichier du projet.
                          const lowerHref = href.toLowerCase().split(/[?#]/)[0];
                          let decoded = lowerHref; try { decoded = decodeURIComponent(lowerHref); } catch {}
                          const external = /^[a-z][a-z0-9+.-]*:/.test(lowerHref) && !lowerHref.startsWith(location.origin.toLowerCase());
                          return (
                            (!external && (decoded === lowerName || decoded.endsWith(`/files/${lowerName}`))) ||
                            text.toLowerCase().trim() === lowerName
                          );
                        });
                        if (matchingFile) {
                          return (
                            <a
                              {...props}
                              href={props.href || "#"}
                              className="agent-chat-inline-file-link"
                              onClick={(e) => {
                                e.preventDefault();
                                onPreview(matchingFile);
                              }}
                              title={tr("Aperçu direct de {0}", matchingFile.name)}
                            >
                              <AppIcon name="eye" size={12} />
                              {props.children}
                            </a>
                          );
                        }
                        return <a {...props} target="_blank" rel="noopener noreferrer" />;
                      }
                    }), [projectFiles, onPreview, onOpenTodo]);
  const math = useMath(text);
  const remarkPlugins = useMemo(() => [remarkGfm, ...math.remark, [remarkTodoRefs, { known: todoRefs }]], [math.remark, todoRefs]);
  return <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={math.rehype} skipHtml components={components}>{math.text}</ReactMarkdown>;
});

function ReplyMarkdown({ streaming, children }) {
  const ref = useRef(null);
  useStreamFade(ref, streaming);
  return <div ref={ref} className="agent-chat-markdown" data-streaming={streaming ? "" : undefined}>{children}</div>;
}

// Garde la même référence si rien n'a changé: évite de recalculer tout le fil à chaque rafraîchissement.
const PROMPT_REDRAW_MS = 6000;
const USER_SCROLL_MS = 1500;
const keepIfSame = (next) => (previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next);

const FEED_PAGE = 20;
// Feuille « Plus d'outils » sur grand écran : posée juste au-dessus du compositeur, alignée sur lui.
function toolsAnchor(form) {
  if (!form || typeof window === "undefined" || window.innerWidth < 760) return undefined;
  const box = form.getBoundingClientRect();
  return { "--tools-left": `${Math.round(box.left)}px`, "--tools-width": `${Math.round(Math.min(box.width, 560))}px`, "--tools-bottom": `${Math.round(window.innerHeight - box.top + 8)}px` };
}
// Copie locale plus vieille : on recharge d'abord la fin du fil, la page la plus courte, plutôt que tout ce qui avait été remonté.
const STALE_CACHE_MS = 5 * 60_000;
const RESYNC_SHOWN_MS = 300;

const engineLabel = (selection) => { const id = String(selection).split(":")[0]; return id === "codex" ? "Codex" : id === "claude" ? "Claude" : "Antigravity"; };

export function AgentConversation({ session, connected, api, dictating = false, quotaAlternatives = [], onQuotaMigrate, onSubmit, onForceSubmit, onAutoUnstick, onStop, onRestart, onTerminal, onOpenChanges, agents = [], renderAgentIcon, restarting, onTagTodo, onCreateNote, onDictation, insertRequest, onInsertConsumed, draftStore, held = 0, queued = 0, onClear, gitRepo = false, onOpenTodoRef }) {
  const [quota, setQuota] = useState(null);
  const [accountSwitch, setAccountSwitch] = useState({ busy: false, error: "" });
  const switchToOtherAccount = async () => {
    setAccountSwitch({ busy: true, error: "" });
    try { await api(`/api/sessions/${encodeURIComponent(session.id)}/claude-account`, { method: "POST", body: JSON.stringify({ accountId: "auto" }) }); setAccountSwitch({ busy: false, error: "" }); }
    catch (reason) { setAccountSwitch({ busy: false, error: reason.message }); }
  };
  const [autonomy, setAutonomy] = useState(null);
  const [answeredQuestionIds, setAnsweredQuestionIds] = useState([]);
  const [notQuestions, setNotQuestions] = useState([]);
  const ignoredQuestions = useMemo(() => new Set(notQuestions.map(normalizeQuestion)), [notQuestions]);
  const [dismissedWait, setDismissedWait] = useState(false);
  const [panePrompt, setPanePrompt] = useState(null);
  const [panePromptBusy, setPanePromptBusy] = useState(false);
  const [panePromptError, setPanePromptError] = useState("");
  const [panePromptSent, setPanePromptSent] = useState("");
  useEffect(() => { setPanePrompt(null); setPanePromptSent(""); setPanePromptError(""); }, [session.id]);
  // Téléphone : le sommaire s'ouvre depuis la feuille d'actions du fil (la languette flottante y masquerait le texte).
  useEffect(() => { const open = (event) => { setSidePane(event.detail?.pane || "requests"); setTimelineOpen(true); }; window.addEventListener("noyau:open-timeline", open); return () => window.removeEventListener("noyau:open-timeline", open); }, []);
  useEffect(() => { if (!panePromptSent) return undefined; const timer = setTimeout(() => setPanePromptSent(""), 15000); return () => clearTimeout(timer); }, [panePromptSent]);
  // Le terminal met un instant à fermer le menu: sans ça, un relevé en cours réaffiche la question déjà répondue.
  const answeredPrompt = useRef(null);
  async function answerPanePrompt(option, text = "") {
    setPanePromptBusy(true);
    setPanePromptError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/prompt-answer`, { method: "POST", body: JSON.stringify({ fingerprint: panePrompt.fingerprint, option: option.index, text, labels: panePrompt.options.map((item) => item.label) }) });
      setPanePromptSent(text || option.label);
      if (!panePrompt.multi) answeredPrompt.current = { fingerprint: panePrompt.fingerprint, at: Date.now() };
      setPanePrompt(null);
    } catch (reason) { setPanePromptError(reason.message); refreshNow.current?.(); }
    finally { setPanePromptBusy(false); }
  }
  const feedLimit = useRef(conversationMemory.get(session.id)?.limit || FEED_PAGE); const olderAnchor = useRef(null); const refreshNow = useRef(null);
  const [messagesTotal, setMessagesTotal] = useState(() => conversationMemory.get(session.id)?.total || 0);
  // The server read only the end of a long transcript: scrolling up asks it to read further back.
  const [moreOnServer, setMoreOnServer] = useState(() => conversationMemory.get(session.id)?.more === true);
  const [messages, setMessages] = useState(() => conversationMemory.get(session.id)?.messages || []); const [pendingMessages, setPendingMessages] = useState(() => storedPending(session.id)); const [available, setAvailable] = useState(null); const [partial, setPartial] = useState(() => conversationMemory.get(session.id)?.partial ?? true);
  const [resync, setResync] = useState(null); const resyncTimer = useRef(null);
  const [error, setError] = useState(""); const [submitError, setSubmitError] = useState(""); const [activity, setActivity] = useState(""); const [paneQuotaExhausted, setPaneQuotaExhausted] = useState(false); const [paneError, setPaneError] = useState(null); const [mcpSignIn, setMcpSignIn] = useState(false); const [engineSetup, setEngineSetup] = useState(null); const [draft, setDraft] = useState(""); const [uploading, setUploading] = useState(false); const [dragOver, setDragOver] = useState(false); const dragDepth = useRef(0);
  const [attachments, setAttachments] = useState([]); const [queue, setQueue] = useState([]); const [queuePaused, setQueuePaused] = useState(false); const [markdownPreview, setMarkdownPreview] = useState(false); const [visibleTools, setVisibleTools] = useState(() => readComposerTools()); const [toolOrder, setToolOrder] = useState(() => readComposerOrder()); const [manageToolsOpen, setManageToolsOpen] = useState(false); const [queueTick, setQueueTick] = useState(0); const [agentPicker, setAgentPicker] = useState(false); const [toolsOpen, setToolsOpen] = useState(false); const [agentQuery, setAgentQuery] = useState("");
  useEffect(() => {
    if (!toolsOpen) return undefined;
    const onKey = (event) => { if (event.key !== "Escape" || event.defaultPrevented) return; event.preventDefault(); setToolsOpen(false); setManageToolsOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [toolsOpen]);
  function toggleVisibleTool(key) {
    setVisibleTools((old) => {
      const next = { ...old, [key]: !old[key] };
      try { localStorage.setItem(COMPOSER_TOOLS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }
  const toolSort = useSortable({
    order: toolOrder, grip: ".agent-chat-tool-grip", actions: null, label: (key) => tr(COMPOSER_TOOL_LABELS[key] || key),
    onCommit: (next) => { setToolOrder(next); try { localStorage.setItem(COMPOSER_ORDER_KEY, JSON.stringify(next)); } catch {} },
  });
  const composerToolRow = (key, ghost = false) => {
    const active = Boolean(visibleTools[key]);
    const label = tr(COMPOSER_TOOL_LABELS[key] || key);
    return (
      <>
        <button type="button" className="agent-chat-tool-grip" {...toolSort.gripProps(key, ghost)} aria-label={tr("Déplacer {0}", label)} title={tr("Glisser pour déplacer")}><AppIcon name="grip" size={16}/></button>
        <button type="button" role="switch" tabIndex={ghost ? -1 : 0} aria-checked={active} className={`agent-chat-manage-inline agent-chat-tool-chip${active ? " on" : ""}`} onClick={() => toggleVisibleTool(key)}>
          <span className="agent-chat-tool-switch" aria-hidden="true">{active && <AppIcon name="check" size={12} />}</span>
          <span>{label}</span>
        </button>
      </>
    );
  };
  const input = useRef(null); const inlinePaste = useRef(false); const sendTouch = useRef(null); const scroll = useRef(null); const bottomAnchor = useRef(null); const stick = useRef(true); const drainingRef = useRef(false);
  const timelineListRef = useRef(null); const timelineStick = useRef(true);
  const currentSession = useRef(session.id); currentSession.current = session.id;
  const savedDrafts = useRef(new Map()); const lastInsert = useRef(null); const lastInsertSeq = useRef(0); const store = draftStore || savedDrafts.current;

  const [projectFiles, setProjectFiles] = useState([]);
  const [fileDeliveries, setFileDeliveries] = useState([]);
  const [tools, setTools] = useState([]);
  const [chosenLevel, setDisplayLevel] = useDisplayLevel();
  const [findOpen, setFindOpen] = useState(false);
  // Réglage de l'appareil : pendant que l'agent travaille, Entrée pilote (message lu tout de suite) ou met en file.
  const [busyMode, setBusyModeState] = useState(() => { try { const saved = localStorage.getItem("noyau:busy-send-mode"); return BUSY_MODES.includes(saved) ? saved : "steer"; } catch { return "steer"; } });
  const setBusyMode = (mode) => { setBusyModeState(mode); try { localStorage.setItem("noyau:busy-send-mode", mode); } catch { /* réglage de la session */ } };
  const sectionRef = useRef(null);
  // Pendant une recherche, tout le fil redevient visible pour que rien n'échappe aux résultats.
  const displayLevel = findOpen ? "all" : chosenLevel;
  const [previewingFile, setPreviewingFile] = useState(null);
  const projectId = session.projectId || session.project?.id || "";

  const [forcedIds, setForcedIds] = useState(new Set());
  const [expandedId, setExpandedId] = useState(null);
  const [recaps, setRecaps] = useState({});
  const autoRecaps = useRef(new Map());
  const [showRawText, setShowRawText] = useState({});
  const [timelineOpen, setTimelineOpen] = useState(() => (typeof window !== "undefined" ? window.innerWidth > 900 : true));
  const [narrowSide, setNarrowSide] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.("(max-width: 900px)").matches));
  useEffect(() => { const query = window.matchMedia?.("(max-width: 900px)"); if (!query) return undefined; const sync = () => setNarrowSide(query.matches); query.addEventListener("change", sync); return () => query.removeEventListener("change", sync); }, []);
  // Narrow screens: the summary is a full drawer, opened only on request (never left open from a wider layout).
  useEffect(() => { if (narrowSide) setTimelineOpen(false); }, [narrowSide]);
  const [sidePane, setSidePane] = useState("requests");
  const [todos, setTodos] = useState([]);
  const [tagCaret, setTagCaret] = useState(null);
  const [tagAgents, setTagAgents] = useState([]);
  const [tagIndex, setTagIndex] = useState(0);
  const tag = tagCaret === null ? null : tagAtCaret(draft, tagCaret);
  useEffect(() => {
    if (tag?.kind !== "agent") return;
    let active = true;
    api("/api/agent-tools/agents").then((result) => { if (active) setTagAgents(result.agents || []); }).catch(() => { if (active) setTagAgents([]); });
    return () => { active = false; };
  }, [api, tag?.kind]);
  const [tagSkills, setTagSkills] = useState(null);
  const [addedSkills, setAddedSkills] = useState([]);
  useEffect(() => { setTagSkills(null); setAddedSkills([]); }, [session.id]);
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
    if (tag?.kind !== "skill" || tagSkills) return;
    let active = true;
    api(`/api/sessions/${encodeURIComponent(session.id)}/skills`).then((result) => { if (active) setTagSkills(result.skills || []); }).catch(() => { if (active) setTagSkills([]); });
    return () => { active = false; };
  }, [api, tag?.kind, tagSkills, session.id]);
  useEffect(() => { setTagIndex(0); }, [tag?.kind, tag?.query]);
  const prMentions = usePrMentions({ api, sessionId: session.id, active: gitRepo && tag?.kind === "pr", query: tag?.kind === "pr" ? tag.query : "" });
  const [prPicker, setPrPicker] = useState(false);
  const closePrPicker = useCallback(() => setPrPicker(false), []);
  function insertPr(pr) {
    const reference = prReference(pr);
    updateDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}${reference} `);
    setPrPicker(false);
    requestAnimationFrame(() => input.current?.focus());
  }
  const mentionSources = useMentionSources({ api, sessionId: session.id, active: tag?.kind === "agent", query: tag?.query || "" });
  // « @ » : agents, fichiers du dossier et modèles ; un chemin tapé (« / » ou « . ») met les fichiers en tête.
  function mentionResults(query) {
    const agents = tagAgents.filter((item) => item.sessionId !== session.id && item.assistant !== "shell" && tagMatches(`${item.name} ${item.projectName || ""} ${item.projectName || ""}.${item.name} ${item.id}`, query)).slice(0, 5).map((item) => ({ id: item.id, group: "agent", agent: item, label: item.name, detail: item.projectName || tr("Sans projet"), reference: `@${item.name} (agent Noyau : ${item.id})` }));
    const files = rankFiles(mentionSources.files, query, 6).map((file) => ({ id: `file-${file}`, group: "file", icon: "file", label: file.slice(file.lastIndexOf("/") + 1), detail: file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : tr("Racine du projet"), reference: fileReference(file) }));
    const models = !query ? [] : mentionSources.models.filter((model) => tagMatches(`${model.id} ${model.label} ${model.engineLabel} ${model.label}:${model.engine}`, query)).slice(0, 4).map((model) => ({ id: `model-${model.engine}-${model.id}`, group: "model", icon: "memory", label: model.label, detail: tr("Modèle {0} · cité, sans changer celui de l'agent", model.engineLabel), reference: modelReference(model) }));
    return /[/.]/u.test(query) ? [...files, ...agents, ...models] : [...agents, ...files, ...models];
  }
  const draftChipList = useMemo(() => draftChips(draft, { skillTokens: (tagSkills || []).map((item) => item.token) }), [draft, tagSkills]);
  const tagResults = !tag ? [] : tag.kind === "skill"
    ? (tagSkills || []).filter((item) => tagMatches(`${item.name} ${item.description}`, tag.query)).slice(0, 8).map((item) => ({ id: `skill-${item.name}`, label: `$${item.name}`, detail: item.description || (item.scope === "project" ? tr("Compétence du projet") : tr("Compétence installée")), reference: item.token }))
    : tag.kind === "agent"
    ? mentionResults(tag.query)
    : tag.kind === "pr"
    ? prMentions.map((pr) => ({ id: `pr-${pr.number}`, icon: "swap", label: `#${pr.number}`, detail: [pr.title, pr.state === "MERGED" ? tr("Fusionnée") : pr.state === "CLOSED" ? tr("Fermée") : pr.draft ? tr("Brouillon") : ""].filter(Boolean).join(" · "), reference: prReference(pr) }))
    : todos.filter((item) => tagMatches(`*${String(item.id || "").split("-").pop().slice(-4).toUpperCase()} ${item.text}`, tag.query)).slice(0, 8).map((item) => ({ id: item.id, label: `*${String(item.id || "").split("-").pop().slice(-4).toUpperCase()}`, detail: item.text, reference: `*${String(item.id || "").split("-").pop().slice(-4).toUpperCase()} « ${item.text} »` }));
  function selectTag(item) {
    if (!tag || !item) return;
    const next = replaceTag(draft, tag, item.reference);
    const position = tag.start + item.reference.length + 1;
    updateDraft(next); setTagCaret(null);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(position, position); });
  }

  const loadRecap = useCallback(async (item) => {
    if (!item?.id || !item?.text) return;
    if (recaps[item.id]?.ai) return;

    const instantBullets = item.bullets || fallbackRecap(item.text, item.todo);
    setRecaps((prev) => ({
      ...prev,
      [item.id]: { bullets: prev[item.id]?.bullets || instantBullets, loading: true, ai: false },
    }));

    try {
      const res = await pollAi(api, "/api/agent/recap-prompt", { text: item.text, kind: item.role === "assistant" ? "reply" : "request" });
      if (res?.bullets?.length) {
        if (res.ai) rememberRecap(item.text, res);
        setRecaps((prev) => ({
          ...prev,
          [item.id]: { title: res.title, bullets: res.bullets, ai: res.ai === true, loading: false },
        }));
      }
    } catch {
      setRecaps((prev) => ({ ...prev, [item.id]: { bullets: prev[item.id]?.bullets || instantBullets, ai: false, loading: false } }));
    }
  }, [api, recaps]);

  const loadTodos = useCallback(async () => {
    try {
      const res = await api("/api/todos");
      setTodos(res?.todos || []);
    } catch {
      // Ignorer
    }
  }, [api]);

  useEffect(() => {
    loadTodos();
    const onTodosChanged = () => loadTodos();
    window.addEventListener("noyau:todos", onTodosChanged);
    return () => window.removeEventListener("noyau:todos", onTodosChanged);
  }, [loadTodos]);

  useEffect(() => {
    loadTodos();
  }, [session.agentStatus?.state, timelineOpen, sidePane, loadTodos]);

  // Clé texte : la même liste ne doit pas réanalyser tous les messages à chaque rechargement des tâches.
  const todoRefKey = todos.flatMap((todo) => [todoRef(todo.id), todo.ref ? String(todo.ref).toUpperCase() : null].filter(Boolean)).sort().join(",");
  const todoRefs = useMemo(() => new Set(todoRefKey ? todoRefKey.split(",") : []), [todoRefKey]);
  const openTodoRef = useCallback((ref) => {
    if (onOpenTodoRef) return onOpenTodoRef(ref);
    const todo = todos.find((item) => todoRef(item.id) === ref || String(item.ref || "").toUpperCase() === ref);
    if (todo) openTodoInView({ ...todo, ref });
  }, [onOpenTodoRef, todos]);

  const openTodoInView = useCallback((todo) => {
    if (!todo) return;
    try {
      sessionStorage.setItem("noyau-target-todo", JSON.stringify({
        id: todo.id,
        ref: todo.ref,
        status: todo.status,
        folderId: todo.folderId || null,
      }));
    } catch {}
    window.dispatchEvent(
      new CustomEvent("noyau:navigate-todo", {
        detail: {
          id: todo.id,
          ref: todo.ref,
          status: todo.status,
          folderId: todo.folderId || null,
        },
      })
    );
  }, []);

  const toggleTodo = useCallback(async (todo) => {
    if (!todo?.id) return;
    const nextStatus = todo.status === "done" ? "todo" : "done";
    try {
      await api(`/api/todos/${encodeURIComponent(todo.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      setTodos((prev) => prev.map((t) => (t.id === todo.id ? { ...t, status: nextStatus } : t)));
      window.dispatchEvent(new Event("noyau:todos"));
    } catch (err) {
      noyauAlert(err.message || tr("Erreur mise à jour tâche"));
    }
  }, [api]);

  function handleForceSend(msg) {
    if (!msg?.id || forcedIds.has(msg.id)) return;
    setForcedIds((prev) => new Set([...prev, msg.id]));
    onForceSubmit?.(msg.sent || msg.text);
  }

  const scrollToMessage = useCallback((id) => {
    if (!scroll.current || !id) return;
    stick.current = false;
    const allArticles = scroll.current.querySelectorAll("article[data-chat-id]");
    let target = null;
    for (const art of allArticles) {
      if (art.getAttribute("data-chat-id") === String(id)) {
        target = art;
        break;
      }
    }
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.remove("highlight-targeted");
      void target.offsetWidth;
      target.classList.add("highlight-targeted");
      setTimeout(() => {
        target.classList.remove("highlight-targeted");
      }, 1000);
    }
  }, []);



  const loadProjectFiles = useCallback(async () => {
    try {
      // Sans projet, seuls ses dépôts comptent (fileDeliveries) : lister tous les projets coûtait cher et mélangeait les fichiers.
      const ids = projectId ? [projectId] : [];
      if (!ids.length) { setProjectFiles(keepIfSame([])); return; }
      const lists = await Promise.all(ids.map((id) => api(`/api/projects/${encodeURIComponent(id)}/files`).then((res) => (res.files || []).map((file) => ({ ...file, projectId: id })), () => [])));
      setProjectFiles(keepIfSame(lists.flat()));
    } catch {
      // Ignorer
    }
  }, [projectId, api]);

  useEffect(() => {
    loadProjectFiles();
    const onFilesChanged = () => loadProjectFiles();
    window.addEventListener("noyau:files", onFilesChanged);
    return () => window.removeEventListener("noyau:files", onFilesChanged);
  }, [loadProjectFiles]);

  // Nouveau dépôt de cet agent: on rafraîchit la liste, pas à chaque message reçu.
  const deliveryKey = fileDeliveries.map((file) => `${file.projectId}/${file.name}`).join("|");
  useEffect(() => { if (deliveryKey) loadProjectFiles(); }, [deliveryKey, loadProjectFiles]);

  // Citation: la selection en cours si elle est dans ce message, sinon le debut du message.
  function quoteMessage(message) {
    const selected = String(window.getSelection?.()?.toString() || "").trim();
    const body = selected && String(message.text).includes(selected.slice(0, 40)) ? selected : String(message.text || "").trim();
    const short = body.length > 600 ? `${body.slice(0, 597)}…` : body;
    const author = message.direction === "in" ? tr("Moi") : session.name;
    const quote = `> **${author}** :\n${short.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    setDraft((old) => { const next = `${quote}${old || ""}`; store.set(session.id, { ...(store.get(session.id) || {}), draft: next }); return next; });
    requestAnimationFrame(() => { const node = input.current; if (node) { node.focus(); node.selectionStart = node.selectionEnd = node.value.length; } });
  }

  const composeForm = useRef(null);
  // Brouillon repris de la réserve : ajouté au texte en cours, pièces jointes fusionnées.
  function restoreStashed(entry) {
    const text = draft.trim() ? `${draft.replace(/\s+$/u, "")}\n\n${entry.text}` : entry.text;
    updateDraft(text);
    updateAttachments((old) => [...old, ...(entry.attachments || []).filter((file) => !old.some((item) => item.path === file.path))]);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(text.length, text.length); });
  }
  function updateDraft(value) { setDraft(value); store.set(session.id, { ...(store.get(session.id) || {}), draft: value }); }
  function updateAttachments(value) { setAttachments((old) => { const next = typeof value === "function" ? value(old) : value; store.set(session.id, { ...(store.get(session.id) || {}), attachments: next }); return next; }); }
  function updateQueue(value) { setQueue((old) => { const next = typeof value === "function" ? value(old) : value; store.set(session.id, { ...(store.get(session.id) || {}), queue: next }); return next; }); }
  function updateQueuePaused(value) { setQueuePaused((old) => { const next = typeof value === "function" ? value(old) : Boolean(value); store.set(session.id, { ...(store.get(session.id) || {}), queuePaused: next }); return next; }); }

  const lastUserScroll = useRef(0); const touching = useRef(false);
  const noteUserScroll = () => { lastUserScroll.current = Date.now(); };
  useLayoutEffect(() => { stick.current = true; if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [session.id]);
  // Tout ce qui change la hauteur (agent, image, carte de fichier, clavier) suit le bas, sans dépendre du nombre de messages.
  useEffect(() => {
    const feed = scroll.current;
    if (!feed) return undefined;
    // Once per frame (still before paint): reading scrollHeight on each mutation batch forced a layout of the whole thread.
    let frame = 0;
    const follow = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (stick.current && !touching.current) feed.scrollTop = feed.scrollHeight; }); };
    const mutations = new MutationObserver(follow);
    mutations.observe(feed, { childList: true, subtree: true, characterData: true });
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(follow) : null;
    resize?.observe(feed);
    feed.addEventListener("load", follow, true);
    return () => { cancelAnimationFrame(frame); mutations.disconnect(); resize?.disconnect(); feed.removeEventListener("load", follow, true); };
  }, []);

  function scrollToBottom(smooth = false) {
    stick.current = true;
    if (scroll.current) {
      if (smooth && typeof scroll.current.scrollTo === "function") {
        scroll.current.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" });
      } else {
        scroll.current.scrollTop = scroll.current.scrollHeight;
      }
    }
    if (bottomAnchor.current?.scrollIntoView) {
      try {
        bottomAnchor.current.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "end" });
      } catch {}
    }
  }

  function registerPendingPrompt(rawText, { force = false } = {}) {
    setPaneQuotaExhausted(false); setMcpSignIn(false);
    const text = parseDelegate(rawText).text;
    const existingCount = messages.filter((m) => m.direction === "in" && m.text?.trim() === text.trim()).length;
    const newMsg = {
      id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      direction: "in",
      from: tr("Vous"),
      text,
      at: new Date().toISOString(),
      pending: true,
      createdAt: Date.now(),
      existingCount,
      // Exact text typed into the CLI (delegation wrapper included): "send now" and automatic resend must retype this.
      ...(rawText !== text ? { sent: rawText } : {}),
    };
    setPendingMessages((old) => keepPending(session.id, [...old, { ...newMsg, existingCount: existingCount + old.filter((item) => item.text?.trim() === text.trim()).length }]));
    if (force && onForceSubmit) {
      setForcedIds((prev) => new Set([...prev, newMsg.id]));
      onForceSubmit(rawText);
    } else {
      onSubmit(rawText, newMsg.id);
    }
    scrollToBottom(false);
    requestAnimationFrame(() => {
      scrollToBottom(false);
      setTimeout(() => scrollToBottom(false), 50);
      setTimeout(() => scrollToBottom(false), 220);
    });
  }

  useEffect(() => {
    const saved = store.get(session.id);
    setDraft(saved?.draft || "");
    setAttachments(saved?.attachments || []);
    setQueue(saved?.queue || []);
    setQueuePaused(Boolean(saved?.queuePaused));
    setMarkdownPreview(false);
    setMessages(conversationMemory.get(session.id)?.messages || []);
    setMessagesTotal(conversationMemory.get(session.id)?.total || 0);
    setMoreOnServer(conversationMemory.get(session.id)?.more === true);
    feedLimit.current = conversationMemory.get(session.id)?.limit || FEED_PAGE;
    olderAnchor.current = null;
    setAnsweredQuestionIds([]);
    setQuota(null);
    setAutonomy(null);
    setPendingMessages(storedPending(session.id));
    setAvailable(conversationMemory.get(session.id)?.available ?? null);
    setPartial(conversationMemory.get(session.id)?.partial ?? true);
    setError("");
    setSubmitError("");
    // Le détail du travail en cours reste affiché au retour sur la conversation, en attendant le relevé suivant.
    setActivity(conversationMemory.get(session.id)?.activity || "");
    setSubagents(conversationMemory.get(session.id)?.subagents || []);
    setPaneQuotaExhausted(false); setMcpSignIn(false);
    setTools([]);
    setAgentPicker(false);
    setAgentQuery("");
    stick.current = true;
  }, [session.id, store]);

  useEffect(() => {
    const failed = (event) => { const detail = event.detail || {}; if (detail.sessionId !== session.id) return; if (detail.text) { setDraft((old) => { const next = old ? `${detail.text}\n\n${old}` : detail.text; store.set(session.id, { ...(store.get(session.id) || {}), draft: next }); return next; }); setPendingMessages((old) => keepPending(session.id, old.filter((item) => item.text !== detail.text))); } setSubmitError(tr("Envoi au terminal échoué. Vérifiez le terminal avant de renvoyer.")); };
    const written = (event) => {
      const detail = event.detail || {};
      if (session.assistant !== "antigravity" || detail.sessionId !== session.id || !detail.id) return;
      setPendingMessages((old) => keepPending(session.id, old.map((item) => item.id === detail.id ? { ...item, terminalSent: true } : item)));
    };
    // A share sent from the OS share sheet lands in this agent's queue while the conversation is open.
    const queued = (event) => { if (event.detail?.sessionId === session.id) setQueue(store.get(session.id)?.queue || []); };
    window.addEventListener("noyau:submit-failed", failed);
    window.addEventListener("noyau:submit-written", written);
    window.addEventListener("noyau:conversation-queue-changed", queued);
    return () => { window.removeEventListener("noyau:submit-failed", failed); window.removeEventListener("noyau:submit-written", written); window.removeEventListener("noyau:conversation-queue-changed", queued); };
  }, [session.id, session.assistant, store]);

  useEffect(() => {
    if (!insertRequest || insertRequest.sessionId !== session.id || lastInsert.current === insertRequest.id) return;
    lastInsert.current = insertRequest.id;
    // Numbered chunks (dictation) are applied once each, even if a request is seen again with more chunks.
    const chunks = insertRequest.chunks ? insertRequest.chunks.filter((chunk) => chunk.seq > lastInsertSeq.current) : [insertRequest];
    if (insertRequest.chunks?.length) lastInsertSeq.current = Math.max(lastInsertSeq.current, ...insertRequest.chunks.map((chunk) => chunk.seq));
    const text = chunks.map((chunk) => chunk.text || "").join("");
    if (text) setDraft((old) => { const next = `${old}${old && !/\s$/.test(old) ? " " : ""}${text}`; store.set(session.id, { ...(store.get(session.id) || {}), draft: next }); return next; });
    if (insertRequest.attachments?.length) updateAttachments((old) => [...old, ...insertRequest.attachments]);
    // Dictated text must not focus the field: on a phone that opens the keyboard over the voice panel.
    if (chunks.some((chunk) => chunk.focus !== false)) input.current?.focus();
    if (chunks.some((chunk) => chunk.submit)) setDictatedSubmit((tick) => tick + 1);
    onInsertConsumed?.(insertRequest.id);
  }, [insertRequest, session.id, store, onInsertConsumed]);

  // A spoken send command submits once the dictated text is in the draft, through the same path as the send button.
  const [dictatedSubmit, setDictatedSubmit] = useState(0);
  useEffect(() => {
    if (!dictatedSubmit) return;
    const form = composeForm.current;
    if (form?.requestSubmit) form.requestSubmit();
    else send();
  }, [dictatedSubmit]); // eslint-disable-line react-hooks/exhaustive-deps

  const agentStateRef = useRef(session.agentStatus?.state);
  agentStateRef.current = session.agentStatus?.subagents ? "working" : session.agentStatus?.state;
  // Message envoyé pas encore vu : relevé à chaque tick (3,5 s) au lieu d'un sur trois, pour confirmer vite un blocage.
  const awaitingRef = useRef(false);
  awaitingRef.current = pendingMessages.some((item) => !item.queuedItem);
  useEffect(() => {
    let alive = true; let pending = false; let again = false; let failures = 0; let retry = null;
    const cached = conversationMemory.get(session.id);
    const cachedMessages = cached?.messages || [];
    if (cached && Date.now() - (cached.savedAt || 0) > STALE_CACHE_MS) feedLimit.current = FEED_PAGE;
    // Tant que le premier relevé n'est pas arrivé, le fil vient de la copie locale : on le dit au lieu de laisser croire à un fil figé.
    let syncing = cachedMessages.length ? Date.now() : 0;
    clearTimeout(resyncTimer.current);
    setResync(syncing ? { phase: "syncing" } : null);
    const settle = (serverList) => {
      const shown = Date.now() - syncing > RESYNC_SHOWN_MS; syncing = 0;
      const count = newMessageCount(cachedMessages, serverList);
      const next = count ? { phase: "new", count } : shown ? { phase: "done" } : null;
      setResync(next);
      if (next) resyncTimer.current = setTimeout(() => setResync(null), count ? 6000 : 1400);
    };
    async function refresh() {
      if (pending) { again = true; return; } pending = true;
      const limit = feedLimit.current;
      const startedAt = Date.now();
      try {
        // Sans delai maximum, une requete muette (reseau mobile, serveur charge) bloquait tous les releves suivants: le fil ne bougeait plus.
        const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/conversation?limit=${limit}`, { signal: AbortSignal.timeout?.(15000) });
        // Réponse partie avant une remontée: plus courte, elle ferait sauter le fil.
        if (alive && limit !== feedLimit.current) again = true;
        else if (alive) {
          const serverList = result.messages || [];
          setMessages(keepIfSame(serverList));
          if (syncing) settle(serverList);
          setMessagesTotal(result.total ?? serverList.length);
          setMoreOnServer(result.more === true);
          rememberConversation(session.id, { messages: serverList, available: result.available, partial: result.partial !== false, more: result.more === true, limit, total: result.total ?? serverList.length, activity: result.activity || "", subagents: Array.isArray(result.subagents) ? result.subagents.slice(0, 20) : [] });
          requestAnimationFrame(() => { olderAnchor.current = null; });
          setAvailable(result.available);
          setPartial(result.partial !== false);
          setActivity(result.activity || "");
          setPaneQuotaExhausted(result.paneQuotaExhausted === true); setPaneError(keepIfSame(result.paneError || null)); setMcpSignIn(result.mcpSignIn === true); setEngineSetup(result.engineSetup || null);
          setQuota(keepIfSame(result.quota || null));
          setAutonomy(keepIfSame(result.autonomy || null));
          setSubagents(keepIfSame(Array.isArray(result.subagents) ? result.subagents : []));
          setContextEvents(keepIfSame(Array.isArray(result.contextEvents) ? result.contextEvents : []));
          setContextTransition(keepIfSame(result.contextTransition || null));
          const answered = answeredPrompt.current;
          const justAnswered = answered?.fingerprint === result.panePrompt?.fingerprint && Date.now() - answered?.at < PROMPT_REDRAW_MS;
          setPanePrompt(keepIfSame(justAnswered ? null : result.panePrompt || null));
          setAddedSkills(keepIfSame(Array.isArray(result.addedSkills) ? result.addedSkills : []));
          setFileDeliveries(keepIfSame(Array.isArray(result.fileDeliveries) ? result.fileDeliveries : []));
          setTools(keepIfSame(Array.isArray(result.tools) ? result.tools : []));
          if (result.contextTransition) setLocalTransition(null);
          setError(""); failures = 0;
          // Au-delà de 30 min, un message encore « en cours » ne partira plus : on le retire même sans rechargement.
          // Chaque relevé qui ne contient pas un message envoyé compte comme un signal de blocage (shared/submit-watch.js).
          setPendingMessages((prev) => prev.length ? keepPending(session.id, countFreshChecks(pendingAfterRefresh(prev, serverList).filter((item) => Date.now() - (item.createdAt || 0) < PENDING_TTL), startedAt)) : prev);
        }
      } catch (reason) {
        olderAnchor.current = null;
        // Un releve lent ou perdu est rattrape au suivant: on ne l'affiche qu'apres 3 echecs de suite, en clair.
        failures += 1;
        const timeout = reason?.name === "TimeoutError" || reason?.name === "AbortError" || /timed out|aborted/i.test(reason?.message || "");
        if (alive && failures >= 3) setError(timeout ? tr("Connexion lente : la conversation se met à jour dès que le serveur répond.") : reason.message);
        // Premier relevé perdu : nouvel essai rapide, sans attendre le rythme lent du repos (jusqu'à 10 s).
        if (alive && syncing && failures < 3) { clearTimeout(retry); retry = setTimeout(() => void refresh(), 1200 * failures); }
        if (alive && syncing && failures >= 3) { syncing = 0; setResync(null); }
      }
      finally { pending = false; if (again && alive) { again = false; void refresh(); } }
    }
    refreshNow.current = refresh;
    // Onglet caché: aucun relevé. Agent au repos: un relevé sur trois suffit.
    let tick = 0;
    const poll = () => { tick += 1; if (document.visibilityState === "hidden") return; if (agentStateRef.current !== "working" && !awaitingRef.current && tick % 3 !== 0) return; void refresh(); };
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    refresh(); const timer = setInterval(poll, 3500); return () => { alive = false; clearInterval(timer); clearTimeout(retry); clearTimeout(resyncTimer.current); document.removeEventListener("visibilitychange", onVisible); };
  }, [session.id, api]);

  useEffect(() => { setDismissedWait(false); }, [session.id, session.agentStatus?.state]);
  // Changement d'état (fin de tâche, attente): relevé immédiat malgré le rythme lent au repos.
  // Only on a real change: on opening, the first read is already on its way and a second one would render it twice.
  const seenState = useRef(`${session.id}|${session.agentStatus?.state}`);
  useEffect(() => {
    const key = `${session.id}|${session.agentStatus?.state}`;
    const changed = seenState.current !== key && seenState.current.startsWith(`${session.id}|`);
    seenState.current = key;
    if (changed) refreshNow.current?.();
  }, [session.id, session.agentStatus?.state]);
  useEffect(() => {
    const onCleared = (event) => {
      if (event.detail?.sessionId === session.id) {
        conversationMemory.delete(session.id);
        persistConversations();
        setMessages([]);
        setMessagesTotal(0);
        setPendingMessages([]);
        setAvailable(true);
        refreshNow.current?.();
      }
    };
    window.addEventListener("noyau:conversation-cleared", onCleared);
    return () => window.removeEventListener("noyau:conversation-cleared", onCleared);
  }, [session.id]);

  const displayMessages = useMemo(() => {
    // Rang absolu: l'identifiant d'un message ne change pas quand on en charge d'autres au-dessus.
    const offset = Math.max(0, messagesTotal - messages.length);
    return mergePendingTimeline(messages, [...pendingMessages, ...queue.map((item, index) => ({ id: item.id || `queued-${index}`, direction: "in", from: tr("Vous"), text: parseDelegate(item.text).text, at: item.createdAt, queuedItem: true, queueIndex: index }))]).map((m, idx) => ({
      ...m,
      ...(m.direction === "in" && typeof m.text === "string" ? stripPlanInstruction(m.text) : {}),
      stableId: m.id || `msg-${m.direction || "u"}-${idx + offset}-${String(m.at ?? "").replace(/[^a-zA-Z0-9]/g, "_")}`,
    }));
  }, [messages, pendingMessages, messagesTotal, queue]);

  useEffect(() => {
    if (stick.current) {
      scrollToBottom();
    }
  }, [displayMessages.length, session.agentStatus?.state, queue.length, activity, panePrompt?.fingerprint]);

  const scrollTimelineToBottom = useCallback(() => {
    if (timelineListRef.current) {
      timelineListRef.current.scrollTop = timelineListRef.current.scrollHeight;
    }
  }, []);

  useEffect(() => {
    timelineStick.current = true;
    const raf = requestAnimationFrame(() => {
      scrollTimelineToBottom();
      setTimeout(scrollTimelineToBottom, 80);
    });
    return () => cancelAnimationFrame(raf);
  }, [session.id, scrollTimelineToBottom]);

  useEffect(() => {
    if (timelineStick.current) {
      const raf = requestAnimationFrame(scrollTimelineToBottom);
      return () => cancelAnimationFrame(raf);
    }
  }, [displayMessages.length, timelineOpen, scrollTimelineToBottom]);

  // Dépilement automatique dès que l'agent redevient disponible (sauf file en pause)
  useEffect(() => {
    if (!queuePaused && !["working", "limited"].includes(session.agentStatus?.state) && !session.agentStatus?.blocked && connected && queue.length > 0 && !pendingMessages.length && !drainingRef.current) {
      drainingRef.current = true;
      const nextItem = queue[0];
      updateQueue((old) => old.slice(1));
      registerPendingPrompt(nextItem.text);
      setTimeout(() => { drainingRef.current = false; setQueueTick((tick) => tick + 1); }, 1200);
    }
  }, [queuePaused, session.agentStatus?.state, session.agentStatus?.blocked, connected, queue.length, onSubmit, messages, pendingMessages.length, queueTick]);

  function removeAttachment(index) {
    updateAttachments((old) => { const gone = old[index]; if (gone?.preview) URL.revokeObjectURL(gone.preview); return old.filter((_, n) => n !== index); });
  }
  async function addFiles(files, meta = {}) {
    if (!files.length || uploading) return; const uploadSession = session.id; setUploading(true); setError("");
    try {
      for (const file of files) {
        if (file.size > 500 * 1024 * 1024) throw new Error(tr("Fichier trop volumineux (maximum 500 Mo)."));
        const form = new FormData(); form.append("file", file); form.append("sessionId", session.id);
        const result = await api("/api/uploads/file", { method: "POST", body: form });
        if (currentSession.current !== uploadSession) break;
        // Miniature locale des images : l'adresse blob vit le temps de la page, libérée au retrait.
        const preview = /^image\//.test(file.type) && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
        updateAttachments((old) => [...old, { name: file.name, path: result.path, ...(preview ? { preview } : {}), ...(meta.pasted ? { pasted: meta.pasted } : {}) }]);
      }
    } catch (reason) { setError(reason.message); } finally { setUploading(false); }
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

  function cancelQueueItem(index) {
    updateQueue((old) => old.filter((_, i) => i !== index));
  }

  function sendQueueItemNow(index) {
    const item = queue[index];
    if (!item) return;
    updateQueue((old) => old.filter((_, i) => i !== index));
    registerPendingPrompt(item.text, { force: agentBusy });
  }

  function enqueueDraft() {
    const attachmentText = attachments.map((file) => tr("Fichier joint : {0}", file.path)).join("\n");
    const request = [draft.trim(), attachmentText].filter(Boolean).join("\n\n");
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

  const slashCommandsFor = useMemo(() => slashSuggestions(session.assistant, "/"), [session.assistant]);
  const slashResults = useMemo(() => slashSuggestions(session.assistant, draft), [session.assistant, draft]);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashClosed, setSlashClosed] = useState("");
  const [commandNotice, setCommandNotice] = useState("");
  useEffect(() => { setSlashIndex(0); }, [draft]);
  useEffect(() => { if (!commandNotice) return undefined; const timer = setTimeout(() => setCommandNotice(""), 6000); return () => clearTimeout(timer); }, [commandNotice]);
  const slashOpen = slashResults.length > 0 && slashClosed !== draft;
  function selectSlash(item) { updateDraft(`${item.name}${item.args ? " " : ""}`); input.current?.focus(); }

  function send(event) {
    event?.preventDefault?.();
    const attachmentText = attachments.map((file) => tr("Fichier joint : {0}", file.path)).join("\n");
    const request = [draft.trim(), attachmentText].filter(Boolean).join("\n\n");
    const quoted = replyTo && request ? quoteReply(replyTo, request) : request;
    const planned = planFirst && !delegating && quoted ? planRequest(quoted) : quoted;
    const text = delegating && quoted ? delegateMessage(quoted) : planned;
    if (!text || text.length > COMPOSER_LIMIT || !connected || uploading) return;
    // Commande du CLI (/btw, /model…) : envoyée telle quelle, sans plan, citation ni bulle « Envoi en cours ».
    if (isSlashCommand(draft) && !attachments.length && slashCommandsFor.length) {
      setSubmitError(""); setReplyTo(null); setDelegating(false);
      onSubmit(draft.trim(), `command-${Date.now()}`);
      setCommandNotice(draft.trim().split(/\s/)[0]);
      updateDraft("");
      return;
    }
    // Un menu est ouvert: le texte tapé ici répond au champ libre au lieu de se perdre dans le menu.
    const freeOption = panePrompt?.options.find((option) => option.freeText);
    if (freeOption && request && !delegating) {
      void answerPanePrompt(freeOption, request);
      updateDraft("");
      return;
    }
    input.current?.blur();
    setSubmitError("");
    setDelegating(false);
    setReplyTo(null);
    registerPendingPrompt(text);
    updateDraft("");
    updateAttachments([]);
  }

  const quotaExhausted = conversationQuotaExhausted({ session, messages, activity, quota, paneQuotaExhausted, pending: pendingMessages.length > 0 });
  // The limit line is still on screen but a fresh reading shows quota again: offer to pick the task back up.
  const quotaBack = !quotaExhausted && (session.canEdit !== false || session.canDrive) && !pendingMessages.length && (session.agentStatus?.state === "limited" || paneQuotaExhausted);
  const resumeAfterQuota = () => registerPendingPrompt(tr("Le quota est de nouveau disponible. Reprends la tâche interrompue là où tu t'étais arrêté."));
  const [fallback, setFallback] = useState(null);
  useEffect(() => {
    let active = true;
    setFallback(null);
    if (!quotaExhausted || session.assistant !== "claude") return () => { active = false; };
    // Re-asked while the banner shows: another account's quota can come back or be read later.
    const check = () => api(`/api/sessions/${encodeURIComponent(session.id)}/claude-account-fallback`).then((result) => { if (active) setFallback((current) => (current?.available === result?.available && current?.autoSwitch === result?.autoSwitch ? current : result)); }).catch(() => {});
    check();
    const timer = setInterval(check, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [quotaExhausted, session.id, session.assistant, api]);

  // Détection du dernier message utilisateur envoyé pour lequel l'agent travaille actuellement
  const [contextEvents, setContextEvents] = useState([]);
  const [contextTransition, setContextTransition] = useState(null);
  const [localTransition, setLocalTransition] = useState(null);
  const transitionCandidate = contextTransition || localTransition;
  const transition = transitionCandidate && !contextEvents.some((event) => event.kind === transitionCandidate.kind && (event.kind !== "switch" || (event.from === transitionCandidate.from && event.to === transitionCandidate.to)) && (typeof event.at === "number" ? event.at : Date.parse(event.at || "")) >= Date.parse(transitionCandidate.startedAt || "")) ? transitionCandidate : null;
  const { main: splitMessages, exchanges: receivedExchanges, founderMessages } = useMemo(() => splitInterAgent(hideMarkedCommands(displayMessages, contextEvents)), [displayMessages, contextEvents]);
  const contextFeed = useMemo(() => mergeContextEvents(splitMessages, transition ? [...contextEvents, { ...transition, at: transition.startedAt, loading: true }] : contextEvents), [splitMessages, contextEvents, transition]);
  const shownTools = useMemo(() => visibleCalls(tools, displayLevel), [tools, displayLevel]);
  const [openTurns, setOpenTurns] = useState(() => new Set());
  useEffect(() => { setOpenTurns(new Set()); }, [session.id]);
  const toggleTurn = useCallback((id) => setOpenTurns((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; }), []);
  const feedMessages = useMemo(() => foldTurns(visibleMessages(mergeToolGroups(contextFeed, shownTools), displayLevel), { open: openTurns, disabled: findOpen || displayLevel === "zen" }), [contextFeed, shownTools, displayLevel, openTurns, findOpen]);
  const toolRunning = shownTools.some((call) => call.status === "running");
  // Pièces jointes = dépôts réels de CET agent. Chercher les noms de fichiers dans le texte rattachait ceux des autres agents.
  const messageFiles = useMemo(() => {
    const delivered = attachFileDeliveries(splitMessages, fileDeliveries, projectFiles);
    return new Map(splitMessages.filter((message) => message.direction === "out").map((message) => [message.stableId, mergeFiles([], delivered.get(message.stableId))]));
  }, [splitMessages, fileDeliveries, projectFiles]);
  // Le serveur n'envoie que les derniers messages: 20 de plus à chaque remontée.
  const olderMessages = Math.max(0, messagesTotal - messages.length) || (moreOnServer && messages.length >= feedLimit.current ? FEED_PAGE : 0);
  const showOlder = () => {
    if (!olderMessages || olderAnchor.current !== null) return;
    olderAnchor.current = scroll.current?.scrollHeight ?? 0;
    feedLimit.current += FEED_PAGE;
    stick.current = false;
    refreshNow.current?.();
  };
  useLayoutEffect(() => {
    if (olderAnchor.current === null || !scroll.current) return;
    scroll.current.scrollTop += scroll.current.scrollHeight - olderAnchor.current;
    olderAnchor.current = null;
  }, [messages]);
  const agentBusy = ["working", "limited"].includes(session.agentStatus?.state);
  // Dernière réponse de l'agent pendant qu'il travaille : c'est elle qui s'écrit.
  const streamingId = agentBusy ? feedMessages.findLast((message) => message.direction === "out" && typeof message.text === "string")?.stableId ?? null : null;
  const lastUserMsgIndex = feedMessages.map((m) => m.queuedItem ? null : m.direction).lastIndexOf("in");
  const isWorkingOnLastMsg = session.agentStatus?.state === "working" && lastUserMsgIndex !== -1 && lastUserMsgIndex > feedMessages.map((m) => (m.final === false ? "note" : m.direction)).lastIndexOf("out");
  const [stopping, setStopping] = useState(false);
  useEffect(() => { if (!stopping) return undefined; const timer = setTimeout(() => setStopping(false), 8000); return () => clearTimeout(timer); }, [stopping]);
  useEffect(() => { if (session.agentStatus?.state !== "working") setStopping(false); }, [session.agentStatus?.state]);
  const [freshBusy, setFreshBusy] = useState(false);
  const [delegating, setDelegating] = useState(false);
  const planKey = `noyau:plan-first:${session.id}`;
  const [planFirst, setPlanFirstState] = useState(() => { try { return localStorage.getItem(planKey) === "1"; } catch { return false; } });
  useEffect(() => { try { setPlanFirstState(localStorage.getItem(planKey) === "1"); } catch { setPlanFirstState(false); } }, [planKey]);
  const setPlanFirst = (on) => { setPlanFirstState(on); try { if (on) localStorage.setItem(planKey, "1"); else localStorage.removeItem(planKey); } catch {} };
  const awaitingPlan = session.agentStatus?.state !== "working" && !pendingMessages.length && !queue.length && planAwaiting(displayMessages);
  function approvePlan() {
    if (!connected) return;
    stick.current = true;
    registerPendingPrompt(PLAN_APPROVED);
  }
  const [replyTo, setReplyTo] = useState(null);
  // « Modifier à partir d'ici » : le prochain envoi repart juste avant ce message, la suite est écartée.
  const [rewinding, setRewinding] = useState(null);
  // Composeur compact au téléphone : une ligne au repos, la barre d'outils revient au focus ou dès qu'il y a un brouillon.
  const [composerFocused, setComposerFocused] = useState(false);
  const composerBlurTimer = useRef(0);
  useEffect(() => () => clearTimeout(composerBlurTimer.current), []);
  // Seul le champ déplie : un bouton qui prend le focus ne doit pas bouger sous le doigt avant son clic.
  const composerFocus = (event) => { clearTimeout(composerBlurTimer.current); if (event.target.tagName === "TEXTAREA") setComposerFocused(true); };
  // Délai : le tap sur un outil fait perdre le focus avant le clic, la barre ne doit pas se replier entre les deux.
  const composerBlur = (event) => { if (event.currentTarget.contains(event.relatedTarget)) return; clearTimeout(composerBlurTimer.current); composerBlurTimer.current = setTimeout(() => setComposerFocused(false), 250); };
  const [rewindBusy, setRewindBusy] = useState(false);
  useEffect(() => { setDelegating(false); setReplyTo(null); setRewinding(null); }, [session.id]);
  function startRewind(message) {
    setReplyTo(null); setDelegating(false); setSubmitError("");
    setRewinding({ at: message.at, text: message.text });
    updateDraft(message.text);
    requestAnimationFrame(() => { const field = input.current; if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); } });
  }
  const rewindCut = rewinding ? stamp(rewinding.at) : null;
  // Prochain prompt suggéré : seulement compositeur vide, agent au repos, dernière ligne du fil = réponse finale.
  const lastMain = splitMessages.filter((message) => !(message.direction === "in" && message.kind === "incident")).at(-1);
  const answerKey = lastMain?.direction === "out" && lastMain.final !== false && !lastMain.pending ? `${lastMain.at}:${String(lastMain.text || "").length}` : null;
  const { suggestion: nextPrompt, dismiss: dismissNextPrompt } = useNextPrompt({ api, sessionId: session.id, answerKey, enabled: !draft && !attachments.length && !agentBusy && !queue.length && !rewinding && !replyTo && !delegating && session.assistant !== "shell" });
  const actionsRow = useRef(null);
  const compactActions = useFitRow(actionsRow, [Boolean(draft.trim() || attachments.length), agentBusy, busyMode, Boolean(nextPrompt && !draft), queue.length > 0, planFirst, delegating, Boolean(gitRepo), agents.length > 1, draft.length > COMPOSER_LIMIT * 0.8, Object.entries(visibleTools).filter(([, v]) => v).map(([k]) => k).join(",")].join("|"));
  async function submitRewind() {
    const attachmentText = attachments.map((file) => tr("Fichier joint : {0}", file.path)).join("\n");
    const text = [draft.trim(), attachmentText].filter(Boolean).join("\n\n");
    if (!text || text.length > COMPOSER_LIMIT || uploading || rewindBusy || !rewinding) return;
    setRewindBusy(true); setSubmitError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/rewind`, { method: "POST", body: JSON.stringify({ at: rewinding.at, original: rewinding.text, text }) });
      setRewinding(null); updateDraft(""); updateAttachments([]);
      input.current?.blur(); stick.current = true;
      void refreshNow.current?.();
    } catch (reason) {
      setSubmitError(reason?.message || tr("Impossible de reprendre la conversation à ce message."));
    } finally { setRewindBusy(false); }
  }
  function replyToQuestion(question) {
    setReplyTo(question);
    if (window.innerWidth <= 800) setTimelineOpen(false);
    input.current?.focus();
  }
  function answerQuestion(question, answer) {
    if (!connected) return;
    const text = quoteReply(question, answer);
    stick.current = true;
    registerPendingPrompt(text);
  }
  async function startFresh() {
    if (!(await noyauConfirm(tr("Relancer {0} sur un contexte propre ? Il reprend seul ce qu'il faisait et ce qui reste à faire ; sa mémoire, ses demandes et l'historique affiché sont conservés.", session.name), { confirmLabel: tr("Relancer") }))) return;
    setFreshBusy(true);
    setLocalTransition({ kind: "fresh", sessionId: session.id });
    try { await api(`/api/sessions/${encodeURIComponent(session.id)}/fresh`, { method: "POST" }); } catch (reason) { setSubmitError(reason.message); } finally { setFreshBusy(false); }
  }
  const stopAgent = () => { setStopping(true); onStop?.(); };
  const [subagents, setSubagents] = useState([]);
  // Shown from the click, before the server has anything to report.
  useEffect(() => { setContextEvents([]); setContextTransition(null); setLocalTransition(null); }, [session.id]);
  useEffect(() => {
    const started = (event) => { if (event.detail?.sessionId === session.id) { setLocalTransition({ ...event.detail, startedAt: new Date().toISOString() }); stick.current = true; } };
    window.addEventListener("noyau:context-transition", started);
    return () => window.removeEventListener("noyau:context-transition", started);
  }, [session.id]);
  useEffect(() => { if (!localTransition) return undefined; const timer = setTimeout(() => setLocalTransition(null), 12000); return () => clearTimeout(timer); }, [localTransition]);
  useEffect(() => setSubagents([]), [session.id]);
  const runningSubagents = subagents.filter((item) => item.running).length;
  // Finished ones stay listed only while another still runs: the banner must not outlive the work.
  const shownSubagents = runningSubagents ? subagents.filter((item) => item.running || Date.now() - Date.parse(item.updatedAt) < 3600000) : [];
  const [sentExchanges, setSentExchanges] = useState([]);
  const [peerFilter, setPeerFilter] = useState(null);
  const [focusedExchange, setFocusedExchange] = useState(null);
  useEffect(() => { setSentExchanges([]); setPeerFilter(null); setFocusedExchange(null); setSidePane("requests"); }, [session.id]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (document.hidden) return;
      const result = await api(`/api/map/exchanges?project=all&window=7d&agent=${encodeURIComponent(session.id)}`).catch(() => null);
      if (active && Array.isArray(result?.exchanges)) setSentExchanges(result.exchanges.filter((item) => item.fromId === session.id));
    };
    void load();
    const timer = setInterval(load, 20000);
    return () => { active = false; clearInterval(timer); };
  }, [api, session.id]);
  const threadItems = useMemo(() => [
    ...receivedExchanges.map((item) => ({ id: item.id, incoming: true, peer: item.message.from || tr("Agent"), at: item.message.at, text: item.message.text, replies: item.replies })),
    ...sentExchanges.map((item) => ({ id: item.id, incoming: false, peer: item.to, at: item.at, text: item.text, replies: item.reply ? [{ stableId: `${item.id}:reply`, text: item.reply, at: null, fromPeer: true }] : [] })),
  ].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)), [receivedExchanges, sentExchanges]);
  const threadPeers = useMemo(() => [...new Set(threadItems.map((item) => item.peer))], [threadItems]);
  const [threadLimit, setThreadLimit] = useState(FEED_PAGE);
  useEffect(() => { setThreadLimit(FEED_PAGE); }, [session.id, peerFilter]);
  const filteredThread = peerFilter ? threadItems.filter((item) => item.peer === peerFilter) : threadItems;
  const shownThread = filteredThread.slice(0, threadLimit);
  const showMoreThread = () => {
    if (threadLimit < filteredThread.length) setThreadLimit((value) => value + FEED_PAGE);
    else showOlder();
  };
  function openExchange(id) {
    setPeerFilter(null);
    setSidePane("agents");
    setTimelineOpen(true);
    setFocusedExchange(id);
    setThreadLimit((value) => Math.max(value, filteredThread.findIndex((item) => item.id === id) + 1));
    requestAnimationFrame(() => document.querySelector(`[data-exchange-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }));
  }
  // Like a shell: up recalls sent prompts while the field is empty or showing an untouched one, down goes back.
  const recall = useRef({ index: -1, shown: "", original: "" });
  useEffect(() => { recall.current = { index: -1, shown: "", original: "" }; }, [session.id]);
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
    if (index < 0) {
      recall.current = { index: -1, shown: "", original: "" };
      updateDraft("");
      return;
    }
    recall.current = { index, shown: history[index], original: "" };
    updateDraft(history[index]);
  }
  function reactToExchange(item) {
    const quote = `À propos ${item.incoming ? "du message reçu de" : "de ton message à"} ${item.peer} (« ${oneLine(item.text, 90)} ») : `;
    updateDraft(`${draft}${draft && !/\s$/.test(draft) ? "\n" : ""}${quote}`);
    if (window.innerWidth <= 900) setTimelineOpen(false);
    requestAnimationFrame(() => document.querySelector(".agent-conversation textarea")?.focus());
  }

  useEffect(() => { setAnsweredQuestionIds([]); setDismissedWait(false); }, [session.id]);
  useEffect(() => { let active = true; api("/api/agent/not-questions").then((result) => { if (active && Array.isArray(result?.items)) setNotQuestions(result.items); }).catch(() => {}); return () => { active = false; }; }, [api]);
  const flagNotQuestion = (question) => {
    setNotQuestions((old) => [...old, question]);
    api("/api/agent/not-questions", { method: "POST", body: JSON.stringify({ question }) }).catch(() => setNotQuestions((old) => old.filter((text) => text !== question)));
  };
  useEffect(() => { if (session.agentStatus?.state !== "waiting") setDismissedWait(false); }, [session.agentStatus?.state]);
  const questionPayload = useMemo(() => {
    const settled = new Set(obviouslyAnsweredIds(founderMessages));
    return JSON.stringify(conversationQuestions(founderMessages, { ignored: ignoredQuestions }).filter((item) => !settled.has(item.id)).slice(-30));
  }, [founderMessages, ignoredQuestions]);
  useEffect(() => {
    let active = true; const questions = JSON.parse(questionPayload).reverse();
    if (!questions.length) return () => { active = false; };
    const batches = []; for (let i = 0; i < questions.length; i += 5) batches.push(questions.slice(i, i + 5));
    const work = async () => { while (active && batches.length) { const batch = batches.shift(); try { const result = await pollAi(api, "/api/agent/question-status", { questions: batch }, () => active); if (active && Array.isArray(result?.answered)) setAnsweredQuestionIds((old) => [...new Set([...old, ...result.answered])]); } catch { /* Unknown answers stay open. */ } } };
    const timer = setTimeout(() => { void work(); void work(); }, 700);
    return () => { active = false; clearTimeout(timer); };
  }, [questionPayload, api, session.id]);
  const questionsByMessage = useMemo(() => {
    const answered = new Set([...answeredQuestionIds, ...obviouslyAnsweredIds(founderMessages)]);
    const groups = new Map();
    for (const item of conversationQuestions(founderMessages, { ignored: ignoredQuestions })) groups.set(item.messageId, [...(groups.get(item.messageId) || []), { ...item, answered: answered.has(item.id) }]);
    return groups;
  }, [founderMessages, answeredQuestionIds, ignoredQuestions]);
  const [timelineLimit, setTimelineLimit] = useState(20);
  useEffect(() => { setTimelineLimit(20); }, [session.id]);
  const timelineItems = useMemo(() => buildConversationTimeline(founderMessages, { answeredIds: answeredQuestionIds, ignored: ignoredQuestions, working: session.agentStatus?.state === "working", limitPerRole: timelineLimit }).map((message) => {
    const todo = message.role === "user" ? findMatchingTodo(message.text, todos, projectId) : null;
    return { id: message.stableId, text: message.text, role: message.role, title: message.role === "assistant" ? agentReplyTitle(message.text, message.questions) : reformulateRequest(splitQuote(message.text).body, todo), bullets: fallbackRecap(message.text, todo), at: message.at, status: todoClosed(todo) && message.status === "working" ? "done" : message.status, statusLabel: message.role === "assistant" ? (message.status === "question" ? tr("Question en attente de ta réponse") : message.status === "progress" ? tr("Point d'avancement") : tr("Réponse de l'agent")) : message.status === "working" && !todoClosed(todo) ? tr("L'agent travaille encore sur cette demande") : tr("Demande traitée"), questions: message.questions, todo };
  }), [founderMessages, answeredQuestionIds, ignoredQuestions, todos, projectId, session.agentStatus?.state, timelineLimit]);

  const titleRequests = useMemo(() => JSON.stringify(timelineItems.filter((item) => item.role === "user").map(({ id, text }) => ({ id, text: text.slice(0, 12000) }))), [timelineItems]);
  useEffect(() => {
    let active = true; const queue = [];
    const known = {};
    for (const item of JSON.parse(titleRequests)) {
      const cached = recalledRecap(item.text);
      if (cached) known[item.id] = { ...cached, ai: true, loading: false }; else queue.push(item);
    }
    if (Object.keys(known).length) setRecaps((prev) => ({ ...prev, ...known }));
    const work = async () => {
      while (active && queue.length) {
        const item = queue.pop();
        try {
          const result = await pollAi(api, "/api/agent/recap-prompt", { text: item.text, kind: "request" }, () => active);
          if (!result?.ai || !result.bullets?.length) continue;
          rememberRecap(item.text, result);
          if (active) setRecaps((prev) => ({ ...prev, [item.id]: { title: result.title, bullets: result.bullets, ai: true, loading: false } }));
        } catch { /* Keep the provisional title; try again when the conversation changes. */ }
      }
    };
    const timer = setTimeout(() => { void work(); void work(); void work(); }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [titleRequests, api, session.id]);

  const skillAnchorMap = useMemo(() => {
    const map = new Map();
    if (!addedSkills.length || !feedMessages.length) return map;
    const toMs = (v) => (typeof v === "number" && Number.isFinite(v) ? v : Date.parse(v) || 0);
    const dated = feedMessages.map((m, idx) => ({ idx, at: toMs(m.at) })).filter((x) => x.at > 0);
    for (const skill of addedSkills) {
      const skillAt = toMs(skill.at);
      let targetIdx = feedMessages.length - 1;
      if (skillAt > 0 && dated.length) {
        const match = [...dated].reverse().find((x) => x.at <= skillAt + 2000);
        targetIdx = match ? match.idx : (!olderMessages ? dated[0].idx : -1);
      }
      if (targetIdx >= 0) map.set(targetIdx, [...(map.get(targetIdx) || []), skill]);
    }
    return map;
  }, [addedSkills, feedMessages, olderMessages]);

  const hasDroppedFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");

  const sidePanel = (
    <>
        <header className="agent-chat-timeline-head">
          <button
            type="button"
            className="agent-chat-timeline-toggle-btn"
            onClick={() => setTimelineOpen((v) => !v)}
            title={timelineOpen ? tr("Masquer le sommaire") : tr("Afficher le sommaire des demandes")}
            aria-label={tr("Basculer sommaire")}
          >
            {timelineOpen ? (
              <>
                <AppIcon name="task" size={13} />
                <strong>{tr("Demandes (")}{timelineItems.length})</strong>
                <span className="agent-chat-timeline-collapse-icon">›</span>
              </>
            ) : (
              <>
                <span className="agent-chat-timeline-open-arrow">‹</span>
                <span className="agent-chat-timeline-badge">{timelineItems.length}</span>
              </>
            )}
          </button>
        </header>
        {!timelineOpen && threadItems.length > 0 && <button type="button" className="agent-chat-side-rail-agents" title={tr("Fil inter-agents")} aria-label={tr("Fil inter-agents")} onClick={() => { setSidePane("agents"); setTimelineOpen(true); }}><AppIcon name="chat" size={13}/><span>{threadItems.length}</span></button>}
        {timelineOpen && <div className="agent-chat-side-tabs" role="tablist" aria-label={tr("Panneau latéral")}>
          <button type="button" role="tab" aria-selected={sidePane === "requests"} className={sidePane === "requests" ? "on" : ""} onClick={() => setSidePane("requests")} title={tr("Ma discussion")} aria-label={tr("Ma discussion")}><AppIcon name="chat" size={14} /></button>
          <button type="button" role="tab" aria-selected={sidePane === "agents"} className={sidePane === "agents" ? "on" : ""} onClick={() => setSidePane("agents")} title={tr("Inter-agents")} aria-label={tr("Inter-agents")}><AppIcon name="people" size={14} />{threadItems.length > 0 && <small>{threadItems.length}</small>}</button>
          {gitRepo && onOpenChanges && <button type="button" onClick={onOpenChanges} title={tr("Voir le diff Git, commiter ou préparer une PR")} aria-label={tr("Diff & Git")}><AppIcon name="gitBranch" size={14} /></button>}
        </div>}
        {timelineOpen && sidePane === "agents" && <div className="agent-chat-thread" onScroll={(event) => { const el = event.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 300) showMoreThread(); }}>
          {threadPeers.length > 1 && <div className="agent-chat-thread-peers">
            <button type="button" className={!peerFilter ? "on" : ""} onClick={() => setPeerFilter(null)}>{tr("Tous")}</button>
            {threadPeers.map((peer) => <button type="button" key={peer} className={peerFilter === peer ? "on" : ""} onClick={() => setPeerFilter(peer)}>{peer}</button>)}
          </div>}
          {shownThread.length === 0 && <div className="agent-chat-timeline-empty">{tr("Aucun échange avec un autre agent.")}</div>}
          {shownThread.map((item) => <article key={item.id} data-exchange-id={item.id} className={`agent-chat-thread-item ${item.incoming ? "incoming" : "sent"}${focusedExchange === item.id ? " focused" : ""}`}>
            <header>
              <strong>{item.incoming ? `${item.peer} → ${session.name}` : `${session.name} → ${item.peer}`}</strong>
              {item.at && <time dateTime={messageTimeIso(item.at)} title={messageTimeFull(item.at, LOCALE)}>{messageTime(item.at, LOCALE)}</time>}
            </header>
            <div className="agent-chat-markdown agent-chat-thread-text"><ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]}>{item.text}</ReactMarkdown></div>
            {item.replies.map((reply) => <div key={reply.stableId} className="agent-chat-thread-reply">
              <small>{tr("Réponse de {0}", item.incoming ? session.name : item.peer)}</small>
              <div className="agent-chat-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]}>{reply.text}</ReactMarkdown></div>
            </div>)}
            <button type="button" className="agent-chat-thread-react" onClick={() => reactToExchange(item)}><AppIcon name="edit" size={12}/>{tr("Réagir")}</button>
          </article>)}
        </div>}
        {timelineOpen && sidePane === "requests" && (
          <div
            className="agent-chat-timeline-list"
            ref={timelineListRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              timelineStick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
              if (el.scrollTop < 80) {
                if (timelineItems.length < founderMessages.length) setTimelineLimit((v) => v + 20);
                if (olderMessages > 0) showOlder();
              }
            }}
          >
            {timelineItems.map((item) => {
              const isExpanded = expandedId === item.id;
              return (
                <div
                  key={item.id}
                  className={`agent-chat-timeline-item ${item.status} ${item.role}`}
                  onClick={() => {
                    scrollToMessage(item.id);
                    if (typeof window !== "undefined" && window.innerWidth <= 900) {
                      setTimelineOpen(false);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      scrollToMessage(item.id);
                      if (typeof window !== "undefined" && window.innerWidth <= 900) {
                        setTimelineOpen(false);
                      }
                    }
                  }}
                  title={item.text}
                >
                  <div className="agent-chat-timeline-top">
                    <span className={`agent-chat-timeline-status-dot ${item.status}`} title={item.statusLabel}>
                      {item.status === "working" && <span className="agent-chat-timeline-spin" />}
                      {item.status === "question" && "?"}
                      {item.status === "done" && "✓"}
                      {item.status === "progress" && "…"}
                    </span>
                    <span className="agent-chat-timeline-text" title={item.text}><small className="agent-chat-timeline-role">{item.role === "assistant" ? tr("Agent") : tr("Vous")}</small>{item.role === "user" && recaps[item.id]?.ai ? (recaps[item.id].title || recaps[item.id].bullets[0]) : item.title}</span>
                    <button
                      type="button"
                      className="agent-chat-timeline-read-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = expandedId === item.id ? null : item.id;
                        setExpandedId(next);
                        if (next) loadRecap(item);
                      }}
                      title={isExpanded ? tr("Masquer le récapitulatif") : tr("Lire le récapitulatif IA")}
                      aria-label={tr("Récapitulatif de la demande")}
                    >
                      {isExpanded ? tr("Masquer") : tr("Récap")}
                    </button>
                  </div>
                  {item.questions?.length > 0 && <div className="agent-chat-unanswered">{item.questions.map((question, index) => <button type="button" key={index} title={tr("Répondre")} onClick={(event) => { event.stopPropagation(); replyToQuestion(question); }}>? {question}</button>)}</div>}
                  {isExpanded && (
                    <div className="agent-chat-timeline-full-prompt" onClick={(e) => e.stopPropagation()}>
                      <div className="agent-chat-timeline-recap-head">
                        <span className="agent-chat-timeline-recap-title">{recaps[item.id]?.loading ? tr("Synthèse en cours…") : recaps[item.id]?.ai ? tr("✨ Récapitulatif IA") : tr("Résumé provisoire · IA indisponible")}</span>
                        <button
                          type="button"
                          className="agent-chat-timeline-raw-toggle"
                          onClick={() => setShowRawText((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                          title={tr("Basculer entre récapitulatif structuré et message brut")}
                        >
                          {showRawText[item.id] ? tr("Voir récap") : tr("Texte brut")}
                        </button>
                      </div>
                      {showRawText[item.id] ? (
                        <div className="agent-chat-timeline-raw-text">{item.text}</div>
                      ) : (
                        <ul className="agent-chat-timeline-recap-list">
                          {(recaps[item.id]?.bullets || item.bullets || fallbackRecap(item.text, item.todo)).map((bullet, bIdx) => (
                            <li key={bIdx} className="agent-chat-timeline-recap-bullet">
                              <span className="recap-dash">›</span>
                              <span className="recap-body">{bullet}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {item.todo ? (
                    <div className="agent-chat-timeline-todo-card" onClick={(e) => e.stopPropagation()}>
                      <div className="agent-chat-timeline-todo-head">
                        <span className="agent-chat-timeline-todo-ref">{item.todo.ref}</span>
                        <span className={`agent-chat-timeline-todo-status ${item.todo.status}`}>
                          {item.todo.status === "done" ? "✓ Fait" : item.todo.status === "review" ? tr("⏳ À tester") : tr("○ À faire")}
                        </span>
                        <button
                          type="button"
                          className="agent-chat-timeline-todo-btn"
                          onClick={() => openTodoInView(item.todo)}
                          title={tr("Voir dans la fenêtre Todo")}
                          aria-label={tr("Voir dans la fenêtre Todo")}
                        >
                          {tr("Voir todo ↗")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    item.role === "user" && onTagTodo && (
                      <div className="agent-chat-timeline-no-todo" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="agent-chat-timeline-tag-btn"
                          onClick={() => onTagTodo(item.text)}
                          title={tr("Lier ou créer une tâche todo")}
                        >
                          {tr("+ Todo")}
                        </button>
                      </div>
                    )
                  )}
                </div>
              );
            })}
            {timelineItems.length === 0 && (
              <div className="agent-chat-timeline-empty">{tr("Aucune demande récente.")}</div>
            )}
          </div>
        )}
    </>
  );
  return <section
    ref={sectionRef}
    className={`agent-conversation${dragOver ? " is-drag-over" : ""}`}
    aria-label={tr("Conversation avec {0}", session.name)}
    onDragEnter={(event) => { if (!hasDroppedFiles(event) || session.canEdit === false) return; event.preventDefault(); dragDepth.current += 1; setDragOver(true); }}
    onDragOver={(event) => { if (!hasDroppedFiles(event) || session.canEdit === false) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"; }}
    onDragLeave={(event) => { if (!hasDroppedFiles(event)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDragOver(false); }}
    onDrop={(event) => { if (!hasDroppedFiles(event)) return; event.preventDefault(); dragDepth.current = 0; setDragOver(false); if (session.canEdit === false) return; const files = [...(event.dataTransfer?.files || [])]; if (files.length) void addFiles(files); }}
  >
    {dragOver && <div className="agent-chat-dropzone" aria-live="polite"><div className="agent-chat-dropzone-card"><AppIcon name="paperclip" size={26}/><strong>{tr("Dépose tes fichiers ici")}</strong><span>{tr("Ils seront joints au prochain message pour {0}", session.name)}</span></div></div>}
    {autonomy && <AutonomyBanner session={session} autonomy={autonomy} api={api} onChange={setAutonomy}/>}
    <div className="agent-chat-layout">
      <NoyauLoading overlay size={48} loading={available === null && displayMessages.length === 0 && !error} label={tr("Chargement de la conversation…")}/>
      <div className="agent-chat-feed" ref={scroll} onWheel={noteUserScroll} onPointerDown={noteUserScroll} onKeyDown={noteUserScroll} onTouchStart={() => { touching.current = true; noteUserScroll(); }} onTouchMove={noteUserScroll} onTouchEnd={() => { touching.current = false; noteUserScroll(); }} onTouchCancel={() => { touching.current = false; }} onScroll={(e) => {
        const el = e.currentTarget;
        const byUser = Date.now() - lastUserScroll.current < USER_SCROLL_MS;
        // Un recalage du navigateur (changement d'agent, contenu qui rétrécit) ne doit pas décrocher le fil du bas.
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) stick.current = true;
        else if (byUser) stick.current = false;
        if (byUser && el.scrollTop < 300) showOlder();
      }}>
        <ResyncIndicator state={resync} onJump={() => { setResync(null); scrollToBottom(true); }}/>
        <ThreadFind scope={sectionRef} feed={scroll} open={findOpen} onOpenChange={setFindOpen}/>
        {available && displayMessages.length > 0 && <div className="agent-chat-history-note">{partial && <span>{tr("Historique récent · les messages plus anciens peuvent manquer")}</span>}<DisplayLevelPicker level={chosenLevel} onChange={setDisplayLevel}/><button type="button" className="agent-chat-clear-btn" onClick={() => setFindOpen(true)} title={tr("Rechercher dans la conversation (Ctrl+F)")} aria-label={tr("Rechercher dans la conversation")}><AppIcon name="search" size={13}/></button>{onClear && <button type="button" className="agent-chat-clear-btn" onClick={onClear} title={tr("Vider la conversation et réinitialiser le terminal à zéro")}><AppIcon name="trash" size={13}/> <span>{tr("Vider la conversation")}</span></button>}</div>}
        {available !== null && displayMessages.length === 0 && <div className="agent-chat-empty"><b>{tr("Conversation avec")}{" "}{session.name}</b><p>{tr("Envoie un message pour commencer.")}</p></div>}
        {olderMessages > 0 && <button type="button" className="agent-chat-older" onClick={showOlder}>{tr("Afficher 20 messages de plus")}</button>}
        {feedMessages.map((message, index) => {
          const isCurrentExecutingPrompt = isWorkingOnLastMsg && index === lastUserMsgIndex;
          const skillsAfterHere = skillAnchorMap.get(index) || [];
          const renderSkillCards = skillsAfterHere.length > 0 && (
            <div className="agent-chat-plan-card agent-chat-skill-added" role="status">
              <AppIcon name="sliders" size={18}/>
              <div>
                <strong>{skillsAfterHere.length > 1 ? tr("Skills ajoutés : {0}", skillsAfterHere.map((item) => item.name).join(", ")) : tr("Skill ajouté : {0}", skillsAfterHere[0].name)}</strong>
                <p>{tr("Ajouté à la liste des skills de l’agent dans Noyau.")}</p>
              </div>
              <div className="agent-chat-plan-actions">
                <button type="button" className="primary" onClick={() => window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: `agent:${session.agentId || session.id}` } }))}>{tr("Gérer les skills")}</button>
              </div>
            </div>
          );
          if (message.contextLoading) {
            const item = message.contextLoading;
            return <React.Fragment key={message.stableId}><div className="agent-chat-context-loading" role="status" data-chat-id={message.stableId}><i className="agent-chat-exchange-working" aria-hidden="true"/><span>{item.kind === "switch" ? tr("Passage de {0} à {1}, reprise de la conversation…", assistantName(item.from || session.assistant), assistantName(item.to)) : item.auto ? tr("Contexte saturé : relance automatique sur un contexte propre…") : tr("Relance sur un contexte propre, reprise du travail en cours…")}</span></div>{renderSkillCards}</React.Fragment>;
          }
          if (message.turnFold) return <React.Fragment key={message.stableId}><TurnFold fold={message.turnFold} onToggle={() => toggleTurn(message.turnFold.id)}/>{renderSkillCards}</React.Fragment>;
          if (message.toolGroup) return <React.Fragment key={message.stableId}><ToolGroup chatId={message.stableId} calls={message.toolGroup} expanded={findOpen || undefined} api={api} sessionId={session.id} live={session.agentStatus?.state === "working" ? activity : ""}/>{renderSkillCards}</React.Fragment>;
          if (message.contextEvent) {
            const { kind, from, to, auto, manual, command, reason, engine, toName } = message.contextEvent;
            if (kind === "account" || (kind === "switch" && reason === "quota")) return <React.Fragment key={message.stableId}><div className={`agent-chat-context-marker kind-switch quota-switch`} role="separator" data-chat-id={message.stableId}>
              <span>{kind === "account" ? tr("Quota atteint : passage automatique sur {0} ici", toName || (engine === "codex" ? tr("le compte Codex habituel") : tr("le compte Claude principal"))) : tr("Quota atteint : {0} a pris le relais de {1} automatiquement ici", assistantName(to), assistantName(from))}{message.at ? ` · ${messageTime(message.at, LOCALE)}` : ""}</span>
            </div>{renderSkillCards}</React.Fragment>;
            return <React.Fragment key={message.stableId}><div className={`agent-chat-context-marker kind-${kind}${manual ? " manual" : ""}`} role="separator" data-chat-id={message.stableId} title={command || undefined}>
              <span>{kind === "rewind" ? tr("Conversation reprise ici : la suite précédente a été écartée") : kind === "clear" ? tr("Nouvelle session ici : l’agent repart sans le contexte au-dessus") : kind === "compact" && manual ? tr("Contexte compacté ici à la demande") : kind === "compact" ? tr("Contexte compacté automatiquement ici") : kind === "switch" ? tr("{0} a pris le relais de {1} ici", assistantName(to), assistantName(from)) : auto ? tr("Contexte saturé : relance automatique ici, l’agent a repris avec sa mémoire et ses demandes") : tr("Contexte rafraîchi ici : l’agent a repris avec sa mémoire et ses demandes")}{message.at ? ` · ${messageTime(message.at, LOCALE)}` : ""}</span>
            </div>{renderSkillCards}</React.Fragment>;
          }
          if (message.exchange) {
            const replies = message.exchange.replies.length;
            return <React.Fragment key={message.stableId}><button type="button" data-chat-id={message.stableId} className={`agent-chat-exchange-marker${focusedExchange === message.exchange.id && sidePane === "agents" && timelineOpen ? " on" : ""}`} onClick={() => openExchange(message.exchange.id)} title={tr("Voir l’échange dans le fil inter-agents")}>
              <span className="agent-chat-avatar inter-agent" aria-hidden="true">{(message.from || "A").slice(0, 1).toUpperCase()}</span>
              <span className="agent-chat-exchange-body">
                <span className="agent-chat-exchange-head"><strong>{message.from || tr("Agent")}</strong>{" → "}{session.name}{message.at ? <> · <time dateTime={messageTimeIso(message.at)} title={messageTimeFull(message.at, LOCALE)}>{messageTime(message.at, LOCALE)}</time></> : ""}</span>
                <span className="agent-chat-exchange-preview">{oneLine(message.text)}</span>
              </span>
              <span className="agent-chat-exchange-state">{isCurrentExecutingPrompt ? <i className="agent-chat-exchange-working" title={tr("En cours de traitement")}/> : replies > 0 ? tr(replies > 1 ? "{0} réponses" : "{0} réponse", replies) : null}<b aria-hidden="true">›</b></span>
            </button>{renderSkillCards}</React.Fragment>;
          }
          if (message.kind === "incident") {
            return <React.Fragment key={message.stableId}><article className={`agent-chat-incident${message.from === "Mission" ? " mission" : ""}`} data-chat-id={message.stableId}>
              <header><AppIcon name={message.from === "Mission" ? "refresh" : "alert"} size={14}/><strong>{message.from === "Mission" ? tr("Cycle de mission") : tr("Surveillance Noyau")}</strong>{isCurrentExecutingPrompt && <i className="agent-chat-exchange-working" title={tr("En cours de traitement")}/>}{message.at ? <time>{messageTime(message.at, LOCALE)}</time> : null}</header>
              {message.from === "Mission"
                ? <details className="agent-chat-mission"><summary>{message.text.split("\n")[0]}</summary><p>{message.text.split("\n").slice(1).join("\n").trim()}</p></details>
                : <p>{message.text}</p>}
            </article>{renderSkillCards}</React.Fragment>;
          }
          const mentionedFiles = messageFiles.get(message.stableId) || [];
          return <React.Fragment key={message.stableId}><article data-chat-id={message.stableId} className={`agent-chat-message ${message.direction === "in" ? "user" : "assistant"}${message.pending && !message.terminalSent ? " pending" : ""}${rewindCut != null && stamp(message.at) > rewindCut ? " rewind-dropped" : ""}`}>
            <div className="agent-chat-meta">
              <span className={`agent-chat-avatar ${message.direction === "in" ? "user" : "assistant"}`} aria-hidden="true">{message.direction === "in" ? <AvatarFace url={message.from ? profileAvatarUrl({ name: message.from }) : null} name={message.from} size={64} fallback={message.from ? undefined : "V"} /> : <AppIcon name="chat" size={13}/>}</span>
              <strong>{message.direction === "in" ? message.from || tr("Vous") : session.name}</strong>
              <span className="agent-chat-role">{message.direction === "in" ? tr("Vous") : tr("Assistant")}</span>
              {message.answersAgent && <span className="agent-chat-answers">{tr("En réponse à {0}", message.answersAgent)}</span>}
              {message.delegated && <span className="agent-chat-delegated"><AppIcon name="robot" size={12}/>{tr("Confié à un nouvel agent")}</span>}
              {message.queuedItem ? <small className="agent-chat-pending-tag"> · {tr("En attente")}</small> : message.pending && (message.terminalSent || (session.assistant === "antigravity" && Date.now() - (message.createdAt || 0) > 60_000)) ? <small className="agent-chat-pending-tag" title={tr("La réception par l’agent reste à confirmer dans le terminal.")}> · {message.terminalSent ? tr("Envoyé au terminal") : tr("Réception non confirmée")}</small> : message.pending ? (
                <small className="agent-chat-pending-tag sending" title={tr("Le message part tout seul dans l'ordre d'envoi, rien n'est perdu.")}><i aria-hidden="true" />{!connected ? tr("En file · part à la reconnexion") : agentBusy ? tr("En file · après la tâche en cours") : tr("En file d'attente")}</small>
              ) : (message.at ? <> · <time className="agent-chat-time" dateTime={messageTimeIso(message.at)} title={messageTimeFull(message.at, LOCALE)}>{messageTime(message.at, LOCALE)}</time></> : "")}
            </div>
            <div className="agent-chat-bubble">
              {message.direction === "out" ? (
                <ReplyMarkdown streaming={message.stableId === streamingId}>
                  <ChatMarkdown text={message.text} projectFiles={projectFiles} onPreview={setPreviewingFile} todoRefs={todoRefs} onOpenTodo={openTodoRef}/>
                </ReplyMarkdown>
              ) : (() => {
                const { text: shown, files: joined } = splitAttachments(message.text);
                return <>
                  {shown && <FoldedText text={shown}>{(() => {
                    const { quotes, body } = splitQuote(shown);
                    return quotes.length ? <>{quotes.map((quote, index) => <blockquote className="agent-chat-quote" key={index}>{quote}</blockquote>)}{body}</> : shown;
                  })()}</FoldedText>}
                  {joined.length > 0 && <div className="agent-chat-sent-files" aria-label={tr("Pièces jointes")}>{joined.map((file) => { const preview = uploadPreview(file, localStorage.getItem("noyau:profile") || ""); const inner = <><AppIcon name={isImagePath(file) ? "image" : "paperclip"} size={13}/><span>{attachmentName(file)}</span></>; return preview ? <button type="button" key={file} className="agent-chat-sent-file" title={tr("Aperçu de {0}", attachmentName(file))} onClick={() => setPreviewingFile(preview)}>{inner}</button> : <span key={file} className="agent-chat-sent-file" title={file}>{inner}</span>; })}</div>}
                </>;
              })()}
              {message.truncated && <small>{" "}{tr("· Texte tronqué")}</small>}
              {mentionedFiles.length > 0 && (
                <div className="agent-chat-shared-files" aria-label={tr("Fichiers partagés mentionnés")}>
                  <div className="agent-chat-shared-files-head">
                    <AppIcon name="folder" size={13} />
                    <span>{mentionedFiles.length === 1 ? tr("Fichier partagé disponible") : tr("Fichiers partagés disponibles")}</span>
                  </div>
                  <div className="agent-chat-shared-files-list">
                    {mentionedFiles.map((f) => {
                      const cat = getFileCategory(f.extension);
                      const profileId = typeof localStorage !== "undefined" ? localStorage.getItem("noyau:profile") : "";
                      const thumbUrl = cat === "image" ? `/api/projects/${encodeURIComponent(f.projectId || projectId)}/files/${encodeURIComponent(f.name)}?thumb=1&inline=1${profileId ? `&profile=${encodeURIComponent(profileId)}` : ""}` : null;
                      return (
                        <div
                          key={f.name}
                          className="agent-chat-file-card"
                          onClick={() => setPreviewingFile(f)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setPreviewingFile(f);
                            }
                          }}
                        >
                          {thumbUrl ? (
                            <div className="agent-chat-file-thumb">
                              <img src={thumbUrl} alt={f.name} loading="lazy" />
                            </div>
                          ) : (
                            <div className={`agent-chat-file-badge ${getFileBadgeClass(f.extension)}`}>
                              <FileTypeIcon extension={f.extension} directory={f.isDirectory || f.kind === "folder"} size={20}/>
                            </div>
                          )}
                          <div className="agent-chat-file-details">
                            <span className="agent-chat-file-name" title={f.name}>{f.name}</span>
                            <span className="agent-chat-file-size">{formatFileBytes(f.size)}</span>
                          </div>
                          <div className="agent-chat-file-actions" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="agent-chat-file-btn primary"
                              title={tr("Aperçu direct")}
                              aria-label={tr("Aperçu direct de {0}", f.name)}
                              onClick={() => setPreviewingFile(f)}
                            >
                              <AppIcon name="eye" size={14} />
                              <span>{tr("Voir")}</span>
                            </button>
                            <button
                              type="button"
                              className="agent-chat-file-btn"
                              title={tr("Télécharger")}
                              aria-label={tr("Télécharger {0}", f.name)}
                              onClick={() => downloadProjectFile(f.projectId || projectId, f.name)}
                            >
                              <AppIcon name="download" size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            {message.direction === "out" && questionsByMessage.get(message.stableId)?.length > 0 && <div className="agent-chat-questions">{questionsByMessage.get(message.stableId).map((item) => <div className={`agent-chat-question${item.answered ? " answered" : ""}`} key={item.id}>
              <span className="agent-chat-question-mark" aria-hidden="true">{item.answered ? "✓" : "?"}</span>
              <p>{item.question}</p>
              {!item.answered && <div className="agent-chat-question-actions">
                {isYesNoQuestion(item.question) && <><button type="button" disabled={!connected} onClick={() => answerQuestion(item.question, tr("Oui"))}>{tr("Oui")}</button><button type="button" disabled={!connected} onClick={() => answerQuestion(item.question, tr("Non"))}>{tr("Non")}</button></>}
                <button type="button" className="primary" onClick={() => replyToQuestion(item.question)}><AppIcon name="edit" size={13}/>{tr("Répondre")}</button>
                <button type="button" className="not-question" title={tr("Masque cette phrase et apprend à Noyau à ne plus la prendre pour une question")} onClick={() => flagNotQuestion(item.question)}>{tr("Ce n'est pas une question")}</button>
              </div>}
            </div>)}</div>}
            <div className="agent-chat-message-actions">
              {message.direction === "out" && !message.pending && message.text && <CopyMessageButton text={message.text}/>}
              {!message.queuedItem && !message.pending && message.text && <button type="button" aria-label={tr("Citer ce message")} title={tr("Citer ce message")} onClick={() => quoteMessage(message)}><span aria-hidden="true" className="agent-chat-quote-glyph">❝</span></button>}
              {message.pending && !message.queuedItem && <span className="agent-chat-queue-actions">
                {(!message.terminalSent || ["antigravity", "claude"].includes(session.assistant) || forcedIds.has(message.id)) && <button type="button" className="agent-chat-send-now-btn" onClick={() => handleForceSend(message)} disabled={forcedIds.has(message.id)} title={tr("Forcer l'envoi immédiat à l'agent sans délai")} aria-label={tr("Forcer l'envoi immédiat")}><AppIcon name="arrowUp" size={13}/>{forcedIds.has(message.id) ? tr("Envoyé") : tr("Envoyer maintenant")}</button>}
                <button type="button" className="agent-chat-queue-cancel" onClick={() => setPendingMessages((old) => keepPending(session.id, old.filter((item) => item.id !== message.id)))} title={tr("Retirer ce message de la liste (il n'est pas renvoyé)")} aria-label={tr("Retirer ce message")}><AppIcon name="trash" size={13}/>{tr("Retirer")}</button>
              </span>}
              {message.queuedItem && <span className="agent-chat-queue-actions"><button type="button" disabled={!connected} onClick={() => sendQueueItemNow(message.queueIndex)} title={tr("L'agent le lit tout de suite, pendant sa tâche")}><AppIcon name="arrowUp" size={13}/>{tr("Envoyer maintenant")}</button><button type="button" onClick={() => editQueueItem(message.queueIndex)} title={tr("Reprendre ce message dans la zone de saisie")}><AppIcon name="edit" size={13}/>{tr("Modifier")}</button><button type="button" className="agent-chat-queue-cancel" onClick={() => cancelQueueItem(message.queueIndex)} title={tr("Retirer ce message de la file")}><AppIcon name="trash" size={13}/>{tr("Retirer")}</button></span>}
              {isCurrentExecutingPrompt && onStop && <button type="button" className="agent-chat-msg-cancel" aria-label={tr("Annuler la réponse")} title={tr("Arrêter la réponse de l’agent")} disabled={stopping} onClick={stopAgent}><AppIcon name="stop" size={15}/></button>}
              {message.direction === "in" && message.kind !== "agent" && message.kind !== "incident" && !message.truncated && !message.pending && !message.queuedItem && session.assistant !== "shell" && <button type="button" className={rewinding && rewinding.at === message.at && rewinding.text === message.text ? "on" : ""} aria-label={tr("Modifier à partir d’ici")} title={tr("Modifier à partir d’ici : l’agent repart juste avant ce message")} onClick={() => startRewind(message)}><AppIcon name="rewind" size={15}/></button>}
              {message.direction === "in" && !message.truncated && !isCurrentExecutingPrompt && !message.pending && !message.queuedItem && <button type="button" aria-label={tr("Réutiliser le message")} title={tr("Réutiliser dans un nouveau message")} onClick={() => { updateDraft(message.text); input.current?.focus(); }}><AppIcon name="edit" size={15}/></button>}
              {message.direction === "out" && typeof speechSynthesis !== "undefined" && <button type="button" onClick={() => { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(message.text); u.lang = LOCALE; speechSynthesis.speak(u); }} aria-label={tr("Lire la réponse")} title={tr("Lire la réponse")}><AppIcon name="volume" size={15}/></button>}
            </div>
          </article>{renderSkillCards}</React.Fragment>;
        })}
        {quotaExhausted && <div className="agent-chat-quota-alert" role="alert"><span className="agent-chat-quota-icon"><AppIcon name="lock" size={18}/></span><div className="agent-chat-quota-text"><strong>{tr("Limite de quota atteinte")}</strong><p>{fallback?.available ? (fallback.autoSwitch ? tr("Un autre compte Claude dispose de quota. La bascule automatique peut avoir lieu si les conditions de sécurité sont réunies.") : tr("Un autre compte Claude dispose de quota.")) : quotaAlternatives.length ? tr("Un autre moteur ou compte dispose de quota : bascule l'agent pour qu'il reprenne la tâche.") : tr("Vérifie les autres moteurs dans le menu de l’agent ou attends le renouvellement du quota.")}</p>{(quotaAlternatives.length > 0 || fallback?.available) && <div className="agent-chat-quota-actions">{quotaAlternatives.map((engine) => <button type="button" key={engine} className="primary agent-chat-quota-switch" onClick={() => onQuotaMigrate?.(engine)}>{tr("Basculer vers {0}", engineLabel(engine))}</button>)}{fallback?.available && <button type="button" className="primary agent-chat-quota-switch" disabled={accountSwitch.busy} onClick={switchToOtherAccount}>{accountSwitch.busy ? tr("Bascule en cours…") : tr("Basculer sur l'autre compte")}</button>}</div>}{accountSwitch.error && <small role="alert">{accountSwitch.error}</small>}</div></div>}
        {quotaBack && <div className="agent-chat-quota-alert agent-chat-quota-back" role="status"><span className="agent-chat-quota-icon"><AppIcon name="refresh" size={18}/></span><div className="agent-chat-quota-text"><strong>{tr("Quota de nouveau disponible")}</strong><p>{tr("La limite de {0} est levée, mais l'agent attend toujours. Relance-le pour qu'il reprenne la tâche.", engineLabel(session.assistant))}</p><div className="agent-chat-quota-actions"><button type="button" className="primary agent-chat-quota-switch" onClick={resumeAfterQuota}>{tr("Reprendre la tâche")}</button></div></div></div>}
        {!quotaExhausted && paneError && <div className="agent-chat-quota-alert" role="alert"><span className="agent-chat-quota-icon"><AppIcon name="lock" size={18}/></span><div className="agent-chat-quota-text"><strong>{paneError.kind === "model_unsupported" ? tr("Modèle indisponible sur ce compte") : paneError.kind === "subscription" ? tr("Problème d'abonnement ou de renouvellement") : tr("Connexion au moteur expirée")}</strong><p>{paneError.kind === "model_unsupported" ? tr("Le modèle configuré n'est pas accessible avec ce compte ou cette version du moteur. Change de modèle dans le terminal (/model) ou bascule vers un autre moteur.") : paneError.kind === "subscription" ? tr("L'abonnement associé à ce compte semble inactif, expiré ou non renouvelé. Vérifie ton abonnement ou bascule vers un autre moteur.") : tr("La session du moteur a expiré ou a été refusée. Reconnecte le compte dans les réglages ou le terminal.")}</p><div className="agent-chat-quota-actions"><button type="button" className="primary agent-chat-quota-switch" onClick={onTerminal}>{tr("Ouvrir le terminal")}</button>{quotaAlternatives.map((engine) => <button type="button" key={engine} className="primary agent-chat-quota-switch" onClick={() => onQuotaMigrate?.(engine)}>{tr("Basculer vers {0}", engineLabel(engine))}</button>)}</div></div></div>}
        {session.agentStatus?.state === "working" && <div className="agent-chat-progress working"><span className="agent-chat-pulse working" /> <span className="ny-working-text">{stopping ? tr("Arrêt de {0}…", session.name) : session.agentStatus?.label === "Attend ses sous-agents" && session.agentStatus?.subagents > 0 ? tr(session.agentStatus.subagents > 1 ? "{0} sous-agents en cours" : "{0} sous-agent en cours", session.agentStatus.subagents) : `${session.name} ${session.agentStatus?.compacting ? tr("compacte son contexte") : tr("travaille")}`}</span>{!stopping && <WorkingElapsed working lastPromptAt={lastUserMsgIndex >= 0 ? feedMessages[lastUserMsgIndex]?.at : null}/>} <button type="button" aria-label={tr("Voir activité en direct")} title={tr("Voir activité en direct")} onClick={onTerminal}><AppIcon name="terminal" size={16}/></button><button type="button" aria-label={tr("Arrêter la réponse")} title={tr("Arrêter la réponse")} disabled={stopping} onClick={stopAgent}><AppIcon name="stop" size={16}/></button></div>}
        {session.agentStatus?.state === "working" && activity && !toolRunning && displayLevel !== "zen" && <pre className="agent-chat-live" aria-label={tr("Activité en direct")}>{activity}</pre>}
        {awaitingPlan && session.canEdit !== false && <div className="agent-chat-plan-card" role="group" aria-label={tr("Plan à valider")}><AppIcon name="list" size={18}/><div><strong>{tr("Plan à valider")}</strong><p>{tr("{0} attend ton accord avant de modifier quoi que ce soit.", session.name)}</p></div><div className="agent-chat-plan-actions"><button type="button" className="ghost" onClick={() => { updateDraft(tr("Corrections du plan : ")); input.current?.focus(); }}>{tr("Corriger")}</button><button type="button" className="primary" disabled={!connected} onClick={approvePlan}>{tr("Approuver et exécuter")}</button></div></div>}
        {mcpSignIn && session.canEdit !== false && <McpSignInCard api={api} sessionId={session.id}/>}
        {engineSetup?.engine === "claude" && session.canEdit !== false && <ClaudeSignInCard api={api} session={session} setup={engineSetup} onTerminal={onTerminal} onSent={() => refreshNow.current?.()}/>}
        {engineSetup && engineSetup.engine !== "claude" && session.canEdit !== false && <div className="agent-chat-quota-alert agent-chat-engine-setup" role="status"><span className="agent-chat-quota-icon"><AppIcon name="terminal" size={18}/></span><div className="agent-chat-quota-text"><strong>{tr("Antigravity attend son premier réglage")}</strong><p>{engineSetup.step === "terms" ? tr("Lis et valide ses conditions d’utilisation dans le terminal, et choisis si Google peut utiliser tes échanges. Noyau ne les accepte pas à ta place.") : tr("Choisis ses couleurs dans le terminal, puis valide ses conditions d’utilisation. Noyau ne les accepte pas à ta place.")}</p><button type="button" className="primary agent-chat-quota-switch" onClick={onTerminal}>{tr("Ouvrir le terminal")}</button></div></div>}
        {panePrompt && (session.canEdit !== false || session.canDrive) && <PanePromptCard prompt={panePrompt} busy={panePromptBusy} error={panePromptError} onAnswer={answerPanePrompt}/>}
        {!panePrompt && panePromptSent && <div className="pane-prompt-sent">{tr("Réponse envoyée : {0}", panePromptSent)}</div>}
        {!panePrompt && session.agentStatus?.state === "waiting" && !dismissedWait && <div className="agent-chat-progress waiting"><span className="agent-chat-pulse waiting" /><span className="agent-wait-text">{session.name}{" "}{tr("attend une réponse")}</span><button type="button" className="agent-wait-dismiss" onClick={async () => { setDismissedWait(true); try { await api(`/api/sessions/${encodeURIComponent(session.id)}/dismiss-waiting`, { method: "POST", body: "{}" }); } catch (error) { setDismissedWait(false); setError(error.message); } }}>{tr("Pas en attente ?")}</button></div>}
        <div ref={bottomAnchor} className="agent-chat-anchor" aria-hidden="true" />
        <ImageLightbox/>
        <JumpToLatest feed={scroll} count={feedMessages.length} working={session.agentStatus?.state === "working"} onJump={() => scrollToBottom(true)}/>
      </div>
      <ThreadMinimap feed={scroll} count={feedMessages.length}/>

      {/* Narrow screens: the open summary is a drawer on the shared base (scrim, focus, Escape); wide screens dock it beside the thread. */}
      {narrowSide && timelineOpen
        ? <Modal variant="drawer" size="sm" phone="full" noBody as="aside" icon="task" title={tr("Sommaire des demandes")} className="agent-chat-timeline-sidebar open agent-chat-timeline-drawer" onClose={() => setTimelineOpen(false)}>{sidePanel}</Modal>
        : <aside className={`agent-chat-timeline-sidebar ${timelineOpen ? "open" : "collapsed"}`} aria-label={tr("Sommaire des 10 dernières demandes")}>{sidePanel}</aside>}
    </div>
    <div className="agent-chat-bottom">
      {session.contextAdvice?.level === "saturated" && <div className="agent-chat-saturated" role="status"><i aria-hidden="true"/><span>{tr("Contexte saturé : l'agent n'a plus de place pour travailler correctement.")}</span><button type="button" disabled={freshBusy} onClick={startFresh}>{freshBusy ? tr("Relance…") : tr("Relancer sans rien perdre")}</button></div>}
      {shownSubagents.length > 0 && <details className={`agent-chat-subagents${runningSubagents ? " running" : ""}`}>
        <summary>{runningSubagents > 0 ? <i className="agent-chat-exchange-working" aria-hidden="true"/> : <AppIcon name="check" size={14}/>}<b>{tr(runningSubagents > 1 ? "{0} sous-agents en cours" : "{0} sous-agent en cours", runningSubagents)}</b>{runningSubagents > 0 && shownSubagents.length > runningSubagents && <small>{tr(shownSubagents.length - runningSubagents > 1 ? "{0} terminés" : "{0} terminé", shownSubagents.length - runningSubagents)}</small>}<span className="agent-chat-subagents-chevron" aria-hidden="true"><AppIcon name="chevron-down" size={14}/></span></summary>
        <ul>{shownSubagents.map((item) => <li key={item.id} className={item.running ? "running" : item.interrupted ? "interrupted" : "done"}>
          <span className="agent-chat-subagent-state" aria-hidden="true">{item.running ? <i className="agent-chat-exchange-working"/> : <AppIcon name={item.interrupted ? "stop" : "check"} size={12}/>}</span>
          <div className="agent-chat-subagent-body">
            <strong title={item.description || item.type || item.id}>{item.description || item.type || item.id}</strong>
            <small>{item.running ? (item.lastTool ? tr("En cours · {0}", item.lastTool) : tr("En cours")) : item.interrupted ? tr("Interrompu") : tr("Terminé")} · {messageTime(item.updatedAt, LOCALE)}</small>
            {item.lastText && <p>{oneLine(item.lastText, 220)}</p>}
          </div>
          {(session.canEdit !== false || session.canDrive) && <SubagentPromote api={api} session={session} item={item}/>}
        </li>)}</ul>
      </details>}
      {held > 0 && <div className="agent-chat-held-notice"><AppIcon name="chat" size={14}/> {held} {tr(held > 1 ? "messages" : "message")}{" "}{tr("inter-agent en attente")}</div>}
      {(session.canEdit !== false || session.canDrive) && <UnstickBar sessionId={session.id} pending={pendingMessages} queued={queued} working={session.agentStatus?.state === "working"} onUnstick={(text) => onForceSubmit?.(text)} onAutoUnstick={onAutoUnstick}/>}
      {queued > 0 && <div className="agent-chat-held-notice"><AppIcon name="refresh" size={14}/> {queued} {tr(queued > 1 ? "messages" : "message")}{" "}{tr("en attente de transmission")}</div>}
      {(submitError || error) && <p className="agent-chat-error" role="status">{submitError || error}</p>}
      {draftChipList.length > 0 && <div className="agent-chat-context-chips" aria-label={tr("Contexte joint au message")}>{draftChipList.map((chip) => <span key={`${chip.kind}-${chip.start}`} className={`agent-chat-chip ${chip.kind}`} title={chip.title || undefined}><AppIcon name={CHIP_ICONS[chip.kind]} size={12}/><span>{chip.kind === "quote" ? (chip.label ? tr("Citation de {0}", chip.label) : tr("Citation")) : chip.label}</span><button type="button" aria-label={tr("Retirer {0}", chip.kind === "quote" ? tr("la citation") : chip.label)} onClick={() => { updateDraft(removeChip(draft, chip)); input.current?.focus(); }}>×</button></span>)}</div>}
      {attachments.length > 0 && <div className="agent-chat-attachments">{attachments.map((file, i) => <span key={`${file.path}-${i}`} className={`agent-chat-attachment${file.pasted ? " pasted" : ""}${file.preview ? " image" : ""}`} title={file.pasted ? tr("Collage long joint en fichier : {0} lignes, {1} caractères", file.pasted.lines.toLocaleString(LOCALE), file.pasted.characters.toLocaleString(LOCALE)) : file.name}>{file.preview ? <img className="agent-chat-attachment-thumb" src={file.preview} alt="" onError={(event) => { event.currentTarget.hidden = true; }}/> : <AppIcon name={file.pasted ? "file" : "paperclip"} size={14}/>}<span className="agent-chat-attachment-name">{file.name}</span>{file.pasted && <small>{tr("{0} lignes", file.pasted.lines.toLocaleString(LOCALE))}</small>}<button type="button" aria-label={tr("Retirer {0}", file.name)} onMouseDown={(event) => event.preventDefault()} onClick={() => removeAttachment(i)}>×</button></span>)}</div>}
      {tag && tagResults.length > 0 && <div className="agent-tag-panel agent-tag-autocomplete" role="listbox" aria-label={tag.kind === "agent" ? tr("Agents, fichiers et modèles") : tag.kind === "pr" ? tr("Pull requests") : tag.kind === "skill" ? tr("Compétences de l’agent") : tr("Suggestions de tâches")}><div className="agent-tag-list">{tagResults.map((item, index) => <React.Fragment key={item.id}>{item.group && item.group !== tagResults[index - 1]?.group && <div className="agent-tag-group" role="presentation">{tr(MENTION_GROUPS[item.group])}</div>}<button type="button" role="option" aria-selected={index === tagIndex} className={item.group ? `mention-${item.group}` : undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => selectTag(item)}>{item.agent ? renderAgentIcon?.(item.agent) : item.icon && <AppIcon name={item.icon} size={14}/>}<strong>{item.label}</strong><small>{item.detail}</small></button></React.Fragment>)}</div></div>}
      {slashOpen && <div className="agent-tag-panel agent-tag-autocomplete agent-slash-menu" role="listbox" aria-label={tr("Commandes du terminal")}><div className="agent-tag-list">{slashResults.map((item, index) => <button type="button" role="option" aria-selected={index === Math.min(slashIndex, slashResults.length - 1)} key={item.name} onMouseDown={(event) => event.preventDefault()} onClick={() => selectSlash(item)}><strong>{item.name}{item.args && <em> {item.args}</em>}</strong><small>{tr(item.description)}</small></button>)}</div></div>}
      {commandNotice && <div className="agent-chat-held-notice" role="status"><AppIcon name="terminal" size={14}/> {tr("Commande {0} envoyée au terminal : la réponse s'affiche dans le terminal de l'agent.", commandNotice)}</div>}
      {nextPrompt && !draft && <div className="agent-chat-next-chip"><button type="button" className="agent-chat-next-use" aria-label={tr("Utiliser la suggestion : {0}", nextPrompt.text)} onClick={() => { updateDraft(nextPrompt.text); input.current?.focus(); }}><AppIcon name="edit" size={14}/><span>{nextPrompt.text}</span></button><button type="button" className="agent-chat-next-dismiss" aria-label={tr("Ignorer la suggestion")} onClick={dismissNextPrompt}>×</button></div>}
      {prPicker && <ComposerPrPicker api={api} sessionId={session.id} onPick={insertPr} onClose={closePrPicker}/>}
      {agentPicker && <div className="agent-tag-panel" role="dialog" aria-label={tr("Mentionner un agent")}><header><strong>{tr("Mentionner un agent")}</strong><button type="button" aria-label={tr("Fermer")} onClick={() => setAgentPicker(false)}>×</button></header><input aria-label={tr("Rechercher un agent à mentionner")} placeholder={tr("Rechercher un agent…")} value={agentQuery} onChange={(event) => setAgentQuery(event.target.value)}/><small>{tr("Ajoute une référence au message, sans contacter l’agent automatiquement.")}</small><div className="agent-tag-list">{agents.filter((item) => item.id !== session.id && `${item.name} ${item.project?.name || ""}`.toLocaleLowerCase("fr").includes(agentQuery.trim().toLocaleLowerCase("fr"))).slice(0, 30).map((item) => <button key={item.id} type="button" onClick={() => { const reference = `@${item.name} (agent Noyau : ${item.agentId || item.id})`; updateDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}${reference} `); setAgentPicker(false); setAgentQuery(""); input.current?.focus(); }}>{renderAgentIcon?.(item)}<strong>{item.name}</strong><small>{item.project?.name || tr("Sans projet")}</small></button>)}</div></div>}
      {replyTo && <div className="agent-chat-replying"><AppIcon name="edit" size={13}/><span><strong>{tr("Réponse à :")}</strong> {replyTo}</span><button type="button" aria-label={tr("Annuler la réponse à cette question")} onClick={() => setReplyTo(null)}>×</button></div>}
      {rewinding && <div className="agent-chat-replying agent-chat-rewinding" role="status"><AppIcon name="rewind" size={13}/><span><strong>{tr("Modifier à partir d’ici :")}</strong> {tr("à l’envoi, l’agent repart juste avant ce message et oublie la suite. Les fichiers ne sont pas restaurés.")}</span><button type="button" aria-label={tr("Annuler la modification")} title={`${tr("Annuler la modification")} (Échap)`} onClick={() => { setRewinding(null); updateDraft(""); }}>×</button></div>}
      {queue.length > 0 && <div className={`agent-chat-queue-bar${queuePaused ? " paused" : ""}`} role="status"><AppIcon name={queuePaused ? "pause" : "refresh"} size={14}/><span>{queuePaused ? tr("File en pause · {0} en attente", queue.length) : tr("{0} en file d'attente", queue.length)}</span><button type="button" onClick={() => updateQueuePaused((paused) => !paused)}><AppIcon name={queuePaused ? "play" : "pause"} size={13}/>{queuePaused ? tr("Reprendre la file") : tr("Mettre en pause")}</button></div>}
      <form ref={composeForm} data-tour="composer" className={`agent-chat-compose${!composerFocused && !draft.trim() && !attachments.length && !toolsOpen && !rewinding && !delegating ? " idle" : ""}`} onFocus={composerFocus} onBlur={composerBlur} onSubmit={(event) => { if (rewinding) { event.preventDefault(); void submitRewind(); } else if (agentBusy && busyMode === "queue") { event.preventDefault(); enqueueDraft(); } else send(event); }}>
        {markdownPreview && <div className="agent-chat-markdown-preview" aria-label={tr("Aperçu Markdown")}><div className="agent-chat-markdown-preview-head"><span>{tr("Aperçu Markdown")}</span><button type="button" aria-label={tr("Fermer l'aperçu Markdown")} onClick={() => setMarkdownPreview(false)}>×</button></div><div className="agent-chat-markdown-preview-body">{draft.trim() ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{draft}</ReactMarkdown> : <small style={{ color: "var(--ny-text-muted)" }}>{tr("Saisis du Markdown ci-dessous pour le voir mis en forme en direct.")}</small>}</div></div>}
        <textarea
          ref={input}
          writingsuggestions="false"
          value={draft}
          onChange={(e) => { updateDraft(e.target.value); setTagCaret(e.target.selectionStart); }}
          onSelect={(e) => setTagCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            // Ctrl+Maj+V : le prochain collage reste dans le texte, même long.
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v") { inlinePaste.current = true; setTimeout(() => { inlinePaste.current = false; }, 1000); }
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "m") { e.preventDefault(); setMarkdownPreview((on) => !on); return; }
            if (slashOpen) {
              if (e.key === "Escape") { e.preventDefault(); setSlashClosed(draft); return; }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setSlashIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + slashResults.length) % slashResults.length); return; }
              const chosen = slashResults[Math.min(slashIndex, slashResults.length - 1)];
              if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.nativeEvent?.isComposing && (chosen.args || chosen.name !== draft))) { e.preventDefault(); if (chosen.args || chosen.name !== draft) { selectSlash(chosen); return; } }
            }
            if (tag && tagResults.length) {
              if (e.key === "Escape") { e.preventDefault(); setTagCaret(null); return; }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setTagIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + tagResults.length) % tagResults.length); return; }
              if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.nativeEvent?.isComposing) { e.preventDefault(); selectTag(tagResults[Math.min(tagIndex, tagResults.length - 1)]); return; }
            }
            if (nextPrompt && !draft && e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); updateDraft(nextPrompt.text); return; }
            if (nextPrompt && !draft && e.key === "Escape") { e.preventDefault(); dismissNextPrompt(); return; }
            if (e.key === "Escape" && rewinding && !e.defaultPrevented) { e.preventDefault(); setRewinding(null); updateDraft(""); return; }
            if (e.key === "Enter" && (!e.shiftKey || e.ctrlKey || e.metaKey) && !e.nativeEvent?.isComposing) {
              e.preventDefault();
              if (rewinding) { void submitRewind(); return; }
              const intent = composeIntent({ working: agentBusy, mode: busyMode, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, queued: queue.length });
              if (intent === "steer-oldest") sendQueueItemNow(0);
              else if (intent === "queue") enqueueDraft();
              else if (intent === "send") send(e);
              return;
            }
            // Alt+Flèche haut : reprendre le dernier message en file pour le modifier.
            if (e.key === "ArrowUp" && e.altKey && queue.length && !draft.trim()) { e.preventDefault(); editQueueItem(queue.length - 1); return; }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") recallPrompt(e);
          }}
          onPaste={(e) => {
            const files = [...(e.clipboardData?.files || [])];
            if (files.length) { e.preventDefault(); addFiles(files); return; }
            const text = e.clipboardData?.getData("text/plain") || "";
            const field = e.currentTarget;
            const decision = pasteDecision(text, { draftLength: field.value.length, selectionLength: Math.abs(field.selectionEnd - field.selectionStart), inline: inlinePaste.current });
            inlinePaste.current = false;
            if (decision !== "attach") return;
            e.preventDefault();
            addFiles([new File([text], pasteFileName(text, new Date(), tr("collage")), { type: "text/plain" })], { pasted: pasteSummary(text) });
          }}
          placeholder={delegating ? tr("Demande à confier à un nouvel agent, créé par {0}…", session.name) : nextPrompt ? nextPrompt.text : tr("Écrire à {0}…", session.name)}
          aria-label={tr("Message à l’agent")}
          rows={2}
          maxLength={COMPOSER_LIMIT}
        />
        <div ref={actionsRow} className={`agent-chat-actions${toolsOpen ? " tools-open" : ""}${compactActions ? " compact" : ""}`}>
          {!visibleTools.stash && <PromptStash formRef={composeForm} draft={draft} attachments={attachments} uploading={uploading} origin={session.name} onRestore={restoreStashed} onStashed={() => { updateDraft(""); updateAttachments([]); }} button={false}/>}
          {toolOrder.map((key) => {
            if (!visibleTools[key]) return null;
            if (key === "dictate") return onDictation ? <button key={key} type="button" className={`agent-chat-tool agent-chat-dictate${dictating ? " on" : ""}`} aria-pressed={Boolean(dictating)} aria-label={dictating ? tr("Arrêter la dictée") : tr("Dicter un message")} title={dictating ? tr("Arrêter la dictée") : tr("Dicter un message")} onPointerDown={(event) => { if (event.pointerType === "touch") event.preventDefault(); }} onClick={() => { if (window.matchMedia?.("(pointer: coarse)").matches) input.current?.blur(); onDictation(); }}><AppIcon name={dictating ? "stop" : "microphone"} size={18}/></button> : null;
            if (key === "attach") return <label key={key} className="agent-chat-attach" title={tr("Joindre un fichier ou une image au message")} aria-label={tr("Joindre des fichiers")}><input type="file" multiple disabled={uploading} onChange={(e) => { addFiles([...e.target.files]); e.target.value = ""; }} /><span>{uploading ? "…" : <AppIcon name="paperclip" size={18}/>}</span></label>;
            if (key === "engine") return <EnginePicker key={key} session={session} api={api}/>;
            if (key === "permissions") return <PermissionChip key={key} session={session} api={api}/>;
            if (key === "task") return onTagTodo ? <button key={key} type="button" className="agent-chat-tool" aria-label={tr("Taguer une tâche")} title={tr("Taguer une tâche")} onClick={onTagTodo}><AppIcon name="task" size={18}/></button> : null;
            if (key === "note") return onCreateNote ? <button key={key} type="button" className="agent-chat-tool" aria-label={tr("Joindre un texte")} title={tr("Écrire ou coller un texte (jeton, config, long texte) qui part en fichier joint")} onClick={onCreateNote}><AppIcon name="edit" size={18}/></button> : null;
            if (key === "mention") return agents.length > 1 ? <button key={key} type="button" className="agent-chat-tool" aria-label={tr("Mentionner un agent")} title={tr("Mentionner un agent")} onClick={() => setAgentPicker((open) => !open)}><span className="agent-chat-at">@</span></button> : null;
            if (key === "pr") return gitRepo ? <button key={key} type="button" className={`agent-chat-tool agent-chat-pr-tool${prPicker ? " active" : ""}`} aria-expanded={prPicker} aria-label={tr("Citer une pull request")} title={tr("Citer une pull request (ou tape « # »)")} onClick={() => setPrPicker((open) => !open)}><span className="agent-chat-at">#</span></button> : null;
            if (key === "stash") return <PromptStash key={key} formRef={composeForm} draft={draft} attachments={attachments} uploading={uploading} origin={session.name} onRestore={restoreStashed} onStashed={() => { updateDraft(""); updateAttachments([]); }}/>;
            if (key === "markdown") return <button key={key} type="button" className={`agent-chat-tool${markdownPreview ? " active" : ""}`} aria-pressed={markdownPreview} aria-label={tr("Aperçu Markdown")} title={tr("Aperçu Markdown en direct (Ctrl+Maj+M)")} onClick={() => setMarkdownPreview((on) => !on)}><AppIcon name="eye" size={18}/></button>;
            if (key === "later") return <button key={key} type="button" className="agent-chat-tool agent-chat-later" disabled={!draft.trim() && attachments.length === 0} aria-label={tr("Mettre en file d'attente pour plus tard")} title={tr("Plus tard : le message attend que l'agent ait fini sa tâche (Ctrl+Entrée)")} onClick={enqueueDraft}><AppIcon name="clock" size={18}/></button>;
            if (key === "plan") return <button key={key} type="button" className={`agent-chat-tool agent-chat-plan-toggle${planFirst ? " active" : ""}`} aria-pressed={planFirst} aria-label={tr("Plan d'abord")} title={planFirst ? tr("Plan d'abord activé : {0} proposera un plan à valider avant de toucher au code. Cliquer pour désactiver.", session.name) : tr("Plan d'abord : {0} proposera un plan à valider avant de toucher au code", session.name)} onClick={() => setPlanFirst(!planFirst)}><AppIcon name="list" size={18}/></button>;
            if (key === "delegate") return <button key={key} type="button" className={`agent-chat-tool agent-chat-delegate${delegating ? " active" : ""}`} aria-pressed={delegating} aria-label={tr("Confier à un nouvel agent")} title={delegating ? tr("{0} créera un agent dédié pour ce message. Cliquer pour annuler.", session.name) : tr("Confier ce message à un nouvel agent dédié, créé par {0}", session.name)} onClick={() => { setDelegating((on) => !on); input.current?.focus(); }}><AppIcon name="robot" size={18}/></button>;
            return null;
          })}
          <button type="button" className={`agent-chat-tool agent-chat-more-tools${toolsOpen ? " active" : ""}`} aria-expanded={toolsOpen} aria-label={toolsOpen ? tr("Masquer les outils") : tr("Plus d’outils")} title={toolsOpen ? tr("Masquer les outils") : tr("Plus d’outils")} onClick={() => { if (!toolsOpen) input.current?.blur(); setManageToolsOpen(false); setToolsOpen((open) => !open); }}><AppIcon name="more" size={20}/></button>
          {toolsOpen && createPortal(<div className={`agent-chat-tools-layer${manageToolsOpen ? " managing" : ""}`} style={toolsAnchor(composeForm.current)}>
          <button type="button" className="agent-chat-tools-backdrop" aria-label={tr("Fermer les outils")} onClick={() => { setToolsOpen(false); setManageToolsOpen(false); }}/>
          <div className="agent-chat-tools-panel open" role="dialog" aria-label={tr("Outils du message")} onClickCapture={(event) => { if (event.target.closest?.("button:not(.prompt-stash-button)") && !event.target.closest(".agent-chat-busy-mode") && !event.target.closest(".agent-chat-manage-inline") && !event.target.closest(".agent-chat-tools-toggles")) setTimeout(() => setToolsOpen(false), 0); }}>
            {manageToolsOpen ? (
              <div className="agent-chat-tools-manage-view">
                <div className="agent-chat-manage-head">
                  <strong>{tr("Boutons visibles dans la barre")}</strong>
                  <button type="button" className="agent-chat-manage-inline" onClick={() => setManageToolsOpen(false)}>{tr("Terminé")}</button>
                </div>
                <p className="agent-chat-manage-help">{tr("Fais glisser la poignée pour changer l'ordre (au doigt : appui long sur la ligne puis glisser).")}</p>
                <div className={`agent-chat-tools-toggles${toolSort.drag ? " is-sorting" : ""}`} ref={toolSort.listRef}>
                  {toolSort.visible.map((key) => (
                    <div key={key} {...toolSort.rowProps(key)} className={`agent-chat-tool-row${visibleTools[key] ? " on" : ""}${toolSort.rowState(key)}`}>
                      {composerToolRow(key)}
                    </div>
                  ))}
                  {toolSort.ghostStyle && <div className={`agent-chat-tool-row agent-chat-tool-ghost${visibleTools[toolSort.drag.key] ? " on" : ""}`} aria-hidden="true" style={toolSort.ghostStyle}>{composerToolRow(toolSort.drag.key, true)}</div>}
                  <div className="ny-sr-only" aria-live="assertive" role="status">{toolSort.announce}</div>
                </div>
              </div>
            ) : (
              <>
                {/* Attaching is reachable here too: on a phone the idle composer hides the paperclip until the field is focused. */}
                <label className="agent-chat-tool agent-chat-tools-attach" title={tr("Joindre un fichier ou une image au message")}><input type="file" multiple disabled={uploading} onChange={(e) => { addFiles([...e.target.files]); e.target.value = ""; setToolsOpen(false); }} /><AppIcon name="paperclip" size={18}/><span className="agent-chat-tool-label">{tr("Fichier")}</span></label>
                {onTagTodo && <button type="button" className="agent-chat-tool" aria-label={tr("Taguer une tâche")} title={tr("Taguer une tâche")} onClick={onTagTodo}><AppIcon name="task" size={18}/><span className="agent-chat-tool-label">{tr("Tâche")}</span></button>}
                {onCreateNote && <button type="button" className="agent-chat-tool" aria-label={tr("Joindre un texte")} title={tr("Écrire ou coller un texte (jeton, config, long texte) qui part en fichier joint")} onClick={onCreateNote}><AppIcon name="edit" size={18}/><span className="agent-chat-tool-label">{tr("Texte joint")}</span></button>}
                {agents.length > 1 && <button type="button" className="agent-chat-tool" aria-label={tr("Mentionner un agent")} title={tr("Mentionner un agent")} onClick={() => setAgentPicker((open) => !open)}><span className="agent-chat-at">@</span><span className="agent-chat-tool-label">{tr("Mentionner")}</span></button>}
                {gitRepo && <button type="button" className={`agent-chat-tool agent-chat-pr-tool${prPicker ? " active" : ""}`} aria-expanded={prPicker} aria-label={tr("Citer une pull request")} title={tr("Citer une pull request (ou tape « # »)")} onClick={() => setPrPicker((open) => !open)}><span className="agent-chat-at">#</span><span className="agent-chat-tool-label">{tr("PR")}</span></button>}
                <PromptStash formRef={composeForm} draft={draft} attachments={attachments} uploading={uploading} origin={session.name} onRestore={restoreStashed} onStashed={() => { updateDraft(""); updateAttachments([]); }} shortcut={false}/>
                <button type="button" className={`agent-chat-tool${markdownPreview ? " active" : ""}`} aria-pressed={markdownPreview} aria-label={tr("Aperçu Markdown")} title={tr("Aperçu Markdown en direct (Ctrl+Maj+M)")} onClick={() => setMarkdownPreview((on) => !on)}><AppIcon name="eye" size={18}/><span className="agent-chat-tool-label">{tr("Markdown")}</span></button>
                <button type="button" className="agent-chat-tool agent-chat-later" disabled={!draft.trim() && attachments.length === 0} aria-label={tr("Mettre en file d'attente pour plus tard")} title={tr("Plus tard : le message attend que l'agent ait fini sa tâche (Ctrl+Entrée)")} onClick={enqueueDraft}><AppIcon name="clock" size={18}/><span className="agent-chat-tool-label">{tr("Plus tard")}</span></button>
                <button type="button" className={`agent-chat-tool agent-chat-plan-toggle${planFirst ? " active" : ""}`} aria-pressed={planFirst} aria-label={tr("Plan d'abord")} title={planFirst ? tr("Plan d'abord activé : {0} proposera un plan à valider avant de toucher au code. Cliquer pour désactiver.", session.name) : tr("Plan d'abord : {0} proposera un plan à valider avant de toucher au code", session.name)} onClick={() => setPlanFirst(!planFirst)}><AppIcon name="list" size={18}/><span className="agent-chat-tool-label">{tr("Plan d'abord")}</span></button>
                <button type="button" className={`agent-chat-tool agent-chat-delegate${delegating ? " active" : ""}`} aria-pressed={delegating} aria-label={tr("Confier à un nouvel agent")} title={delegating ? tr("{0} créera un agent dédié pour ce message. Cliquer pour annuler.", session.name) : tr("Confier ce message à un nouvel agent dédié, créé par {0}", session.name)} onClick={() => { setDelegating((on) => !on); input.current?.focus(); }}><AppIcon name="robot" size={18}/><span className="agent-chat-tool-label">{tr("Nouvel agent")}</span></button>
                <div className={`agent-chat-busy-mode ${busyMode}`} role="radiogroup" aria-label={tr("Pendant que l'agent travaille")}>
                  <span className="agent-chat-busy-title">{tr("Pendant que l'agent travaille")}</span>
                  <span className="agent-chat-busy-seg">
                    {[["steer", "play", tr("Pilotage"), tr("lu tout de suite"), tr("Pilotage : l'agent lit ton message pendant sa tâche.")], ["queue", "clock", tr("File"), tr("après sa tâche"), tr("File d'attente : tes messages attendent que l'agent ait fini.")]].map(([mode, icon, label, hint, title]) => <button type="button" role="radio" key={mode} aria-checked={busyMode === mode} className={busyMode === mode ? "on" : ""} title={title} onClick={() => setBusyMode(mode)}><AppIcon name={icon} size={14}/><span>{label}</span><small>{hint}</small></button>)}
                  </span>
                </div>
                <div className="agent-chat-manage-footer">
                  <button type="button" className="agent-chat-manage-inline agent-chat-manage-link" aria-label={tr("Configurer la barre d'outils")} onClick={() => setManageToolsOpen(true)}>
                    <AppIcon name="sliders" size={14}/>
                    <span>{tr("Personnaliser la barre")}</span>
                  </button>
                </div>
              </>
            )}
          </div>
          </div>, document.body)}
          {nextPrompt && !draft && <span className={`agent-chat-next-prompt source-${nextPrompt.source}`} title={nextPrompt.source === "ai" ? tr("Suggestion du modèle local d’après la dernière réponse") : tr("Suggestion d’après la fin de la dernière réponse")}><kbd>Tab</kbd><span className="agent-chat-next-label">{tr("reprendre la suggestion")}</span><button type="button" aria-label={tr("Ignorer la suggestion")} title={`${tr("Ignorer la suggestion")} (Échap)`} onClick={() => { dismissNextPrompt(); input.current?.focus(); }}>×</button></span>}
          {draft.length > COMPOSER_LIMIT * 0.8 && <span className={`agent-chat-counter${draft.length >= COMPOSER_LIMIT ? " full" : ""}`} aria-live="polite" title={tr("Au-delà, colle le texte : il partira en pièce jointe.")}>{tr("{0} / {1} caractères", draft.length.toLocaleString(LOCALE), COMPOSER_LIMIT.toLocaleString(LOCALE))}</span>}
          <button className="agent-chat-send" type="submit" aria-label={tr("Envoyer")} title={tr("Envoyer")} onPointerDown={(event) => { event.preventDefault(); }} onTouchStart={(event) => { const touch = event.changedTouches[0]; sendTouch.current = touch ? { x: touch.clientX, y: touch.clientY } : null; }} onTouchCancel={() => { sendTouch.current = null; }} onTouchEnd={(event) => { const start = sendTouch.current; const touch = event.changedTouches[0]; sendTouch.current = null; if (!start || !touch || Math.abs(touch.clientX - start.x) > 12 || Math.abs(touch.clientY - start.y) > 12 || event.currentTarget.disabled) return; event.preventDefault(); send(); }} disabled={!connected || uploading || (!draft.trim() && !attachments.length)}><AppIcon name="arrowUp" size={19}/></button>
        </div>
      </form><small>{!connected ? tr("Connexion interrompue : message conservé ici.") : agentBusy ? (busyMode === "queue" ? tr("Entrée : mettre en file · Ctrl+Entrée : envoyer tout de suite · Alt+↑ : modifier le dernier en file · Ctrl+K : recherche / IA") : tr("Entrée : envoyer tout de suite · Ctrl+Entrée : mettre en file · Alt+↑ : modifier le dernier en file · Ctrl+K : recherche / IA")) : tr("Entrée pour envoyer · Shift+Entrée pour aller à la ligne · Ctrl+K : recherche / IA")}</small>
    </div>
    {previewingFile && (
      <ProjectFilePreviewModal
        file={previewingFile}
        files={previewingFile.src ? [] : projectFiles.filter((f) => (f.projectId || projectId) === (previewingFile.projectId || projectId))}
        project={previewingFile.projectId || projectId}
        onClose={() => setPreviewingFile(null)}
        onSelectFile={(f) => setPreviewingFile(f)}
        onDownload={(filename) => previewingFile.src ? downloadUpload(previewingFile) : downloadProjectFile(previewingFile.projectId || projectId, filename)}
      />
    )}
  </section>;
}
