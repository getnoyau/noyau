// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useMemo, useState } from "react";
import { buildConversationTimeline, conversationQuestions, normalizeQuestion, obviouslyAnsweredIds, splitQuote } from "../../../../packages/shared/conversation-timeline.js";
import { tr } from "../i18n.js";
import { fallbackRecap, findMatchingTodo, reformulateRequest } from "../request-reformulate.js";
import { todoRef } from "../todo-refs.js";
import {
  FEED_PAGE,
  agentReplyTitle,
  keepIfSame,
  pollAi,
  recalledRecap,
  rememberRecap,
  todoClosed,
} from "./conversation-cache.js";

const EXCHANGES_POLL_MS = 20_000;
const QUESTION_STATUS_DELAY_MS = 700;
const RECAP_BATCH_DELAY_MS = 300;
const DEFAULT_TIMELINE_LIMIT = 20;

// Questions the founder closed from the pending pane, per conversation.
const DISMISSED_STORE = "noyau:dismissed-questions:";
const DISMISSED_MAX = 200;
function readDismissed(sessionId) {
  try { const list = JSON.parse(localStorage.getItem(`${DISMISSED_STORE}${sessionId}`)); return Array.isArray(list) ? list : []; } catch { return []; }
}

// Loads todos, project files, inter-agent exchanges, unanswered question checks and AI recaps for the side panel.
export function useConversationSideData({
  session,
  api,
  projectId,
  fileDeliveries,
  founderMessages,
  receivedExchanges,
  timelineOpen,
  sidePane,
  onOpenTodoRef,
  showOlder,
}) {
  const [projectFiles, setProjectFiles] = useState([]);
  const [todos, setTodos] = useState([]);
  const [recaps, setRecaps] = useState({});
  const [answeredQuestionIds, setAnsweredQuestionIds] = useState([]);
  const [notQuestions, setNotQuestions] = useState([]);
  const [dismissedQuestionIds, setDismissedQuestionIds] = useState(() => readDismissed(session.id));
  const [timelineLimit, setTimelineLimit] = useState(DEFAULT_TIMELINE_LIMIT);
  const [sentExchanges, setSentExchanges] = useState([]);
  const [peerFilter, setPeerFilter] = useState(null);
  const [focusedExchange, setFocusedExchange] = useState(null);
  const [threadLimit, setThreadLimit] = useState(FEED_PAGE);

  const ignoredQuestions = useMemo(() => new Set(notQuestions.map(normalizeQuestion)), [notQuestions]);

  useEffect(() => { setDismissedQuestionIds(readDismissed(session.id)); }, [session.id]);
  const dismissQuestion = useCallback((id) => {
    setDismissedQuestionIds((old) => {
      const next = [...new Set([...old, id])].slice(-DISMISSED_MAX);
      try { localStorage.setItem(`${DISMISSED_STORE}${session.id}`, JSON.stringify(next)); } catch { /* storage full: dismissal lasts this visit */ }
      return next;
    });
  }, [session.id]);

  useEffect(() => {
    setAnsweredQuestionIds([]);
    setTimelineLimit(DEFAULT_TIMELINE_LIMIT);
    setSentExchanges([]);
    setPeerFilter(null);
    setFocusedExchange(null);
  }, [session.id]);

  useEffect(() => { setThreadLimit(FEED_PAGE); }, [session.id, peerFilter]);

  const loadTodos = useCallback(async () => {
    try {
      const result = await api("/api/todos");
      setTodos(result?.todos || []);
    } catch { /* ignore */ }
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

  // Text key: avoid re-parsing every message's Markdown when the todo list reloads unchanged.
  const todoRefKey = todos.flatMap((todo) => [todoRef(todo.id), todo.ref ? String(todo.ref).toUpperCase() : null].filter(Boolean)).sort().join(",");
  const todoRefs = useMemo(() => new Set(todoRefKey ? todoRefKey.split(",") : []), [todoRefKey]);

  const openTodoInView = useCallback((todo) => {
    if (!todo) return;
    const detail = { id: todo.id, ref: todo.ref, status: todo.status, folderId: todo.folderId || null };
    try { sessionStorage.setItem("noyau-target-todo", JSON.stringify(detail)); } catch {}
    window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail }));
  }, []);

  const openTodoRef = useCallback((ref) => {
    if (onOpenTodoRef) return onOpenTodoRef(ref);
    const todo = todos.find((item) => todoRef(item.id) === ref || String(item.ref || "").toUpperCase() === ref);
    if (todo) openTodoInView({ ...todo, ref });
  }, [onOpenTodoRef, todos, openTodoInView]);

  const loadProjectFiles = useCallback(async () => {
    try {
      // Without a project, only this agent's own deliveries matter.
      const ids = projectId ? [projectId] : [];
      if (!ids.length) { setProjectFiles(keepIfSame([])); return; }
      const lists = await Promise.all(ids.map((id) => api(`/api/projects/${encodeURIComponent(id)}/files`).then((res) => (res.files || []).map((file) => ({ ...file, projectId: id })), () => [])));
      setProjectFiles(keepIfSame(lists.flat()));
    } catch { /* ignore */ }
  }, [projectId, api]);

  useEffect(() => {
    loadProjectFiles();
    const onFilesChanged = () => loadProjectFiles();
    window.addEventListener("noyau:files", onFilesChanged);
    return () => window.removeEventListener("noyau:files", onFilesChanged);
  }, [loadProjectFiles]);

  const deliveryKey = fileDeliveries.map((file) => `${file.projectId}/${file.name}`).join("|");
  useEffect(() => { if (deliveryKey) loadProjectFiles(); }, [deliveryKey, loadProjectFiles]);

  useEffect(() => {
    let active = true;
    const loadExchanges = async () => {
      if (document.hidden) return;
      const result = await api(`/api/map/exchanges?project=all&window=7d&agent=${encodeURIComponent(session.id)}`).catch(() => null);
      if (active && Array.isArray(result?.exchanges)) setSentExchanges(result.exchanges.filter((item) => item.fromId === session.id));
    };
    void loadExchanges();
    const timer = setInterval(loadExchanges, EXCHANGES_POLL_MS);
    return () => { active = false; clearInterval(timer); };
  }, [api, session.id]);

  const threadItems = useMemo(() => [
    ...receivedExchanges.map((item) => ({ id: item.id, incoming: true, peer: item.message.from || tr("common.agent"), at: item.message.at, text: item.message.text, replies: item.replies })),
    ...sentExchanges.map((item) => ({ id: item.id, incoming: false, peer: item.to, at: item.at, text: item.text, replies: item.reply ? [{ stableId: `${item.id}:reply`, text: item.reply, at: null, fromPeer: true }] : [] })),
  ].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)), [receivedExchanges, sentExchanges]);

  const threadPeers = useMemo(() => [...new Set(threadItems.map((item) => item.peer))], [threadItems]);
  const filteredThread = peerFilter ? threadItems.filter((item) => item.peer === peerFilter) : threadItems;
  const shownThread = filteredThread.slice(0, threadLimit);
  const showMoreThread = () => {
    if (threadLimit < filteredThread.length) setThreadLimit((value) => value + FEED_PAGE);
    else showOlder();
  };

  useEffect(() => {
    let active = true;
    api("/api/agent/not-questions").then((result) => { if (active && Array.isArray(result?.items)) setNotQuestions(result.items); }).catch(() => {});
    return () => { active = false; };
  }, [api]);

  const flagNotQuestion = (question) => {
    setNotQuestions((old) => [...old, question]);
    api("/api/agent/not-questions", { method: "POST", body: JSON.stringify({ question }) }).catch(() => setNotQuestions((old) => old.filter((text) => text !== question)));
  };

  const questionPayload = useMemo(() => {
    const settled = new Set(obviouslyAnsweredIds(founderMessages));
    return JSON.stringify(conversationQuestions(founderMessages, { ignored: ignoredQuestions }).filter((item) => !settled.has(item.id)).slice(-30));
  }, [founderMessages, ignoredQuestions]);

  useEffect(() => {
    let active = true;
    const questions = JSON.parse(questionPayload).reverse();
    if (!questions.length) return () => { active = false; };
    const batches = [];
    for (let i = 0; i < questions.length; i += 5) batches.push(questions.slice(i, i + 5));
    const work = async () => {
      while (active && batches.length) {
        const batch = batches.shift();
        try {
          const result = await pollAi(api, "/api/agent/question-status", { questions: batch }, () => active);
          if (active && Array.isArray(result?.answered)) setAnsweredQuestionIds((old) => [...new Set([...old, ...result.answered])]);
        } catch { /* unknown answers stay open */ }
      }
    };
    const timer = setTimeout(() => { void work(); void work(); }, QUESTION_STATUS_DELAY_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [questionPayload, api, session.id]);

  const questionsByMessage = useMemo(() => {
    const answered = new Set([...answeredQuestionIds, ...dismissedQuestionIds, ...obviouslyAnsweredIds(founderMessages)]);
    const groups = new Map();
    for (const item of conversationQuestions(founderMessages, { ignored: ignoredQuestions })) {
      groups.set(item.messageId, [...(groups.get(item.messageId) || []), { ...item, answered: answered.has(item.id) }]);
    }
    return groups;
  }, [founderMessages, answeredQuestionIds, dismissedQuestionIds, ignoredQuestions]);

  const timelineItems = useMemo(() => buildConversationTimeline(founderMessages, {
    answeredIds: [...answeredQuestionIds, ...dismissedQuestionIds],
    ignored: ignoredQuestions,
    working: session.agentStatus?.state === "working",
    limitPerRole: timelineLimit,
  }).map((message) => {
    const todo = message.role === "user" ? findMatchingTodo(message.text, todos, projectId) : null;
    return {
      id: message.stableId,
      text: message.text,
      role: message.role,
      title: message.role === "assistant" ? agentReplyTitle(message.text, message.questions) : reformulateRequest(splitQuote(message.text).body, todo),
      bullets: fallbackRecap(message.text, todo),
      at: message.at,
      status: todoClosed(todo) && message.status === "working" ? "done" : message.status,
      statusLabel: message.role === "assistant"
        ? (message.status === "question" ? tr("conversation.questionWaitingAnswer") : message.status === "progress" ? tr("conversation.progressUpdate") : tr("conversation.agentReply"))
        : message.status === "working" && !todoClosed(todo) ? tr("conversation.agentStillWorkingRequest") : tr("conversation.requestHandled"),
      questions: message.questions,
      todo,
    };
  }), [founderMessages, answeredQuestionIds, dismissedQuestionIds, ignoredQuestions, todos, projectId, session.agentStatus?.state, timelineLimit]);

  const loadRecap = useCallback(async (item) => {
    if (!item?.id || !item?.text || recaps[item.id]?.ai) return;
    const instantBullets = item.bullets || fallbackRecap(item.text, item.todo);
    setRecaps((prev) => ({ ...prev, [item.id]: { bullets: prev[item.id]?.bullets || instantBullets, loading: true, ai: false } }));
    try {
      const result = await pollAi(api, "/api/agent/recap-prompt", { text: item.text, kind: item.role === "assistant" ? "reply" : "request" });
      if (result?.bullets?.length) {
        if (result.ai) rememberRecap(item.text, result);
        setRecaps((prev) => ({ ...prev, [item.id]: { title: result.title, bullets: result.bullets, ai: result.ai === true, loading: false } }));
      }
    } catch {
      setRecaps((prev) => ({ ...prev, [item.id]: { bullets: prev[item.id]?.bullets || instantBullets, ai: false, loading: false } }));
    }
  }, [api, recaps]);

  const titleRequests = useMemo(() => JSON.stringify(timelineItems.filter((item) => item.role === "user").map(({ id, text }) => ({ id, text: text.slice(0, 12000) }))), [timelineItems]);
  useEffect(() => {
    let active = true;
    const queue = [];
    const known = {};
    for (const item of JSON.parse(titleRequests)) {
      const cached = recalledRecap(item.text);
      if (cached) known[item.id] = { ...cached, ai: true, loading: false };
      else queue.push(item);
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
        } catch { /* keep provisional title until next conversation change */ }
      }
    };
    const timer = setTimeout(() => { void work(); void work(); void work(); }, RECAP_BATCH_DELAY_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [titleRequests, api, session.id]);

  return {
    projectFiles,
    todos,
    todoRefs,
    openTodoInView,
    openTodoRef,
    recaps,
    loadRecap,
    flagNotQuestion,
    dismissQuestion,
    questionsByMessage,
    timelineItems,
    setTimelineLimit,
    threadItems,
    threadPeers,
    peerFilter,
    setPeerFilter,
    focusedExchange,
    setFocusedExchange,
    filteredThread,
    shownThread,
    setThreadLimit,
    showMoreThread,
  };
}
