// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useLayoutEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { messageTime, messageTimeFull, messageTimeIso } from "../../../../packages/shared/message-time.js";
import { AppIcon } from "../app-icon.jsx";
import { tr, LOCALE } from "../i18n.js";
import { fallbackRecap } from "../request-reformulate.js";

// The founder's request list, kept as the workbench's History tab.
export const RequestHistoryPane = React.memo(function RequestHistoryPane({
  timelineItems,
  founderMessagesCount,
  olderMessages,
  setTimelineLimit,
  showOlder,
  timelineListRef,
  timelineStick,
  expandedId,
  setExpandedId,
  recaps,
  loadRecap,
  showRawText,
  setShowRawText,
  scrollToMessage,
  onLeave,
  replyToQuestion,
  openTodoInView,
  onTagTodo,
}) {
  const hasOlderRequests = olderMessages > 0 || timelineItems.length < founderMessagesCount;
  const prependAnchorRef = useRef(null);
  const loadOlderRequests = useCallback(() => {
    if (!hasOlderRequests) return;
    const el = timelineListRef.current;
    if (el && !prependAnchorRef.current) {
      prependAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    }
    timelineStick.current = false;
    if (timelineItems.length < founderMessagesCount) setTimelineLimit((value) => value + 20);
    if (olderMessages > 0) showOlder();
  }, [hasOlderRequests, timelineItems.length, founderMessagesCount, olderMessages, setTimelineLimit, showOlder, timelineListRef, timelineStick]);

  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    const el = timelineListRef.current;
    if (!anchor || !el) return;
    const delta = el.scrollHeight - anchor.scrollHeight;
    if (delta > 0) el.scrollTop = anchor.scrollTop + delta;
    prependAnchorRef.current = null;
  }, [timelineItems.length, timelineListRef]);

  return (
    <div
      className="agent-chat-timeline-list"
      ref={timelineListRef}
      onScroll={(event) => {
        const el = event.currentTarget;
        timelineStick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
        if (el.scrollTop < 100 && hasOlderRequests) loadOlderRequests();
      }}
    >
      {hasOlderRequests && (
        <button type="button" className="agent-chat-timeline-older" onClick={loadOlderRequests}>
          {tr("agent.show20MoreMessages")}
        </button>
      )}
      {timelineItems.map((item) => {
        const isExpanded = expandedId === item.id;
        const jumpToItem = () => {
          scrollToMessage(item.id);
          onLeave?.();
        };
        return (
          <div key={item.id} className={`agent-chat-timeline-item ${item.status} ${item.role}`} onClick={jumpToItem} title={item.text}>
            <div className="agent-chat-timeline-top">
              <span className={`agent-chat-timeline-status-dot ${item.status}`} title={item.statusLabel}>
                {item.status === "working" && <span className="agent-chat-timeline-spin" />}
                {item.status === "question" && "?"}
                {item.status === "done" && "✓"}
                {item.status === "progress" && "…"}
              </span>
              <span
                className="agent-chat-timeline-text"
                title={item.text}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    jumpToItem();
                  }
                }}
              >
                <small className="agent-chat-timeline-role">{item.role === "assistant" ? tr("common.agent") : tr("common.you")}</small>
                {item.role === "user" && recaps[item.id]?.ai ? (recaps[item.id].title || recaps[item.id].bullets[0]) : item.title}
              </span>
              <button
                type="button"
                className="agent-chat-timeline-read-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  const next = expandedId === item.id ? null : item.id;
                  setExpandedId(next);
                  if (next) loadRecap(item);
                }}
                title={isExpanded ? tr("conversation.hideRecap") : tr("conversation.readAiRecap")}
              >
                {isExpanded ? tr("common.hide") : tr("conversation.recap")}
              </button>
            </div>

            {item.questions?.length > 0 && (
              <div className="agent-chat-unanswered">
                {item.questions.map((question, index) => (
                  <button type="button" key={index} title={tr("common.reply")} onClick={(event) => { event.stopPropagation(); replyToQuestion(question); }}>
                    ? {question}
                  </button>
                ))}
              </div>
            )}

            {isExpanded && (
              <div className="agent-chat-timeline-full-prompt" onClick={(event) => event.stopPropagation()}>
                <div className="agent-chat-timeline-recap-head">
                  <span className="agent-chat-timeline-recap-title">
                    {recaps[item.id]?.loading ? tr("conversation.summarizing") : recaps[item.id]?.ai ? tr("conversation.aiRecap") : tr("conversation.temporarySummaryAiUnavailable")}
                  </span>
                  <button
                    type="button"
                    className="agent-chat-timeline-raw-toggle"
                    onClick={() => setShowRawText((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                    title={tr("conversation.switchBetweenStructuredRecapRaw")}
                  >
                    {showRawText[item.id] ? tr("conversation.viewRecap") : tr("conversation.rawText")}
                  </button>
                </div>
                {showRawText[item.id] ? (
                  <div className="agent-chat-timeline-raw-text">{item.text}</div>
                ) : (
                  <ul className="agent-chat-timeline-recap-list">
                    {(recaps[item.id]?.bullets || item.bullets || fallbackRecap(item.text, item.todo)).map((bullet, idx) => (
                      <li key={idx} className="agent-chat-timeline-recap-bullet">
                        <span className="recap-dash">›</span>
                        <span className="recap-body">{bullet}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {item.todo ? (
              <div className="agent-chat-timeline-todo-card" onClick={(event) => event.stopPropagation()}>
                <div className="agent-chat-timeline-todo-head">
                  <span className="agent-chat-timeline-todo-ref">{item.todo.ref}</span>
                  <span className={`agent-chat-timeline-todo-status ${item.todo.status}`}>
                    {item.todo.status === "done" ? `✓ ${tr("common.done")}` : item.todo.status === "review" ? tr("conversation.review") : tr("conversation.do")}
                  </span>
                  <button type="button" className="agent-chat-timeline-todo-btn" onClick={() => openTodoInView(item.todo)} title={tr("conversation.viewTasksWindow")} aria-label={tr("conversation.viewTasksWindow")}>
                    {tr("conversation.viewTask")}
                  </button>
                </div>
              </div>
            ) : (
              item.role === "user" && onTagTodo && (
                <div className="agent-chat-timeline-no-todo" onClick={(event) => event.stopPropagation()}>
                  <button type="button" className="agent-chat-timeline-tag-btn" onClick={() => onTagTodo(item.text)} title={tr("conversation.linkCreateTask")}>
                    {tr("conversation.task")}
                  </button>
                </div>
              )
            )}
          </div>
        );
      })}
      {timelineItems.length === 0 && <div className="agent-chat-timeline-empty">{tr("conversation.noRecentRequests")}</div>}
    </div>
  );
});

// Messages exchanged with other agents.
export const AgentThreadPane = React.memo(function AgentThreadPane({
  sessionName,
  threadPeers,
  peerFilter,
  setPeerFilter,
  shownThread,
  focusedExchange,
  showMoreThread,
  reactToExchange,
}) {
  return (
    <div
      className="agent-chat-thread"
      onScroll={(event) => {
        const el = event.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 300) showMoreThread();
      }}
    >
      {threadPeers.length > 1 && (
        <div className="agent-chat-thread-peers">
          <button type="button" className={!peerFilter ? "on" : ""} onClick={() => setPeerFilter(null)}>{tr("common.all")}</button>
          {threadPeers.map((peer) => <button type="button" key={peer} className={peerFilter === peer ? "on" : ""} onClick={() => setPeerFilter(peer)}>{peer}</button>)}
        </div>
      )}
      {shownThread.length === 0 && <div className="agent-chat-timeline-empty">{tr("conversation.noExchangeAnotherAgent")}</div>}
      {shownThread.map((item) => (
        <article key={item.id} data-exchange-id={item.id} className={`agent-chat-thread-item ${item.incoming ? "incoming" : "sent"}${focusedExchange === item.id ? " focused" : ""}`}>
          <header>
            <strong>{item.incoming ? `${item.peer} → ${sessionName}` : `${sessionName} → ${item.peer}`}</strong>
            {item.at && <time dateTime={messageTimeIso(item.at)} title={messageTimeFull(item.at, LOCALE)}>{messageTime(item.at, LOCALE)}</time>}
          </header>
          <div className="agent-chat-markdown agent-chat-thread-text">
            <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]}>{item.text}</ReactMarkdown>
          </div>
          {item.replies.map((reply) => (
            <div key={reply.stableId} className="agent-chat-thread-reply">
              <small>{tr("common.reply2", item.incoming ? sessionName : item.peer)}</small>
              <div className="agent-chat-markdown">
                <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]}>{reply.text}</ReactMarkdown>
              </div>
            </div>
          ))}
          <button type="button" className="agent-chat-thread-react" onClick={() => reactToExchange(item)}>
            <AppIcon name="edit" size={12} />{tr("conversation.react")}
          </button>
        </article>
      ))}
    </div>
  );
});
