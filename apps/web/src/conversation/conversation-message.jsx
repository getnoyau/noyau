// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { isYesNoQuestion, splitQuote } from "../../../../packages/shared/conversation-timeline.js";
import { oneLine } from "../../../../packages/shared/inter-agent-thread.js";
import { messageTime, messageTimeFull, messageTimeIso } from "../../../../packages/shared/message-time.js";
import { AppIcon } from "../app-icon.jsx";
import { profileAvatarUrl } from "../assignees.jsx";
import { AttachmentChip } from "../attachment-chip.jsx";
import { AuthedImage } from "../authed-image.jsx";
import { CopyMessageButton } from "../copy-message-button.jsx";
import { FileTypeIcon } from "../file-type-icon.jsx";
import { FoldedText } from "../folded-text.jsx";
import { revealQuestion } from "./question-locate.js";
import { tr, LOCALE } from "../i18n.js";
import { attachmentName, splitAttachments, uploadPreview } from "../message-attachments.js";
import { downloadProjectFile, formatFileBytes, getFileBadgeClass, getFileCategory } from "../project-file-preview.jsx";
import { ToolGroup } from "../tool-activity.jsx";
import { TurnFold } from "../turn-fold.jsx";
import { AvatarFace } from "../user-avatar.jsx";
import { ChatMarkdown, OwnText, ReplyMarkdown } from "./chat-markdown.jsx";
import { assistantName, stamp } from "./conversation-cache.js";
import { EngineSwitchCard } from "./engine-switch-card.jsx";
import { useProjectImage } from "../app/project-icons.jsx";
import { Mark } from "../noyau-mark.jsx";

const EMPTY_AGENTS = new Map();

// Agent avatar in the message header: its project logo, otherwise Noyau's mark for a core agent, otherwise its initial.
// Loaded like the sidebar icons: the native app authenticates with a header a plain <img src> never sends.
// A logo that still fails falls back to the initial, not a broken image.
function AgentMark({ session }) {
  const image = useProjectImage(session.logoUrl || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  if (image && !failed) return <img src={image} alt="" decoding="sync" onError={() => setFailed(true)} />;
  if (session.core) return <Mark />;
  return <span>{String(session.name || "A").trim().slice(0, 1).toUpperCase()}</span>;
}

function SkillAddedCard({ skills, session }) {
  if (!skills.length) return null;
  return (
    <div className="agent-chat-plan-card agent-chat-skill-added" role="status">
      <AppIcon name="sliders" size={18} />
      <div>
        <strong>{skills.length > 1 ? tr("conversation.skillsAdded", skills.map((item) => item.name).join(", ")) : tr("conversation.skillAdded", skills[0].name)}</strong>
        <p>{tr("conversation.addedAgentsSkillsListNoyau")}</p>
        {skills.some((item) => item.withoutRights) && <p>{tr("conversation.skillWithoutRights")}</p>}
      </div>
      <div className="agent-chat-plan-actions">
        <button type="button" className="primary" onClick={() => window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: `agent:${session.agentId || session.id}` } }))}>
          {tr("common.manageSkills")}
        </button>
      </div>
    </div>
  );
}

