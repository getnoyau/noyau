// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { AppIcon } from "../app-icon.jsx";
import { GoogleApprovalCard } from "../google-approvals.jsx";
import { AntigravityFirstRunCard, AntigravitySignInCard, ClaudeSignInCard } from "../claude-sign-in.jsx";
import { tr } from "../i18n.js";
import { McpSignInCard } from "../mcp-sign-in.jsx";
import { PanePromptCard, PanePromptOutcome } from "../pane-prompt-card.jsx";
import { WorkingElapsed } from "../working-elapsed.jsx";
const SignInModal = lazyPart(() => import("../sign-in-modal.jsx").then((m) => ({ default: m.SignInModal })));
const SecretRequestCard = lazyPart(() => import("./secret-request-card.jsx").then((m) => ({ default: m.SecretRequestCard })));
import { engineLabel } from "./conversation-cache.js";
import { QuotaSwitchProposal } from "./engine-switch-card.jsx";
import { TerminalMenuCard } from "./terminal-menu-card.jsx";

// Feed footer cards: quota alerts, engine errors/setup, working progress, plan approval, pane prompts and waiting status.
export const ConversationStatusBanners = React.memo(function ConversationStatusBanners({
  session,
  api,
  connected,
  isLinkLost = false,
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
  stopConfirmed = false,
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
  secretRequest = null,
  onSecretSaved = null,
  onSecretDecline = null,
  googleApprovals = null,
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
        <QuotaSwitchProposal session={session} detail={paneQuotaDetail} alternatives={quotaAlternatives} fallback={fallback}
          accountSwitch={accountSwitch} onMigrate={onQuotaMigrate} onSwitchAccount={onSwitchToOtherAccount}/>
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

      {session.agentStatus?.state === "working" && !stopConfirmed && (
        <div className="agent-chat-progress working">
          <span className="agent-chat-pulse working" />{" "}
          <span className="ny-working-text">
            {stopping
              ? tr("conversation.stopping", session.name)
              : session.agentStatus?.label === "Waiting for its subagents" && session.agentStatus?.subagents > 0
                ? tr(session.agentStatus.subagents > 1 ? "{0} subagents running" : "{0} subagent running", session.agentStatus.subagents)
                : session.agentStatus?.compacting ? `${session.name} ${tr("conversation.compactingContext")}`
                  : <>{session.name}<span className="ny-sr-only"> {tr("common.working2")}</span></>}
          </span>
          {!stopping && <WorkingElapsed working lastPromptAt={lastPromptAt} isLinkLost={isLinkLost} />}{" "}
          <button type="button" className="agent-chat-progress-terminal" title={tr("conversation.viewLiveActivity")} onClick={onTerminal}>
            <AppIcon name="terminal" size={16} /><span>{tr("common.terminal")}</span>
          </button>
          <button type="button" className={`agent-chat-progress-stop${roundStop ? " is-in-composer" : ""}`} aria-label={tr("common.stopReply")} title={tr("common.stopReply")} disabled={stopping} onClick={onStopAgent}>
            <AppIcon name="stop" size={16} />
          </button>
        </div>
      )}

      {session.agentStatus?.state === "working" && !stopConfirmed && activity && !toolRunning && displayLevel !== "zen" && (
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

      {session.canEdit !== false && googleApprovals?.pending.map((approval) => (
        <GoogleApprovalCard key={approval.id} approval={approval} deciding={googleApprovals.deciding} error={googleApprovals.error} onDecide={googleApprovals.decide} />
      ))}

      {panePrompt && (session.canEdit !== false || session.canDrive) && (
        <PanePromptCard prompt={panePrompt} onTerminal={onTerminal} busy={panePromptBusy} error={panePromptError} onAnswer={onAnswerPanePrompt} />
      )}
      {!panePrompt && panePromptSent && <PanePromptOutcome outcome={panePromptSent} />}

      {!panePrompt && session.agentStatus?.menu && <TerminalMenuCard api={api} session={session} onClosed={onRefreshNow} onTerminal={onTerminal} />}

      {!panePrompt && session.agentStatus?.state === "waiting" && !session.agentStatus.menu && !session.agentStatus.blocked && !engineSetup && !dismissedWait && (
        <div className="agent-chat-progress waiting">
          <span className="agent-chat-pulse waiting" />
          <span className="agent-wait-text">{session.name}{" "}{tr("conversation.waitingReply")}</span>
          <button type="button" className="agent-wait-dismiss" onClick={onDismissWait}>{tr("conversation.notWaiting")}</button>
        </div>
      )}
    </>
  );
});
