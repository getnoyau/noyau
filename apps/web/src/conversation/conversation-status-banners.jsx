// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { AntigravityFirstRunCard, AntigravitySignInCard, ClaudeSignInCard } from "../claude-sign-in.jsx";
import { tr } from "../i18n.js";
import { McpSignInCard } from "../mcp-sign-in.jsx";
import { PanePromptCard } from "../pane-prompt-card.jsx";
import { WorkingElapsed } from "../working-elapsed.jsx";
const SignInModal = React.lazy(() => import("../sign-in-modal.jsx").then((m) => ({ default: m.SignInModal })));
const SecretRequestCard = React.lazy(() => import("./secret-request-card.jsx").then((m) => ({ default: m.SecretRequestCard })));
import { engineLabel } from "./conversation-cache.js";

// Feed footer cards: quota alerts, engine errors/setup, working progress, plan approval, pane prompts and waiting status.
export const ConversationStatusBanners = React.memo(function ConversationStatusBanners({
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
  planSteps = null,
  secretRequest = null,
  onSecretSaved = null,
  onSecretDecline = null,
  panePromptBusy,
  panePromptError,
  panePromptSent,
  onAnswerPanePrompt,
  dismissedWait,
  onDismissWait,
}) {
  const [signing, setSigning] = useState(false);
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
              {paneError.kind !== "model_unsupported" && session.canEdit !== false && <button type="button" className="primary agent-chat-quota-switch" onClick={() => setSigning(true)}>{tr("common.reconnect")}</button>}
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

      {planSteps?.steps?.length > 0 && (
        <details className="agent-chat-steps" open={planSteps.done < planSteps.total || session.agentStatus?.state === "working"}>
          <summary className="agent-chat-steps-head">
            <AppIcon name="list" size={14} />
            <strong>{`${planSteps.done}/${planSteps.total} ${tr("conversation.steps")}`}</strong>
            <span className="agent-chat-steps-bar" aria-hidden="true">
              <i style={{ width: `${Math.round((planSteps.done / Math.max(1, planSteps.total)) * 100)}%` }} />
            </span>
            {planSteps.steps.find((step) => step.status === "in_progress") && (
              <span className="agent-chat-steps-current">{planSteps.steps.find((step) => step.status === "in_progress").title}</span>
            )}
          </summary>
          <ol className="agent-chat-steps-list">
            {planSteps.steps.map((step, index) => (
              <li key={`${index}-${step.title}`} className={`agent-chat-step is-${step.status}`}>
                <span className="agent-chat-step-track" aria-hidden="true">
                  <span className="agent-chat-step-dot">
                    {step.status === "done" ? "✓" : step.status === "failed" ? "✕" : step.status === "skipped" ? "–" : step.status === "in_progress" ? "●" : ""}
                  </span>
                </span>
                <span className="agent-chat-step-title">{step.title}</span>
              </li>
            ))}
          </ol>
        </details>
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
      {engineSetup?.engine === "claude" && session.canEdit !== false && <ClaudeSignInCard api={api} session={session} setup={engineSetup} onSent={onRefreshNow} />}
      {engineSetup?.engine === "antigravity" && ["login", "code", "error"].includes(engineSetup.step) && session.canEdit !== false && <AntigravitySignInCard api={api} session={session} setup={engineSetup} onSent={onRefreshNow} />}
      {engineSetup?.engine === "antigravity" && ["terms", "theme"].includes(engineSetup.step) && session.canEdit !== false && <AntigravityFirstRunCard api={api} session={session} setup={engineSetup} onSent={onRefreshNow} />}
      {signing && <React.Suspense fallback={null}><SignInModal api={api} engine={session.assistant === "claude-design" ? "claude" : session.assistant} account={session.claudeAccountId || session.codexAccountId || session.engineAccountId || "main"} name={engineLabel(session.assistant)} onClose={() => setSigning(false)} onConnected={onRefreshNow} /></React.Suspense>}

      {secretRequest && !panePrompt && session.canEdit !== false && (
        <React.Suspense fallback={null}><SecretRequestCard api={api} sessionId={session.id} request={secretRequest} onSaved={onSecretSaved} onDecline={onSecretDecline} /></React.Suspense>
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
});
