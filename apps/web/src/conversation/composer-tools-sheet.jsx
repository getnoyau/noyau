// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { PromptStash } from "../prompt-stash.jsx";
import { COMPOSER_TOOL_LABELS } from "./composer-tools-config.js";
import { toolsAnchor } from "./conversation-cache.js";

// Portal sheet for "More tools": toolbar customization, phone action sheet, or desktop tools popover.
export function ComposerToolsSheet({
  composeForm,
  sessionName,
  phone,
  hasCamera,
  manageToolsOpen,
  setManageToolsOpen,
  setToolsOpen,
  toolSort,
  visibleTools,
  toggleVisibleTool,
  uploading,
  addFiles,
  onTagTodo,
  onCreateNote,
  agentsCount,
  setAgentPicker,
  gitRepo,
  prPicker,
  setPrPicker,
  draft,
  attachments,
  restoreStashed,
  onStashed,
  markdownPreview,
  setMarkdownPreview,
  enqueueDraft,
  planFirst,
  setPlanFirst,
  delegating,
  onToggleDelegate,
  agentBusy,
  busyMode,
  setBusyMode,
}) {
  const composerToolRow = (key, isGhost = false) => {
    const active = Boolean(visibleTools[key]);
    const label = tr(COMPOSER_TOOL_LABELS[key] || key);
    return (
      <>
        <button type="button" className="agent-chat-tool-grip" {...toolSort.gripProps(key, isGhost)} aria-label={tr("common.move", label)} title={tr("common.dragMove")}>
          <AppIcon name="grip" size={16} />
        </button>
        <button type="button" role="switch" tabIndex={isGhost ? -1 : 0} aria-checked={active} className={`agent-chat-manage-inline agent-chat-tool-chip${active ? " on" : ""}`} onClick={() => toggleVisibleTool(key)}>
          <span className="agent-chat-tool-switch" aria-hidden="true">{active && <AppIcon name="check" size={12} />}</span>
          <span>{label}</span>
        </button>
      </>
    );
  };

  return createPortal(
    <div className={`agent-chat-tools-layer${manageToolsOpen ? " managing" : ""}`} style={toolsAnchor(composeForm.current)}>
      <button type="button" className="agent-chat-tools-backdrop" aria-label={tr("conversation.closeTools")} onClick={() => { setToolsOpen(false); setManageToolsOpen(false); }} />
      <div
        className={`agent-chat-tools-panel open${phone && !manageToolsOpen ? " ny-cs-panel" : ""}`}
        role="dialog"
        aria-label={tr("conversation.messageTools")}
        onClickCapture={(event) => {
          if (event.target.closest?.("button:not(.prompt-stash-button)") && !event.target.closest(".agent-chat-busy-mode") && !event.target.closest(".agent-chat-manage-inline") && !event.target.closest(".agent-chat-tools-toggles")) {
            setTimeout(() => setToolsOpen(false), 0);
          }
        }}
      >
        {manageToolsOpen ? (
          <div className="agent-chat-tools-manage-view">
            <div className="agent-chat-manage-head">
              <strong>{tr("conversation.visibleButtonsBar")}</strong>
              <button type="button" className="agent-chat-manage-inline" onClick={() => setManageToolsOpen(false)}>{tr("common.done")}</button>
            </div>
            <p className="agent-chat-manage-help">{tr("conversation.dragHandleChangeOrderTouch")}</p>
            <div className={`agent-chat-tools-toggles${toolSort.drag ? " is-sorting" : ""}`} ref={toolSort.listRef}>
              {toolSort.visible.map((key) => (
                <div key={key} {...toolSort.rowProps(key)} className={`agent-chat-tool-row${visibleTools[key] ? " on" : ""}${toolSort.rowState(key)}`}>
                  {composerToolRow(key)}
                </div>
              ))}
              {toolSort.ghostStyle && (
                <div className={`agent-chat-tool-row agent-chat-tool-ghost${visibleTools[toolSort.drag.key] ? " on" : ""}`} aria-hidden="true" style={toolSort.ghostStyle}>
                  {composerToolRow(toolSort.drag.key, true)}
                </div>
              )}
              <div className="ny-sr-only" aria-live="assertive" role="status">{toolSort.announce}</div>
            </div>
          </div>
        ) : phone ? (() => {
          const pickFiles = (event) => { addFiles([...event.target.files]); event.target.value = ""; setToolsOpen(false); };
          const fileTile = (key, icon, label, extra = {}) => (
            <label key={key} className={`ny-cs-tile${uploading ? " is-disabled" : ""}`}>
              <input type="file" multiple={!extra.capture} disabled={uploading} onChange={pickFiles} {...extra} />
              <span className="ny-cs-tile-icon"><AppIcon name={icon} size={22} /></span>
              <span>{label}</span>
            </label>
          );
          const buttonTile = (key, icon, label, ariaLabel, onClick) => (
            <button key={key} type="button" className="ny-cs-tile" aria-label={ariaLabel} onClick={onClick}>
              <span className="ny-cs-tile-icon">{icon}</span>
              <span>{label}</span>
            </button>
          );
          const noteTile = onCreateNote && buttonTile("note", <AppIcon name="edit" size={22} />, tr("conversation.attachedText"), tr("common.attachText"), onCreateNote);
          const mentionTile = agentsCount > 1 && buttonTile("mention", <span className="agent-chat-at">@</span>, tr("conversation.mention"), tr("common.mentionAgent"), () => setAgentPicker((open) => !open));
          const top = hasCamera
            ? [fileTile("photo", "image", tr("conversation.photo"), { accept: "image/*" }), fileTile("file", "paperclip", tr("common.file")), fileTile("camera", "image", tr("conversation.cameraCamera"), { accept: "image/*", capture: "environment" })]
            : [fileTile("file", "paperclip", tr("common.file")), noteTile, mentionTile].filter(Boolean);
          const row = (key, icon, label, hint, { ariaLabel, onClick, pressed, disabled, expanded } = {}) => (
            <button key={key} type="button" className={`ny-cs-row${pressed ? " on" : ""}`} aria-label={ariaLabel || label} aria-pressed={pressed} aria-expanded={expanded} disabled={disabled} onClick={onClick}>
              <span className="ny-cs-row-icon">{icon}</span>
              <span className="ny-cs-row-text"><span>{label}</span>{hint && <small>{hint}</small>}</span>
              {pressed !== undefined && <span className="ny-cs-row-check" aria-hidden="true">{pressed && <AppIcon name="check" size={16} />}</span>}
            </button>
          );
          const rows = [
            hasCamera && onCreateNote && row("note", <AppIcon name="edit" size={18} />, tr("conversation.attachedText"), tr("conversation.tokenConfigLongTextFile"), { ariaLabel: tr("common.attachText"), onClick: onCreateNote }),
            hasCamera && agentsCount > 1 && row("mention", <span className="agent-chat-at">@</span>, tr("conversation.mention"), null, { ariaLabel: tr("common.mentionAgent"), onClick: () => setAgentPicker((open) => !open) }),
            onTagTodo && row("task", <AppIcon name="task" size={18} />, tr("common.task"), tr("conversation.referenceTextLatestComments"), { ariaLabel: tr("common.tagTask"), onClick: onTagTodo }),
            gitRepo && row("pr", <span className="agent-chat-at">#</span>, tr("conversation.pullRequest"), null, { ariaLabel: tr("common.citePullRequest"), onClick: () => setPrPicker((open) => !open), expanded: prPicker }),
            row("later", <AppIcon name="clock" size={18} />, tr("common.later"), tr("conversation.sentOnceAgentFinishesTask"), { ariaLabel: tr("common.queueLater"), onClick: enqueueDraft, disabled: !draft.trim() && attachments.length === 0 }),
            row("plan", <AppIcon name="list" size={18} />, tr("common.planFirst"), tr("conversation.planApproveBeforeAnyCode"), { onClick: () => setPlanFirst(!planFirst), pressed: planFirst }),
            row("markdown", <AppIcon name="eye" size={18} />, tr("common.markdownPreview"), null, { onClick: () => setMarkdownPreview((on) => !on), pressed: markdownPreview }),
            row("delegate", <AppIcon name="robot" size={18} />, tr("common.newAgent"), tr("conversation.handMessageDedicatedAgent"), { ariaLabel: tr("common.handOffNewAgent"), onClick: onToggleDelegate, pressed: delegating }),
          ].filter(Boolean);
          return (
            <>
              <div className="ny-cs-top">{top}</div>
              <div className="ny-cs-list">
                {rows.slice(0, 2)}
                <PromptStash formRef={composeForm} draft={draft} attachments={attachments} uploading={uploading} origin={sessionName} onRestore={restoreStashed} onStashed={onStashed} shortcut={false} />
                {rows.slice(2)}
              </div>
              {agentBusy && (
                <div className={`agent-chat-busy-mode ny-cs-busy ${busyMode}`} role="radiogroup" aria-label={tr("conversation.whileAgentWorking")}>
                  <span className="ny-cs-busy-title">{tr("conversation.whileWorking")}</span>
                  <span className="ny-cs-seg">
                    {[["steer", tr("conversation.steer"), tr("conversation.steerAgentReadsMessageDuring")], ["queue", tr("common.queue"), tr("conversation.queueMessagesWaitUntilAgent")]].map(([mode, label, title]) => (
                      <button type="button" role="radio" key={mode} aria-checked={busyMode === mode} className={busyMode === mode ? "on" : ""} title={title} onClick={() => setBusyMode(mode)}>{label}</button>
                    ))}
                  </span>
                </div>
              )}
              <button type="button" className="agent-chat-manage-inline ny-cs-manage" aria-label={tr("conversation.configureToolbar")} onClick={() => setManageToolsOpen(true)}>
                <AppIcon name="sliders" size={16} /><span>{tr("conversation.customizeBar")}</span>
              </button>
            </>
          );
        })() : (
          <>
            {/* Attaching is reachable here too: on a phone the idle composer hides the paperclip until the field is focused. */}
            <label className="agent-chat-tool agent-chat-tools-attach" title={tr("common.attachFileImageMessage")}>
              <input type="file" multiple disabled={uploading} onChange={(event) => { addFiles([...event.target.files]); event.target.value = ""; setToolsOpen(false); }} />
              <AppIcon name="paperclip" size={18} /><span className="agent-chat-tool-label">{tr("common.file")}</span>
            </label>
            {onTagTodo && <button type="button" className="agent-chat-tool" aria-label={tr("common.tagTask")} title={tr("common.tagTask")} onClick={onTagTodo}><AppIcon name="task" size={18} /><span className="agent-chat-tool-label">{tr("common.task")}</span></button>}
            {onCreateNote && <button type="button" className="agent-chat-tool" aria-label={tr("common.attachText")} title={tr("common.writePasteTextTokenConfig")} onClick={onCreateNote}><AppIcon name="edit" size={18} /><span className="agent-chat-tool-label">{tr("conversation.attachedText")}</span></button>}
            {agentsCount > 1 && <button type="button" className="agent-chat-tool" aria-label={tr("common.mentionAgent")} title={tr("common.mentionAgent")} onClick={() => setAgentPicker((open) => !open)}><span className="agent-chat-at">@</span><span className="agent-chat-tool-label">{tr("conversation.mention")}</span></button>}
            {gitRepo && <button type="button" className={`agent-chat-tool agent-chat-pr-tool${prPicker ? " active" : ""}`} aria-expanded={prPicker} aria-label={tr("common.citePullRequest")} title={tr("common.citePullRequestType")} onClick={() => setPrPicker((open) => !open)}><span className="agent-chat-at">#</span><span className="agent-chat-tool-label">{tr("conversation.pr")}</span></button>}
            <PromptStash formRef={composeForm} draft={draft} attachments={attachments} uploading={uploading} origin={sessionName} onRestore={restoreStashed} onStashed={onStashed} shortcut={false} />
            <button type="button" className={`agent-chat-tool${markdownPreview ? " active" : ""}`} aria-pressed={markdownPreview} aria-label={tr("common.markdownPreview")} title={tr("common.liveMarkdownPreviewCtrlShift")} onClick={() => setMarkdownPreview((on) => !on)}><AppIcon name="eye" size={18} /><span className="agent-chat-tool-label">{tr("common.markdown")}</span></button>
            <button type="button" className="agent-chat-tool agent-chat-later" disabled={!draft.trim() && attachments.length === 0} aria-label={tr("common.queueLater")} title={tr("common.laterMessageWaitsUntilAgent")} onClick={enqueueDraft}><AppIcon name="clock" size={18} /><span className="agent-chat-tool-label">{tr("common.later")}</span></button>
            <button type="button" className={`agent-chat-tool agent-chat-plan-toggle${planFirst ? " active" : ""}`} aria-pressed={planFirst} aria-label={tr("common.planFirst")} title={planFirst ? tr("common.planFirstWillProposePlan", sessionName) : tr("common.planFirstWillProposePlanApprove", sessionName)} onClick={() => setPlanFirst(!planFirst)}><AppIcon name="list" size={18} /><span className="agent-chat-tool-label">{tr("common.planFirst")}</span></button>
            <button type="button" className={`agent-chat-tool agent-chat-delegate${delegating ? " active" : ""}`} aria-pressed={delegating} aria-label={tr("common.handOffNewAgent")} title={delegating ? tr("common.willCreateDedicatedAgentMessage", sessionName) : tr("common.handMessageNewDedicatedAgent", sessionName)} onClick={onToggleDelegate}><AppIcon name="robot" size={18} /><span className="agent-chat-tool-label">{tr("common.newAgent")}</span></button>
            <div className={`agent-chat-busy-mode ${busyMode}`} role="radiogroup" aria-label={tr("conversation.whileAgentWorking")}>
              <span className="agent-chat-busy-title">{tr("conversation.whileAgentWorking")}</span>
              <span className="agent-chat-busy-seg">
                {[["steer", "play", tr("conversation.steer"), tr("conversation.readRightAway"), tr("conversation.steerAgentReadsMessageDuring")], ["queue", "clock", tr("common.queue"), tr("conversation.afterTask"), tr("conversation.queueMessagesWaitUntilAgent")]].map(([mode, icon, label, hint, title]) => (
                  <button type="button" role="radio" key={mode} aria-checked={busyMode === mode} className={busyMode === mode ? "on" : ""} title={title} onClick={() => setBusyMode(mode)}>
                    <AppIcon name={icon} size={14} /><span>{label}</span><small>{hint}</small>
                  </button>
                ))}
              </span>
            </div>
            <div className="agent-chat-manage-footer">
              <button type="button" className="agent-chat-manage-inline agent-chat-manage-link" aria-label={tr("conversation.configureToolbar")} onClick={() => setManageToolsOpen(true)}>
                <AppIcon name="sliders" size={14} /><span>{tr("conversation.customizeBar")}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
