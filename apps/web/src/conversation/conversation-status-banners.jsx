// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { AntigravitySignInCard, ClaudeSignInCard } from "../claude-sign-in.jsx";
import { tr } from "../i18n.js";
import { McpSignInCard } from "../mcp-sign-in.jsx";
import { PanePromptCard } from "../pane-prompt-card.jsx";
import { WorkingElapsed } from "../working-elapsed.jsx";
import { engineLabel } from "./conversation-cache.js";

// Feed footer cards: quota alerts, engine errors/setup, working progress, plan approval, pane prompts and waiting status.
export function ConversationStatusBanners({
  session,
  api,
  connected,
  quotaExhausted,
  paneQuotaDetail,
  quotaBack,
  fallback,
  quotaAlternatives,
  onQuotaMigrate,
  accountSwitch,
  onSwitchToOtherAccount,
  onResumeAfterQuota,
  paneError,
  onTerminal,
  stopping,
  roundStop,
  onStopAgent,
  lastPromptAt,
  activity,
  toolRunning,
  displayLevel,
  awaitingPlan,
  onCorrectPlan,
  onApprovePlan,
  mcpSignIn,
  engineSetup,
  onRefreshNow,
  panePrompt,
  panePromptBusy,
  panePromptError,
  panePromptSent,
  onAnswerPanePrompt,
  dismissedWait,
  onDismissWait,
}) {
  return (
    <>
      {quotaExhausted && (
        <div className="agent-chat-quota-alert" role="alert">
          <span className="agent-chat-quota-icon"><AppIcon name="lock" size={18} /></span>
          <div className="agent-chat-quota-text">
            <strong>{tr("conversation.quotaLimitReached")}</strong>
            {paneQuotaDetail && <p>{paneQuotaDetail}</p>}
            <p>
              {fallback?.available
                ? (fallback.autoSwitch
                  ? tr("conversation.anotherClaudeAccountHasQuotaAvailable")
                  : tr("conversation.anotherClaudeAccountHasQuota"))
                : quotaAlternatives.length
                  ? tr("conversation.anotherEngineAccountHasQuota")
                  : tr("conversation.checkOtherEnginesAgentMenu")}
            </p>
            {(quotaAlternatives.length > 0 || fallback?.available) && (
              <div className="agent-chat-quota-actions">
                {quotaAlternatives.map((engine) => (
                  <button type="button" key={engine} className="primary agent-chat-quota-switch" onClick={() => onQuotaMigrate?.(engine)}>
                    {tr("common.switch2", engineLabel(engine))}
                  </button>
                ))}
                {fallback?.available && (
                  <button type="button" className="primary agent-chat-quota-switch" disabled={accountSwitch.busy} onClick={onSwitchToOtherAccount}>
                    {accountSwitch.busy ? tr("common.switching") : tr("conversation.switchOtherAccount")}
                  </button>
                )}
              </div>
            )}
            {accountSwitch.error && <small role="alert">{accountSwitch.error}</small>}
          </div>
        </div>
      )}

      {quotaBack && (
        <div className="agent-chat-quota-alert agent-chat-quota-back" role="status">
          <span className="agent-chat-quota-icon"><AppIcon name="refresh" size={18} /></span>
          <div className="agent-chat-quota-text">
            <strong>{tr("conversation.quotaAvailableAgain")}</strong>
            <p>{tr("conversation.limitHasLiftedButAgent", engineLabel(session.assistant))}</p>
            <div className="agent-chat-quota-actions">
              <button type="button" className="primary agent-chat-quota-switch" onClick={onResumeAfterQuota}>{tr("conversation.resumeTask")}</button>
            </div>
          </div>
        </div>
      )}

      {!quotaExhausted && paneError && !(paneError.kind === "auth" && engineSetup?.engine === "claude" && engineSetup.step === "expired") && (
        <div className="agent-chat-quota-alert" role="alert">
          <span className="agent-chat-quota-icon"><AppIcon name="lock" size={18} /></span>
          <div className="agent-chat-quota-text">
            <strong>
              {paneError.kind === "model_unsupported"
                ? tr("conversation.modelUnavailableAccount")
                : paneError.kind === "subscription"
                  ? tr("conversation.subscriptionRenewalIssue")
                  : tr("conversation.engineAuthenticationExpired")}
            </strong>
            <p>
              {paneError.kind === "model_unsupported"
                ? tr("conversation.configuredModelNotAccessibleAccount")
                : paneError.kind === "subscription"
                  ? tr("conversation.subscriptionAccountAppearsInactiveExpired")
                  : tr("conversation.engineSessionExpiredWasRejected")}
            </p>
            <div className="agent-chat-quota-actions">
              <button type="button" className="primary agent-chat-quota-switch" onClick={onTerminal}>{tr("common.openTerminal")}</button>
              {quotaAlternatives.map((engine) => (
                <button type="button" key={engine} className="primary agent-chat-quota-switch" onClick={() => onQuotaMigrate?.(engine)}>
                  {tr("common.switch2", engineLabel(engine))}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {session.agentStatus?.state === "working" && (
        <div className="agent-chat-progress working">
          <span className="agent-chat-pulse working" />{" "}
          <span className="ny-working-text">
            {stopping
              ? tr("conversation.stopping", session.name)
              : session.agentStatus?.label === "Waiting for its subagents" && session.agentStatus?.subagents > 0
                ? tr(session.agentStatus.subagents > 1 ? "{0} subagents running" : "{0} subagent running", session.agentStatus.subagents)
                : `${session.name} ${session.agentStatus?.compacting ? tr("conversation.compactingContext") : tr("common.working2")}`}
          </span>
          {!stopping && <WorkingElapsed working lastPromptAt={lastPromptAt} />}{" "}
          <button type="button" className="agent-chat-progress-terminal" title={tr("conversation.viewLiveActivity")} onClick={onTerminal}>
            <AppIcon name="terminal" size={16} /><span>{tr("common.terminal")}</span>
          </button>
          <button type="button" className={`agent-chat-progress-stop${roundStop ? " is-in-composer" : ""}`} aria-label={tr("common.stopReply")} title={tr("common.stopReply")} disabled={stopping} onClick={onStopAgent}>
            <AppIcon name="stop" size={16} />
          </button>
        </div>
      )}

      {session.agentStatus?.state === "working" && activity && !toolRunning && displayLevel !== "zen" && (
        <pre className="agent-chat-live" aria-label={tr("conversation.liveActivity")}>{activity}</pre>
      )}

      {awaitingPlan && session.canEdit !== false && (
        <div className="agent-chat-plan-card" role="group" aria-label={tr("conversation.planApprove")}>
          <AppIcon name="list" size={18} />
          <div>
            <strong>{tr("conversation.planApprove")}</strong>
            <p>{tr("conversation.waitingApprovalBeforeChangingAnything", session.name)}</p>
          </div>
          <div className="agent-chat-plan-actions">
            <button type="button" className="ghost" onClick={onCorrectPlan}>{tr("conversation.correct")}</button>
            <button type="button" className="primary" disabled={!connected} onClick={onApprovePlan}>{tr("conversation.approveRun")}</button>
          </div>
        </div>
      )}

      {mcpSignIn && session.canEdit !== false && <McpSignInCard api={api} sessionId={session.id} />}
      {engineSetup?.engine === "claude" && session.canEdit !== false && <ClaudeSignInCard api={api} session={session} setup={engineSetup} onTerminal={onTerminal} onSent={onRefreshNow} />}
      {engineSetup?.engine === "antigravity" && ["login", "code", "error"].includes(engineSetup.step) && session.canEdit !== false && <AntigravitySignInCard api={api} session={session} setup={engineSetup} onTerminal={onTerminal} onSent={onRefreshNow} />}
      {engineSetup && engineSetup.engine !== "claude" && !["login", "code", "error"].includes(engineSetup.step) && session.canEdit !== false && (
        <div className="agent-chat-quota-alert agent-chat-engine-setup" role="status">
          <span className="agent-chat-quota-icon"><AppIcon name="terminal" size={18} /></span>
          <div className="agent-chat-quota-text">
            <strong>{tr("conversation.antigravityWaitingFirstRunSetup")}</strong>
            <p>{engineSetup.step === "terms" ? tr("conversation.readAcceptTermsServiceTerminal") : tr("conversation.pickColorsTerminalThenAccept")}</p>
            <button type="button" className="primary agent-chat-quota-switch" onClick={onTerminal}>{tr("common.openTerminal")}</button>
          </div>
        </div>
      )}

      {panePrompt && (session.canEdit !== false || session.canDrive) && (
        <PanePromptCard prompt={panePrompt} busy={panePromptBusy} error={panePromptError} onAnswer={onAnswerPanePrompt} />
      )}
      {!panePrompt && panePromptSent && <div className="pane-prompt-sent">{tr("conversation.answerSent", panePromptSent)}</div>}

      {!panePrompt && session.agentStatus?.state === "waiting" && !dismissedWait && (
        <div className="agent-chat-progress waiting">
          <span className="agent-chat-pulse waiting" />
          <span className="agent-wait-text">{session.name}{" "}{tr("conversation.waitingReply")}</span>
          <button type="button" className="agent-wait-dismiss" onClick={onDismissWait}>{tr("conversation.notWaiting")}</button>
        </div>
      )}
    </>
  );
}