function SharedFilesList({ files, projectId, onPreview }) {
  if (!files.length) return null;
  const profileId = typeof localStorage !== "undefined" ? localStorage.getItem("noyau:profile") : "";
  return (
    <div className="agent-chat-shared-files" aria-label={tr("conversation.sharedFilesMentioned")}>
      <div className="agent-chat-shared-files-head">
        <AppIcon name="folder" size={13} />
        <span>{files.length === 1 ? tr("conversation.sharedFileAvailable") : tr("conversation.sharedFilesAvailable")}</span>
      </div>
      <div className="agent-chat-shared-files-list">
        {files.map((file) => {
          const category = getFileCategory(file.extension);
          const thumbUrl = category === "image"
            ? `/api/projects/${encodeURIComponent(file.projectId || projectId)}/files/${encodeURIComponent(file.name)}?thumb=1&inline=1`
            : null;
          return (
            <div
              key={file.name}
              className="agent-chat-file-card"
              onClick={() => onPreview(file)}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onPreview(file);
                }
              }}
            >
              {thumbUrl ? (
                <div className="agent-chat-file-thumb">
                  <AuthedImage
                    url={thumbUrl}
                    profileId={profileId}
                    alt={file.name}
                    fallback={(
                      <div className={`agent-chat-file-badge ${getFileBadgeClass(file.extension)}`}>
                        <FileTypeIcon extension={file.extension} size={20} />
                      </div>
                    )}
                  />
                </div>
              ) : (
                <div className={`agent-chat-file-badge ${getFileBadgeClass(file.extension)}`}>
                  <FileTypeIcon extension={file.extension} directory={file.isDirectory || file.kind === "folder"} size={20} />
                </div>
              )}
              <div className="agent-chat-file-details">
                <span className="agent-chat-file-name" title={file.name}>{file.name}</span>
                <span className="agent-chat-file-size">{formatFileBytes(file.size)}</span>
              </div>
              <div className="agent-chat-file-actions" onClick={(event) => event.stopPropagation()}>
                <button type="button" className="agent-chat-file-btn primary" title={tr("conversation.directPreview")} aria-label={tr("conversation.directPreview2", file.name)} onClick={() => onPreview(file)}>
                  <AppIcon name="eye" size={14} />
                  <span>{tr("common.viewVerb")}</span>
                </button>
                <button type="button" className="agent-chat-file-btn" title={tr("common.download")} aria-label={tr("common.download2", file.name)} onClick={() => downloadProjectFile(file.projectId || projectId, file.name)}>
                  <AppIcon name="download" size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const ConversationFeedItem = React.memo(function ConversationFeedItem({
  message,
  session,
  api,
  connected,
  agentBusy,
  activity,
  lostSinceMs = null,
  waitingCallId = null,
  findOpen,
  isCurrentExecutingPrompt,
  skillsAfterHere,
  streamingId,
  rewindCut,
  rewinding,
  focusedExchange,
  sidePane,
  timelineOpen,
  projectId,
  projectFiles,
  mentionedFiles,
  todoRefs,
  questions,
  agentsByName = EMPTY_AGENTS,
  forcedIds,
  lastPendingId = null,
  pendingCount = 0,
  onToggleTurn,
  onOpenExchange,
  onPreviewFile,
  onOpenTodoRef,
  onAnswerQuestion,
  onReplyToQuestion,
  onFlagNotQuestion,
  onDismissQuestion,
  onQuoteMessage,
  onForceSend,
  onRemovePending,
  onSendQueueItemNow,
  onEditQueueItem,
  onCancelQueueItem,
  onStartRewind,
  onReuseMessage,
  isPinned = false,
  onTogglePin = null,
}) {
  const bubbleRef = React.useRef(null);
  const skillCards = <SkillAddedCard skills={skillsAfterHere} session={session} />;

  if (message.contextLoading) {
    const item = message.contextLoading;
    return (
      <>
        <div className="agent-chat-context-loading" role="status" data-chat-id={message.stableId}>
          <i className="agent-chat-exchange-working" aria-hidden="true" />
          <span>
            {item.kind === "switch"
              ? tr("conversation.switchingResumingConversation", assistantName(item.from || session.assistant), assistantName(item.to))
              : item.auto
                ? tr("conversation.contextFullAutomaticRestartClean")
                : tr("conversation.restartingCleanContextResumingWork")}
          </span>
        </div>
        {skillCards}
      </>
    );
  }

  if (message.turnFold) {
    return (
      <>
        <TurnFold fold={message.turnFold} onToggle={() => onToggleTurn(message.turnFold.id)} />
        {skillCards}
      </>
    );
  }

  if (message.toolGroup) {
    return (
      <>
        <ToolGroup chatId={message.stableId} calls={message.toolGroup} expanded={findOpen || undefined} api={api} sessionId={session.id} live={session.agentStatus?.state === "working" ? activity : ""} lostSinceMs={lostSinceMs} waitingId={waitingCallId} />
        {skillCards}
      </>
    );
  }

  if (message.contextEvent) {
    const { kind, auto, manual, command } = message.contextEvent;
    if (kind === "account" || kind === "switch") {
      return (
        <>
          <EngineSwitchCard event={message.contextEvent} at={message.at} chatId={message.stableId} sessionId={session.id} api={api}/>
          {skillCards}
        </>
      );
    }
    return (
      <>
        <div className={`agent-chat-context-marker kind-${kind}${manual ? " manual" : ""}`} role="separator" data-chat-id={message.stableId} title={command || undefined}>
          <span>
            {kind === "gap" ? tr("conversation.messagesNotLoadedHere")
              : kind === "switch-failed" ? tr("conversation.switchFailedHere", assistantName(message.contextEvent.to), assistantName(message.contextEvent.from))
              : kind === "rewind" ? tr("conversation.conversationRestartedHereWhatFollowed")
              : kind === "clear" ? tr("conversation.newSessionHereAgentStarts")
              : kind === "compact" && manual ? tr("conversation.contextCompactedHereRequest")
              : kind === "compact" ? tr("conversation.contextCompactedAutomaticallyHere")
              : auto ? tr("conversation.contextFullAutomaticRestartHere")
              : tr("conversation.contextRefreshedHereAgentResumed")}
            {message.at && kind !== "gap" ? ` · ${messageTime(message.at, LOCALE)}` : ""}
          </span>
        </div>
        {skillCards}
      </>
    );
  }

  if (message.exchange) {
    const replies = message.exchange.replies.length;
    return (
      <>
        <button
          type="button"
          data-chat-id={message.stableId}
          className={`agent-chat-exchange-marker${focusedExchange === message.exchange.id && sidePane === "agents" && timelineOpen ? " on" : ""}`}
          onClick={() => onOpenExchange(message.exchange.id)}
          title={tr("conversation.viewExchangeInterAgentThread")}
        >
          <span className="agent-chat-avatar inter-agent" aria-hidden="true"><AgentMark session={agentsByName.get(message.from) || { name: message.from || "A" }} /></span>
          <span className="agent-chat-exchange-body">
            <span className="agent-chat-exchange-head">
              <span className="agent-chat-exchange-route"><strong>{message.from || tr("common.agent")}</strong>{" → "}{session.name}</span>
              {message.at ? <time dateTime={messageTimeIso(message.at)} title={messageTimeFull(message.at, LOCALE)}>{messageTime(message.at, LOCALE)}</time> : null}
            </span>
            <span className="agent-chat-exchange-preview">{oneLine(message.text)}</span>
          </span>
          <span className="agent-chat-exchange-state">
            {isCurrentExecutingPrompt ? <i className="agent-chat-exchange-working" title={tr("conversation.beingProcessed")} /> : replies > 0 ? tr(replies > 1 ? "{0} replies" : "{0} reply", replies) : null}
            <b aria-hidden="true">›</b>
          </span>
        </button>
        {skillCards}
      </>
    );
  }

  if (message.kind === "incident") {
    return (
      <>
        <article className={`agent-chat-incident${message.from === "Mission" ? " mission" : ""}`} data-chat-id={message.stableId}>
          <header>
            <AppIcon name={message.from === "Mission" ? "refresh" : "alert"} size={14} />
            <strong>{message.from === "Mission" ? tr("conversation.missionCycle") : tr("conversation.noyauMonitoring")}</strong>
            {isCurrentExecutingPrompt && <i className="agent-chat-exchange-working" title={tr("conversation.beingProcessed")} />}
            {message.at ? <time>{messageTime(message.at, LOCALE)}</time> : null}
          </header>
          {message.from === "Mission" ? (
            <details className="agent-chat-mission">
              <summary>{message.text.split("\n")[0]}</summary>
              <p>{message.text.split("\n").slice(1).join("\n").trim()}</p>
            </details>
          ) : (
            <p>{message.text}</p>
          )}
        </article>
        {skillCards}
      </>
    );
  }

  if (message.kind === "notice") {
    // First sentence, then what the agent is told to do.
    const [, summary = message.text, rest = ""] = /^([\s\S]+?[.?!])\s+([\s\S]+)$/.exec(message.text) || [];
    return (
      <>
        <article className="agent-chat-incident notice" data-chat-id={message.stableId}>
          <header>
            <AppIcon name="refresh" size={14} />
            <strong>Noyau</strong>
            {isCurrentExecutingPrompt && <i className="agent-chat-exchange-working" title={tr("conversation.beingProcessed")} />}
            {message.at ? <time>{messageTime(message.at, LOCALE)}</time> : null}
          </header>
          {!rest ? <p>{summary}</p> : (
            <details className="agent-chat-mission">
              <summary>{summary}</summary>
              <p>{rest}</p>
            </details>
          )}
        </article>
        {skillCards}
      </>
    );
  }

  const isUser = message.direction === "in";
  // These engines push a message without stopping their turn. The others must be interrupted: only for a message sent
  // behind another turn, never for the one the agent has just started on.
  const isPushed = ["antigravity", "claude", "claude-design"].includes(session.assistant);
  const offersSendNow = message.id === lastPendingId && (forcedIds.has(message.id) || isPushed || (!message.terminalSent && message.isBehindTurn !== false));
  // Another agent wrote this: no account photo exists under its name.
  const fromAgent = isUser && message.kind === "agent" && Boolean(message.from);
  return (
    <>
      <article data-chat-id={message.stableId} className={`agent-chat-message ${isUser ? "user" : "assistant"}${isPinned ? " is-pinned" : ""}${message.pending && !message.terminalSent ? " pending" : ""}${rewindCut != null && stamp(message.at) > rewindCut ? " rewind-dropped" : ""}`}>
        <div className="agent-chat-meta">
          <span className={`agent-chat-avatar ${isUser && !fromAgent ? "user" : "assistant"}`} aria-hidden="true">
            {fromAgent ? <AgentMark session={agentsByName.get(message.from) || { name: message.from }} /> : isUser ? <AvatarFace url={message.from ? profileAvatarUrl({ name: message.from }) : null} name={message.from} size={64} fallback={message.from ? undefined : "V"} /> : <AgentMark session={session} />}
          </span>
          <strong>{isUser ? message.from || tr("common.you") : session.name}</strong>
          <span className="agent-chat-role">{isUser ? tr("common.you") : tr("common.assistant")}</span>
          {isPinned && <span className="agent-chat-pinned-pill"><AppIcon name="pin" size={11} />{tr("conversation.pinnedMessage")}</span>}
          {message.answersAgent && <span className="agent-chat-answers">{tr("conversation.reply", message.answersAgent)}</span>}
          {message.delegated && <span className="agent-chat-delegated"><AppIcon name="robot" size={12} />{tr("conversation.handedOffNewAgent")}</span>}
          {message.queuedItem ? (
            <small className="agent-chat-pending-tag"> · {tr("common.pending")}</small>
          ) : message.pending && (message.terminalSent || (session.assistant === "antigravity" && Date.now() - (message.createdAt || 0) > 60_000)) ? (
            <small className="agent-chat-pending-tag" title={tr("conversation.agentsReceiptStillNeedsConfirmation")}> · {message.terminalSent ? tr("conversation.sentTerminal") : tr("conversation.receiptNotConfirmed")}</small>
          ) : message.pending ? (
            <small className="agent-chat-pending-tag sending" title={tr("conversation.messageGoesOutOwnOrder")}>
              <i aria-hidden="true" />
              {!connected ? tr("conversation.queuedSendsReconnect") : agentBusy ? tr("conversation.queuedAfterCurrentTask") : tr("conversation.queuedLong")}
            </small>
          ) : (
            message.at ? <> · <time className="agent-chat-time" dateTime={messageTimeIso(message.at)} title={messageTimeFull(message.at, LOCALE)}>{messageTime(message.at, LOCALE)}</time></> : ""
          )}
        </div>

        <div className="agent-chat-bubble" ref={bubbleRef}>
          {!isUser ? (
            <ReplyMarkdown streaming={message.stableId === streamingId}>
              <ChatMarkdown text={message.text} sessionId={session.id} projectId={projectId} projectFiles={projectFiles} onPreview={onPreviewFile} todoRefs={todoRefs} onOpenTodo={onOpenTodoRef} />
            </ReplyMarkdown>
          ) : (() => {
            const { text: shown, files: joined } = splitAttachments(message.text);
            const { quotes, body } = splitQuote(shown || "");
            const own = (text) => <OwnText text={text} sessionId={session.id} projectId={projectId} projectFiles={projectFiles} onPreview={onPreviewFile} todoRefs={todoRefs} onOpenTodo={onOpenTodoRef} />;
            return (
              <>
                {shown && <FoldedText text={shown}>{quotes.length ? <>{quotes.map((quote, idx) => <blockquote className="agent-chat-quote" key={idx}>{quote}</blockquote>)}{own(body)}</> : own(shown)}</FoldedText>}
                {joined.length > 0 && (
                  <div className={`agent-chat-sent-files${shown ? "" : " alone"}${joined.length > 1 ? " many" : ""}`} aria-label={tr("conversation.attachments")}>
                    {joined.map((file) => <AttachmentChip key={file} className="agent-chat-sent-file" inlineImage name={attachmentName(file)} path={file} preview={uploadPreview(file, localStorage.getItem("noyau:profile") || "")} onOpen={onPreviewFile} />)}
                  </div>
                )}
              </>
            );
          })()}
          {message.truncated && <small>{" "}{tr("conversation.textTruncated")}</small>}
          <SharedFilesList files={mentionedFiles} projectId={projectId} onPreview={onPreviewFile} />
        </div>

        {!isUser && questions?.length > 0 && (
          <div className="agent-chat-questions">
            {questions.map((item) => (
              <div className={`agent-chat-question${item.answered ? " answered" : ""}`} key={item.id}>
                <span className="agent-chat-question-mark" aria-hidden="true">{item.answered ? "✓" : "?"}</span>
                <p>{item.question}</p>
                <button type="button" className="agent-chat-question-locate" aria-label={tr("conversation.showQuestionReply")} title={tr("conversation.showQuestionReply")} onClick={() => revealQuestion(bubbleRef.current, item.question)}>
                  <AppIcon name="search" size={14} />
                </button>
                {!item.answered && (
                  <div className="agent-chat-question-actions">
                    {isYesNoQuestion(item.question) && (
                      <>
                        <button type="button" disabled={!connected} onClick={() => onAnswerQuestion(item.question, tr("common.yes"))}>{tr("common.yes")}</button>
                        <button type="button" disabled={!connected} onClick={() => onAnswerQuestion(item.question, tr("common.no"))}>{tr("common.no")}</button>
                      </>
                    )}
                    <button type="button" className="primary" onClick={() => onReplyToQuestion(item.question)}><AppIcon name="edit" size={13} />{tr("common.reply")}</button>
                    <button type="button" className="not-question" title={tr("conversation.hidesSentenceTeachesNoyauNot")} onClick={() => onFlagNotQuestion(item.question)}>{tr("conversation.notQuestion")}</button>
                    {/* Clears this question here and in the pending list without teaching Noyau anything. */}
                    {onDismissQuestion && <button type="button" className="dismiss-question" aria-label={tr("workbench.dismissQuestion")} title={tr("workbench.dismissQuestion")} onClick={() => onDismissQuestion(item.id)}><AppIcon name="close" size={14} /></button>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="agent-chat-message-actions">
          {!isUser && !message.pending && message.text && <CopyMessageButton text={message.text} />}
          {!message.queuedItem && !message.pending && message.text && onTogglePin && (
            <button
              type="button"
              className={`agent-chat-pin-btn${isPinned ? " on" : ""}`}
              aria-pressed={isPinned}
              aria-label={isPinned ? tr("conversation.unpinMessage") : tr("conversation.pinMessage")}
              title={isPinned ? tr("conversation.unpinMessage") : tr("conversation.pinMessage")}
              onClick={() => onTogglePin(message)}
            >
              <AppIcon name="pin" size={14} />
            </button>
          )}
          {!message.queuedItem && !message.pending && message.text && (
            <button type="button" aria-label={tr("conversation.quoteMessage")} title={tr("conversation.quoteMessage")} onClick={() => onQuoteMessage(message)}>
              <span aria-hidden="true" className="agent-chat-quote-glyph">❝</span>
            </button>
          )}
          {message.pending && !message.queuedItem && (
            <span className="agent-chat-queue-actions">
              {/* The CLI pushes its whole queue at once, so only the latest waiting message offers it. */}
              {offersSendNow && (
                <button type="button" className="agent-chat-send-now-btn" onClick={() => onForceSend(message)} disabled={forcedIds.has(message.id)} title={tr(pendingCount > 1 ? "conversation.sendEveryWaitingMessage" : "conversation.forceImmediateSendAgentNo")} aria-label={tr("conversation.forceImmediateSend")}>
                  <AppIcon name="arrowUp" size={13} />{forcedIds.has(message.id) ? tr("common.sent") : tr("conversation.sendNow")}
                </button>
              )}
              <button type="button" className="agent-chat-queue-cancel" onClick={() => onRemovePending(message.id)} title={tr("conversation.cancelMessageNotResent")} aria-label={tr("conversation.cancelMessage")}>
                <AppIcon name="close" size={13} />{tr("common.cancel")}
              </button>
            </span>
          )}
          {message.queuedItem && (
            <span className="agent-chat-queue-actions">
              <button type="button" disabled={!connected} onClick={() => onSendQueueItemNow(message.queueIndex)} title={tr("conversation.agentReadsRightAwayDuring")}><AppIcon name="arrowUp" size={13} />{tr("conversation.sendNow")}</button>
              <button type="button" onClick={() => onEditQueueItem(message.queueIndex)} title={tr("conversation.bringMessageBackIntoComposer")}><AppIcon name="edit" size={13} />{tr("common.edit")}</button>
              <button type="button" className="agent-chat-queue-cancel" onClick={() => onCancelQueueItem(message.queueIndex)} title={tr("conversation.cancelMessageNotSent")}><AppIcon name="close" size={13} />{tr("common.cancel")}</button>
            </span>
          )}
          {isUser && message.kind !== "agent" && message.kind !== "incident" && !message.truncated && !message.pending && !message.queuedItem && session.assistant !== "shell" && (
            <button type="button" className={rewinding && rewinding.at === message.at && rewinding.text === message.text ? "on" : ""} aria-label={tr("conversation.editHere")} title={tr("conversation.editHereAgentStartsAgain")} onClick={() => onStartRewind(message)}>
              <AppIcon name="rewind" size={15} />
            </button>
          )}
          {isUser && !message.truncated && !isCurrentExecutingPrompt && !message.pending && !message.queuedItem && (
            <button type="button" aria-label={tr("conversation.reuseMessage")} title={tr("conversation.reuseNewMessage")} onClick={() => onReuseMessage(message.text)}>
              <AppIcon name="edit" size={15} />
            </button>
          )}
          {!isUser && typeof speechSynthesis !== "undefined" && (
            <button
              type="button"
              onClick={() => {
                speechSynthesis.cancel();
                const utterance = new SpeechSynthesisUtterance(message.text);
                utterance.lang = LOCALE;
                speechSynthesis.speak(utterance);
              }}
              aria-label={tr("conversation.readReply")}
              title={tr("conversation.readReply")}
            >
              <AppIcon name="volume" size={15} />
            </button>
          )}
        </div>
      </article>
      {skillCards}
    </>
  );
});
