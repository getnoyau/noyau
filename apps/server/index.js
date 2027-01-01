// SPDX-License-Identifier: AGPL-3.0-only
import { createReminderTarget } from "./reminder-target.js";
import "./threadpool.js";
import { antigravityFamily, antigravityShown } from "../../packages/shared/antigravity-family.js";
import { EngineHealth } from "./engine-health.js";
import { setHostExecPolicy } from "./host-exec-guard.js";
import { httpErrorStatus, logHttpError, publicError, publicErrorMessage } from "./http-error.js";
import { errorKeys } from "./error-keys.js";
import { NotQuestionsStore } from "./not-questions.js";
import { SubmitIds } from "./submit-ids.js";
import { PromptTriage } from "./todos/prompt-triage.js";
import { createLocalTlsServer, ensureLocalTls, refreshLocalTls } from "./local-tls.js";
import { DevicePresence } from "./device-presence.js";
import { helperAlerts } from "./screen-control/helper-alerts.js";
import { systemNotifier } from "./screen-control/system-notify.js";
import { createWaitingAlerts } from "./screen-control/waiting-alerts.js";
import { followMove } from "./data-move.js";
import { geminiPrivacySettings } from "./engine-privacy.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { constants as fsConstants, existsSync, mkdirSync, realpathSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { listenSecure } from "./secure-listeners.js";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import express from "express";
import multer from "multer";
import { SessionStore, flushAllStores } from "./session-store.js";
import { SubscriptionShares } from "./subscription-shares.js";
import { subscriptionShareRoutes } from "./routes/subscription-shares.js";
import { SessionsStore } from "./conversation-history.js";
import { syncExtensionCopies } from "./chrome-extension-copies.js";
import { BackgroundTasks, ClientErrorLog, HOURLY, HealthMonitor, logEvent, recordCrash, requestIdMiddleware, swallow } from "./observability.js";
import { InputGate } from "./input-gate.js";
import { resolveModules, migratedModules, applyModuleRoles } from "./app-modules.js";
import { LoginAttempts } from "./login-attempts.js";
import { AgentPlugins } from "./plugins/agent-access.js";
import { PluginUpdates } from "./plugins/updates.js";
import { agentPluginRoutes } from "./plugins/agent-routes.js";
import { connectedAiEngines } from "./plugins/ai-engines.js";
import { proxyComplete, proxyWebEngines } from "./plugins/ai-proxy.js";
import { ConnectRequests } from "./plugins/connect-requests.js";
import { ChangeRequests } from "./change-requests.js";
import { CommentChange, publishingAlone } from "./comments/comment-change.js";
import { PlaybookChange } from "./playbook-change.js";
import { ProjectBrowserChange } from "./project-browser-change.js";
import { SocialChange } from "./social-change.js";
import { changeRequestRoutes } from "./routes/change-requests.js";
import { PluginService } from "./plugins/service.js";
import { legacyPluginRoutes, pluginDeviceRoutes, pluginFrameRoute, pluginReturnRoutes, pluginRoutes } from "./plugins/routes.js";
import { agentsStatus, engineSignedIn, remoteStatus, reachableLanAddresses, systemStatus, findBinary } from "./setup-status.js";
import { engineInstallCommands, registerEngineInstallRoutes } from "./engine-install.js";
import { listensOnLan, migrateListenHost, readServerConfig, resolveServerConfig } from "./server-config.js";
import { registerServerConfigRoutes } from "./server-config-routes.js";
import { createHostPolicy, hostName, loopbackPort, refuseHttp, gateHosts, startHostGate } from "./host-guard.js";
import { listenState, registerExposureProbe, registerExposureRoutes } from "./exposure-routes.js";
import { NoyauHome } from "./noyau-home.js";
import { registerNoyauHomeRoutes, relayedRequestMiddleware } from "./noyau-home-routes.js";
import { ensureInstanceId, phoneChoices, phoneUrl as exposurePhoneUrl, vpnAddresses } from "./exposure.js";
import { WifiPairing } from "./wifi-pairing.js";
import { isPrivateLanAddress, registerWifiPairingPublicRoutes, registerWifiPairingRoutes } from "./wifi-pairing-routes.js";
import { WifiDiscovery } from "./wifi-discovery.js";
import { easyAddressServer, systemFor } from "./easy-address/index.js";
import { easyAddressRoutes } from "./easy-address/routes.js";
import { LocalName, ownName } from "./easy-address/macos.js";
import { EasyNameResponder } from "./easy-address/mdns.js";
import { EasyPorts } from "./easy-address/ports.js";
import { CredentialMirror } from "./credential-mirror.js";
import { BrokerKeyStore, CredentialBroker } from "./credential-broker.js";
import { accessOverrides, instanceAccess, memberAccess, migrateMemberAccess, setMemberAccess, subscriptionShared } from "./member-engine-access.js";
import { accountOverlay, bwrapAvailable, commandEnv, memberCredentials, referencedFiles, sandboxCommand, SCOPE_SCRIPT, scopePrefix, seedCommand, sharedCredentialEngine, sharedCredentialConfigDirectory, workingDirectoryAllowed } from "./sandbox.js";
import { configureProjectExec } from "./project-exec.js";
import { migrateTrustedProjects, probeBwrap } from "./project-sandbox.js";
import { conversationMounts, gitEnvironment, gitIdentity, instructionMounts, isolatedAgentGate, OwnAgentIsolation, ownWritableDirs, releaseCodexThread, sshMount } from "./own-agent-isolation.js";
import { SshAgentRelay } from "./ssh-agent-relay.js";
import { NetworkGate, strictNetwork, strictSandboxOf } from "./net-gate.js";
import { resolveAgentUser } from "./agent-user.js";
import { shareOwnFiles } from "./agent-runner.mjs";
import { TmuxController, validSessionId } from "./tmux.js";
import { PushService } from "./push-service.js";
import { UsageService, refreshExpiredQuota } from "./usage.js";
import { ProjectLogoService } from "./project-logo.js";
import { ProjectImages } from "./projects/project-images.js";
import { createProjectMediaFiles } from "./projects/project-media-files.js";
import { ProjectFileAccess } from "./projects/project-file-access.js";
import { PROJECT_PATTERN } from "./projects/project-id.js";
import { assistantIcon, assistantLabel } from "./sessions/assistants.js";
import { SessionHandover } from "./sessions/session-handover.js";
import { HandoverContext } from "./sessions/handover-context.js";
import { SwitchJournal } from "./sessions/switch-journal.js";
import { agentMemoryRoutes } from "./routes/agent-memory.js";
import { projectMemoryRoutes } from "./routes/project-memory.js";
import { FactProposals } from "./memory/fact-proposals.js";
import { factLine, isUsable, ProjectFacts } from "./memory/project-facts.js";
import { createAgentCountTrial } from "./agent-count/trial-wiring.js";
import { OutdatedCheck } from "./memory/outdated-check.js";
import { createEvidenceCheck } from "./memory/fact-evidence.js";
import { memoryBudgets } from "../../packages/shared/memory-levels.js";
import { SVG_SANDBOX } from "./http/headers.js";
import { activityTracker, heavyReadsInvalidation, httpsRedirect, securityHeaders, todoStateGeneration } from "./http/pipeline.js";
import { HTML_FRAME_PATH, htmlFrameHeaders } from "./http/html-frame.js";
import { sendStoredFile } from "./http/send-stored-file.js";
import { projectFileDownload } from "./routes/project-file-download.js";
import { ProjectFilesService } from "./project-files-service.js";
import { FileSortService } from "./file-sort-service.js";
import { PromptWatcher } from "./prompt-watcher.js";
import { accessService } from "../../packages/shared/access-services.js";
import { agentAlertTitle } from "../../packages/shared/agent-alerts.js";
import { loadUiSigningKey, uiBundleRoutes } from "./ui-bundle-routes.js";
import { HandoverService } from "./handover.js";
import { SessionReaper } from "./session-reaper.js";
import { AgentArchiveService } from "./agent-archive-service.js";
import { AgentAutoArchive } from "./sessions/agent-auto-archive.js";
import { createKeepReason } from "./sessions/agent-keep-reasons.js";
import { AgentProcesses } from "./sessions/agent-processes.js";
import { AgentRevival } from "./sessions/agent-revival.js";
import { UnsentDrafts } from "./sessions/unsent-drafts.js";
import { createCodexThreadKeeper } from "./sessions/codex-thread.js";
import { MessageInbox } from "./sessions/message-inbox.js";
import { inboxMaxBytes } from "./sessions/inbox-line.js";
import { transcriptJoined } from "./sessions/transcript-joined.js";
import { MessageOutbox, holdsMessage } from "./sessions/message-outbox.js";
import { ConflictWatch } from "./branches/conflict-watch.js";
import { SilentAgents, lastWorkAt, silenceCause, silenceNotice, silentAgentTag } from "./sessions/silent-agents.js";
import { hasUnpushedWork } from "./sessions/unpushed-work.js";
import { BoardService, TASK_MODES } from "./board-service.js";
import { TaskLifecycle, gitTurnChanges, isOpen } from "./task-lifecycle.js";
import { TrackingService, MAX_REPORT_BYTES } from "./tracking-service.js";
import { commitLanded } from "./commit-landed.js";
import { MissionWatchdog, questionTag } from "./mission-watchdog.js";
import { renderProgress } from "./mission-progress.js";
import { TodoSeenService } from "./todo-seen-service.js";
import { VoiceService } from "./voice-service.js";
import { createDamagedFileReporter } from "./damaged-file-notice.js";
import { readFileDeliveries } from "./file-deliveries.js";
import { TelegramService } from "./telegram/telegram-service.js";
import { createTelegramApiTokens, telegramNoyauClient } from "./telegram/telegram-loopback.js";
import { telegramRoutes, telegramWebhookRoutes } from "./routes/telegram.js";
import { LocalLlm } from "./local-llm.js";
import { reapTmuxClients, TerminalRegistry } from "./process-reaper.js";
import { TodoTriage } from "./todo-triage.js";
import { AntigravityQuotaService, parseAntigravityUsage } from "./antigravity-quota.js";
import { ClaudeQuotaService } from "./claude-quota.js";
import { ClaudeAccountQuotas } from "./claude-account-quotas.js";
import { Subscriptions } from "./quota-switch.js";
import { subscriptionKey } from "../../packages/shared/quota-fallback.js";
import { ClaudeAccounts } from "./claude-accounts.js";
import { readToken } from "./claude-long-token.js";
import { CodexQuotaService } from "./codex-quota.js";
import { optimizeCommand } from "./context-advice.js";
import { ContextAudit } from "./context-audit.js";
import { ModuleService } from "./module-service.js";
import { KnowledgeService } from "./knowledge-service.js";
import { agentStatus, paneAgentState } from "./agent-status.js";
import { newestBinary } from "./command-path.js";
import { ENGINE_MISSING } from "./engine-presence.js";
import { TodoService } from "./todo-service.js";
import { TextCorrector } from "./text-corrector.js";
import { ProfileService } from "./profile-service.js";
import { ProfileAvatarService } from "./profile-avatar.js";
import { AdminAudit } from "./admin-audit.js";
import { adminRoutes } from "./admin-routes.js";
import { toolImportRoutes } from "./tool-import-routes.js";
import { systemsRoutes } from "./systems-routes.js";
import { createSystems } from "./systems/service.js";
import { systemServices } from "./systems/wiring.js";
import { listShares, listAgentShares, listNoteShares, withoutUser, withPaused, withUser } from "./admin-shares.js";
import { cachedSizes } from "./disk-usage.js";
import { Invitations } from "./invitations.js";
import { ProfileActivity } from "./profile-activity.js";
import { newGrants, sharingAsShare, shareNotice } from "./share-notify.js";
import { createProjectAccess } from "./project-access.js";
import { accessError } from "./todo-access.js";
import { QuotaNotifier } from "./quota-notifier.js";
import { CodexCapacityRetry } from "./codex-capacity-retry.js";
import { ClaudeDesignTool } from "./claude-design-tool.js";
import { canonicalPath, insidePath, realInside } from "./real-path.js";
import { createMemberRoot } from "./member-transcripts.js";
import { AgentCommunicationService } from "./agent-tools.js";
import platform from "./platform/index.js";
import { openInDefaultBrowser } from "./screen-control/open-page.js";
import { openApp } from "./screen-control/drivers/macos/apps.js";
import { VaultService } from "./vault.js";
import { VaultWaiting } from "./vault-waiting.js";
import { VaultBackup } from "./vault-transfer/backup.js";
import { VaultTransfer } from "./vault-transfer/service.js";
import { PlaybookService } from "./playbooks.js";
import { AccessSetupService } from "./access-setup.js";
import { accessSetupRoutes, agentAccessSetupRoutes } from "./access-setup-routes.js";
import { createPlaybookBrandImages } from "./playbook-brand-images.js";
import { createPlaybookWriter } from "./playbook-writing.js";
import { createPlaybookImageAi } from "./playbook-image-ai.js";
import { agentPlaybookRoutes, playbookOAuthCallback, playbookRoutes } from "./playbook-routes.js";
import { PlaybookEvalService } from "./playbook-evals.js";
import { CALLBACK_PATH as PLAYBOOK_OAUTH_PATH, PlaybookOAuth } from "./playbook-oauth.js";
import { ReviewService } from "./reviews.js";
import { agentReviewRoutes, reviewRoutes } from "./review-routes.js";
import { CommentService } from "./comments/comment-service.js";
import { createAccountBrowser } from "./comments/account-browser.js";
import { ProjectBrowsers } from "./project-browser.js";
import { projectBrowserRoutes } from "./routes/project-browser.js";
import { isOpenedAddress, isSocialSite, postOf, refusedInBrowser } from "./project-browser-rules.js";
import { checkAccount, useAccount } from "./comments/account-check.js";
import { proveOwnPost } from "./comments/own-posts.js";
import { AccountLeases } from "./comments/account-leases.js";
import { ClaimPress } from "./comments/claim-press.js";
import { SendNotices } from "./comments/send-notices.js";
import { isOnNetwork, readAccountOnPost, showsAccountOnPost } from "./comments/account-readers.js";
import { createCheckModel } from "./comments/check-model.js";
import { createProxyChecker } from "./comments/comment-check.js";
import { createOwnAnswerProxyChecker } from "./comments/own-answer-check.js";
import { CommentSendGuard } from "./comments/send-guard.js";
import { SocialReplySender } from "./comments/social-reply-senders.js";
import { YouTubeCommentSender } from "./comments/youtube-sender.js";
import { agentCommentRoutes, commentRoutes } from "./routes/comments.js";
import { commentActionRoutes } from "./routes/comment-actions.js";
import { COMMENT_NETWORKS, OWN_ON_COMMENT_PAGE } from "../../packages/shared/comment-networks.js";
import { listCommentAccountCandidates, readPluginSocialAccounts } from "./comments/account-candidates.js";
import { findProjectLinks } from "./projects/project-links.js";
import { AiWorkers } from "./ai-workers.js";
import { initializeAgentIdentities } from "./agent-identity.js";
import { AgentMemoryService, redactMemory } from "./agent-memory.js";
import { agentIdentity } from "./agent-identity.js";
import { ProjectChatService, projectChatSystemPrompt } from "./project-chat.js";
import { legacyGroceriesRoutes } from "./legacy-groceries-routes.js";
import { NativeWebSocketTickets } from "./native-websocket.js";
import { SAFE_METHODS, crossSiteWrite } from "./csrf.js";
import { redirectTarget } from "./session-exposure.js";
import { NativePushService, NotificationGateway, heldNotice } from "./native-push-service.js";
import { BackgroundAlertService } from "./background-alerts.js";
import { staticCacheHeaders } from "./static-cache.js";
import { compressJson, hideBuildManifest, precompressedStatic } from "./http-compression.js";
import { BiometricAuthService, biometricSessionRoutes } from "./biometric-auth.js";
import { PasskeyService, passkeyManageRoutes, passkeySessionRoutes, relyingParty } from "./passkey-auth.js";
import { OidcAuthService, oidcAdminRoutes, oidcPublicRoutes } from "./oidc-auth.js";
import { UpdateChecker } from "./update-check.js";
import { readUpdateStatus, updateRoutes } from "./update-routes.js";
import { ApiTokenService } from "./api-tokens.js";
import { createPluginApiTokens, pluginLoopbackHeaders } from "./plugins/api-token.js";
import { createGateway } from "./gateway-routes.js";
import { createMcpService, mcpRoute } from "./mcp-server.js";
import { ThreadService } from "./threads.js";
import { threadRoutes } from "./thread-routes.js";
import { AutomationService, automationSecretKey } from "./automations.js";
import { automationRoutes, webhookReceiver } from "./automation-routes.js";
import { PlanService } from "./orchestrator-service.js";
import { engineCapacity } from "./orchestrator-pacing.js";
import { planRoutes } from "./routes/plans.js";
import { WorkflowEngine } from "./workflows.js";
import { registerWorkflowRoutes } from "./workflow-routes.js";
import { registerCopilotRoutes } from "./copilot-routes.js";
import { NotesService } from "./notes.js";
import { notesRoutes } from "./notes-routes.js";
import { noteFileRoutes, noteSyncRoutes, oneNoteCallback } from "./note-sync-routes.js";
import { NoteFiles } from "./note-files.js";
import { CALLBACK_PATH as ONENOTE_CALLBACK, OneNoteSync, oneNoteSecretKey } from "./onenote.js";
import { ObsidianSync } from "./obsidian-sync.js";
import { RemindersService } from "./reminders.js";
import { remindersRoutes } from "./reminders-routes.js";
import { aiWorkerRoutes } from "./routes/ai-workers.js";
import { storageRoutes } from "./routes/storage.js";
import { backupRoutes } from "./routes/backups.js";
import { bootPeers, createPeers } from "./peer/index.js";
import { takeoverNotice } from "./peer/takeover.js";
import { isSignedInPerson } from "./http/signed-in-person.js";
import { standbyRefusal, standbyState } from "./peer/member.js";
import { peerKeeperRoutes } from "./peer/keeper-routes.js";
import { peerRoutes } from "./routes/peers.js";
import { BackupService } from "./backup/service.js";
import { applyRestore } from "./backup/apply.js";
import { createOutgoingHold } from "./backup/outgoing-hold.js";
import { powerRoutes } from "./routes/power.js";
import { presenceRoutes } from "./routes/presence.js";
import { voiceRoutes } from "./routes/voice.js";
import { createVoiceAssistant } from "./voice-assistant/index.js";
import { assertCapacity } from "./voice-assistant/model-capacity.js";
import { mapRoutes } from "./routes/map.js";
import { claudeAccountRoutes } from "./routes/claude-accounts.js";
import { engineRoutes } from "./routes/engines.js";
import { notificationRoutes } from "./routes/notifications.js";
import { subscriptionRoutes } from "./routes/subscriptions.js";
import { profileRoutes } from "./routes/profiles.js";
import { shareRoutes } from "./routes/shares.js";
import { uploadRoutes } from "./routes/uploads.js";
import { inboxRoutes } from "./routes/inbox.js";
import { todoRoutes } from "./routes/todos.js";
import { moduleRoutes } from "./routes/modules.js";
import { projectTrackingRoutes } from "./routes/project-tracking.js";
import { missionRoutes } from "./routes/missions.js";
import { projectRoutes } from "./routes/projects.js";
import { projectMediaRoutes } from "./routes/project-media.js";
import { fileSortRoutes } from "./routes/file-sort.js";
import { projectFileRoutes } from "./routes/project-files.js";
import { agentToolRoutes } from "./routes/agent-tools.js";
import { agentSelfRoutes } from "./routes/agent-self.js";
import { sessionChangeRoutes } from "./routes/session-changes.js";
import { sessionClaudeAccountRoutes } from "./routes/session-claude-account.js";
import { sessionEngineRoutes } from "./routes/session-engine.js";
import { sessionPreviewRoutes } from "./routes/session-preview.js";
import { SignInCodes } from "./google/sign-in-codes.js";
import { UNATTENDED } from "./screen-control/unattended.js";
import { createAddressNotice } from "./mission-browser/address-notice.js";
import { missionBrowserRoutes } from "./routes/mission-browser.js";
import { MissionBrowsers } from "./mission-browser/manager.js";
import { missionBrowserUrl } from "./mission-browser/session.js";
import { NOYAU_ADDRESS, ownAddress } from "./own-address.js";
import { maskForAgent } from "./mission-browser/secret-mask.js";
import { screenControlRoutes } from "./routes/screen-control.js";
import { createRemoteControl } from "./remote-control.js";
import { remoteControlRoutes } from "./routes/remote-control.js";
import { remoteScreenRoutes } from "./routes/remote-screen.js";
import { createRemoteScreen } from "./screen-control/remote/session.js";
import { remoteScreenSocket } from "./screen-control/remote/socket.js";
import { createUnlockTickets } from "./screen-control/remote/unlock.js";
import { screenHelperApp, connectHelper, isInstalled as isHelperInstalled, isTestHelper } from "./screen-control/drivers/macos/app.js";
import { createMacPermissions } from "./mac-permissions.js";
import { macPermissionsRoutes } from "./routes/mac-permissions.js";
import { folderAccess } from "./platform/protected-folders.js";
import { upgradeOwnService } from "./platform/service-upgrade.js";
import { leaveWithApp } from "./macos-app/app-parent.js";
import { ScreenControl } from "./screen-control/manager.js";
import { pauseStoppedBefore, storePauses } from "./screen-control/pause.js";
import { storeGrants } from "./screen-control/unattended.js";
import { createHelperPermissions, missingPiece } from "./screen-control/missing-piece.js";
import { ComputerBrowser } from "./computer-tab.js";
import { ComputerTasks } from "./computer-tasks.js";
import { computerTaskRoutes } from "./routes/computer-tasks.js";
import { screenPermission, screenGrants } from "./screen-control/permission.js";
import { createOutsideReach } from "./screen-control/outside-reach.js";
import { sessionMigrateRoutes } from "./routes/session-migrate.js";
import { createAwakeReason, neverHibernate } from "./sessions/agent-awake-reasons.js";
import { ScheduledWakeups } from "./sessions/scheduled-wakeups.js";
import { backgroundCommands } from "./process-priority.js";
import { startAgentMemoryGuard } from "./system/agent-memory-guard.js";
import { memoryStatus } from "./system/memory-status.js";
import { FULL_ACCESS_REFUSAL, createWorkspacePolicy, refusal } from "./projects/workspace-policy.js";
import { createHttpAuthService, httpsOrigin, loopbackRequest, requestAddress, throttled } from "./http/auth-service.js";
import { createClaudeAccountSwitchService } from "./sessions/claude-account-switch.js";
import { createClaudeSignInRecovery } from "./sessions/claude-sign-in-recovery.js";
import { createQuotaSwitchService } from "./quotas/quota-switch-service.js";
import { metadataWithGoal, resumeWithGoal } from "./agent-goal.js";
import { createRealtimeSockets } from "./ws/realtime-sockets.js";
import { startBackgroundSchedulers } from "./system/background-schedulers.js";
import { createProjectPayloadService, forbidden, normalizeBudgetItem } from "./projects/project-payload.js";
import { createTodoRuntimeService } from "./todos/todo-runtime-service.js";
import { authRoutes } from "./routes/auth.js";
import { accountRoutes } from "./routes/account.js";
import { publicAssetRoutes } from "./routes/public-assets.js";
import { healthRoutes } from "./routes/health.js";
import { sessionRoutes } from "./routes/sessions.js";
import { ConversationService } from "./sessions/conversation-service.js";
import { AgentWorkClock } from "./sessions/agent-work-clock.js";
import { createSessionsView } from "./sessions/session-list-service.js";
import { sessionHistoryRoutes } from "./routes/session-history.js";
import { sessionContextRoutes } from "./routes/session-context.js";
import { SessionReset } from "./sessions/session-reset.js";
import { createHistoryFolders } from "./agent-history-files.js";
import { startEngineMaintenance } from "./system/engine-auto-updater.js";
import { vaultRoutes, vaultScope, vaultToken } from "./routes/vault.js";
import { authDeviceRoutes } from "./routes/auth-devices.js";
import { createIdentityCheck } from "./http/confirm-identity.js";
import { ExtensionPairing, registerChromeExtensionPublicRoutes, registerChromeExtensionRoutes } from "./chrome-extension.js";
import { claudeAccountChrome, registerChromeAgentRoutes } from "./chrome-agents.js";
import { AllowedSites } from "./allowed-sites.js";
import { BrowserInstaller, extensionZip } from "./chrome-browsers.js";
import { LentTabs, registerLentTabRoutes } from "./lent-tabs.js";
import { handledChanges } from "./http/handled-changes.js";
import { LiveConnections } from "./http/live-connections.js";
import { noApiToken } from "./http/no-api-token.js";
import { mobileRoutes } from "./routes/mobile.js";
import { configRoutes } from "./routes/config.js";
import { setupProgressRoutes, setupRoutes } from "./routes/setup.js";
import { systemRoutes } from "./routes/system.js";
import { weatherRoutes } from "./routes/weather.js";
import { hookRoutes } from "./routes/hooks.js";
import { sessionPromptRoutes } from "./routes/session-prompts.js";
import { autonomyRoutes } from "./routes/autonomy.js";
import { TurnHooks, claudeAccountOfPath } from "./sessions/turn-hooks.js";
import { quotaRoutes } from "./routes/quotas.js";
import { listPanePids, terminateProcesses } from "./system/process-control.js";
import { eraseProfileData } from "./profile-erase.js";
import { createEngineLoginAdapters } from "./setup/engine-login-adapters.js";
import { ProjectOwnerAccess } from "./projects/project-owner-access.js";
import { ModuleTrackerStore } from "./module-tracker.js";
import { AgentMapService } from "./agent-map.js";
import { AutonomousAgents } from "./autonomous-agents.js";
import { ProjectManager } from "./project-manager.js";
import { AccountEstimator } from "./account-estimator.js";
import { AutonomyEstimator, usagePercent } from "./autonomy-estimate.js";
import { TeamBudgetService, combineMeasures } from "./team-budget.js";
import { SwrCache } from "./swr-cache.js";
import { HOST_GITHUB_REFUSAL, gitRoutes } from "./git-routes.js";
import { RunnerService } from "./runner-service.js";
import { CLOSE_REVOKED, RunnerHub } from "./runner-hub.js";
import { RunnerMcp } from "./runner-mcp.js";
import { certificatePin, runnerBundle, runnerPublicRoutes, runnerRoutes } from "./runner-routes.js";
import { diffSource, git as projectGit, snapshotTurn } from "./git-review.js";
import { GitAccountStore } from "./git-accounts.js";
import { JiraAccountStore } from "./jira-accounts.js";
import { jiraRoutes } from "./jira-routes.js";
import { McpServersStore } from "./mcp-servers-store.js";
import { MCP_OAUTH_CALLBACK_PATH, McpOAuthManager } from "./mcp-oauth-gateway.js";
import { mcpOAuthCallback, mcpServersRoutes } from "./mcp-servers-routes.js";
import { LinearAccountStore } from "./linear-client.js";
import { linearRoutes } from "./linear-routes.js";
import { LinkedEnvironmentsStore } from "./linked-environments.js";
import { linkedEnvironmentsRoutes } from "./linked-environments-routes.js";
import { deviceSimulatorsRoutes } from "./device-simulators-routes.js";
import { gitAccountRoutes, projectForgeResolver, providerContextResolver, providerWatchResolver } from "./git-provider-routes.js";
import { SecretBox } from "./secret-box.js";
import { createGitRemote } from "./git-remote.js";
import { PrLinks, PrWatcher, watchSnapshot } from "./pr-watch.js";
import { ghRunner, mergePullRequest, pullRequestForBranch, pullRequestSummary } from "./git-hosting.js";
import { TaskGitService, localBranchDiff } from "./task-git.js";
import { TaskReviewService, targetsDefaultBranch } from "./task-review.js";
import { agentGuardrails, migrateAgentSecrets } from "./agent-guardrails.js";
import { AgentSlice } from "./agent-slice.js";
import { checkFinishRules, finishMessage } from "./finish-check.js";
import { applySecretAccessDecision, secretAccessRoutes } from "./secret-access.js";
import { hasFinishRules } from "../../packages/shared/agent-guardrails.js";
import { PrReviewService } from "./pr-review.js";
import { GITHUB_WEBHOOK_PATH, prReviewSettingsRoutes, prReviewWebhookRoutes } from "./routes/pr-review.js";
import { TaskReviewerRunner } from "./task-reviewer-runner.js";
import { withGitScope } from "./agent-changes.js";
import { PreviewService } from "./agent-preview.js";
import { QuotaLinks, QuotaStatsService } from "./quota-stats-service.js";
import { UsagePrices } from "./usage-prices.js";
import { UsageWatch } from "./usage-watch.js";
import { BackgroundAi } from "./background-ai.js";
import { usageRoutes } from "./usage-routes.js";
import { missionActive } from "./autonomy.js";
import { permissionModeOf, resolvePermissionMode } from "../../packages/shared/permission-modes.js";
import { agentToken } from "./agent-tokens.js";
import { agentRouteAllowed } from "./agent-route-policy.js";
import { assertEngineAllowed, engineOf } from "./agent-restrictions.js";
import { AgentStop, liveSubagents } from "./sessions/agent-stop.js";
import { SubagentReader } from "./subagents.js";
import { readPendingBackgroundTasks } from "./background-tasks.js";
import { AiJobs } from "./ai-jobs.js";
import { replaceContext } from "./fresh-start.js";
import { boundSource, ContextAutoFresh } from "./context-autofresh.js";
import { CONTEXT_COMPACT_DEFAULTS, ContextAutoCompact } from "./context-autocompact.js";
import { readAgentConversation, transcriptEntries, setConversationHistoryReader, storedHistory, agentTranscriptFile } from "./agent-conversation.js";
import { PermissionWaits } from "./permission-waits.js";
import { sessionToolCalls } from "./tool-activity.js";
import { toolActivityRoutes } from "./tool-activity-routes.js";
import { WorkspaceFiles, mentionModels } from "./composer-mentions.js";
import { appendContextEvent, contextMarker } from "../../packages/shared/context-markers.js";
import { MapScanStore } from "./map-scanner.js";
import { rewriteNote } from "./note-ai.js";
import { parsePanePrompt } from "./pane-prompt.js";
import { terminalOverlay } from "./terminal-overlay.js";
import { ChromeLock, ChromeProfiles, claudeAccountEmail } from "./chrome-profiles.js";
import { EngineCatalog, composeModel } from "./engine-catalog.js";
import { EngineUpdates } from "./engine-updates.js";
import { NativeSessions } from "./native-sessions.js";
import { registerNativeSessionRoutes } from "./native-session-routes.js";
import { SkillsManager } from "./skills-manager.js";
import { clearSkillsCache } from "./skills-catalog.js";
import { registerSkillsRoutes } from "./skills-routes.js";
import { CertifiedSkills } from "./certified-skills.js";
import { starterPackRoutes } from "./starter-packs.js";
import { bugPatternRoutes } from "./bug-patterns.js";
import { CodexAccounts } from "./codex-accounts.js";
import { LoginJobs } from "./setup-login.js";
import { registerSetupAccountRoutes } from "./setup-accounts.js";
import { registerCodexAccountRoutes } from "./codex-account-routes.js";
import { EngineAccounts, manualPlan as manualPlanBadge } from "./engine-accounts.js";
import { registerEngineAccountRoutes } from "./engine-account-routes.js";
import { registerMcpOAuthRoutes } from "./mcp-oauth-routes.js";
import { GOOGLE_CALLBACK_PATH, GoogleConnect } from "./google/google-connect.js";
import { GoogleTools } from "./google/google-tools.js";
import { googleAdminRoutes, googleCallback, googleRoutes } from "./routes/google.js";
import { mcpSignInPending } from "./mcp-oauth.js";
import { OWN_LAUNCH_HANDLING, SendLedger, TERMINAL_WRITE_TYPES, blockedScreen, hasInput, inputHolds, inputIsEmpty } from "./submit-confirm.js";
import { engineSetupPending, signInBlocking } from "./engine-setup.js";
import { repairSharedHookPaths } from "./claude-agent-settings.js";
import { EngineProviders } from "./engine-providers.js";
import { registerEngineProviderRoutes } from "./engine-provider-routes.js";
import { EngineEnablement } from "./engine-enablement.js";
import { OllamaService } from "./ollama.js";
import { engineAdminRoutes } from "./engine-admin-routes.js";
import { createPersonalCoreAgents } from "./personal-core-agent.js";
import { registerThreadRoutes, ThreadSettingsStore, scratchDirectory, scratchOwner } from "./thread-organization.js";
import { ThreadPinStore } from "./thread-pins.js";
import { ProjectSetupService } from "./project-setup.js";
import { ProjectScriptsService } from "./project-scripts.js";
import { AutoPullService } from "./auto-pull.js";
import { engineEntry, GENERIC_ENGINES } from "./engine-registry.js";
import { StorageUsage } from "./storage-usage.js";
import { StorageMaintenance, CATEGORIES as STORAGE_CATEGORIES } from "./storage-maintenance.js";
import { PowerService } from "./power-service.js";
import { exitWithParent, isTestInstance, powerAllowed } from "./host-effects.js";
import { HardwareService } from "./hardware-service.js";
import { SystemResourcesService, processTable, sessionProcesses } from "./system-resources.js";
import { LoginSessions } from "./login-sessions.js";
import { createVoiceBroadcast } from "./voice-broadcast.js";
import { createVoiceHolder } from "./voice-holder.js";
import { KnownDevices } from "./known-device.js";
import { DeviceApprovals, formatCode } from "./device-approval.js";
import { createInternetCheck, visitorAddress } from "./request-origin.js";
import { createSignInGate } from "./sign-in-gate.js";
import { isAppOrPage, REMOTE_KEY_REFUSED, remoteKeyJournal } from "./remote-key.js";
import { createYoungDeviceGuard } from "./young-device.js";
import { createProbeKey, PROBE_KEY_HEADER, probeKeyMatches } from "./probe-key.js";
import { deviceApprovalPublicRoutes, deviceApprovalRoutes, lastingAccessAlerts } from "./routes/device-approval.js";
import { EXPOSED_MODES } from "../../packages/shared/exposure-logic.js";
import { createLoginThrottle, createSessionToken, loadAccessToken, loadSigningSecret, SESSION_MAX_AGE_MS, verifyPasswordAsync } from "./security.js";
import { isMainScript } from "../../scripts/main-script.mjs";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const packageMetadata = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const appVersion = String(packageMetadata.version || "0.0.0");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const testInstance = isTestInstance({ dataDir });
const powerEnabled = powerAllowed({ testInstance });
if (testInstance) {
  console.log(`Test instance (${dataDir}): no sleep mode, no systemd scope; exits with its parent process.`);
  exitWithParent();
}
const crashFile = path.join(dataDir, "last-crash.json");
// A restore staged from the app is put in place here, before anything reads the state it replaces.
// It only throws when today's files could not be put back: nothing may read, or recreate, half a state.
const restored = await applyRestore(dataDir).catch((error) => {
  logEvent("error", "restore_stuck", { message: error.message });
  console.error(error.message);
  process.exit(1);
});
if (restored) logEvent(restored.status !== "restored" || restored.failed.length ? "warn" : "info", "restore_applied", { status: restored.status, reason: restored.reason, files: restored.files, failed: restored.failed.length });
// After a restore, nothing acts outward on its own until the person turns it on.
const outgoing = createOutgoingHold(dataDir, { log: (label, error) => logEvent("error", "outgoing_start_failed", { service: label, message: error.message }) });
// Monitor only: Node's default handler still prints the stack and exits, systemd restarts the service.
process.on("uncaughtExceptionMonitor", (error, origin) => {
  logEvent("error", "uncaught_exception", { origin, message: String(error?.message || error), stack: String(error?.stack || "") });
  recordCrash(crashFile, error);
});
const backgroundTasks = new BackgroundTasks();
// Model calls nobody asked for: small model, hourly budget, growing pause after a failure.
const backgroundAi = new BackgroundAi({ backgroundTasks });
const aiFetch = {
  titles: backgroundAi.fetchFor("titles", { label: "Request titles", hourlyLimit: 40 }),
  suggestions: backgroundAi.fetchFor("suggestions", { label: "Suggested next message", hourlyLimit: 30 }),
  taskChecks: backgroundAi.fetchFor("task-checks", { label: "Finished task check", hourlyLimit: 30 }),
};
await migrateListenHost(dataDir, { log: (line) => console.log(line) });
const serverConfig = resolveServerConfig({ file: await readServerConfig(dataDir) });
// Reload administrator-added hostnames and the public URL after each save without restarting.
let extraHosts = [];
async function reloadAllowedHosts() {
  const saved = resolveServerConfig({ file: await readServerConfig(dataDir) });
  let publicName = "";
  try { publicName = saved.publicUrl ? hostName(new URL(saved.publicUrl).host) : ""; } catch { /* invalid URL ignored */ }
  extraHosts = [...saved.allowedHosts, ...(publicName ? [publicName] : [])];
}
await reloadAllowedHosts();
const easyAddress = easyAddressServer({ dataDir });
await easyAddress.refresh();
const hostAllowed = createHostPolicy({ publicUrl: serverConfig.publicUrl, extra: () => [...extraHosts, ...easyAddress.names()] });
// Project previews and scripts use a loopback dev server; the public port uses the same access check.
const devServerGate = { gate: ({ port: publicPort, target }) => startHostGate({ port: publicPort, target, host: gateHosts(serverConfig.host), allowed: hostAllowed }), innerPort: loopbackPort };
const refusedHosts = new Set();
function noteRefusedHost(header) {
  const name = hostName(header).slice(0, 120);
  if (refusedHosts.has(name) || refusedHosts.size > 200) return;
  refusedHosts.add(name);
  logEvent("warn", "host_rejected", { host: name });
}
// The reverse proxy terminates HTTPS; no local certificate or second port is needed.
// A trusted certificate, such as Let's Encrypt, replaces the local certificate for built-in HTTPS.
if (!serverConfig.behindProxy && serverConfig.tlsCert && serverConfig.tlsKey) { process.env.NOYAU_TLS_CERT = serverConfig.tlsCert; process.env.NOYAU_TLS_KEY = serverConfig.tlsKey; }
const instanceId = await ensureInstanceId(dataDir);
// A new local authority also covers the public name and accepted hosts set by the admin.
const tlsExtraNames = [serverConfig.publicUrl ? new URL(serverConfig.publicUrl).hostname : "", ...(serverConfig.allowedHosts || [])].filter(Boolean);
if (!serverConfig.behindProxy) await ensureLocalTls(dataDir, process.env, { extraNames: tlsExtraNames }).catch((error) => logEvent("warn", "local_tls_generation_failed", { message: error.message }));
const workspaceRoot = path.resolve(process.env.NOYAU_WORKSPACE_ROOT || path.join(os.homedir(), "projects"));
// The public key this server shows: what another Noyau, or a runner, pins.
const serverKeyPin = async () => certificatePin(await fs.readFile(process.env.NOYAU_TLS_CERT || "", "utf8").catch(() => ""))?.replace(/^sha256\/\//, "") || null;
// A takeover just restored, or one that happened while this machine was off: settled before any state is read.
const { taken } = await bootPeers({ dataDir, workspaceRoot, instanceId, spki: serverKeyPin, hold: () => outgoing.engage(), release: () => outgoing.release(), freeze: () => outgoing.freeze(), log: (message) => console.log(`[peer] ${message}`) });
if (taken) logEvent(taken.status === "taken" ? "info" : "warn", "takeover_applied", { status: taken.status, reason: taken.reason, held: taken.held.length });
const { port, host, httpsPort } = serverConfig;
// Hooks and agent tools use this server address, including any custom port.
const localApiHost = !host || ["0.0.0.0", "::"].includes(host) ? "127.0.0.1" : host;
const localApiUrl = `${serverConfig.behindProxy ? "http" : "https"}://${localApiHost.includes(":") ? `[${localApiHost}]` : localApiHost}:${port}`;
// The build fingerprint changes on every build so clients can invalidate their cache.
let clientVersionCache = { key: "", value: "dev", entry: null };
async function clientVersion() {
  if (process.env.NODE_ENV !== "production") return "dev";
  try {
    const file = path.join(root, "dist", "index.html");
    const stat = await fs.stat(file);
    const key = `${stat.mtimeMs}:${stat.size}`;
    if (key !== clientVersionCache.key) {
      const html = await fs.readFile(file);
      // The build entry lets an up-to-date page avoid prompting for a reload.
      clientVersionCache = { key, value: crypto.createHash("sha1").update(html).digest("hex").slice(0, 12), entry: String(html).match(/<script type="module"[^>]*\ssrc="([^"]+)"/)?.[1] || null };
    }
    return clientVersionCache.value;
  } catch {
    return "dev";
  }
}

await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
const uploadsDir = path.join(dataDir, "uploads");
await fs.mkdir(uploadsDir, { recursive: true, mode: 0o700 });
const profileUploadDir = (profileId) => path.join(uploadsDir, "profiles", String(profileId || "default").replace(/[^\w-]/g, "_"));
const agentSkillsDirFor = (agentId) => path.join(dataDir, "agent-skills", String(agentId || "default").replace(/[^\w.-]/g, "_"));
// Context compaction settings belong to an agent, not its workspace.
const agentSettingsRoot = path.join(dataDir, "agent-settings");
await fs.mkdir(agentSettingsRoot, { recursive: true, mode: 0o700 });
const agentSettingsFile = (id) => path.join(agentSettingsRoot, `${id}.json`);

async function commandPath(name) {
  try {
    return (await execFileAsync("which", [name])).stdout.trim() || name;
  } catch {
    return name;
  }
}

// An installed tool can have several binary names; use the first one found.
async function firstCommandPath(names) {
  for (const name of names) {
    const found = await commandPath(name);
    if (path.isAbsolute(found)) return found;
  }
  return names[0];
}

const accessTokenState = await loadAccessToken(path.join(dataDir, "access-token"), process.env.NOYAU_TOKEN);
const accessToken = accessTokenState.token;
const signingSecret = await loadSigningSecret(path.join(dataDir, "signing-key"), accessToken);
if (signingSecret !== accessToken) console.warn("Short Noyau access key: sessions and agent tokens are signed with a separate key (.data/signing-key). Choose a key of at least 32 characters.");
if (accessTokenState.rotated) console.warn("Weak Noyau access key replaced. Sign in again with .data/access-token.");
const buildGrantSecret = crypto.randomBytes(32);
// Before anything reads the state files: after a move, the paths they hold follow.
await followMove({ dataDir, home: os.homedir(), platform: process.platform, workspaceRoot: path.resolve(process.env.NOYAU_WORKSPACE_ROOT || path.join(os.homedir(), "projects")) })
  .catch((error) => console.warn(`Stored paths not updated after a move: ${error.message}`));
const store = new SessionsStore(path.join(dataDir, "sessions.json"));
await store.load();
setConversationHistoryReader((metadata) => store.conversationHistory(metadata));
await initializeAgentIdentities(store);
const projects = new SessionStore(path.join(dataDir, "projects.json"));
await projects.load();
const moduleStore = new SessionStore(path.join(dataDir, "modules.json"));
// What an attachment was called on the sender's device: backups leave out the ones named after a secret.
const uploadNames = new SessionStore(path.join(dataDir, "upload-names.json"));
await uploadNames.load();
await moduleStore.load();
const knowledgeConfigStore = new SessionStore(path.join(dataDir, "knowledge-config.json"));
await knowledgeConfigStore.load();
const projectOrderStore = new SessionStore(path.join(dataDir, "project-order.json"));
const featureStore = new SessionStore(path.join(dataDir, "features.json"));
// Reload saved settings so restarting does not reset compaction or show hidden modules.
await featureStore.load();
{
  // Keep all modules visible for existing installations; expose only essentials on a new install.
  const migrated = migratedModules(featureStore.get("modules"), Object.keys(projects.all()).length > 0 || Object.keys(featureStore.all()).length > 0);
  if (migrated) await featureStore.set("modules", migrated);
  if (!featureStore.get("setup")) await featureStore.set("setup", { completed: Object.keys(projects.all()).length > 0 });
}
// The built-in shopping, budget, and calendar plugins inherit features.json on first boot.
const plugins = new PluginService({
  pluginsDir: path.join(root, "plugins"),
  dataDir,
  version: appVersion,
  outgoingHeld: () => outgoing.held(),
  legacyModules: () => resolveModules(featureStore.get("modules")),
  onLegacyChange: (module, enabled) => featureStore.set("modules", { ...resolveModules(featureStore.get("modules")), [module]: enabled }),
  // Third-party plugins call the API only on behalf of the calling profile.
  noyauApi: (caller) => (method, apiPath, body) => pluginLoopback(caller, method, apiPath, body),
  // projectMediaFiles is created further down, called at run time.
  openProjectFile: (projectId, profileId, name) => projectMediaFiles.open(projectId, profileId, name),
  notify: (profileId, entry) => reminders.notify(profileId, entry),
  adminIds: () => profileService.list().filter((profile) => profileService.isAdmin(profile.id) && profileService.isActive(profile.id)).map((profile) => profile.id),
  accounts: () => profileService.list().filter((profile) => profileService.isActive(profile.id)).map((profile) => ({ id: profile.id, admin: profileService.isAdmin(profile.id) })),
  // Called only after startup (legacy data import on reinstall), once profileService exists.
  primaryProfileId: () => profileService.primaryId(),
  aiComplete: proxyComplete(),
  // engineProviders and adminDisabledEngines are created further down, called at run time.
  aiEngines: connectedAiEngines({ webEngines: proxyWebEngines(), agents: () => agentsStatus({ providers: engineProviders }), disabled: () => adminDisabledEngines() }),
  // Sizes and duration only, never the text (adminAudit is created further down, called at run time).
  audit: async ({ action, pluginId, profileId, ...details }) => adminAudit.record({ actorId: profileId, action, targetId: pluginId, details }),
});
await plugins.load();
outgoing.start("plugins", () => plugins.startSchedules());
for (const problem of plugins.problems) logEvent("warn", "plugin_skipped", { directory: problem.dir, message: problem.error });
await projectOrderStore.load();
const providerState = new SessionStore(path.join(dataDir, "provider-state.json"));
await providerState.load();
const claudeAccountsStore = new SessionStore(path.join(dataDir, "claude-accounts.json"));
await claudeAccountsStore.load();
const claudeAccounts = new ClaudeAccounts({ store: claudeAccountsStore });
const codexAccountsStore = new SessionStore(path.join(dataDir, "codex-accounts.json"));
await codexAccountsStore.load();
// Disabled subscriptions are neither offered nor auto-selected; switch mode is per profile.
const subscriptionStore = new SessionStore(path.join(dataDir, "subscriptions.json"));
await subscriptionStore.load();
const subscriptions = new Subscriptions({ store: subscriptionStore });
claudeAccounts.isEnabled = (id) => subscriptions.enabled("claude", id);
// Shared folders use keys shaped like todo:<owner>/<folder> or files:<project>/<path>.
const folderSharing = new SessionStore(path.join(dataDir, "folder-sharing.json"));
await folderSharing.load();
const invitationStore = new SessionStore(path.join(dataDir, "invitations.json"));
await invitationStore.load();
const invitations = new Invitations({ store: invitationStore });
const loginSessionStore = new SessionStore(path.join(dataDir, "login-sessions.json"));
await loginSessionStore.load();
const loginSessions = new LoginSessions({ store: loginSessionStore });
const knownDevices = new KnownDevices({ file: path.join(dataDir, "known-devices.json"), secret: signingSecret });
await knownDevices.load();
// The account picker is for local shared instances; signup may be closed, open, or approval-based.
const authSettingsStore = new SessionStore(path.join(dataDir, "auth-settings.json"));
await authSettingsStore.load();
const SIGNUP_MODES = new Set(["closed", "open", "approval"]);
const authSettings = () => ({
  picker: authSettingsStore.get("picker") === true,
  signup: SIGNUP_MODES.has(authSettingsStore.get("signup")) ? authSettingsStore.get("signup") : "closed",
  shareSubscriptions: instanceAccess(authSettingsStore) === "subscription",
  memberAccess: instanceAccess(authSettingsStore),
  memberAccessOverrides: accessOverrides(authSettingsStore),
  apiKey: brokerKeys.status("claude"),
});
// SEC-05: the instance's Console API key, handed to member agents only through the loopback broker.
const brokerKeys = new BrokerKeyStore(path.join(dataDir, "credential-broker"));
await brokerKeys.load();
let credentialBroker = null;
const activityStore = new SessionStore(path.join(dataDir, "profile-activity.json"));
await activityStore.load();
// Connected GitHub/GitLab accounts. Private or loopback Git servers only when the admin opts in at the service level.
const gitAllowPrivate = () => process.env.NOYAU_GIT_ALLOW_PRIVATE_HOSTS === "1";
const gitAccounts = await new GitAccountStore({ dir: path.join(dataDir, "git-accounts"), allowPrivate: gitAllowPrivate }).load();
// Same address rules as self-hosted Git servers: https, no internal host unless the admin allows it.
const jiraAccounts = await new JiraAccountStore({ dir: path.join(dataDir, "jira-accounts"), allowPrivate: gitAllowPrivate }).load();
const gitRemote = createGitRemote({ mirrorsDir: path.join(dataDir, "git-providers", "mirrors"), allowPrivate: gitAllowPrivate });
const profileActivity = new ProfileActivity({ store: activityStore });
const adminAudit = new AdminAudit({ file: path.join(dataDir, "admin-audit.jsonl") });
const profileStore = new SessionStore(path.join(dataDir, "profiles.json"));
await profileStore.load();
const profileService = new ProfileService({
  store: profileStore,
  dataDir,
  primaryTodoFile: process.env.NOYAU_TODO_FILE || path.join(dataDir, "TO DO.md"),
  primaryTodoMountUri: process.env.NOYAU_TODO_MOUNT_URI || null,
  primaryName: os.userInfo().username,
});
await profileService.initialize();
await migrateMemberAccess(authSettingsStore, { hasMembers: () => profileService.list().some((profile) => !profile.primary && profile.role !== "admin") });
const profileAvatars = new ProfileAvatarService({ dir: path.join(dataDir, "avatars") });
// The one-time setup code is separate from the access key and can safely travel in a URL fragment.
const setupCodeFile = path.join(dataDir, "setup-code");
let setupCode = null;
if (profileService.setupNeeded()) {
  setupCode = (await fs.readFile(setupCodeFile, "utf8").catch(() => "")).trim();
  if (!/^[a-f0-9]{32}$/.test(setupCode)) {
    setupCode = crypto.randomBytes(16).toString("hex");
    await fs.writeFile(setupCodeFile, `${setupCode}\n`, { mode: 0o600 });
  }
  await fs.chmod(setupCodeFile, 0o600).catch(swallow("setup-code.chmod"));
  console.log(`\nSetup: open Noyau and enter this setup code to create the administrator account:\n\n    ${setupCode}\n\n(It also stays in ${setupCodeFile} until setup is complete.)\n`);
} else await fs.rm(setupCodeFile, { force: true }).catch(() => {});
const setupCodeMatches = (value) => {
  const given = Buffer.from(String(value || "").trim());
  return Boolean(setupCode) && given.length === setupCode.length && crypto.timingSafeEqual(given, Buffer.from(setupCode));
};
const biometricAuth = new BiometricAuthService({ file: path.join(dataDir, "biometric-devices.json"), profiles: profileService, secret: accessToken });
await biometricAuth.load();
const passkeyAuth = new PasskeyService({ file: path.join(dataDir, "passkeys.json"), profiles: profileService, secret: accessToken });
await passkeyAuth.load();
const oidcAuth = new OidcAuthService({ dir: path.join(dataDir, "oidc"), profiles: profileService, invitations, onCreated: (profile) => ensureProfileRuntime(profile.id) });
await oidcAuth.load();
const apiTokens = new ApiTokenService({ file: path.join(dataDir, "api-tokens.json"), profiles: profileService, onRevoke: (id) => { lentTabs.stopForToken(id); liveConnections.sweep(); } });
await apiTokens.load();
const runnerService = new RunnerService({ dataDir });
await runnerService.load();
let runnerFiles = null;
const loadRunnerBundle = async () => (runnerFiles ||= await runnerBundle());
const runnerHub = new RunnerHub({ service: runnerService, bundle: () => runnerFiles && { hash: runnerFiles.hash } });
void loadRunnerBundle().catch(swallow("runner.bundle"));
const runnerMcp = new RunnerMcp({ service: runnerService, hub: runnerHub });
let runnerPinValue;
const runnerPin = () => runnerPinValue;
const primaryProfileId = profileService.primaryId();
// Who may run agents on whose subscriptions: each owner shares all of them or chosen ones with chosen people.
const subscriptionShares = new SubscriptionShares({
  store: new SessionStore(path.join(dataDir, "subscription-shares.json")),
  primaryProfileId,
  // The admin's per-member "shared subscription" mode is the primary's "all".
  legacyAll: (profileId) => memberAccess(authSettingsStore, profileId) === "subscription" && !profileService.get(profileId)?.disabled,
  setLegacyAll: async (profileId, on) => {
    const current = memberAccess(authSettingsStore, profileId);
    if (on && current !== "subscription") await setMemberAccess(authSettingsStore, { mode: "subscription", profileId });
    if (!on && current === "subscription") await setMemberAccess(authSettingsStore, { mode: "own", profileId });
  },
});
// The profile that added a subscription; the machine's own sign-ins and older accounts belong to the primary profile.
function subscriptionOwner(key) {
  const [engine, id] = String(key || "").split(":");
  if (!engine) return null;
  if (!id || id === "primary") return primaryProfileId;
  const entry = engine === "claude" ? claudeAccountsStore.get(id) : engine === "codex" ? codexAccountsStore.get(id) : engineAccounts.get(id);
  return entry ? entry.profileId || primaryProfileId : null;
}
// API-key "router" accounts are never part of "all": they are shared one by one, on purpose.
// Anyone who may run agents adds and shares their own subscriptions.
function canManageSubscriptions(request) {
  const id = request.profile?.id;
  return id === primaryProfileId || Boolean(id && !request.agentSessionId && profileService.can(id, "agents") && !profileService.get(id)?.disabled);
}
function canUseSubscription(profileId, key) {
  const owner = subscriptionOwner(key);
  if (!owner || !profileId) return false;
  if (owner === profileId) return true;
  const grant = subscriptionShares.grant(owner, profileId);
  if (grant === "all") return !(String(key).startsWith("claude:") && claudeAccountsStore.get(String(key).slice(7))?.router);
  return Array.isArray(grant) && grant.includes(key);
}
const legacySessions = Object.entries(store.all()).filter(([, session]) => !session.profileId).map(([id, session]) => [id, { ...session, profileId: primaryProfileId, shared: false }]);
if (legacySessions.length) await store.setMany(legacySessions);
const legacyProjects = Object.entries(projects.all()).filter(([, project]) => !project.profileId).map(([id, project]) => [id, { ...project, profileId: primaryProfileId }]);
if (legacyProjects.length) await projects.setMany(legacyProjects);
// SEC-04: projects from before command isolation stay trusted (no regression); later ones run their commands under bwrap.
{
  const marker = featureStore.get("command-sandbox");
  const trusted = migrateTrustedProjects(projects.all(), { migrated: Boolean(marker?.migratedAt) });
  if (trusted.length) await projects.setMany(trusted);
  if (!marker?.migratedAt) await featureStore.set("command-sandbox", { migratedAt: new Date().toISOString(), trusted: trusted.length });
}
// Projects from before secret protection keep their agents' access (owner's choice); new projects ask.
{
  const marker = featureStore.get("agent-secrets");
  const opened = migrateAgentSecrets(projects.all(), { migrated: Boolean(marker?.migratedAt) });
  if (opened.length) await projects.setMany(opened);
  if (!marker?.migratedAt) await featureStore.set("agent-secrets", { migratedAt: new Date().toISOString(), allowed: opened.length });
}
const projectBrowsers = new ProjectBrowsers({ dataDir, platformName: platform.name, listCommands: () => platform.listCommands(), freeMemoryMb: () => platform.memoryInfo().then((info) => info ? Math.round(info.availableKb / 1024) : null, () => null) });
await projectBrowsers.load();
const guardrailsOf = (agent) => agentGuardrails({ agent, project: agent?.projectId ? projects.get(agent.projectId) || null : null, testMachine: serverConfig.testMachine, browsersDir: projectBrowsers.root });
const { projectAccessLevel, projectVisible, projectWritable, projectOwned, scopedProjects, ownedProjects, foreignSharedProjects, sessionVisible, sessionWritable, sessionOwned, migrateLegacySharing } = createProjectAccess({ projects, sessions: store, profiles: profileService, primaryProfileId: () => primaryProfileId, sandboxed: (profileId) => Boolean(tmux.sandbox?.applies(profileId)) });
await migrateLegacySharing();
// Protect the core agent from deletion because it works on the Noyau repository itself.
// Permanent unless an admin turns it off in Settings: then it becomes an ordinary agent (archivable, movable).
const coreAgentEnabled = () => featureStore.get("core-agent")?.enabled !== false;
async function applyCoreAgent() {
  const all = Object.entries(store.all());
  if (!coreAgentEnabled()) {
    const flagged = all.filter(([, session]) => session.core).map(([id, session]) => [id, { ...session, core: false }]);
    if (flagged.length) await store.setMany(flagged);
    return;
  }
  // Members' personal agents keep their corePersonal mark while the feature is off: turning it back on restores them.
  const personal = all.filter(([, session]) => session.corePersonal && !session.core).map(([id, session]) => [id, { ...session, core: true, autoRestore: true }]);
  if (personal.length) await store.setMany(personal);
  if (all.some(([, session]) => session.core && !session.corePersonal)) return;
  const [coreId, coreSession] = all
    .filter(([, session]) => !session.archived && path.resolve(session.cwd || "/") === root)
    .sort(([, a], [, b]) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] || [];
  if (coreId) await store.set(coreId, { ...coreSession, core: true, autoRestore: true });
}
await applyCoreAgent();
// Both are only refreshed once the server has started, after engineUpdates and quotaNotifier exist.
const claudeCliVersion = () => engineUpdates.view("claude")?.installed;
const notifyLimitResets = (name, left) => quotaNotifier.notifyLimitResets({ name, left });
const claudeQuota = new ClaudeQuotaService({ store: providerState, signIn: () => claudeAccountQuotas.signIn("primary"), running: async () => (await claudeAgentsOn(null).catch(() => [])).length > 0, command: () => [claudeAccounts.binary || "claude"], cliVersion: claudeCliVersion, onLimitResetsGained: (left) => notifyLimitResets("Primary account", left) });
const claudeAccountQuotas = new ClaudeAccountQuotas({ accounts: claudeAccounts, store: providerState, primaryQuota: claudeQuota, accountInUse: claudeAccountInUse, accountRunning: async (id) => (await claudeAgentsOn(id).catch(() => [])).length > 0, cliVersion: claudeCliVersion, command: () => [claudeAccounts.binary || "claude"], onLimitResetsGained: notifyLimitResets });
// Live agents of an account, sandboxed ones included.
async function claudeAgentsOn(accountId) {
  const live = new Set((await tmux.list()).map((session) => session.id));
  return Object.entries(store.all()).filter(([id, entry]) => entry?.assistant === "claude" && (entry.claudeAccountId || null) === accountId && live.has(id)).map(([id, entry]) => ({ ...entry, id }));
}
// Token renewal leaves alone an account a non-sandboxed agent runs on, or one a switch is moving to; unknown counts as in use.
// Sandboxed agents (members', or isolated ones) only read the credential mirror and cannot renew the host file themselves.
async function claudeAccountInUse(accountId) {
  try {
    if ([...migrations.values()].some((migration) => migration.claudeAccountId === accountId)) return true;
    return (await claudeAgentsOn(accountId)).some((entry) => !entry.isolated && !tmux.sandbox?.applies(entry.profileId));
  } catch {
    return true;
  }
}
const webPush = new PushService({ dataDir, defaultProfileId: primaryProfileId });
await webPush.load();
// Start the outbound Noyau Connect tunnel when the local port is listening.
const noyauHome = new NoyauHome({ dataDir, localPort: port, localHost: localApiHost, name: os.hostname() });
const nativePush = new NativePushService({ file: path.join(dataDir, "native-push-devices.json"), relay: noyauHome });
await nativePush.load();
const backgroundAlerts = new BackgroundAlertService({ file: path.join(dataDir, "background-alerts.json"), isActive: (profileId) => profileService.isActive(profileId) });
await backgroundAlerts.load();
// Presence tracks the attended device and which agent it is viewing.
const presence = new DevicePresence();
const push = new NotificationGateway(webPush, nativePush, backgroundAlerts, {
  muted: () => outgoing.held(),
  contentFree: (profileId) => Boolean(profileService.get(profileId || primaryProfileId)?.privateNotifications),
  activeDevice: (profileId) => presence.active(profileId || primaryProfileId),
  // An alert held for a screen in use lands in its feed, which raises the in-app toast there.
  onHeld: (payload, profileId) => reminders.notify(profileId || primaryProfileId, heldNotice(payload), { push: false }),
});
const todoService = new TodoService({
  file: process.env.NOYAU_TODO_FILE || path.join(dataDir, "TO DO.md"),
  mountUri: process.env.NOYAU_TODO_MOUNT_URI || null,
});
const agentArchiveService = new AgentArchiveService({ file: path.join(dataDir, "agent-archives.json"), histories: store });
const boardService = new BoardService({ file: path.join(dataDir, "todo-boards.json") });
const trackingService = new TrackingService({ dir: path.join(dataDir, "tracking") });
const todoSeenService = new TodoSeenService({ file: path.join(dataDir, "todo-seen.json") });
// Send voice responses over SSE to the listening account.
const voiceClients = new Map();
const voiceEvents = createVoiceBroadcast({ audience: () => voiceHolder.audience(), speaker: () => voiceHolder.clientId(), sseClients: voiceClients });
const replayVoice = (listener, send) => voiceEvents.replay(listener, send);
function broadcastVoice(payload, audience) {
  return voiceEvents.broadcast(payload, audience);
}

// The machine recognises one voice; the account holding it sees and controls only its own agents and projects.
const voiceHolder = createVoiceHolder({
  state: () => voiceService.state(),
  stop: () => voiceService.stop(),
  broadcast: broadcastVoice,
  dropSockets: (profileId, clientId) => realtimeSockets.dropVoiceSockets(profileId, clientId),
  hasListener: voiceEvents.hasListener,
});
const voiceOwner = () => voiceHolder.profileId();

function voiceAllowed(sessionId) {
  return Boolean(voiceOwner()) && sessionWritable(voiceOwner(), sessionId);
}

// The model behind the voice table: Haiku first through the llm-proxy, Sonnet when the first reply is not usable. User-initiated, so it uses the person's Claude accounts.
const voiceAssistant = await createVoiceAssistant({
  complete: async ({ system, messages, strong, signal }) => {
    const owner = voiceOwner();
    const url = process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions";
    await assertCapacity({ url, signal });
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-llm-client": "noyau/voice", ...(owner ? { "x-noyau-profile": owner } : {}), ...(strong ? {} : { "x-llm-tier": "mini" }) },
      body: JSON.stringify({ model: "auto", max_tokens: 700, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, ...messages] }),
      signal,
    });
    if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
    return (await response.json())?.choices?.[0]?.message?.content || "";
  },
  // What the assistant's data sources may read (voice-assistant/sources/*.js): the voice owner's own items only.
  deps: {
    owner: () => voiceOwner(),
    profile: () => (voiceOwner() ? profileService.getPublic(voiceOwner()) : null),
    todosView: (profile) => todosView(profile),
    // Wrapped: these services are created further down this file.
    reminders: { list: (profileId) => reminders.list(profileId) },
    store,
    projects,
    sessionVisible: (profileId, id) => sessionVisible(profileId, id),
    projectVisible: (profileId, id) => projectVisible(profileId, id),
    plugins,
    automations: () => automations,
    playbooks: () => playbooks,
    profileService,
    // Declared further down this file: read when a request comes in.
    computer: { status: () => { const { available, message, masterEnabled } = screenControl.availability(); return { available, message, enabled: masterEnabled }; } },
  },
});
const voiceService = new VoiceService({
  keepAudience: () => voiceHolder.keepAudience(),
  logUtterances: true,
  assistant: voiceAssistant,
  onStopped: (state) => broadcastVoice({ type: "state", state }),
  root,
  dataDir,
  profileId: voiceOwner,
  defaultProfileId: () => primaryProfileId,
  listAgents: async () => {
    // Only live sessions can receive voice commands.
    const live = await tmux.list().catch(() => []);
    return live
      .filter((session) => session.managed && session.name && voiceOwner() && sessionVisible(voiceOwner(), session.id))
      .map((session) => ({ id: session.id, name: session.name }));
  },
  listProjects: () => Object.entries(projects.all()).filter(([id]) => voiceOwner() && projectVisible(voiceOwner(), id)).map(([id, project]) => ({ id, name: project.name })),
  // Open tasks of the person holding the voice: "mark the task X done" finds its task among them.
  listTodos: async () => {
    const profile = voiceOwner() ? profileService.getPublic(voiceOwner()) : null;
    if (!profile) return [];
    return (await todosView(profile)).todos.filter((todo) => todo.status !== "done" && !todo.completed).map((todo) => ({ id: todo.id, name: todo.text, projectId: todo.projectId || null }));
  },
  // Plugin pages are targets of "go to the Social plugin".
  listPages: () => {
    const owner = voiceOwner();
    if (!owner) return [];
    const { plugins: list } = plugins.contributions({ admin: profileService.isAdmin(owner) });
    return list.filter((plugin) => plugin.kind !== "bundled").flatMap((plugin) => (plugin.views || []).filter((view) => view.kind !== "builtin").map((view) => ({ id: `plugin:${plugin.id}/${view.id}`, name: view.title, aliases: [plugin.name] })));
  },
  // Dictation fills the open terminal without submitting so the user can review it first.
  onDictation: async (dictated) => {
    broadcastVoice({ type: "action", action: dictated });
  },
  // Show the live transcript so users can see an action before it is sent.
  onPartial: (partial) => {
    broadcastVoice({ type: "partial", partial });
  },
  onAction: async (action) => {
    broadcastVoice({ type: "action", action });
    // Read access can open the agent; actions require write access.
    if (["send-agent", "optimize", "restart", "interrupt"].includes(action.action) && action.id && !voiceAllowed(action.id)) {
      await voiceService.say(`Je ne peux pas agir sur ${action.name}.`);
      return;
    }
    if (action.action === "open-agent") await voiceService.say(`J'ouvre ${action.name}.`);
    else if (action.action === "open-project") await voiceService.say(`J'ouvre le projet ${action.name}.`);
    else if (action.action === "unknown" && !action.isAside) await voiceService.say("Je n'ai pas compris.");
    // Dispatch to the target agent without requiring the user to open its view.
    else if (action.action === "send-agent") {
      try {
        await tmux.submit(action.id, action.text, { force: true, byPerson: true, durable: true });
        promptTriage.trackComposerPrompt(action.id, store.get(action.id)?.profileId || null, action.text);
        await voiceService.say(`C'est passé à ${action.name}.`);
      } catch {
        await voiceService.say(`Je n'ai pas pu écrire à ${action.name}.`);
      }
    } else if (action.action === "optimize") {
      try {
        const command = optimizeCommand(store.get(action.id)?.assistant, action.mode);
        await tmux.submit(action.id, command, { force: true, byPerson: true });
        recordContextMarker(action.id, command);
        await voiceService.say(action.mode === "clear" ? `${action.name} repart propre.` : `Je compacte ${action.name}.`);
      } catch {
        await voiceService.say(`Je n'ai pas pu alléger ${action.name}.`);
      }
    } else if (action.action === "restart") {
      const current = store.get(action.id);
      if (current && await relaunchAgent(action.id).then(() => true, () => false)) await voiceService.say(`Je relance ${action.name}.`);
      else await voiceService.say(`Je n'ai pas pu relancer ${action.name}.`);
    } else if (action.action === "interrupt" && action.id) {
      try {
        const { stopped } = await agentStop.stop(action.id, { byPerson: true });
        await voiceService.say(stopped ? `J'ai arrêté ${action.name}.` : `${action.name} travaille encore, je n'ai pas pu l'arrêter.`);
      } catch {
        await voiceService.say(`Je n'ai pas pu arrêter ${action.name}.`);
      }
    }
  },
});
const claudeRootForAccount = (id) => path.join(claudeAccounts.configFor(id), "projects");
const acpStateRoot = path.join(dataDir, "acp");
const memberRoot = createMemberRoot({ applies: (profileId) => Boolean(tmux.sandbox?.applies(profileId)), homeFor: (profileId) => sandboxHome(profileId), accountsFor: (profileId) => sandboxAccounts(profileId) });
const usage = new UsageService({ providerState, claudeRootForAccount, acpRoot: acpStateRoot, memberRoot });
const projectLogos = new ProjectLogoService();
const projectImages = new ProjectImages({ projects, store, profileService, projectLogos, dataDir, workspaceRoot, appRoot: root });
const migrations = new Map();
function watchingSession(profileId, sessionId) { return presence.watching(profileId, sessionId); }
function activeDevice(profileId) { return presence.active(profileId); }
const moduleService = new ModuleService({
  workspaceRoot,
  store: moduleStore,
  resolveProject: (projectId) => {
    const project = projects.get(projectId);
    return project ? { root: projectRootOf(project), trusted: profileService.isAdmin(project.profileId || primaryProfileId) } : null;
  },
  folderTrusted: (dir) => {
    let owner = null, depth = -1;
    for (const project of Object.values(projects.all())) {
      const base = projectRootOf(project);
      if (base && realInside(dir, base) && base.length > depth) { owner = project.profileId || primaryProfileId; depth = base.length; }
    }
    return owner === null || profileService.isAdmin(owner);
  },
  listProjectAgents: async (projectId) => {
    const sessions = (await tmux.list()).filter((session) => session.projectId === projectId);
    return Promise.all(sessions.map(async (session) => {
      const metadata = store.get(session.id) || {};
      const pane = await tmux.capture(session.id);
      const status = agentStatus(session, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane);
      return {
        id: session.id,
        name: session.name || session.id,
        state: status?.state || "unknown",
      };
    }));
  },
  submitAgent: async (sessionId, message) => {
    await tmux.submit(sessionId, message, { durable: true });
  },
  onActionComplete: async ({ module, action, result }) => {
    const profileId = projects.get(module.projectId)?.profileId || primaryProfileId;
    const ok = result.state === "success";
    await inboxNotify(profileId, {
      kind: "module", level: ok ? "info" : "alert",
      title: `${module.name} · ${ok ? "Done" : "Error"}`,
      body: ok ? `${action.label} done.` : `${action.label}: ${result.output || "failed"}`,
      group: `module-${module.id}-${action.id}`,
      url: `/?view=projects&profile=${encodeURIComponent(profileId)}`,
    });
  },
  onBuildComplete: async ({ module, run }) => {
    const profileId = projects.get(module.projectId)?.profileId || primaryProfileId;
    const platformLabel = run.platform === "android" ? "APK" : "IPA";
    let title = `${module.name} · Build ${platformLabel}`;
    let body = "";
    if (run.state === "installed") {
      title = `${module.name} · Installed on device`;
      body = run.output || `Build installed on ${run.device?.serial || "the device"}.`;
    } else if (run.state === "download-ready") {
      title = `${module.name} · APK ready`;
      body = run.output || "APK ready to download.";
    } else if (run.state === "installation-requested") {
      title = `${module.name} · IPA ready`;
      body = run.output || "IPA ready. Request sent to the agent.";
    } else if (run.state === "error") {
      title = `${module.name} · ${platformLabel} build failed`;
      body = run.output || "The build failed.";
    } else {
      body = run.output || "Build finished.";
    }
    // A ready APK waits for the founder to install it; a failure is an alert; the rest is a result shown in-app.
    await inboxNotify(profileId, {
      kind: "module", level: run.state === "error" ? "alert" : run.state === "download-ready" ? "action" : "info",
      title,
      body,
      group: `module-${module.id}-build`,
      url: `/?view=projects&profile=${encodeURIComponent(profileId)}`,
    });
  },
});
const knowledgeService = new KnowledgeService({ configStore: knowledgeConfigStore });
const codexBinary = process.env.CODEX_BIN || (await newestBinary("codex"));
const claudeBinary = process.env.CLAUDE_BIN || (await newestBinary("claude"));
claudeAccounts.binary = claudeBinary;
const antigravityBinary = process.env.ANTIGRAVITY_BIN || (await firstCommandPath(["antigravity", "agy"]));
const handover = new HandoverService({ claudeRootForAccount, memberRoot });
// Summarize oversized shared memory via llm-proxy and preserve the original in history.
async function compactMemoryText(notes, { target }) {
  const prompt = [
    `Here are the durable notes of an AI agent (Noyau shared memory). Rewrite them in at most ${target} characters.`,
    "Keep: decisions, constraints, founder preferences, current state, next steps, paths, commands and useful identifiers.",
    "Merge duplicates. Notes further down are the most recent: on a contradiction, keep the most recent. For a version history, keep only the essentials and the latest state.",
    "Remove what is obsolete or finished without consequence. Invent nothing. No secrets.",
    "Format: short bullets grouped by topic, in the language of the notes. Reply only with the rewritten notes, without an introduction.",
    "",
    "<notes>",
    notes,
    "</notes>",
  ].join("\n");
  const response = await fetch(LLM_PROXY_URL, { method: "POST", headers: { "content-type": "application/json", "x-llm-client": "noyau/memory" }, body: JSON.stringify({ model: "auto", messages: [{ role: "user", content: prompt }] }), signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
  return String((await response.json())?.choices?.[0]?.message?.content || "").replace(/^\s*<notes>\s*|\s*<\/notes>\s*$/g, "");
}
// Google connectors: each member's own account, through the instance's OAuth client (Administration > Google).
const googleConnect = await new GoogleConnect({ dir: path.join(dataDir, "google") }).load();
// reminders is created further down, called at run time.
const googleTools = new GoogleTools({ connect: googleConnect, isUnattended: (agentId) => screenControl.modeOf(agentId) === UNATTENDED, onApproval: (approval, profileId) => {
  const url = approval.agent?.id ? `/?session=${encodeURIComponent(approval.agent.id)}` : "/?view=settings";
  void reminders.notify(profileId, { kind: "info", title: "Google action to approve", body: `${approval.agent?.name || "An agent"} asks to run ${approval.tool.replace("_", " ")}. Approve or deny it in Noyau.`, tag: `google-approval-${approval.id}`, url }).catch(() => {});
} });
// Off by default, turned on per agent or per project by the computer owner, and void if the agent ever belongs to someone else.
// launching: the details of an agent being created, whose record is saved only once it runs.
// Browser sessions Noyau itself opens for a few seconds after a person's click (an account check): id -> { profileId, projectId }.
const noyauBrowserSessions = new Map();
// Who outside the owner can write into an agent: "All my agents" leaves those out. Set once its sources exist, below.
let screenReach = (_sessionId, _entry) => null;
const isAllAgents = () => featureStore.get("computerControl")?.allAgents === true;
const permissionOfEntry = (sessionId, entry) => screenPermission(entry, projects.get(entry?.projectId), primaryProfileId, { allAgents: isAllAgents(), isOutside: () => Boolean(screenReach(sessionId, entry)) });
const screenPermissionOf = (sessionId, launching = null) => permissionOfEntry(sessionId, store.get(sessionId) || noyauBrowserSessions.get(sessionId) || launching);
const screenControlEnabled = (sessionId, launching = null) => Boolean(screenPermissionOf(sessionId, launching));
// Created before the agents are restored: their launch and their instructions ask it. What it calls is defined further down.
const setScreenControl = (sessionId, isEnabled) => store.set(sessionId, { ...store.get(sessionId), screenControl: isEnabled, screenControlRun: undefined });
// The helper application of a Mac. Its service details serve to repair a service made before it.
const screenProjectOf = (sessionId) => store.get(sessionId)?.projectId || noyauBrowserSessions.get(sessionId)?.projectId || null;
// -> the project whose own browser this page of the agent goes to, "" for the person's.
const browserOfPage = async (sessionId, url) => {
  const projectId = screenProjectOf(sessionId);
  return projectBrowsers.has(projectId) && (isSocialSite(url) || noyauBrowserSessions.has(sessionId) || accountLeases.forSession(sessionId)
    || isAnswerWork(sessionId, url) || (await projectBrowsers.record(projectId)).allPages) ? projectId : "";
};
const macScreenHelper = screenHelperApp({ service: { dataDir, port: serverConfig.port, host: serverConfig.host, version: appVersion } });
const SERVICE_UPGRADE_DELAY_MS = 60_000;
const isNoyauAddress = ownAddress({
  ports: [port, httpsPort].filter(Boolean),
  names: () => [...extraHosts, ...easyAddress.names(), noyauHome.publicHost()].filter((name) => name && !name.startsWith("*.")),
  isOwnName: (host) => hostAllowed(host),
});
const screenControl = new ScreenControl({
  setupNeed: macScreenHelper && (() => macScreenHelper.need({ isFresh: true })),
  dataDir, isEnabled: screenControlEnabled, isMasterOn: () => featureStore.get("computerControl")?.enabled === true,
  canRequest: (sessionId) => store.get(sessionId)?.screenControl !== false && store.get(sessionId)?.assistant !== "shell",
  onActionStopped: (sessionId) => stopAnswer(sessionId),
  markWindows: (windows) => projectBrowsers.mark(windows),
  browserOfPage,
  postOf,
  refuseWindow: async (sessionId, targets, action) => projectBrowsers.isUsed ? refusedInBrowser({
    browsers: projectBrowsers, projectId: screenProjectOf(sessionId), targets: await projectBrowsers.mark(targets, { isFresh: true }), action,
    isCommentWork: Boolean(accountLeases.forSession(sessionId)), hasOpened: (window) => screenControl.hasOpened(sessionId, window),
  }) : "",
  onReleased: async (sessionId) => { const projectId = screenProjectOf(sessionId); if (projectBrowsers.has(projectId)) await projectBrowsers.close(projectId); },
  isOpenedAddress,
  // The text of the claimed answer and nothing else: the only writing a project's page can be closed after.
  cardOfWrite: (sessionId, action) => { const lease = claimPress.claimOf(sessionId); return lease && action?.type === "type" && action.text === claimPress.answerOf(lease) ? lease.cardId : null; },
  pauses: storePauses(store),
  grants: storeGrants(store),
  // A session Noyau opened for a few seconds has no record to pause: its permission goes with it.
  onStopped: (sessionId) => { stopAnswer(sessionId); noyauBrowserSessions.delete(sessionId); },
  // Nothing to supervise: fixed steps the person just asked for, that type nothing.
  // Under any id this agent has had: a stricter mode of its own must hold after it changes engine.
  getMode: (sessionId) => (noyauBrowserSessions.has(sessionId) ? "autonomous" : agentNames(sessionId).map((id) => featureStore.get("computerControlModes")?.[id]).find(Boolean)),
  getDefaultMode: () => featureStore.get("computerControl")?.defaultMode,
  getDefaultGrant: () => featureStore.get("computerControl")?.defaultUnattended,
  setDefaultGrant: (defaultUnattended) => featureStore.set("computerControl", { ...featureStore.get("computerControl"), defaultUnattended: defaultUnattended || undefined }),
  // The owner's own agents that nobody outside can write to, even one allowed by its own setting or its project's.
  isCovered: (sessionId) => { const entry = store.get(sessionId); return Boolean(entry) && !entry.archived && !screenReach(sessionId, entry); },
  forgetModes: (sessionIds) => { const gone = new Set(sessionIds.flatMap(agentNames)); return featureStore.set("computerControlModes", Object.fromEntries(Object.entries(featureStore.get("computerControlModes") || {}).filter(([id]) => !gone.has(id)))); },
  saveMode: (sessionId, mode) => featureStore.set("computerControlModes", { ...(featureStore.get("computerControlModes") || {}), [sessionId]: mode }),
  chromeHolder: () => chromeLock.status(null).holder,
  isAgentGone: (sessionId) => { const entry = store.get(sessionId); return !entry || Boolean(entry.archived || entry.hibernatedAt) || agentStop.isHeld(sessionId); },
  isAgentWorking: async (sessionId) => { const entry = store.get(sessionId); return Boolean(entry) && !entry.hibernatedAt && await agentBusyNow(sessionId, entry); },
  nameOf: (sessionId) => store.get(sessionId)?.name,
  openPage: async (sessionId, address, browser = null, { isNewWindow = false } = {}) => {
    if (isNoyauAddress(address)) throw Object.assign(new Error(NOYAU_ADDRESS), { statusCode: 403 });
    const url = missionBrowserUrl(address);
    if (!url) throw Object.assign(new Error("Only http(s) addresses are allowed."), { statusCode: 400 });
    // A project with a browser of its own: its comments, account checks and social sites go there (everything, if set so),
    // whatever browser is named.
    const projectId = await browserOfPage(sessionId, url.toString());
    if (projectId) {
      await projectBrowsers.open(projectId, url.toString(), { isNewWindow });
      return url.origin;
    }
    // Our own answers use the Chrome profile whose site accounts were checked, whatever Claude account their agent runs on.
    const accountId = isAnswerWork(sessionId, url.toString()) ? null : store.get(sessionId)?.claudeAccountId;
    // The browser the person uses, whichever it is; on macOS they may name another.
    const openChromeProfile = async (target) => chromeProfiles.openPage(await claudeAccountEmail(accountId && accountId !== "primary" ? claudeAccounts.configFor(accountId) : null), target, { isNewWindow });
    const opened = browser && platform.name === "darwin" ? openApp(browser, url.toString()).then(() => true, () => false) : openInDefaultBrowser(url.toString(), { platformName: platform.name, openChromeProfile, isNewWindow });
    if (!await opened) throw Object.assign(new Error(isNewWindow ? "Noyau could not open a window of its own to read the account. On this computer it can only when Google Chrome is the default browser: nothing is sent." : "The page could not be opened on this computer."), { statusCode: 503 });
    return url.origin;
  },
});
const projectFacts = new ProjectFacts({ root: path.join(dataDir, "project-memory"), redact: redactMemory, checkEvidence: createEvidenceCheck({ folderOf: (projectId) => projects.get(projectId)?.rootPath || null }) });
const agentMemory = new AgentMemoryService({ root: path.join(dataDir, "agent-memory"), store, handover, facts: projectFacts, budgets: () => memoryBudgets(featureStore.get("memoryLevel")?.level), readConversation: async (metadata) => (await readAgentConversation(metadata, { handover, agentMap })).messages, script: path.join(root, "scripts/noyau-agent.mjs"), compactor: compactMemoryText, terse: () => featureStore.get("terseReplies")?.enabled === true, googleTools: (metadata) => Boolean(metadata?.profileId && googleConnect.status(metadata.profileId).account), screenControl: screenControlEnabled, replacesChrome: (sessionId, launching) => screenControl.replacesChrome(sessionId, launching), lacksChrome: (metadata) => lacksChrome(metadata?.claudeAccountId), screenRequestable: (sessionId, launching) => { const entry = store.get(sessionId) || launching; return Boolean(entry) && (entry.profileId || primaryProfileId) === primaryProfileId && entry.assistant !== "shell" && entry.screenControl !== false && screenControl.availability().available; }, missionProgress: async (projectId, agentIds) => renderProgress(await trackingService.progressOf(projectId, agentIds)) });
setInterval(() => { if (!outgoing.held()) void agentMemory.archiveOutdatedAll().then(() => agentMemory.autoCompact()).catch(swallow("agent-memory.auto-compact", { repeatMs: HOURLY })); }, 30 * 60_000).unref();
// Daily snapshots cover persisted agent memories, including agents currently stopped.
const backupMemories = () => backgroundTasks.run("memory-backup", () => agentMemory.backupDailyAll(), { label: "Memory backup" });
void backupMemories();
const memoryBackupTimer = setInterval(backupMemories, 60 * 60 * 1000);
memoryBackupTimer.unref();
// Isolated agent user (opt-in, scripts/enable-agent-user.sh). A configuration that exists but cannot be used blocks agents
// and project commands (unreachable sockets) rather than silently running them as Noyau again.
const agentUser = await resolveAgentUser();
const BLOCKED_SOCKET = "/nonexistent/noyau-agent-user-unusable";
const agentIsolation = agentUser.mode === "isolated"
  ? { tmuxSocket: agentUser.config.tmuxSocket, runnerSocket: agentUser.config.runnerSocket, prepare: () => shareOwnFiles(sharedAccountRoots()) }
  : agentUser.mode === "error" ? { tmuxSocket: BLOCKED_SOCKET, runnerSocket: BLOCKED_SOCKET, blocked: true } : null;
// Without the agent user, commands of untrusted projects run under bubblewrap; missing bwrap keeps today's behaviour.
const commandSandbox = agentIsolation ? { available: false, reason: "agent-user" }
  : process.env.NOYAU_COMMAND_SANDBOX === "0" ? { available: false, reason: "forced-off" } : await probeBwrap();
configureProjectExec({ socket: agentIsolation?.runnerSocket || null, sandbox: commandSandbox.available ? { bwrap: commandSandbox, policyFor: (dir) => workspacePolicy.commandPolicy(dir), dataDir, home: os.homedir() } : null });
if (!agentIsolation && !commandSandbox.available && commandSandbox.reason !== "forced-off") logEvent("warn", "project_sandbox_unavailable", { reason: commandSandbox.reason, message: "Project commands run without isolation" });
if (agentUser.mode === "isolated") logEvent("info", "agent_user_isolated", { user: agentUser.config.user });
if (agentUser.mode === "error") logEvent("warn", "agent_user_unavailable", { reason: agentUser.reason, message: "Agent startup blocked" });
const sharedAccountRoots = () => [claudeAccounts.root, codexAccounts.root, engineAccounts.root].filter(Boolean);
if (agentUser.mode === "isolated") setInterval(() => { try { shareOwnFiles(sharedAccountRoots()); } catch { /* next round */ } }, 15_000).unref();
const privateDirMode = agentIsolation ? 0o770 : 0o700;
const pendingCredentialAlerts = [];
let credentialNotify = (entry) => new Promise((resolve, reject) => pendingCredentialAlerts.push({ entry, resolve, reject }));

// The administrators' own agents in the members' sandbox (opt-in, own-agent-isolation.js).
const ownIsolation = new OwnAgentIsolation({
  featureStore, projects, isAdmin: (id) => profileService.isAdmin(id),
  unavailable: () => (process.platform !== "linux" || platform.name !== "linux" ? "platform" : agentIsolation ? "agent-user" : tmux.sandbox ? null : process.env.NOYAU_SANDBOX === "0" ? "forced-off" : "missing"),
});
ownIsolation.onReleased = (id, entry) => {
  if (entry.assistant === "codex") releaseCodexThread({ configDir: entry.codexAccountId ? codexAccounts.homeFor(entry.codexAccountId) : path.join(os.homedir(), ".codex"), agentKey: entry.agentId || id, threadId: entry.threadId });
};
const sshRelay = new SshAgentRelay({ dir: path.join(dataDir, "ssh-relay"), privateDir: path.join(dataDir, "ssh-agent"), gitHosts: () => gitAccounts.hosts() });
const networkGate = new NetworkGate({ dir: path.join(dataDir, "net-gate"), api: { host: localApiHost, port }, hostsFor: (projectId) => strictSandboxOf(projects.get(projectId)).hosts, log: (message) => logEvent("info", "strict_sandbox_refused", { message }) });
const usesAgentScopes = process.platform === "linux" && process.env.NOYAU_AGENTS_SCOPE !== "0" && !testInstance;
const agentSlice = usesAgentScopes && !agentIsolation ? new AgentSlice({ limit: serverConfig.agentMemoryLimit }) : null;
agentSlice?.liftWhenUnset().then((lifted) => { if (lifted) logEvent("info", "agent_memory_limit_lifted"); }, swallow("agents.memory-limit"));
const tmux = new TmuxController({
  isolation: agentIsolation,
  ownIsolation,
  store,
  workspaceRoot,
  codexBinary,
  claudeBinary,
  claudeConfigForAccount: (id) => claudeAccounts.configFor(id),
  antigravityBinary,
  antigravityArgs: (process.env.NOYAU_ANTIGRAVITY_ARGS || "").split(" ").filter(Boolean),
  agentSettingsRoot,
  launchRoot: dataDir,
  acpStateRoot,
  memory: agentMemory,
  // Issue a profile-bound token for each agent and read the full-access permission anew at launch.
  agentToken: (id) => agentToken(signingSecret, id),
  // Zero telemetry: the documented opt-outs of each engine CLI (Claude Code usage and error reports, Gemini CLI OpenTelemetry and usage statistics, generic DO_NOT_TRACK).
  agentEnv: { NOYAU_API_URL: localApiUrl, NOYAU_DATA_DIR: dataDir, DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_BUG_COMMAND: "1", GEMINI_TELEMETRY_ENABLED: "false", GEMINI_CLI_SYSTEM_SETTINGS_PATH: geminiPrivacySettings(dataDir), DO_NOT_TRACK: "1", ...(agentIsolation ? { NOYAU_AGENT_ISOLATED: "1" } : {}) },
  fullAccessAllowed: (profileId) => profileService.can(profileId, "fullAccess"),
  agentsAllowed: (profileId) => profileService.can(profileId, "agents"),
  terminalAllowed: (profileId) => profileService.can(profileId, "terminal"),
  launchAllowed: (profileId, target) => launchAllowed(profileId, target),
  // Keep the tmux server outside noyau.service so a crash or OOM kill does not terminate the agents.
  serverScope: usesAgentScopes ? { unit: "noyau-agents" } : null,
  agentSlice,
  sandbox: agentSandbox(),
  guardrailsFor: guardrailsOf,
});
const sandboxHome = (profileId) => path.join(dataDir, "sandbox-homes", String(profileId).replace(/[^\w-]/g, "_"));
// A member's private copies of the owner's Claude/Codex accounts: outside its HOME so it cannot redirect where they are created.
const sandboxAccounts = (profileId) => path.join(dataDir, "sandbox-accounts", String(profileId).replace(/[^\w-]/g, "_"));
// A member without an instance Claude account uses their own account in their isolated home.
const personalClaude = (profileId, metadata) => Boolean(tmux.sandbox?.applies(profileId)) && !metadata?.claudeAccountId;
const personalClaudeConnected = (profileId) => fs.access(path.join(sandboxHome(profileId), ".claude", ".credentials.json")).then(() => true, () => false);
// Sandbox member agents and terminals with bwrap; NOYAU_SANDBOX=0 disables it and 1 requires it.
function agentSandbox() {
  const mode = process.env.NOYAU_SANDBOX ?? "auto";
  if (mode === "0" || process.platform !== "linux") return null;
  if (!bwrapAvailable()) {
    if (mode === "1") throw new Error("NOYAU_SANDBOX=1 but bwrap is missing or denied (user namespaces).");
    logEvent("warn", "member_sandbox_unavailable", { message: "Member agents are not isolated" });
    return null;
  }
  const credentialMirror = new CredentialMirror(path.join(dataDir, "credential-mirrors"), { enabled: () => subscriptionShared(authSettingsStore) || ownIsolation.inUse(), onExpiring: async (engine, expiry, source) => {
    // Defer past synchronous loadIndex() during TmuxManager/CredentialMirror construction.
    await Promise.resolve();
    const resolvedSource = path.resolve(source);
    const claudeAccount = engine === "claude"
      ? claudeAccounts.list().find((account) => path.resolve(claudeAccounts.configFor(account.id), ".credentials.json") === resolvedSource) || null
      : null;
    // Its agents run on a long-lived token: the ordinary sign-in is left to lapse.
    if (claudeAccount && await longLivedSignIn(claudeAccounts.configFor(claudeAccount.id))) return;
    // The machine's own Claude sign-in: no agent outside the sandbox may be left to renew it.
    if (engine === "claude" && !claudeAccount && ownIsolation.inUse() && resolvedSource === path.join(os.homedir(), ".claude", ".credentials.json")) {
      if (expiry > Date.now()) throw new Error("renewal waits for the token to lapse");
      await claudeAccounts.renewDefaultToken().catch((error) => logEvent("warn", "shared_credential_renew_failed", { engine, message: String(error?.message || error).split("\n")[0].slice(0, 200) }));
      credentialMirror.refresh(resolvedSource);
      if ((credentialMirror.expiryFor(resolvedSource) ?? 0) > Date.now() + 10 * 60_000) return;
    }
    const inUse = claudeAccount ? await claudeAccountInUse(claudeAccount.id) : false;
    // A live agent on this account renews the token itself on its next request: the mirror retries each minute and
    // only alerts once the token has really lapsed (a rejected promise lets it try again).
    if (inUse && expiry > Date.now()) throw new Error("renewal pending on a live agent");
    // Once the token has lapsed, renew it even while agents use the account: idle agents would otherwise leave it expired.
    if (claudeAccount && (!inUse || expiry <= Date.now())) {
      try {
        await claudeAccounts.renewToken(claudeAccount.id);
        credentialMirror.refresh(resolvedSource);
        const renewedExpiry = credentialMirror.expiryFor(resolvedSource);
        if (renewedExpiry != null && renewedExpiry > Date.now() + 10 * 60_000) return;
      } catch (error) {
        logEvent("warn", "shared_credential_renew_failed", { engine, accountId: claudeAccount.id, message: String(error?.message || error).split("\n")[0].slice(0, 200) });
      }
    }
    // Only alert the founder when a live sandboxed member agent is actually relying on this shared account.
    const live = new Set((await tmux.list().catch(() => [])).map((session) => session.id));
    const activeMemberOnAccount = Object.entries(store.all()).some(([id, entry]) => {
      if (!live.has(id) || !entry?.profileId) return false;
      if (entry.isolated) return entry.assistant === engine && (!claudeAccount || entry.claudeAccountId === claudeAccount.id);
      if (profileService.isAdmin(entry.profileId)) return false;
      if (memberAccess(authSettingsStore, entry.profileId) !== "subscription") return false;
      if (entry.assistant !== engine) return false;
      return !claudeAccount || entry.claudeAccountId === claudeAccount.id;
    });
    if (!activeMemberOnAccount) return;
    const name = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" }[engine] || engine;
    const state = expiry <= Date.now() ? "has expired" : "is expiring";
    return credentialNotify({ kind: "info", title: "Shared account to renew", body: `The shared account ${name} ${state}. Open an agent with this account to renew it.`, tag: `shared-credential-${crypto.createHash("sha256").update(`${source}:${expiry}`).digest("hex").slice(0, 16)}`, url: "/" });
  } });
  for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => credentialMirror.close());
  credentialBroker = new CredentialBroker({ apiKey: (engine) => brokerKeys.get(engine), enabled: (grant) => memberAccess(authSettingsStore, grant.profileId) === "apiKey" && !profileService.get(grant.profileId)?.disabled, stateFile: path.join(dataDir, "credential-broker", "grants.json") });
  const realDir = (binary) => { try { return path.dirname(realpathSync(binary)); } catch { return null; } };
  const prefix = scopePrefix();
  if (!prefix) logEvent("warn", "landlock_unavailable", { message: "Host display remains reachable from the sandbox" });
  const options = (cwd, home, command) => ({
    cwd, home, hostHome: os.homedir(), root, dataDir,
    masked: agentUser.mode === "isolated" ? [agentUser.config.home, agentUser.config.runDir] : [],
    accountRoots: [claudeAccounts.root, codexAccounts.root, engineAccounts.root],
    tools: [...[claudeBinary, codexBinary, antigravityBinary].filter((binary) => binary && path.isAbsolute(binary)).map(realDir).filter(Boolean), ...(prefix ? [path.dirname(SCOPE_SCRIPT)] : [])],
    prefix: prefix || [],
    readable: [...referencedFiles(command, [agentSettingsRoot]), opencodeOllamaConfig],
    launchers: [claudeBinary, codexBinary, antigravityBinary].filter((binary) => binary && path.isAbsolute(binary)),
  });
  return {
    applies: (profileId) => Boolean(profileId) && !profileService.isAdmin(profileId),
    async wrap(command, { cwd, profileId, id, env = {} }) {
      const home = sandboxHome(profileId);
      const uploadDir = profileUploadDir(profileId);
      const agentKey = (id && store.get(id)?.agentId) || id;
      const skillsDir = agentKey ? agentSkillsDirFor(agentKey) : null;
      await Promise.all([
        fs.mkdir(home, { recursive: true, mode: privateDirMode }),
        fs.mkdir(uploadDir, { recursive: true, mode: privateDirMode }),
        ...(skillsDir ? [fs.mkdir(skillsDir, { recursive: true, mode: privateDirMode })] : []),
      ]);
      const access = memberAccess(authSettingsStore, profileId);
      await fs.mkdir(sandboxAccounts(profileId), { recursive: true, mode: privateDirMode });
      const engine = sharedCredentialEngine(command, { claude: claudeBinary, codex: codexBinary, antigravity: antigravityBinary });
      const accountDir = sharedCredentialConfigDirectory(command, engine);
      // A settings account's credentials go in only when it is the member's or shared with them; a machine sign-in only when that one is shared.
      const accountKey = settingsAccountKey(accountDir);
      if (settingsAccountKeys(command).some((key) => !canUseSubscription(profileId, key))) throw new Error("This subscription is not shared with you.");
      const genericEngine = engine ? null : genericEngineOf(command);
      const hostKey = engine || genericEngine ? subscriptionKey(engine || genericEngine) : null;
      const share = accountKey ? true : Boolean(hostKey && canUseSubscription(profileId, hostKey));
      const credentials = memberCredentials({ hostHome: os.homedir(), share: share && !(await longLivedSignIn(accountDir)), engine, accountDir, overlayRoot: sandboxAccounts(profileId), accountRoots: [claudeAccounts.root, codexAccounts.root] });
      // Other engines signed in on the machine: their own sign-in files, read-only.
      if (share && genericEngine && !accountKey) credentials.credentialFiles.push(...(engineEntry(genericEngine)?.login?.files || []).map((file) => path.join(os.homedir(), file)));
      const base = { ...options(cwd, home, command), credentialMirror, credentialEngine: engine, mountCredentialMirror: !agentIsolation, ...credentials };
      // Instance API key: a revocable capability for this agent; the key itself stays in the broker.
      const brokered = access === "apiKey" && engine === "claude" && id ? (await credentialBroker.issue({ engine, profileId, key: id })).env : {};
      const seed = seedCommand(command, base, brokered.ANTHROPIC_AUTH_TOKEN ? { share: true, omit: ["oauthAccount"] } : { share });
      if (seed) await execFileAsync(seed[0], seed.slice(1), { timeout: 10_000 }).catch(swallow("credentials.seed"));
      return sandboxCommand(command, { ...base, readable: [...base.readable, uploadDir, ...(skillsDir ? [skillsDir] : [])], env: { ...env, ...brokered } });
    },
    // An administrator's own agent: same walls, plus its whole project, its conversations and a Git-only use of the SSH keys.
    async wrapOwn(command, { cwd, profileId: owner, id, env = {}, projectId = null, stored = null }) {
      const profileId = owner || primaryProfileId;
      const home = sandboxHome(profileId);
      const uploadDir = profileUploadDir(profileId);
      const agentKey = stored?.agentId || id;
      const skillsDir = agentSkillsDirFor(agentKey);
      await Promise.all([home, uploadDir, skillsDir, sandboxAccounts(profileId)].map((dir) => fs.mkdir(dir, { recursive: true, mode: privateDirMode })));
      const project = projectId ? projects.get(projectId) : null;
      const rootPath = project ? projectRootOf(project) : null;
      const real = canonicalPath(cwd);
      const allowed = (dir) => workingDirectoryAllowed(dir, { hostHome: os.homedir(), root, dataDir });
      if (!allowed(real) || (rootPath && !allowed(canonicalPath(rootPath)))) {
        throw publicError("isolation-folder", "This folder cannot be isolated: it holds Noyau, its data or your whole home folder. Turn isolation off for this project, or pick another folder.", 409);
      }
      const known = stored?.isolated ? stored.isolatedCwd : null;
      if (known && known.path === cwd && known.real !== real) throw publicError("isolation-folder", "This agent's folder now points somewhere else: it was not restarted.", 409);

      const engine = sharedCredentialEngine(command, { claude: claudeBinary, codex: codexBinary, antigravity: antigravityBinary });
      const accountDir = sharedCredentialConfigDirectory(command, engine);
      if (settingsAccountKeys(command).some((key) => !canUseSubscription(profileId, key))) throw new Error("This subscription is not shared with you.");
      const genericEngine = engine ? null : genericEngineOf(command);
      const hostKey = engine || genericEngine ? subscriptionKey(engine || genericEngine) : null;
      const share = settingsAccountKey(accountDir) ? true : Boolean(hostKey && canUseSubscription(profileId, hostKey));
      const credentials = memberCredentials({ hostHome: os.homedir(), share: share && !(await longLivedSignIn(accountDir)), engine, accountDir, overlayRoot: sandboxAccounts(profileId), accountRoots: [claudeAccounts.root, codexAccounts.root] });
      if (share && genericEngine && !settingsAccountKey(accountDir)) credentials.credentialFiles.push(...(engineEntry(genericEngine)?.login?.files || []).map((file) => path.join(os.homedir(), file)));
      // An expired copy does not stop the owner's own agent: the engine renews it in memory, or asks to sign in.
      const ownMirror = { file: (file) => credentialMirror.file(file), assertFresh: (file, name) => credentialMirror.file(file, name) };
      const base = { ...options(cwd, home, command), credentialMirror: ownMirror, credentialEngine: engine, ...credentials };
      const seed = seedCommand(command, base, { share });
      if (seed) await execFileAsync(seed[0], seed.slice(1), { timeout: 10_000 }).catch(swallow("credentials.seed"));

      const configDir = accountDir || (engine === "claude" ? path.join(os.homedir(), ".claude") : path.join(os.homedir(), ".codex"));
      const ssh = await sshRelay.start();
      const git = gitEnvironment({ identity: await gitIdentity({ home: os.homedir() }), hosts: ssh.hosts, ssh: ssh.available });
      // Strict sandbox, per project: no network but the allowed hosts and the Noyau API, .env hidden, parent folders read-only.
      const strict = project && strictSandboxOf(project).on ? await networkGate.open(projectId) : null;
      const network = strict ? strictNetwork({ apiPort: port, apiProtocol: new URL(localApiUrl).protocol.replace(":", ""), sshCommand: git.GIT_SSH_COMMAND || null }) : null;
      return sandboxCommand(command, {
        ...base,
        ...(strict ? { strict: { netDir: strict.dir }, prefix: [...base.prefix, ...network.prefix] } : {}),
        // Projects kept outside the home folder: only this one shows.
        masked: path.dirname(path.resolve(workspaceRoot)) !== path.resolve(workspaceRoot) && !insidePath(workspaceRoot, os.homedir()) && !insidePath(os.homedir(), workspaceRoot) ? [workspaceRoot] : [],
        writable: ownWritableDirs({ cwd: real, rootPath, extra: projectSetup.externalFolders(projectId) }).filter(allowed),
        binds: [
          ...instructionMounts({ engine, configDir }),
          ...conversationMounts({ engine, configDir, cwd, agentKey, command, transcriptPath: stored?.transcriptPath || null, wasIsolated: stored?.isolated === true }),
          ...(ssh.available ? [sshMount(sshRelay.dir)] : []),
        ],
        readable: [...base.readable, uploadDir, skillsDir],
        env: { ...env, ...git, ...(network?.env || {}) },
      });
    },
    // Run one-off server commands in the member's mounted workspace, starting in the target subfolder.
    wrapSync(command, { cwd, profileId, chdir }) {
      const home = sandboxHome(profileId);
      mkdirSync(home, { recursive: true, mode: privateDirMode });
      return sandboxCommand(command, { ...options(cwd, home, command), ...memberCredentials({ hostHome: os.homedir(), share: false, overlayRoot: sandboxAccounts(profileId), accountRoots: [claudeAccounts.root, codexAccounts.root] }), readable: [], chdir });
    },
  };
}

// Agents started before a restart keep using the relay folder: it listens again as soon as one of them may need it.
if (tmux.sandbox && (ownIsolation.inUse() || Object.values(store.all()).some((entry) => entry?.isolated))) void sshRelay.start();
// Same for the strict sandboxes: their sockets sit at the same path, so running agents get their network back.
for (const projectId of new Set(Object.values(store.all()).filter((entry) => entry?.isolated && entry.projectId && strictSandboxOf(projects.get(entry.projectId)).on).map((entry) => entry.projectId))) void networkGate.open(projectId).catch(swallow("strict-sandbox.reopen"));
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => { sshRelay.close(); networkGate.close(); });
async function ownIsolationStatus({ withSsh = true } = {}) {
  const reason = ownIsolation.unavailable();
  const ssh = reason || !withSsh ? { available: false, reason: null, hosts: [] } : await sshRelay.start();
  const own = Object.entries(projects.all()).filter(([, project]) => ownIsolation.owns(project.profileId));
  return {
    available: !reason, reason, enabled: ownIsolation.enabled(),
    ssh: { available: ssh.available, reason: ssh.reason, hosts: ssh.hosts },
    // Noyau's own code, or a folder holding the whole home: their agents do not start while isolation is on for them.
    blockedProjects: own.filter(([, project]) => { const dir = projectRootOf(project); return dir && !workingDirectoryAllowed(canonicalPath(dir), { hostHome: os.homedir(), root, dataDir }); }).map(([id, project]) => ({ id, name: project.name, isolation: project.agentIsolation || null })),
    projectChoices: ownIsolation.projectChoices(),
    isolatedAgents: Object.values(store.all()).filter((entry) => entry?.isolated && !entry.archived).length,
  };
}
async function setOwnIsolation(enabled) {
  if (enabled) ownIsolation.assertAvailable();
  await ownIsolation.setEnabled(enabled);
}

// Catalog engine (OpenCode, Gemini CLI...) a launch command runs, from its executable's name.
function genericEngineOf(command) {
  const executable = command[commandEnv(command).skip];
  if (typeof executable !== "string") return null;
  const name = path.basename(executable);
  return GENERIC_ENGINES.find((id) => engineEntry(id)?.binaries?.includes(name)) || null;
}
// "claude:<id>" / "codex:<id>" for a folder directly under the settings accounts' roots, else null.
function settingsAccountKey(dir) {
  if (!dir || !path.isAbsolute(dir)) return null;
  for (const [engine, base] of [["claude", claudeAccounts.root], ["codex", codexAccounts.root], [null, engineAccounts.root]]) {
    const relative = path.relative(path.resolve(base), path.resolve(dir));
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) continue;
    const id = relative.split(path.sep)[0];
    const kind = engine || engineAccounts.get(id)?.engine;
    return kind ? `${kind}:${id}` : null;
  }
  return null;
}
// The account runs on its long-lived token, handed over at launch: its ordinary sign-in, probably lapsed, stays out of the sandbox.
async function longLivedSignIn(dir) { return Boolean(dir && await readToken(dir).catch(() => null)); }
// Claude Code refuses Claude in Chrome to such a sign-in.
async function lacksChrome(accountId) { return longLivedSignIn(accountId && accountId !== "primary" ? claudeAccounts.configFor(accountId) : null).catch(() => false); }
// Every settings account a launch command points at (CLAUDE_CONFIG_DIR, CODEX_HOME, an engine account's folders).
const settingsAccountKeys = (command) => [...new Set(commandEnv(command).pairs.map(([, value]) => settingsAccountKey(value)).filter(Boolean))];

// Use the broadest member-controlled workspace containing the directory.
function memberArea(dir) {
  const target = canonicalPath(dir);
  let best = null;
  const consider = (base, profileId) => {
    if (!base) return;
    const zone = canonicalPath(base);
    if (insidePath(target, zone) && (!best || zone.length < best.root.length)) best = { root: zone, profileId };
  };
  const members = profileService.list().filter((profile) => !profileService.isAdmin(profile.id));
  for (const profile of members) {
    consider(path.join(dataDir, "scratch", scratchOwner(profile.id)), profile.id);
    for (const [id, project] of Object.entries(projects.all())) if (projectWritable(profile.id, id)) consider(projectRootOf(project), profile.id);
  }
  for (const session of Object.values(store.all())) {
    if (session.cwd && session.profileId && !profileService.isAdmin(session.profileId)) consider(session.cwd, session.profileId);
  }
  return best;
}

// Reject the command before launch and return the reason.
const refusedCommand = (message) => ({ command: [process.execPath, "-e", `process.stderr.write(${JSON.stringify(message + "\n")}); process.exit(126)`] });

setHostExecPolicy((dir, command) => {
  let area;
  try { area = memberArea(dir); } catch { return null; } // startup: stores not ready yet, no member acts yet
  // Block member agents in the Noyau directory and keep update commands on the host.
  if (!area || insidePath(root, area.root)) return null;
  if (!tmux.sandbox) return null; // without bwrap there is no sandbox (documented limit)
  try {
    return { command: tmux.sandbox.wrapSync(command, { cwd: area.root, profileId: area.profileId, chdir: dir }), env: { EMAIL: `${area.profileId}@noyau.local`, GIT_TERMINAL_PROMPT: "0" } };
  } catch (error) {
    return refusedCommand(`Noyau: command refused in this folder (${error.message}).`);
  }
});
// Prefer a configured account, not the home Claude profile whose identity can change after login.
function bestClaudeAccount({ exclude = null, profileId = primaryProfileId } = {}) {
  const remaining = (quota) => { const values = [quota?.fiveHour?.remainingPercent, quota?.sevenDay?.remainingPercent].filter(Number.isFinite); return values.length ? Math.min(...values) : 50; };
  const candidates = claudeAccountQuotas.snapshot().filter((account) => account.id !== "primary" && !account.router && account.enabled !== false && account.id !== exclude && canUseSubscription(profileId, `claude:${account.id}`) && (account.connected || !claudeAccountQuotas.checkedAt));
  return candidates.sort((a, b) => remaining(b.quota) - remaining(a.quota) || a.id.localeCompare(b.id))[0]?.id || null;
}
// Member agent (sandboxed): inherits the shared Claude account when subscription sharing is enabled (default).
tmux.memberRoot = memberRoot;
tmux.memberAccountDir = (profileId, accountDir) => accountOverlay(sandboxAccounts(profileId), accountDir);
// A member on their own sign-in keeps it; otherwise the best account they own or that is shared with them.
tmux.defaultClaudeAccount = async (entry) => {
  const profileId = entry?.profileId || primaryProfileId;
  if (tmux.sandbox?.applies(profileId) && memberAccess(authSettingsStore, profileId) !== "subscription" && await personalClaudeConnected(profileId)) return null;
  return bestClaudeAccount({ profileId });
};
// A stopped agent's broker capability dies with it.
tmux.onStopped = (id) => credentialBroker?.revoke({ key: id });
// `<cli> --version`, cached: new agents skip an engine whose CLI does not start; failed launches mark it too.
const engineHealth = new EngineHealth({ commands: tmux.commands });
tmux.engineHealth = engineHealth;
// Align native engine compaction with Noyau's global auto-compaction setting.
const nativeCompactTokens = () => { const value = { ...CONTEXT_COMPACT_DEFAULTS, ...(featureStore.get("contextCompact") || {}) }; return value.enabled ? value.thresholdTokens : null; };
tmux.prepareClaudeAccount = (accountId) => claudeAccounts.prepare(accountId, { autoCompactWindow: nativeCompactTokens() });
tmux.autoCompactTokens = nativeCompactTokens;
const codexAccounts = new CodexAccounts({ store: codexAccountsStore, binary: () => (installedAssistants.codex ? codexBinary : null) });
codexAccounts.isEnabled = (id) => subscriptions.enabled("codex", id);
tmux.codexHomeForAccount = (accountId) => codexAccounts.homeFor(accountId);
tmux.prepareCodexAccount = (accountId) => codexAccounts.prepare(accountId);
// Other engines' accounts: each in its own directory, owned by the profile that added it.
const engineAccountsStore = new SessionStore(path.join(dataDir, "engine-accounts.json"));
await engineAccountsStore.load();
// Only the primary profile's accounts share the machine's folders: a member's sign-in runs outside its sandbox,
// where links would reach the host home, so its account directory stays fully private.
const engineAccounts = new EngineAccounts({ store: engineAccountsStore, primaryProfileId, homeOf: (profileId) => (profileId === primaryProfileId ? os.homedir() : null) });
engineAccounts.isEnabled = (engine, id) => subscriptions.enabled(engine, id);
tmux.engineAccountEnvironment = async (accountId, assistant) => {
  const account = engineAccounts.get(accountId);
  if (!account || account.engine !== assistant) return null;
  await engineAccounts.prepare(accountId);
  return engineAccounts.environment(accountId);
};
const chromeProfiles = new ChromeProfiles();
const chromeLock = new ChromeLock({ alive: (id) => Boolean(store.get(id)), isScreenTaken: (id) => Boolean(screenControl.busyWith(id)) });
async function ensureChromeForAccount(accountId, options) {
  const email = await claudeAccountEmail(accountId && accountId !== "primary" ? claudeAccounts.configFor(accountId) : null);
  return chromeProfiles.ensure(email, options);
}
tmux.ensureChromeForAccount = (accountId) => ensureChromeForAccount(accountId);
tmux.screenControlEnabled = screenControlEnabled;
tmux.replacesChrome = (sessionId, launching) => screenControl.replacesChrome(sessionId, launching);
tmux.lacksChrome = lacksChrome;
// Notify connected terminal clients of saved automatic messages for their agent.
const terminalClients = new Map();
const inputGate = new InputGate({
  onChange: (id, pending) => {
    for (const client of terminalClients.get(id) || []) {
      if (client.readyState === client.OPEN) client.send(JSON.stringify({ type: "held", pending }));
    }
  },
});
tmux.inputGate = inputGate;
tmux.refusal = async (by) => (await standbyRefusal(dataDir, by)) || (outgoing.frozen() ? Object.assign(new Error("This computer is stopped: no majority of its group answers."), { statusCode: 409 }) : null);
// which returns an absolute executable path when found; otherwise keep the original name.
const installedAssistants = {
  codex: path.isAbsolute(codexBinary),
  claude: path.isAbsolute(claudeBinary),
  "claude-design": path.isAbsolute(claudeBinary),
  antigravity: path.isAbsolute(antigravityBinary),
  shell: true,
};
const engineBinaries = Object.fromEntries([["claude", claudeBinary], ["codex", codexBinary], ["antigravity", antigravityBinary]].filter(([, binary]) => path.isAbsolute(binary)));
// Claude's vendor script owns ~/.local/bin/claude: it is also what repairs that install.
const vendorInstall = claudeBinary === path.join(os.homedir(), ".local", "bin", "claude") ? { claude: engineInstallCommands().claude } : {};
const engineUpdates = new EngineUpdates({ binaries: engineBinaries, vendorInstall, onInstalled: (engine) => { engineHealth.forget(engine); if (engine === "claude") engineHealth.forget("claude-design"); } });
// Detect configured registry engines before restoring agents that use them.
const engineProviders = new EngineProviders({ manualPlan: (id) => manualPlanBadge(id, subscriptions.manualPlan(subscriptionKey(id))) });
await engineProviders.detectInstalled();
for (const id of GENERIC_ENGINES) Object.defineProperty(installedAssistants, id, { enumerable: true, get: () => engineProviders.installed(id) });
tmux.engineBinary = (id) => engineProviders.binary(id);
// Asked before each launch when the path found at boot is gone: a CLI installed or moved since is used at once.
tmux.findCli = async (assistant) => {
  const name = assistant === "claude-design" ? "claude" : assistant;
  const forced = process.env[`${name.toUpperCase()}_BIN`];
  const found = forced ? (path.isAbsolute(forced) ? await fs.access(forced, fsConstants.X_OK).then(() => forced, () => null) : await newestBinary(forced))
    : name === "antigravity" ? await firstCommandPath(["antigravity", "agy"]) : await newestBinary(name);
  if (!found || !path.isAbsolute(found)) return null;
  installedAssistants[assistant] = true;
  return found;
};
// With no administrator setting, enable engines that are detected or configured.
const ollama = await new OllamaService({ file: path.join(dataDir, "ollama.json") }).load();
let ollamaDetected = false;
const engineEnablement = await new EngineEnablement({
  file: path.join(dataDir, "engine-enablement.json"),
  detected: (id) => (id === "ollama" ? ollamaDetected : id === "claude-design" ? installedAssistants.claude === true : installedAssistants[id] === true),
}).load();
const engineEnabled = (id) => engineEnablement.enabled(id === "claude-design" ? "claude" : id);
// The OpenAI-compatible gateway serves per-user keys and admin-configured providers, including enabled Ollama.
// usagePrices is initialized later and read only when handling requests.
const gateway = await createGateway({ dataDir, profiles: profileService, ollama, engineEnabled, priceOverrides: () => usagePrices.overrides });
// Hide explicitly disabled engines from selectors; undetected engines remain unavailable.
const adminDisabledEngines = () => Object.entries(engineEnablement.choices).filter(([, on]) => on === false).map(([id]) => id);
const opencodeOllamaConfig = path.join(dataDir, "opencode", "ollama.json");
let opencodeOllamaReady = false;
async function refreshOllama() {
  const status = await ollama.status();
  ollamaDetected = status.reachable;
  let ready = false;
  if (status.reachable && engineEnabled("ollama")) {
    try {
      const models = await ollama.listModels();
      await ollama.writeOpencodeConfig(opencodeOllamaConfig, models);
      ready = models.length > 0;
    } catch { ready = false; }
  }
  // Reload the file on the next display because OpenCode's model list depends on it.
  if (ready || ready !== opencodeOllamaReady) engineProviders.modelCache?.delete("opencode");
  opencodeOllamaReady = ready;
}
if (process.env.NODE_ENV !== "test" || process.env.NOYAU_OLLAMA_PROBE === "1") void refreshOllama().catch(() => {});
// OpenCode reads OPENCODE_CONFIG alongside its own configuration; Ollama model names use the ollama/ prefix.
const opencodeEnvironment = () => (opencodeOllamaReady ? { OPENCODE_CONFIG: opencodeOllamaConfig } : {});
const codexThreads = createCodexThreadKeeper({
  store,
  find: async (id) => {
    const session = (await tmux.list()).find((item) => item.id === id);
    return session?.panePid ? usage.ownCodexThread(session.panePid, store.get(id)) : null;
  },
});
const keepCodexThread = (id, delayMs) => void codexThreads.keep(id, delayMs).catch(swallow("codex-thread.keep", { repeatMs: HOURLY }));
tmux.findCodexThread = codexThreads.lookUp;
tmux.onLaunched = (id) => keepCodexThread(id, 30_000);
tmux.engineEnvironment = (id) => (id === "opencode" ? opencodeEnvironment() : {});
engineProviders.extraEnvironment = (id) => (id === "opencode" ? opencodeEnvironment() : {});
const engineCatalog = new EngineCatalog({ antigravityBinary, providers: engineProviders });
if (process.env.NODE_ENV !== "test") { engineUpdates.start(); engineProviders.start(); }
const antigravityQuota = new AntigravityQuotaService({
  store: providerState,
  binary: installedAssistants.antigravity ? antigravityBinary : null,
  cwd: workspaceRoot,
});
const codexQuota = new CodexQuotaService({
  store: providerState,
  binary: installedAssistants.codex ? codexBinary : null,
  fallback: () => usage.latestCodexRateWindows(),
});
const localLlm = new LocalLlm({ dataDir });
void localLlm.reapOrphans().then((count) => { if (count) logEvent("info", "orphan_models_reaped", { count }); });
void reapTmuxClients({ socketArgs: tmux.socketArgs() }).then((count) => { if (count) logEvent("info", "orphan_terminals_reaped", { count }); });
const terminalPtys = new TerminalRegistry();
// KillMode=process keeps the agents' tmux servers alive: our own children (model, attach clients) are stopped here and waited for.
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, async () => {
  try { previews.stopAll(); projectScripts.stopAll(); } catch { /* not created yet */ }
  const [, , flushed] = await Promise.all([localLlm.stopAndWait(4000), terminalPtys.closeAll(2000), flushAllStores(3000)]);
  if (!flushed) logEvent("warn", "shutdown_writes_pending", { timeoutMs: 3000 });
  process.exit(0);
});
const contextAudit = new ContextAudit({ localLlm });
const todoTriage = new TodoTriage({ localLlm });
backgroundTasks.define("todo-triage", { label: "Task sorting", baseMs: 60_000, maxMs: 30 * 60_000 }).define("memory-backup", { label: "Memory backup" });
const textCorrector = new TextCorrector({ localLlm });
const profileRuntimes = new Map();
// Assigned once tmux is ready; until then requests simply skip it.
let ensurePersonalCoreAgent = () => null;

const primaryRuntime = { profileId: primaryProfileId, todoService };
profileRuntimes.set(primaryProfileId, primaryRuntime);

async function ensureProfileRuntime(profileId) {
  const known = profileRuntimes.get(profileId);
  if (known) return known;
  const profile = profileService.get(profileId);
  if (!profile) throw new Error("Profile not found.");
  const profileDir = path.join(dataDir, "profiles", profileId);
  await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
  const runtime = {
    profileId,
    todoService: new TodoService({ file: profile.todoFile, mountUri: profile.todoMountUri }),
  };
  profileRuntimes.set(profileId, runtime);
  return runtime;
}

function resetProfileTodo(profileId) {
  const runtime = profileRuntimes.get(profileId);
  const profile = profileService.get(profileId);
  if (runtime && profile) runtime.todoService = new TodoService({ file: profile.todoFile, mountUri: profile.todoMountUri });
}
// Telegram: one bot per profile; it acts through the loopback API as that profile, never with more rights.
const telegramApiTokens = createTelegramApiTokens();
const TELEGRAM_IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
const TELEGRAM_FILE_LIMIT_BYTES = 50 * 1024 * 1024;
const telegram = await new TelegramService({
  dir: path.join(dataDir, "telegram"),
  noyauFor: (profileId) => telegramNoyauClient({ tokens: telegramApiTokens, profileId, request: (method, apiPath, options) => loopbackCall(method, apiPath, { ...options, timeoutMs: 120_000 }) }),
  transcribe: (buffer, { language } = {}) => voiceService.transcribeClip(buffer, { language }),
  agentFiles: async (sessionId, since) => {
    const deliveries = await readFileDeliveries(dataDir, store.get(sessionId)?.agentId || sessionId, { limit: 10 });
    const files = [];
    for (const entry of deliveries.filter((item) => (Date.parse(item.at) || 0) >= since)) {
      const file = path.join(dataDir, "project-files", path.basename(String(entry.projectId)), path.basename(String(entry.name)));
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile() || stat.size > TELEGRAM_FILE_LIMIT_BYTES) continue;
      files.push({ name: path.basename(String(entry.name)), buffer: await fs.readFile(file), image: TELEGRAM_IMAGE.test(entry.name) });
    }
    return files;
  },
  profileAllowed: (profileId) => Boolean(profileService.get(profileId)) && profileService.can(profileId, "agents"),
  publicUrl: () => serverConfig.publicUrl,
  // A self-hosted Bot API server (telegram-bot-api) instead of api.telegram.org.
  baseUrl: process.env.NOYAU_TELEGRAM_API_URL || undefined,
  held: () => outgoing.held(),
}).load();
outgoing.start("telegram", () => telegram.startAll());
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => { void telegram.stopAll(); });
const notifyChannels = (event) => telegram.notify({ ...event, profileId: event.profileId || primaryProfileId });

const callsOfAgent = (id) => sessionToolCalls(store.get(id), (metadata) => agentTranscriptFile(metadata, handover));
const permissionWaits = new PermissionWaits({ readPane: (id) => tmux.capture(id, 200), readPrompt: parsePanePrompt, readCalls: callsOfAgent });
const promptWatcher = new PromptWatcher({
  onWaiting: (id) => permissionWaits.follow(id),
  notifyChannels,
  shouldNotify: (sessionId, profileId) => !watchingSession(profileId || primaryProfileId, sessionId),
  sessionDevice: (session) => activeDevice(session.profileId || primaryProfileId),
  tmux,
  push,
  recordNotification: (profileId, entry) => reminders.notify(profileId || primaryProfileId, entry, { push: false }),
  sessionLabel: (session) => agentAlertTitle(session.projectId ? projects.get(session.projectId)?.name : null, session.name),
  sessionIcon: (sessionId) => notificationIcon(sessionId),
});
const quotaNotifier = new QuotaNotifier({
  // Quota news is a result, never a reason to ring the phone.
  push: inboxSink({ kind: "quota", level: "info" }),
  providerState,
  profileService,
});
const codexCapacityRetry = new CodexCapacityRetry({ tmux, providerState });
const claudeDesignTool = new ClaudeDesignTool({ claudeBinary, store, projects, workspaceRoot: root });
const projectFilesService = new ProjectFilesService({ dataDir });
const fileAccess = new ProjectFileAccess({ projects, profileService, folderSharing, projectAccessLevel, projectFilesService, primaryProfileId });
const projectMediaFiles = createProjectMediaFiles({ fileAccess, projectFilesService, dataDir });
const fileSortService = new FileSortService({ dataDir });
const sweepSharedFiles = () => fileSortService.purgeAll({ expire: process.env.NOYAU_FILES_AUTO_EXPIRE !== "0" }).catch(swallow("shared-files.sweep", { repeatMs: HOURLY }));
setTimeout(sweepSharedFiles, 5 * 60 * 1000).unref();
setInterval(sweepSharedFiles, 6 * 60 * 60 * 1000).unref();
// Storage retention: hourly delay after start, first automatic pass is a dry run. NOYAU_STORAGE_MAINTENANCE=off for isolated servers.
const storageMaintenance = new StorageMaintenance({
  dataDir,
  claudeRoots: async () => claudeAccounts.list().map((account) => claudeAccounts.directory(account.id)),
  activeEntries: () => store.all(),
  archives: () => agentArchiveService.list(),
  profiles: () => profileService.list().filter((profile) => !profile.disabled),
  primaryProfileId,
  sweepSharedTrash: () => fileSortService.purgeAll({ expire: false }),
  log: (message) => console.log(`[stockage] ${message}`),
});
agentArchiveService.beforeRestore = (entry) => storageMaintenance.inflate(entry);
if (process.env.NOYAU_STORAGE_MAINTENANCE !== "off") storageMaintenance.start();
// Use the same status calculation as the UI so the agent list does not always report availability.
// noyau.json configures separate directories, project scripts, and automatic pulls.
const projectScripts = new ProjectScriptsService(devServerGate);
const projectSetup = new ProjectSetupService({
  projects, featureStore, scripts: projectScripts,
  pathAllowed: (projectId, dir) => { const owner = projects.get(projectId)?.profileId || primaryProfileId; return profileService.isAdmin(owner) || directoryAllowed(owner, dir); },
});
// Known before any scan starts, then followed: the person can answer a macOS window at any time.
await folderAccess.refresh();
setInterval(() => { void folderAccess.refresh(); }, 60_000).unref();
projectSetup.autoPull = new AutoPullService({ projects: () => projectSetup.autoPullTargets(), onPulled: ({ projectId, results }) => console.log(`[pull auto] ${projects.get(projectId)?.name || projectId} : ${results.filter((item) => item.status === "pulled").map((item) => `${path.basename(item.path)} +${item.commits}`).join(", ")}`) });
outgoing.start("auto-pull", () => projectSetup.autoPull.start());
const scheduledWakeups = new ScheduledWakeups();
const idleSleepMs = process.env.NODE_ENV === "test" ? Number(process.env.NOYAU_IDLE_SLEEP_MS) || 0 : 0;
const { memoryGuard, memoryHistory } = startAgentMemoryGuard({
  ...(idleSleepMs ? { idleMs: { ok: idleSleepMs }, sweepMs: 1000 } : {}),
  localLlm, relaunchAgent, store, tmux, held: () => outgoing.held(),
  isInUse: (id) => Boolean(terminalClients.get(id)?.size),
  awakeReason: createAwakeReason({
    tmux,
    statusOf: async (session, entry) => agentStatus(session, entry, promptWatcher.isWaiting(session.id), Date.now(), await tmux.captureVisible(session.id)),
    isOpen: (id) => Boolean(terminalClients.get(id)?.size),
    isMoving: (id) => migrations.has(id),
    hasUnsent: (id) => inputGate.hasDraft(id) || inputGate.pending(id) > 0 || messageOutbox.has(agentNames(id)) || unsentDrafts.has(agentNames(id)),
    isWaitedFor: (id) => Boolean(missionBrowsers.sessions.get(id)?.ask) || Boolean(screenControl.cardsOf(id)) || screenControl.pendingRequests().some((request) => request.sessionId === id),
    hasSubagents: async (entry) => Boolean(entry.transcriptPath) && liveSubagents(await subagentReader.list(entry.transcriptPath), entry).some((item) => item.running),
    hasCommands: async (session) => (await backgroundCommands(session.panePid)).length > 0,
    hasWakeup: async (entry) => entry.assistant === "claude" && Boolean(entry.transcriptPath) && scheduledWakeups.isPending(entry.transcriptPath),
  }),
});

const workClock = new AgentWorkClock({ store });
tmux.onDelivered = (id) => { workClock.worked(id); keepCodexThread(id); };
const agentToolsStatus = { status: (id, pane, session, metadata) => agentStatus(session, metadata, promptWatcher.isWaiting(id), Date.now(), pane) };
const threadPins = await new ThreadPinStore(path.join(dataDir, "thread-pins.json")).load();
const agentCommunication = new AgentCommunicationService({ workClock, modelCatalog: (engine) => engineCatalog.options(engine), engineQuota: { probe: async (engine, context) => { const health = await engineHealth.check(engine); return health.ok ? quotaSwitchService.engineQuota(engine, context) : { exhausted: false, failed: health.error }; }, allowed: (engine) => installedAssistants[engine] !== false && !adminDisabledEngines().includes(engine), priority: (profileId) => quotaSwitchService.creationRows(profileId || primaryProfileId) }, tmux, store, projects, handover, agentStatus: agentToolsStatus, workspaceRoot: root, projectFiles: projectFilesService, memory: agentMemory, projectSetup, access: { pinned: (profileId, id, metadata) => threadPins.view(profileId, id, metadata).favorite, sessionVisible: (...args) => sessionVisible(...args), sessionWritable: (...args) => sessionWritable(...args), projectVisible: (...args) => projectVisible(...args), projectWritable: (...args) => projectWritable(...args), assertLimits: (profileId, assistant) => assertProfileLimits(profileId, assistant), assertDirectory: (profileId, directory) => assertDirectoryAllowed(profileId, directory), defaultDirectory: (profileId, name) => (profileService.isAdmin(profileId) ? null : scratchDirectory(dataDir, name || "agent", undefined, undefined, profileId)) } });
const agentRevival = new AgentRevival({ archives: agentArchiveService, store, tmux, projectName: (id) => projects.get(id)?.name || null, authorize: (profileId, archived) => assertLaunchAllowed(profileId, { cwd: archived.cwd, projectId: archived.projectId }) });
agentCommunication.revival = agentRevival;
tmux.revive = (id) => agentRevival.revive(id);
// For the routes a person writes through: the new id of an agent that is no longer live under this one.
const reviveAgent = async (id, profileId) => (store.get(id) ? null : agentRevival.revive(id, { profileId }));
const unsentDrafts = new UnsentDrafts({ file: path.join(dataDir, "unsent-drafts.json") });
await unsentDrafts.load().catch(swallow("unsent-drafts.load"));
const threadService = new ThreadService({
  agents: agentCommunication, store, tmux, agentStatus: agentToolsStatus,
  resolveProject: (profileId, raw) => agentCommunication.visibleProjectId(raw, profileId),
});
const automations = new AutomationService({ file: path.join(dataDir, "automations.json"), threads: threadService, secretKey: automationSecretKey(accessToken), outgoingHeld: () => outgoing.held(),
  // playbooks is created further down, called at run time.
  outsideSource: (task, source) => (source === "webhook" ? "webhook" : playbooks.commentWork().automationIds.includes(task.id) ? "comments" : null),
  markOutside: async (threadId, outsideInput) => {
    // Archived for inactivity: brought back now, so that it is marked before the text reaches it.
    if (!sessionIdsOfAgent(threadId).length) await agentRevival.revive(threadId);
    const found = Object.entries(store.all()).find(([id, entry]) => [id, entry.agentId, ...(entry.agentAliases || [])].includes(threadId));
    if (!found) return;
    await store.set(found[0], { ...found[1], outsideInput });
    await screenControl.closeDisabled();
  },
});
await automations.load();
outgoing.start("automations", () => automations.start());
// Playbooks: Cloudflare names are cached per project once a token verified, so the inventory never re-reads the vault.
const playbookCloudflare = new Map();
const reviews = new ReviewService({ file: path.join(dataDir, "reviews.json") });
await reviews.load();
// Where providers send the founder back after an approval: the public address when set, else this computer.
const playbookOAuthRedirect = () => `${serverConfig.publicUrl ? serverConfig.publicUrl.replace(/\/+$/, "") : `https://localhost:${port}`}${PLAYBOOK_OAUTH_PATH}`;
// Full computer control, as playbooks see it: the owner's screen only, and it must answer.
const playbookGrants = screenGrants({
  get: (sessionId) => store.get(sessionId),
  set: (sessionId, entry) => store.set(sessionId, entry),
  allows: (entry, sessionId) => Boolean(permissionOfEntry(sessionId, entry)),
});
const playbookScreen = {
  status: (profileId) => {
    const { message, masterEnabled } = screenControl.availability();
    if (profileId !== primaryProfileId) return { ready: false, reason: "not-owner" };
    // Something the guided set-up gives (helper, service, a permission) comes before any other browser.
    const missing = missingPiece({ availability: screenControl.availability(), isOwner: true, isAllowed: true, permissions: helperPermissions?.current() });
    if (missing && missing.code !== "screenOff") return missing.action === "computer" ? { ready: false, reason: "setup", message: missing.message } : { ready: false, reason: "unavailable", message };
    if (!masterEnabled) return { ready: false, reason: "off" };
    const silence = screenControl.silence();
    return silence ? { ready: false, reason: "silent", message: silence } : { ready: true };
  },
  probe: () => screenControl.probe(),
  holder: () => { const active = screenControl.active(); return active?.controller === "agent" && screenControl.get(active.sessionId)?.holdsScreen ? { sessionId: active.sessionId, name: store.get(active.sessionId)?.name || "" } : null; },
  ...playbookGrants,
  // A playbook never gives back what the person stopped.
  allow: async (sessionId, runId) => (screenControl.isPaused(sessionId) ? null : playbookGrants.allow(sessionId, runId)),
  takeBack: async (sessionId, runId) => {
    if (await playbookGrants.takeBack(sessionId, runId) && !screenControlEnabled(sessionId)) await screenControl.close(sessionId);
  },
};
// Minutes by default; the *_MS variables let a test watch a run stall in seconds.
const playbookTimings = (env) => Object.fromEntries([["idleMs", env.NOYAU_PLAYBOOK_IDLE_MS], ["stuckMs", env.NOYAU_PLAYBOOK_STUCK_MS], ["reopenGapMs", env.NOYAU_PLAYBOOK_REOPEN_MS], ["tickMs", env.NOYAU_PLAYBOOK_TICK_MS]].filter(([, value]) => Number(value) > 0).map(([key, value]) => [key, Number(value)]));
const playbookBrandImages = createPlaybookBrandImages({
  project: (id) => projects.get(id),
  roots: (id) => projectImages.roots(id),
  chosenLogo: async (id) => { const file = await projectImages.chosenLogo(id); return file ? { file, roots: projectImages.logoRoots(id, file) || [path.dirname(file)] } : null; },
  files: projectFilesService,
  listImages: (roots, options) => projectLogos.list(roots, options),
});
const playbooks = new PlaybookService({
  file: path.join(dataDir, "playbooks.json"), catalogDir: process.env.NOYAU_PLAYBOOKS_DIR || path.join(root, "playbooks"), timings: playbookTimings(process.env), scriptPath: path.join(root, "scripts", "noyau-playbook.mjs"),
  deps: {
    brandImages: playbookBrandImages,
    project: (id) => { const project = projects.get(id); return project ? { id, ...project } : null; },
    vaultNames: (projectId) => vault.names(`project-${projectId}`),
    agents: (projectId) => Object.entries(store.all()).filter(([, meta]) => meta?.projectId === projectId).map(([id, meta]) => ({ id, name: meta.name || id, description: meta.description || "" })),
    automations: (profileId) => automations.list(profileId),
    createAutomation: (profileId, input) => automations.create(profileId, input),
    setAutomationEnabled: (profileId, id, enabled) => automations.update(profileId, id, { enabled }),
    removeAutomation: (profileId, id) => automations.remove(profileId, id),
    startAgent: (profileId, input) => threadService.start(profileId, { ...input, full: true, callerName: "Playbook" }),
    sendAgent: (profileId, id, message) => threadService.send(profileId, id, { message, full: true, callerName: "Playbook" }),
    stopAgent: (profileId, id) => threadService.stop(profileId, id, { full: true }),
    cloudflare: (projectId) => playbookCloudflare.get(projectId) || null,
    pendingReviews: (projectId) => reviews.pending(projectId),
    waitingComments: (projectId) => comments.waiting(projectId),
    commentFacts: (projectId) => comments.facts(projectId),
    oauthRedirect: () => playbookOAuthRedirect(),
    pluginReady: (id, profileId) => Boolean(plugins.entry(id)) && plugins.availableTo(id, { admin: profileService.isAdmin(profileId) }),
    offerKey: async ({ plugin, service, profileId, projectId }, value) => {
      const connection = plugins.entry(plugin)?.manifest?.contributes?.connections?.find((item) => item.create === service);
      return connection ? plugins.offerSecret(plugin, connection.id, value, { profileId, admin: profileService.isAdmin(profileId), projectId }) : { ok: false };
    },
    pluginQuery: ({ plugin, query, profileId, projectId }) => plugins.voiceQuery(plugin, query, { project: projectId }, { profileId, admin: profileService.isAdmin(profileId) }),
    chromeConnected: (profileId) => lentTabs.extensionReachable(profileId),
    screen: playbookScreen,
    chromeSilent: (profileId) => (lentTabs.silentNotice(profileId) ? { ...lentTabs.lastSeen(profileId), notice: lentTabs.silentNotice(profileId) } : null),
    sitesWaiting: (run) => [...new Set(Object.values(run.agentIds || {}).map((id) => (lentTabs.get(id) || lentTabs.handoverOf(id))?.approval?.site).filter(Boolean))],
    // A run agent's question: the founder's phone rings and the run opens on the card.
    agentState: async (id) => (await threadService.state(id)).state,
    // Same restart as the agent's "Resume" in the interface; a quota limit is handed to the automatic account switch first.
    restartAgent: async (profileId, id, { state }) => {
      if (state === "limited") await quotaSwitchService.tick().catch(() => {});
      // No session at all (crash, tmux gone): it is recreated like at boot; a session whose CLI died is relaunched in place.
      if ((await threadService.state(id)).state === "stopped") { if (!(await tmux.restoreOne(id))) throw new Error("The session could not be recreated."); }
      else if (state !== "limited" || (await threadService.state(id)).state === "limited") await relaunchAgent(id);
    },
    notifyAgentDown: (run, { title }) => inboxNotify(run.profileId, { kind: "agent", title: "A playbook agent could not be restarted", body: `The agent stopped at "${title}" and Noyau could not restart it. Open the run to resume it.`, tag: `playbook-agent-down-${run.id}`, url: `/?view=playbooks&project=${encodeURIComponent(run.projectId)}&run=${encodeURIComponent(run.id)}` }),
    notifyStuck: (run, { title, minutes }) => inboxNotify(run.profileId, { kind: "agent", title: "A playbook has stopped moving", body: `Nothing moved for ${minutes} minutes at "${title}". Open the run to see what is missing.`, tag: `playbook-stuck-${run.id}`, url: `/?view=playbooks&project=${encodeURIComponent(run.projectId)}&run=${encodeURIComponent(run.id)}` }),
    clearQuestion: (run, questionId) => reminders.dismissTag(run.profileId, `playbook-question-${questionId}`),
    notifyQuestion: (run, question) => {
      const entry = question.by ? store.get(question.by) : null;
      const url = `/?view=playbooks&project=${encodeURIComponent(run.projectId)}&run=${encodeURIComponent(run.id)}`;
      if (question.by && run.profileId === primaryProfileId) void waitingAlerts.question(question.by, question, url)?.catch(swallow("playbook-question.alert"));
      return inboxNotify(run.profileId, { kind: "agent", title: "Your answer is needed", body: `${entry?.name ? `${entry.name}: ` : ""}${question.question}`, tag: `playbook-question-${question.id}`, group: question.by ? `agent:${question.by}` : null, url });
    },
    onAnswered: (_run, question) => { if (question.by) waitingAlerts.answered(question.by); },
  },
});
await playbooks.load();
screenReach = createOutsideReach({
  primaryProfileId, profileIds: () => profileService.list().map((profile) => profile.id), sessionWritable, projectWritable, isStored: (sessionId) => Boolean(store.get(sessionId)),
  automations: () => Object.values(automations.store.all()), commentWork: () => playbooks.commentWork(),
});
agentCommunication.outsideInputOf = (sessionId) => screenReach(sessionId, store.get(sessionId));
// Useful comments: the playbook's run is the pause button; a round that leaves something to send tells the owner once.
const commentsDir = path.join(dataDir, "comments");
const youtubeCommentSender = new YouTubeCommentSender({ dir: commentsDir });
const instagramReplySender = new SocialReplySender({ network: "instagram", dir: commentsDir });
const facebookReplySender = new SocialReplySender({ network: "facebook", dir: commentsDir });
const threadsReplySender = new SocialReplySender({ network: "threads", dir: commentsDir });
const tiktokReplySender = new SocialReplySender({ network: "tiktok", dir: commentsDir });
await Promise.all([youtubeCommentSender, instagramReplySender, facebookReplySender, threadsReplySender, tiktokReplySender].map((sender) => sender.load()));
const accountLeases = new AccountLeases({
  file: path.join(dataDir, "comment-account-leases.json"), isAgentAlive: (id) => sessionIdsOfAgent(id).length > 0, isPrepared: (where) => commentSendGuard.holds(where),
});
await accountLeases.load();
const commentSendGuard = new CommentSendGuard({ leases: accountLeases, readsOnly: (sessionId) => claimPress.readsOnly(sessionId) });
async function readProjectDocsSnippet(projectId) {
  const rootPath = projects.get(projectId)?.rootPath;
  if (!rootPath) return "";
  for (const candidate of ["README.md", "docs/README.md", "package.json"]) {
    try {
      const content = await fs.readFile(path.join(rootPath, candidate), "utf8");
      if (content.trim()) return content.slice(0, 4000);
    } catch {}
  }
  return "";
}
const helperPermissions = macScreenHelper && createHelperPermissions({ status: macScreenHelper.status });
// What computer control still needs before Noyau comments from this computer for this project, null when nothing.
const computerMissing = ({ projectId, profileId }) => {
  const entry = { profileId, projectId };
  return missingPiece({ availability: screenControl.availability(), isOwner: profileId === primaryProfileId, isAllowed: screenControlEnabled("", entry), isShared: isAllAgents() && screenReach("", entry) === "shared", permissions: helperPermissions?.current() });
};
const ownerOfProject = (projectId) => projects.get(projectId)?.profileId || primaryProfileId;
// How Noyau reaches the person's own browser: this computer first, Noyau for Chrome when it cannot be used.
// A project's own browser is reached on the screen only: Noyau for Chrome lives in the person's browser.
const extensionFor = (projectId, profileId) => !projectBrowsers.has(projectId) && lentTabs.extensionReachable(profileId);
const browserWay = ({ projectId, profileId }) => (!computerMissing({ projectId, profileId }) ? "screen" : extensionFor(projectId, profileId) ? "extension" : null);
// The way of the agent itself: what it sees and what Noyau reads must be the same browser. No agent left: only the extension goes unseen.
const agentWay = (sessionId, projectId) => claimedWay(sessionId) || (sessionId && computerBrowser.usable(sessionId) ? "screen" : extensionFor(projectId, ownerOfProject(projectId)) ? "extension" : null);
const accountBrowser = createAccountBrowser({ sessions: noyauBrowserSessions, lentTabs: () => lentTabs, computerBrowser: () => computerBrowser, wayOf: browserWay, whyNot: (asked) => computerMissing(asked)?.message });
// Computers whose reader passed screen-control/page-contract in a real browser. Until then nothing is sent, nor said to be sent, on its word:
// the Mac waits for that trial in Safari, Firefox and Chrome, even once its helper can read a page.
const PROVEN_READERS = new Set(["linux"]);
// Answers under our own posts: their pages are read to the end on the screen, where this computer can; else in a Chrome already connected.
const answerWay = (projectId, network) => {
  const profileId = ownerOfProject(projectId);
  const isOnScreen = !computerMissing({ projectId, profileId }) && PROVEN_READERS.has(platform.name) && screenControl.readsDocuments() && (showsAccountOnPost(network) || screenControl.closesWindows());
  return isOnScreen ? "screen" : !OWN_ON_COMMENT_PAGE.has(network) && extensionFor(projectId, profileId) ? "extension" : null;
};
const cardOfClaim = (lease) => comments.state(lease.projectId).cards.find(({ id }) => id === lease.cardId) || null;
// The way of the answer this agent has claimed, null for any other work.
const claimedWay = (sessionId) => { const lease = claimPress.claimOf(sessionId); return lease && answerWay(lease.projectId, lease.network); };
const isAnswerWork = (sessionId, url) => comments.answersOwnPosts({ projectId: store.get(sessionId)?.projectId, sessionId, url });
const claimPress = new ClaimPress({
  leases: accountLeases, cardOf: cardOfClaim,
  checkAccount: (lease) => comments.checkClaim(lease.projectId, lease.cardId, { agentId: lease.sessionId, profileId: lease.profileId }),
  pageOf: (sessionId) => computerBrowser.get(sessionId) || lentTabs.get(sessionId) || null,
  // Supervised, the screen announces each step itself. Elsewhere the press always is, and the typing too for whom supervises.
  announce: async (lease, step) => {
    const isSupervised = screenControl.modeOf(lease.sessionId) === "supervised";
    if (isSupervised ? !computerBrowser.get(lease.sessionId) : step === "publish") await sendNotices.announce(lease, step);
  },
  notePress: (lease, isPressed) => comments.notePress(lease.projectId, lease.cardId, isPressed),
  onShown: (lease) => screenControl.confirmWrite(lease.sessionId, lease.cardId),
  readsOnly: (sessionId) => comments.readsOnly({ projectId: store.get(sessionId)?.projectId, sessionId }),
});
// A person's Stop: the claim ends at once, whatever its agent does next, and the answer waits for them.
function stopAnswer(sessionId) {
  const lease = claimPress.stop(sessionId);
  if (lease) void comments.reportSend(lease.projectId, lease.cardId, { outcome: "notSent" }, { agentId: lease.sessionId, profileId: lease.profileId, name: "You" }).catch(swallow("comments.stop"));
}
const sendNotices = new SendNotices({
  leases: accountLeases, isOnScreen: (sessionId) => Boolean(computerBrowser.get(sessionId)), covers: (lease) => cardOfClaim(lease)?.kind === "ownAnswer", onStop: (lease) => stopAnswer(lease.sessionId),
  describe: (lease) => ({ projectName: projects.get(lease.projectId)?.name || "", networkLabel: COMMENT_NETWORKS[lease.network]?.label || lease.network, title: cardOfClaim(lease)?.title || "" }),
});
const commentRoundTask = (projectId) => {
  const run = playbooks.panelRun(projectId, "comments");
  const made = run?.created.filter((item) => item.kind === "automation" && item.key === "round" && item.live !== false).at(-1);
  const task = made ? automations.list(run.profileId).find((item) => item.id === made.id) || null : null;
  return task && { ...task, ...commentRoundNeeds(task) };
};
// What a round started by the clock will wait for a person on: its agent's commands, its plan on the screen.
const commentRoundNeeds = (task) => {
  const sessionId = task.boundThread && sessionIdsOfAgent(task.boundThread.id)[0];
  const mode = sessionId && store.get(sessionId)?.permissionMode;
  return { sessionId: sessionId || null, asksPermission: mode ? mode === "supervised" : task.destination?.supervised === true, asksPlan: Boolean(sessionId) && screenControl.modeOf(sessionId) === "supervised" };
};
automations.onScheduledRun = (task, run) => {
  if (!playbooks.commentWork().automationIds.includes(task.id)) return;
  const needs = commentRoundNeeds({ ...task, boundThread: run.thread });
  if (!needs.asksPermission && !needs.asksPlan) return;
  // Straight to what to change: the agent's permission mode in its edit window, else the screen's default mode.
  const url = needs.asksPermission ? `/?session=${encodeURIComponent(needs.sessionId || run.thread.id)}&edit=agent` : "/?view=settings&section=agents";
  const body = needs.asksPermission ? "Its agent asks before each command and stops after 2 hours without an answer. Open its settings to change that." : "Its agent waits for you to approve a plan before using the screen. Without an answer, nothing is posted there.";
  void inboxNotify(task.profileId, { kind: "agent", title: "The comment round has started and needs you", body, tag: `comments-needs-${task.id}`, url }).catch(swallow("comments.needs-you"));
};
// A check is one short answer: an account that takes longer is given up on.
const commentCheckRunner = new TaskReviewerRunner({ claudeConfigFor: (id) => claudeAccounts.configFor(id), timeoutMs: 90_000 });
const commentCheckModel = createCheckModel({
  engines: (profileId) => quotaSwitchService.reviewerEngines({ assistant: null, profileId }),
  run: (request) => commentCheckRunner.run(request),
});
const comments = new CommentService({
  file: path.join(dataDir, "comments.json"),
  outgoingHeld: () => outgoing.held(),
  senders: { youtube: youtubeCommentSender, instagram: instagramReplySender, facebook: facebookReplySender, threads: threadsReplySender, tiktok: tiktokReplySender },
  checker: createProxyChecker({ model: commentCheckModel }),
  ownAnswerChecker: createOwnAnswerProxyChecker({ model: commentCheckModel }),
  sendGuard: commentSendGuard,
  leases: accountLeases,
  deps: {
    productName: (projectId) => projects.get(projectId)?.name || "",
    projectProfileId: (projectId) => projects.get(projectId)?.profileId || primaryProfileId,
    projectDocs: (projectId) => readProjectDocsSnippet(projectId),
    checkModelDown: (projectId) => commentCheckModel.isDown(ownerOfProject(projectId)),
    roundTask: (projectId) => commentRoundTask(projectId),
    runRound: async (projectId) => {
      const task = commentRoundTask(projectId);
      if (!task) return { status: "error", error: "The daily round no longer exists in Automations." };
      return automations.runNow(playbooks.panelRun(projectId, "comments").profileId, task.id);
    },
    // "screen" when the check moves the mouse, or "extension"; null: the browser cannot be reached.
    chromeWay: (projectId) => browserWay({ projectId, profileId: ownerOfProject(projectId) }),
    computerMissing: (projectId) => computerMissing({ projectId, profileId: ownerOfProject(projectId) }),
    // The YouTube key of the figures: it reads, and posts nothing.
    readOnlyKeys: async (projectId) => Object.keys((await accessSetups.stored(projectId, ["youtube"])).entries),
    // Not installed, asking starts nothing. Installed, it is only started when its permissions are the one thing left to know, and never under an agent at work.
    refreshComputer: async (projectId) => {
      const profileId = ownerOfProject(projectId);
      if (!helperPermissions || screenControl.active()) return;
      const missing = computerMissing({ projectId, profileId });
      if (!missing || ["screenPermission", "screenHelper", "screenService"].includes(missing.code)) await helperPermissions.refresh();
    },
    checkAccount: ({ projectId, network, wanted, signal }) => accountBrowser.use({ projectId, profileId: projects.get(projectId)?.profileId || primaryProfileId }, (browser) => checkAccount({ network, wanted, browser }), { signal, closesTab: ({ outcome }) => outcome === "match" }),
    hasOwnBrowser: (projectId) => projectBrowsers.has(projectId),
    useAccount: ({ projectId, network, wanted, sessionId, canSwitch, remember, from }) => accountBrowser.use(
      { projectId, profileId: projects.get(projectId)?.profileId || primaryProfileId }, (browser) => useAccount({ network, wanted, browser, canSwitch: canSwitch && !projectBrowsers.has(projectId), remember, from }), { agentSession: sessionId, way: agentWay(sessionId, projectId), closesTab: ({ outcome }) => outcome === "match" },
    ),
    // On the screen the agent's own page is read: a second tab would come in front of the text it typed.
    readAccount: async ({ projectId, network, sessionId }) => {
      const onScreen = computerBrowser?.get(sessionId);
      const isBeside = claimedWay(sessionId) === "screen" && !showsAccountOnPost(network);
      if (onScreen && !isBeside) return readAccountOnPost(network, await onScreen.readWhole());
      if (!onScreen && !lentTabs.get(sessionId)) throw Object.assign(new Error("Open the post on the person's computer first (noyau-browser open <url>)."), { statusCode: 409, code: "noChromePage" });
      const { outcome, seen } = await accountBrowser.use({ projectId, profileId: projects.get(projectId)?.profileId || primaryProfileId }, (browser) => checkAccount({ network, browser }), { closesTab: () => true, ...(isBeside ? { agentSession: sessionId, way: "screen", isBeside } : { way: "extension" }) });
      return outcome === "match" ? { state: "signedIn", handle: seen } : { state: outcome, handle: "" };
    },
    readAgentPage: async (sessionId) => { const onScreen = sessionId ? computerBrowser?.get(sessionId) : null; return onScreen ? onScreen.readWhole() : (sessionId && await lentTabs.get(sessionId)?.read()) || null; },
    readsComments: (projectId, network) => Boolean(answerWay(projectId, network)),
    // The reader of a Mac gives neither the addresses of links nor the order of the page yet, nor does the one of Windows.
    readingNeeds: () => ({ darwin: "helper", win32: "later" }[platform.name] || null),
    showsAnswer: (lease) => claimPress.provesNow(lease),
    proveOwnPost: ({ projectId, network, handle, postKey, sessionId }) => accountBrowser.use({ projectId, profileId: projects.get(projectId)?.profileId || primaryProfileId }, (browser) => proveOwnPost({ network, handle, postKey, browser }), { agentSession: sessionId, way: answerWay(projectId, network), closesTab: () => true }),
    canRestoreAlone: (profileId) => lentTabs.extensionOnline(profileId),
    closeAgentBrowser: async (sessionId, { browserKind = "unknown" } = {}) => {
      if (!sessionId) return false;
      if (missionBrowsers.get(sessionId)) {
        const closed = await missionBrowsers.close(sessionId);
        if (closed) await commentSendGuard.releaseUnclosedForSession(sessionId);
        lentTabs?.refreshHandoverAsk(sessionId);
        return Boolean(closed);
      }
      // A lent or computer Chrome tab stays open in the user's browser even after stop(), idle drop or restart:
      // only a server-owned Chromium browser counts as closed when absent.
      if (computerBrowser?.get(sessionId) || lentTabs?.get(sessionId)) return false;
      return browserKind === "server";
    },
    readNonEditablePageText: async (sessionId) => {
      const session = sessionId ? missionBrowsers.get(sessionId) : null;
      if (!session?.readNonEditableText) return null;
      return session.readNonEditableText();
    },
    runStatus: (projectId) => { const run = playbooks.panelRun(projectId, "comments"); return !run ? "none" : run.status === "paused" ? "paused" : "active"; },
    setPaused: async (projectId, paused) => {
      const run = playbooks.panelRun(projectId, "comments");
      if (!run) throw Object.assign(new Error("Start the Useful comments playbook first before pausing or resuming it."), { statusCode: 409, code: "noRun" });
      await playbooks.setPaused(run, Boolean(paused));
      return run.status;
    },
    onProgress: (projectId) => playbooks.serial(projectId, async () => { const run = playbooks.panelRun(projectId, "comments"); if (run) await playbooks.inventory(run); }).catch(swallow("comments.steps")),
    onRoundEnded: ({ projectId, waiting }) => {
      const run = playbooks.panelRun(projectId, "comments");
      if (run) void inboxNotify(run.profileId, { kind: "agent", title: waiting === 1 ? "1 comment is ready to send" : `${waiting} comments are ready to send`, body: "Read each one, then copy it and open the post. They expire after 48 hours.", tag: `comments-${projectId}`, url: `/?view=playbooks&project=${encodeURIComponent(projectId)}&run=${encodeURIComponent(run.id)}` }).catch(swallow("comments.notify"));
    },
  },
});
await comments.load();
outgoing.start("comments", () => {
setInterval(() => { void comments.verifySenders().catch(swallow("comments.verify")); }, 30 * 60_000).unref();
setInterval(() => { void comments.recoverLeases().catch(swallow("comments.leases")); }, 5 * 60_000).unref();
setInterval(() => { void comments.flushAuto().catch(swallow("comments.flush")); }, 60_000).unref();
});
// "Run 3 times" on a playbook: rehearsals on the owner's engines with quota, through the headless reviewer runner (declared below).
const playbookEvals = new PlaybookEvalService({
  file: path.join(dataDir, "playbook-evals.json"),
  playbooks,
  engines: (profileId) => quotaSwitchService.reviewerEngines({ assistant: null, profileId }),
  run: ({ engine, prompt }) => taskReviewer.run({ engine, prompt }),
  log: (message) => console.warn(message),
});
await playbookEvals.load();
// Project notebook permissions follow project access.
const notes = new NotesService({
  dir: dataDir,
  projectAccess: (profileId, projectId) => projectAccessLevel(profileId, projectId),
  projectInfo: (projectId) => { const project = projects.get(projectId); return project ? { name: project.name, ownerId: project.profileId || primaryProfileId } : null; },
  knownProfile: (id) => Boolean(profileService.get(id)),
  remindAt: (profileId, id) => reminders.nextFor(profileId, "note", id),
});
await notes.load();
// Encrypt the Microsoft token with a key derived from the master secret and sync linked sections hourly.
const noteFiles = new NoteFiles({ dir: dataDir, notes });
notes.attachmentTexts = (body) => noteFiles.attachmentTexts(body);
notes.citable = (profileId, body, previous) => noteFiles.citable(profileId, body, previous);
await noteFiles.load();
outgoing.start("noteFiles", () => noteFiles.start());
const onenote = new OneNoteSync({ dir: dataDir, notes, files: noteFiles, secretKey: oneNoteSecretKey(accessToken) });
await onenote.load();
outgoing.start("onenote", () => onenote.start());
const obsidian = new ObsidianSync({ dir: dataDir, notes, files: noteFiles, isAdmin: (id) => profileService.isAdmin(id), dataDir, appRoot: root });
await obsidian.load();
outgoing.start("obsidian", () => obsidian.start());
// Send note and task reminders to each profile's inbox, then via Web Push and APNs.
// Lazy lookups: the task view and the project helpers are defined further down.
const reminderTarget = createReminderTarget({ notes, profileService, todosView: (profile) => todosView(profile), projects: { get: (id) => projects.get(id) }, projectVisible: (profileId, id) => projectVisible(profileId, id) });
const reminders = new RemindersService({
  dir: dataDir,
  resolveTarget: reminderTarget,
  deliver: (payload, profileId) => push.send({ ...payload, actions: [{ action: "open", title: "Open" }] }, profileId, null, { inFeed: true }),
});
// One way in for server alerts: the inbox records each one and pushes only "action" and "alert" items.
function inboxNotify(profileId, entry) { return reminders.notify(profileId || primaryProfileId, entry); }
// For services written against push.send(payload, profileId): their alerts land in the inbox as `defaults` say.
// Their tag names the source, so a new alert replaces the last one instead of piling up.
function inboxSink(defaults) { return { send: async ({ tag, ...payload }, profileId) => ((await inboxNotify(profileId, { ...payload, group: tag, ...defaults })) ? 1 : 0) }; }
await reminders.load();
outgoing.start("reminders", () => reminders.start());
const reportDamagedFile = createDamagedFileReporter({ adminIds: () => profileService.list().filter((profile) => profileService.isAdmin(profile.id) && profileService.isActive(profile.id)).map((profile) => profile.id), notify: inboxNotify });
credentialNotify = (entry) => reminders.notify(primaryProfileId, entry);
for (const pending of pendingCredentialAlerts.splice(0)) credentialNotify(pending.entry).then(pending.resolve, pending.reject);
const mapScanStore = new MapScanStore({ file: path.join(dataDir, "map-scan.json"), overridesFile: path.join(dataDir, "map-overrides.json"), providersFile: path.join(dataDir, "map-providers.json") });
await mapScanStore.load();
const LLM_PROXY_URL = process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions";
// Draft board cards via loopback llm-proxy and include only evidence names.
async function mapSheetLlm(prompt) {
  const response = await fetch(LLM_PROXY_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-llm-client": "noyau/map" },
    body: JSON.stringify({ model: "auto", messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" } }),
    signal: AbortSignal.timeout(240_000),
  });
  if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
  const text = (await response.json())?.choices?.[0]?.message?.content || "";
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}
const projectChat = new ProjectChatService({
  dir: path.join(dataDir, "project-chats"),
  llm: async ({ messages, backend }) => {
    const response = await fetch(LLM_PROXY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-llm-client": "noyau/project-chat", ...(backend && backend !== "auto" ? { "x-llm-backend": backend } : {}) },
      body: JSON.stringify({ model: "auto", messages }),
      signal: AbortSignal.timeout(300_000),
    });
    if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
    const json = await response.json();
    return { text: json?.choices?.[0]?.message?.content || "", backend: response.headers.get("x-llm-backend") || json?.model || null };
  },
  context: async (projectId) => {
    const project = projects.get(projectId);
    const agents = Object.values(store.all()).filter((session) => session?.projectId === projectId && session.name).map((session) => ({ name: session.name, assistant: session.assistant, status: session.agentState || "disponible" }));
    // The chat is open to everyone in the project: no reader, so no private fact.
    const facts = (await projectFacts.list(projectId, null).catch(() => [])).filter(isUsable).map(factLine).join("\n");
    const notes = await agentMemory.projectKnowledge({ projectId, cwd: project?.rootPath || null }, null, { limit: 3000 }).catch(() => "");
    const knowledge = [facts, notes].filter(Boolean).join("\n");
    return projectChatSystemPrompt({ project, agents, knowledge });
  },
});
const subagentReader = new SubagentReader();
const agentStop = new AgentStop({ store, tmux, subagentReader, setAgentState, sentText: (id) => sendLedger.lastText(id) });
tmux.isHeld = (id) => agentStop.isHeld(id);
tmux.stoppedSince = (id, startedAt) => agentStop.stoppedSince(id, startedAt);
tmux.releaseHold = (id) => agentStop.release(id);
agentStop.onPersonWrote = (id) => screenControl.personWrote(id);
const aiJobs = new AiJobs();
const CONTEXT_TRANSITION_MAX_MS = 3 * 60_000;
const agentMap = new AgentMapService({
  scanStore: mapScanStore,
  llm: mapSheetLlm,
  store,
  projects,
  tmux,
  archives: agentArchiveService,
  handover,
  moduleService,
  workspaceRoot,
  noyauRoot: root,
  run: (file, args, options = {}) => execFileAsync(file, args, { maxBuffer: 4 * 1024 * 1024, ...options }),
  agentState: async (session, metadata) => {
    const status = agentStatus(session, metadata, promptWatcher.isWaiting(session.id), Date.now(), await tmux.capture(session.id));
    return (metadata.transcriptPath && (await subagentReader.list(metadata.transcriptPath)).some((item) => item.running)) ? "working" : status?.state || null;
  },
  subagents: (metadata) => subagentReader.list(metadata.transcriptPath),
});
const switchJournal = new SwitchJournal({
  directory: path.join(dataDir, "engine-switches"), store, tmux,
  onRollback: ({ id, metadata, target }) => reminders.notify(metadata.profileId || primaryProfileId, { kind: "agent", level: "alert", title: `${metadata.name || "Agent"} stays on ${assistantLabel(metadata.assistant)}`, body: `${assistantLabel(target)} did not start. The agent was given back its conversation.`, group: `agent:${id}`, url: `/?session=${encodeURIComponent(id)}` }),
});
const openTodosOf = async (metadata) => (await todosView(profileService.get(metadata.profileId || primaryProfileId))).todos;
const sessionHandover = new SessionHandover({
  context: new HandoverContext({ handover, agentMap, agentMemory, tmux, subagentReader, openTodos: openTodosOf }), journal: switchJournal,
  store, tmux, handover, agentMap, agentMemory, usage, providerState, primaryProfileId,
  codexHome: (accountId) => { try { return accountId ? codexAccounts.homeFor(accountId) : process.env.CODEX_HOME || path.join(os.homedir(), ".codex"); } catch { return null; } },
});

const quotaExhausted = (entry) => {
  // Read quota for the specific Claude account, not the primary profile.
  const key = entry.assistant === "claude" && entry.claudeAccountId ? `claude-account:${entry.claudeAccountId}` : entry.assistant;
  const reading = providerState.get(key);
  const quota = refreshExpiredQuota(key === "antigravity" ? antigravityFamily(reading, entry.model) : reading);
  const windows = entry.assistant === "claude" ? [quota?.fiveHour, quota?.sevenDay] : quota?.windows || [];
  return windows.some((window) => window && window.remainingPercent === 0);
};
// Also matches a sandboxed member's own copy of the account folder.
const accountOfTranscript = (file) => String(file).match(/\/(claude-[a-f0-9]{24})\//)?.[1] || null;
const autonomyEstimator = new AutonomyEstimator({
  quota: (provider) => (provider === "claude" ? claudeAccountQuotas.reading(null) : providerState.get(provider)),
  ownsTranscript: (file) => !accountOfTranscript(file),
  yieldFile: path.join(dataDir, "autonomy-yields.json"),
});
const accountEstimators = new Map();
function estimatorForAccount(accountId) {
  if (!accountId) return autonomyEstimator;
  if (!accountEstimators.has(accountId)) accountEstimators.set(accountId, new AccountEstimator({
    machine: autonomyEstimator,
    claudeRoot: path.join(claudeAccounts.directory(accountId), "projects"),
    quota: (provider) => (provider === "claude" ? claudeAccountQuotas.reading(accountId) : null),
    ownsTranscript: (file) => accountOfTranscript(file) === accountId,
    yieldFile: path.join(dataDir, `team-yields-${accountId}.json`),
  }));
  return accountEstimators.get(accountId);
}
const quotaLinks = new QuotaLinks({ file: path.join(dataDir, "quota-links.json") });
const quotaStats = new QuotaStatsService({
  links: quotaLinks,
  scanner: { stateDir: path.join(dataDir, "quota-stats") },
  onScan: () => void agentArchiveService.list().then((archives) => quotaLinks.sync(store.all(), archives)).catch(swallow("quota-links.sync", { repeatMs: HOURLY })),
});
// Persist transcript links before a clean restart can erase them.
await quotaLinks.load();
// Unreadable archives must not stop the start: the next scan reads them again.
quotaLinks.sync(store.all(), await agentArchiveService.list().catch((error) => { swallow("quota-links.archives")(error); return []; }));
void quotaLinks.importMemory(path.join(dataDir, "agent-memory"));
store.onChange = (id, value) => quotaLinks.observe(id, value);
// What drains the subscriptions without anyone asking is said once, with its likely cause.
const usageWatch = new UsageWatch({
  engines: () => [
    { key: "codex", engine: "codex", label: "Codex", quota: providerState.get("codex") },
    { key: "antigravity", engine: "antigravity", label: "Antigravity", quota: antigravityShown(providerState.get("antigravity")) },
    ...claudeAccounts.list().map((account) => ({ key: `claude-${account.id}`, engine: "claude", label: `Claude (${account.name || "account"})`, quota: providerState.get(`claude-account:${account.id}`) })),
  ],
  quotaStats,
  overLimit: () => backgroundAi.overLimit(),
  proxyUrl: LLM_PROXY_URL,
  notify: (entry) => reminders.notify(primaryProfileId, entry),
});
const missionJournalDir = path.join(dataDir, "mission-journals");
const MISSION_JOURNAL_MAX_BYTES = 32 * 1024;
const MISSION_JOURNAL_TEMPLATE = "# Mission log\n\nObservations, tests run, results, next steps. Kept by the agent and reread at the start of each cycle.\n";
const FAILED_NODE_TYPES = new Set(["service", "timer", "cron", "module"]);
async function agentBusyNow(id, metadata) {
  const session = (await tmux.list()).find((item) => item.id === id);
  if (!session) return true;
  const pane = await tmux.capture(id).catch(() => "");
  if (agentStatus(session, metadata, promptWatcher.isWaiting(id), Date.now(), pane).state !== "available") return true;
  const subagents = metadata.transcriptPath ? await subagentReader.list(metadata.transcriptPath).catch(() => []) : [];
  return liveSubagents(subagents, metadata).some((item) => item.running);
}
// Also busy for automatic messages: the person has just stopped it.
const agentUnavailable = async (id, metadata) => agentStop.isHeld(id) || agentBusyNow(id, metadata);
// Restarting could lose a draft or queued message, or mix it into the resume prompt.
const sendPending = async (id) => Boolean(tmux.inputGate?.busy(id) || tmux.submitQueues?.has(id));
// Replaces the agent's context with a single prompt: mission cycles start from it.
async function freshStartSession(id, text) {
  const current = store.get(id);
  const { messages = [] } = await readAgentConversation(current, { handover, agentMap, working: false }).catch(async () => ({ messages: await storedHistory(current) }));
  const { delivered } = await replaceContext({ id, tmux, store, messages, paneState: paneAgentState, buildPrompt: () => text });
  await delivered;
}
const autonomousAgents = new AutonomousAgents({
  store,
  tmux,
  estimatorFor: (entry) => estimatorForAccount(entry.claudeAccountId),
  isMigrating: (id) => migrations.has(id),
  sources: {
    modules: async (projectId, entry) => (scopedProjects(entry.profileId)[projectId] ? moduleService.failedModules([projectId]) : []),
    map: async (projectId, entry) => {
      const visibleProjects = scopedProjects(entry.profileId);
      if (!visibleProjects[projectId]) return [];
      const snapshot = await agentMap.snapshot({ projectId, window: "24h", visibleProjects, viewer: entry.profileId, sessionVisible: (id) => sessionVisible(entry.profileId, id) });
      const foreign = projectId !== entry.projectId ? visibleProjects[projectId].name : null;
      return snapshot.nodes.filter((node) => node.status === "err" && FAILED_NODE_TYPES.has(node.type) && !node.archived).map((node) => ({ id: node.id, type: node.type, label: node.label, project: foreign }));
    },
    units: async (units) => {
      const failed = [];
      if (!platform.capabilities.systemd) return failed;
      for (const scope of [["--user"], []]) {
        const { stdout } = await execFileAsync("/usr/bin/systemctl", [...scope, "show", ...units, "--no-pager", "--property=Id,ActiveState,Result"], { timeout: 15_000, maxBuffer: 1024 * 1024 });
        for (const block of stdout.split(/\n\s*\n/)) {
          const fields = Object.fromEntries(block.split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
          if (fields.Id && fields.ActiveState === "failed") failed.push({ id: fields.Id, result: fields.Result && fields.Result !== "success" ? fields.Result : null });
        }
      }
      return failed;
    },
  },
  agentBusy: agentUnavailable,
  // Block submission at the quota limit rather than sending a message that cannot be handled.
  quotaBlocked: (entry) => quotaExhausted(entry),
  storedHistory,
  currentThread: async (id) => {
    const session = (await tmux.list()).find((item) => item.id === id);
    return session?.panePid ? usage.discoverCodexThread(session.panePid, store.get(id)) : null;
  },
  notify: (entry, title, body) => inboxNotify(entry.profileId, { kind: "agent", level: "alert", title, body, group: `agent:${entry.agentId || "agent"}`, url: entry.agentId ? `/?session=${encodeURIComponent(entry.agentId)}` : "/" }),
  boardCommand: path.join(root, "scripts/noyau-board.mjs"),
  // Defer a cycle if a draft, unanswered founder message, or queued submission still needs its context.
  cycleBusy: async (id, metadata) => {
    if (await sendPending(id)) return "busy";
    const { messages = [] } = await readAgentConversation(metadata, { handover, agentMap, working: false });
    const last = messages.filter((message) => !(message.direction === "in" && message.kind === "incident")).at(-1);
    return last?.direction === "in" && ["founder", "notice"].includes(last.kind) ? "founder" : null;
  },
  freshStart: freshStartSession,
  // Key the journal by agent identity so it survives engine switches and disabling.
  journal: async (entry) => {
    await fs.mkdir(missionJournalDir, { recursive: true });
    const file = path.join(missionJournalDir, `${String(entry.agentId || "agent").replace(/[^a-zA-Z0-9_-]/g, "-")}.md`);
    await fs.writeFile(file, MISSION_JOURNAL_TEMPLATE, { flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    const { size } = await fs.stat(file);
    return { path: file, oversized: size > MISSION_JOURNAL_MAX_BYTES };
  },
  ensureBoard: async (entry, boardId, text) => {
    await trackingService.set(entry.projectId, boardId, { title: `Mission · ${entry.name || "agent"}`, objective: text, agentId: entry.agentId, agentName: entry.name });
  },
  lastAnswer: async (id, entry) => (await readAgentConversation(entry, { handover, agentMap, working: false })).messages?.filter((message) => message.direction === "out" && message.final !== false).at(-1)?.text || null,
});
const projectManager = new ProjectManager({
  projects,
  store,
  autonomousAgents,
  readMessages: async (entry) => (await readAgentConversation(entry, { handover, agentMap, working: false })).messages || [],
  notify: inboxNotify,
  scriptsDir: path.join(root, "scripts"),
});
autonomousAgents.reviews = projectManager;
// Skip reading the transcript tail again when the file has not changed since the last poll.
const autoFreshUsage = new Map();
// Without a pane or PID, use only the linked transcript measurement, never an estimate.
const measureBoundContext = async (session, entry) => {
    const source = boundSource(entry);
    const file = entry.assistant === "claude" ? source : entry.assistant === "codex" ? await usage.codexFile(source, entry).catch(() => null) : path.join(usage.antigravityRoot, "conversations", `${source}.db`);
    const stat = file ? await fs.stat(file).catch(() => null) : null;
    if (!stat) return null;
    const key = `${source}:${stat.size}:${stat.mtimeMs}:${entry.claudeContextWindow || ""}`;
    const cached = autoFreshUsage.get(session.id);
    if (cached?.key === key) return cached.value;
    const value = { ...await usage.get({ ...session, ...entry, panePid: null }, ""), lastActivityMs: stat.mtimeMs };
    autoFreshUsage.set(session.id, { key, value });
    return value;
};
const contextCompactConfig = () => ({ ...CONTEXT_COMPACT_DEFAULTS, ...(featureStore.get("contextCompact") || {}) });
const contextAutoCompact = new ContextAutoCompact({
  store,
  list: async () => (await tmux.list()).filter((session) => session.managed),
  config: contextCompactConfig,
  measure: measureBoundContext,
  blocker: async (id, entry) => migrations.has(id) || quotaExhausted(entry) || await sendPending(id) || await agentUnavailable(id, entry),
  pane: (id) => tmux.captureStyled(id).catch(() => ""),
  submit: (id, command) => tmux.submit(id, command, { force: true }),
});
const contextAutoFresh = new ContextAutoFresh({
  store,
  list: async () => (await tmux.list()).filter((session) => session.managed),
  measure: measureBoundContext,
  blocker: async (id, entry) => migrations.has(id) || quotaExhausted(entry) || await sendPending(id) || await agentUnavailable(id, entry),
  fresh: (id) => sessionReset.startFresh(id, { profile: profileService.resolve(store.get(id)?.profileId), auto: true }),
  notify: (entry, title, body) => inboxNotify(entry.profileId, { kind: "agent", level: "info", title, body, group: `agent:${entry.agentId || "agent"}`, url: `/?session=${encodeURIComponent(entry.agentId || "")}` }),
});
let powerAgentSnapshot = null; let powerAgentSnapshotAt = 0;
const powerService = new PowerService({
  file: path.join(dataDir, "power-state.json"),
  keepAwake: process.env.NOYAU_POWER_KEEP_AWAKE || "",
  enabled: powerEnabled,
  agentWorkingChecker: async ({ fresh = false } = {}) => {
    if (!fresh && powerAgentSnapshot && Date.now() - powerAgentSnapshotAt < 20000) return powerAgentSnapshot;
    const sessions = await tmux.list();
    const states = await Promise.all(sessions.filter((session) => session.managed && session.assistant !== "shell").map(async (session) => {
      const metadata = store.get(session.id) || {};
      const pane = await tmux.captureVisible(session.id);
      if (!pane.trim()) return { id: session.id, name: session.name || session.assistant, state: "unknown" };
      return { id: session.id, name: session.name || session.assistant, state: agentStatus(session, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane).state };
    }));
    powerAgentSnapshot = states.filter((item) => !["available", "limited"].includes(item.state)); powerAgentSnapshotAt = Date.now();
    return powerAgentSnapshot;
  },
});
if (powerEnabled) setInterval(() => {
  powerService.tick().catch(swallow("power.tick", { repeatMs: HOURLY }));
}, 60_000);
const hardwareService = new HardwareService();
const heavyReads = new SwrCache();
const storageUsage = new StorageUsage({ file: path.join(dataDir, "storage-usage.json") });
const backupService = new BackupService({
  dataDir,
  workspaceRoot,
  projects: () => Object.entries(projects.all()).map(([id, project]) => ({ id, name: project.name, root: project.rootPath })),
  uploadNames: () => uploadNames.all(),
  flush: () => flushAllStores(3000),
  notify: (entry) => reminders.notify(primaryProfileId, entry),
  log: (message) => console.log(`[backup] ${message}`),
  outgoing,
});
if (process.env.NOYAU_BACKUP !== "off") backupService.start();
// Nobody pressed: the owner is told what came back switched off.
const elected = takeoverNotice(taken);
if (elected) void reminders.notify(primaryProfileId, elected).catch(swallow("peer.elected"));
if (outgoing.current()) void reminders.notify(primaryProfileId, { kind: "info", level: "alert", title: "Outgoing actions are paused", body: "This Noyau was restored. Turn them on in Administration > Storage and backups.", tag: `backup-outgoing-${outgoing.current()?.since}`, url: "/?view=admin&section=stockage" });
// The restart that applies a restore; only the installed service can bring itself back, and a test instance never touches it.
const restartForRestore = async () => {
  const command = platform.service.restartCommand?.();
  if (testInstance || !command || !(await platform.service.status().catch(() => null))?.installed) return false;
  setTimeout(() => spawn(command[0], command[1], { detached: true, stdio: "ignore" }).unref(), 500);
  return true;
};
void storageUsage.load();
const systemResources = new SystemResourcesService({
  memoryHistory,
  listPanes: async () => {
    const { stdout } = await tmux.run(["list-panes", "-a", "-F", "#{session_name} #{pane_pid}"]);
    return stdout.trim().split("\n").filter(Boolean).map((line) => {
      const [sessionId, pid] = line.split(" ");
      return { sessionId, pid: Number(pid) };
    });
  },
});
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_SIZE_MB || 500);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const fileUpload = multer({
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

function logoUrl(session, profileId = session.profileId || primaryProfileId) {
  if (!session.projectLogo) return null;
  const project = session.projectId ? projects.get(session.projectId) : null;
  const v = project?.updatedAt ? `&v=${encodeURIComponent(project.updatedAt)}` : "";
  return `/api/sessions/${encodeURIComponent(session.id)}/logo?profile=${encodeURIComponent(profileId)}&s=192${v}`;
}

async function setAgentState(sessionId, agentState) {
  const current = store.get(sessionId);
  if (!current || !["working", "available", "waiting"].includes(agentState)) return;
  await store.set(sessionId, { ...current, agentState, agentStateUpdatedAt: new Date().toISOString() });
}

const { memberProjectRoot, projectInput, projectPayload } = createProjectPayloadService({ managerView: (id) => projectManager.view(id), primaryProfileId, profileService, projectAccessLevel, projectImages, workspaceRoot });
const todoRuntimeService = createTodoRuntimeService({ boardService, ensureProfileRuntime, folderSharing, foreignSharedProjects, jiraAccounts, ownedProjects, profileService, projectAccessLevel, projectPayload, projectWritable, projects, store, todoSeenService });
const { assertProjectWritable, projectTaskSettings, removeOrphanFolders, removeProjectFolder, saveTaskBackend, syncAllJira, syncJiraTasks, ticketToStart, todoAccessContext, todoRuntime, todoUnreadCount, todosView } = todoRuntimeService;

const workspacePolicy = createWorkspacePolicy({
  adminDisabledEngines, dataDir, getGitRemote: () => gitRemote, moduleStore, profileService,
  projectIsolated: (id) => ownIsolation.owns(projects.get(id)?.profileId) && ownIsolation.coversProject(id),
  projectOwned, projectSetup, projectVisible, projectWritable, projects, scopedProjects,
  scratchOwner, sessionOwned, sessionVisible, sessionWritable, store, workspaceRoot,
});
const {
  assertDirectoryAllowed, assertLaunchAllowed, assertModuleWritable, assertProfileLimits,
  assertProjectOwned, assertSessionOwned, assertSessionWritable, directoryAllowed,
  launchAllowed, moduleOwned, moduleWritable, pendingClones, projectRootOf, writableProjects,
} = workspacePolicy;


/** Another machine took over, or may have: every agent stops working here. */
async function stopAgents() {
  tmux.cancelRestoreRetry(); // a pending retry would start them again
  for (const [id, entry] of Object.entries(store.all())) if (!entry.hibernatedAt) await tmux.hibernate(id, { any: true }).catch(swallow("peer.standby"));
}
// Before any Claude agent starts: hooks still pointing at a moved install would fail on every prompt.
await repairSharedHookPaths().then((fixed) => { if (fixed) logEvent("warn", "claude_hook_paths_repaired", { fixed }); }, swallow("claude-hooks.repair"));
// Restoration calls the tmux launch policy; the workspace policy must already be initialized.
await tmux.applyScrollDefaults();
const restorePlan = await tmux.initializeRestorePlan();
// Suspend agents after 30 minutes idle if no autonomous task is running; wake them on the next message.
// While outgoing actions are paused every agent comes back asleep: it wakes when a person writes to it.
tmux.restoreAsleep = (id, entry) => outgoing.held() || !neverHibernate(entry) && entry.agentState === "available" && Date.now() - Date.parse(entry.agentStateUpdatedAt || 0) > 30 * 60_000
  && !(entry.autonomy?.enabled && missionActive(entry.autonomy) && !entry.autonomy.paused);
const logRestoreRetry = ({ restored, failed }) => logEvent(failed.length ? "warn" : "info", "agents_restore_retried", { restored: restored.length, failed: failed.length, errors: failed.slice(0, 5).map(({ id, error }) => `${id || "?"}: ${error}`) });
// Agents that kept running in tmux while this machine was replaced stop here, and nothing is retried on a standby.
// The same after a takeover that did not finish: its data may be in place.
const standsBy = Boolean(await standbyState(dataDir)) || taken?.status === "failed";
const restoreResult = await tmux.restoreAndRetry({ onRetry: logRestoreRetry, retry: !standsBy });
if (standsBy) await stopAgents();
// Sessions that outlived the server (tmux kept them) still carry the token issued by the previous run.
void tmux.refreshSessionEnvs().then(({ refreshed, failed }) => { if (refreshed || failed) logEvent("info", "agent_environment_refreshed", { refreshed, failed }); });
if (restorePlan.migrated || restoreResult.restored.length || restoreResult.failed.length) {
  logEvent("info", "agents_restored", { restored: restoreResult.restored.length, failed: restoreResult.failed.length, migrated: restorePlan.migrated });
}

// Every member gets a personal "Noyau" agent scoped to their own account, on the subscription chosen for them.
const personalCoreAgents = createPersonalCoreAgents({
  dataDir,
  scripts: path.join(root, "scripts"),
  store,
  profiles: () => profileService.list(),
  isAdmin: (profileId) => profileService.isAdmin(profileId),
  installed: installedAssistants,
  enabled: (id) => engineEnabled(id) && !adminDisabledEngines().includes(id),
  allowed: (profileId, id) => profileService.engineAllowed(profileId, id),
  permissionMode: (assistant) => resolvePermissionMode({ assistant, fallback: "supervised" }),
  create: (options) => tmux.create(options),
  log: logEvent,
});
// Route tests count each member's agents exactly: they opt out.
const personalCoresOn = () => coreAgentEnabled() && process.env.NOYAU_PERSONAL_CORE_AGENTS !== "0";
ensurePersonalCoreAgent = (profileId) => (personalCoresOn() ? personalCoreAgents.ensureFor(profileId) : null);
if (personalCoresOn()) void personalCoreAgents.ensureAll();

// Recover switches interrupted by a restart instead of leaving agents stuck on the recap.
for (const [id, entry] of Object.entries(store.all())) {
  if (entry.migrationState === "summarizing") await store.set(id, { ...entry, migrationState: null, migrationTarget: null });
}

if (outgoing.held()) outgoing.start("switch-journal", () => switchJournal.recover()); else await switchJournal.recover();

const sessionReaper = new SessionReaper({
  tmux,
  store,
  archiveService: agentArchiveService,
  isMigrating: (id) => migrations.has(id),
  onReap: (id) => logEvent("info", "agent_reaped", { sessionId: id }),
  onMassLoss: async (ids) => {
    logEvent("warn", "agents_lost", { count: ids.length, message: "Automatic restoration scheduled" });
    const { restored, failed } = await tmux.restoreAndRetry({ onRetry: logRestoreRetry });
    logEvent("info", "tmux_agents_restored", { restored: restored.length, failed: failed.length });
  },
  onCoreLost: async (id) => {
    logEvent("warn", "core_agent_lost", { sessionId: id, message: "Relaunching the core agent" });
    const { restored, failed } = await tmux.restoreAndRetry({ onRetry: logRestoreRetry });
    logEvent("info", "tmux_agents_restored", { restored: restored.length, failed: failed.length });
  },
});
sessionReaper.start();

function schedulePermissionRestart(sessionId, details) {
  setTimeout(async () => {
    try {
      const current = store.get(sessionId);
      if (!current?.permissionRestartPending) return;
      await tmux.restartAgent({ ...details, yolo: Boolean(current.yolo) });
      await store.set(sessionId, { ...store.get(sessionId), runningYolo: Boolean(current.yolo), runningPermissionMode: permissionModeOf(current), permissionRestartPending: false, permissionRestartError: null });
    } catch (error) {
      const current = store.get(sessionId);
      if (current) await store.set(sessionId, { ...current, permissionRestartPending: true, permissionRestartError: error.message });
      logEvent("error", "agent_permission_restart_failed", { sessionId, message: error.message });
    }
  }, 800);
}

const loginAttempts = new LoginAttempts();
const serverStartedAt = Date.now();
const healthMonitor = new HealthMonitor({ startedAt: serverStartedAt });
const clientErrors = new ClientErrorLog();
const fromInternet = createInternetCheck({
  isRelayed: (request) => noyauHome.isRelayed(request), exposure: serverConfig.exposure, behindProxy: serverConfig.behindProxy,
  trusts: (address) => Boolean(app.get("trust proxy fn")?.(address, 0)),
});
const deviceApprovals = new DeviceApprovals({
  // The code is there to compare. The notification only opens Noyau: Allow is pressed on the signed-in screen.
  notify: ({ id, device, address, code, profileId }) => push.send({ title: "New device wants to sign in", body: `${device} · ${address} · code ${formatCode(code)}. Open Noyau to allow or refuse it.`, kind: "waiting", tag: `device-approval-${id}`, url: "/" }, profileId, null, { everywhere: true }),
  audit: (action, details) => { void adminAudit.record({ actorId: details.profileId, action, targetId: details.profileId, details }); },
});
const signInGate = createSignInGate({
  devices: knownDevices, approvals: deviceApprovals, loginSessions, fromInternet, addressOf: (request) => visitorAddress(request, requestAddress(request)),
  isEnabled: () => authSettingsStore.get("deviceApproval")?.on !== false,
  notify: (profileId, entry, options) => reminders.notify(profileId, entry, options),
  credentials: [passkeyAuth, biometricAuth, apiTokens].map((service) => (profileId, ids) => service.revokeFrom(profileId, ids)),
});
const httpAuth = createHttpAuthService({
  accessToken, apiTokens, biometricAuth, buildGrantSecret, cancelPairings: (profileId) => extensionPairing.cancel(profileId),
  getSocketServers: () => [sockets, voiceSockets, sessionChangeSockets],
  forgetDevices: signInGate.forgetAll, enter: signInGate.enter, fromInternet, allowsRemoteKey: () => serverConfig.remoteAccessKey,
  // Never the key itself. One entry per route family and device type an hour: a client that retries must not fill the journal.
  onRemoteKey: remoteKeyJournal((details) => adminAudit.record({ actorId: null, action: "access-key.refused", details })),
  loginSessions, moduleOwned, moduleService, passkeyAuth, getPluginApiTokens: () => pluginApiTokens, plugins,
  getTelegramApiTokens: () => telegramApiTokens, telegramAllowed: (profileId) => Boolean(telegram.store.token(profileId)),
  primaryProfileId, profileActivity, profileService, signingSecret, store,
});
const { authenticated, grantedBuild, isAdminRequest, issueSession, signOutEverywhere, tokenMatches } = httpAuth;
const liveConnections = new LiveConnections({ isAllowed: httpAuth.connectionAllowed, sessionVisible: (profileId, id) => sessionVisible(profileId, id) });
loginSessions.onRevoke = () => liveConnections.sweep();


const app = express();
// Prevent case variants and trailing slashes from bypassing exact-path vault checks.
app.set("case sensitive routing", true);
app.set("strict routing", true);
// Allow more attempts per address, which families or offices can share, than per identity.
const loginThrottle = createLoginThrottle({ limit: 20 });
const identifierThrottle = createLoginThrottle({ limit: 5 });
const signupThrottle = createLoginThrottle({ limit: 5, windowMs: 60 * 60 * 1000 });
// No session and from the Internet: gets no version, certificate or address details.
const isStranger = (request) => fromInternet(request) && !authenticated(request);
const nativeWebSocketTickets = new NativeWebSocketTickets();
app.disable("x-powered-by");
app.use(requestIdMiddleware);
app.use(compressJson());
// Error bodies carry their catalog key and parameters: the interface shows them in the user's language.
app.use(errorKeys);
// Authenticate Noyau Connect requests with their local secret before checking the relay's public Host.
app.use(relayedRequestMiddleware(noyauHome));
// Check for DNS rebinding before handling any route; upgradeTerminal handles WebSockets separately.
app.use((request, response, next) => {
  if (request.noyauHome || hostAllowed(request.headers.host) || request.path.startsWith("/api/webhooks/")) return next();
  noteRefusedHost(request.headers.host);
  refuseHttp(response);
});
// Trust forwarded protocol, host, and address headers only from configured proxies.
if (serverConfig.behindProxy) app.set("trust proxy", serverConfig.trustProxy.split(",").map((item) => item.trim()).filter(Boolean));
app.use(heavyReadsInvalidation({ heavyReads }));
app.use(securityHeaders);
app.get(HTML_FRAME_PATH, htmlFrameHeaders);
// A signed path token opens the iframe without a session; a separate CSP blocks network access.
app.get("/plugin-frame/:token/*file", pluginFrameRoute({ service: plugins }));
app.use(httpsRedirect({ behindProxy: () => serverConfig.behindProxy, loopbackRequest, redirectTarget }));
app.use(activityTracker({ powerService }));
// Raw todo Markdown can exceed 32 KB, so only this route accepts the larger body.
const jsonBody = express.json({ limit: "32kb" });
const lentFrameBody = express.json({ limit: "2mb" });
const rawTodoBody = express.json({ limit: "4mb" });
const groceryBody = express.json({ limit: "512kb" });
// Notes can reach MAX_BODY (200,000 characters), so the default body limit is too small.
const notesBody = express.json({ limit: "1mb" });
const vaultBody = express.json({ limit: "4mb" });
const vaultImportBody = express.json({ limit: "16mb" });
// A system file (20 MB at most) sent as a string inside JSON.
const systemFileBody = express.json({ limit: "24mb" });
// Reports carry base64 file data in JSON, capped at 10 MB after decoding.
const trackingReportBody = express.json({ limit: `${Math.ceil(MAX_REPORT_BYTES * 1.4 / 1024 / 1024)}mb` });
// Image jobs allow up to eight 20 MB images encoded in base64.
const aiJobBody = express.json({ limit: "180mb" });
// Plugin archives may decode to 20 MB; plugin-specific routes use a 1 MB limit.
const pluginInstallBody = express.json({ limit: "28mb" });
const pluginRouteBody = express.json({ limit: "1mb" });
// Drive uploads arrive as base64 (10 MB of file at most).
const googleUploadBody = express.json({ limit: "15mb" });
app.use(todoStateGeneration({ todoRuntimeService }));
app.use((request, response, next) => (request.path.startsWith("/api/webhooks/") || request.path.startsWith("/api/peer/v1/") || request.path === "/v1" || request.path.startsWith("/v1/") || /^\/api\/skills(?:\/|$)/.test(request.path) ? (_request, _response, pass) => pass() : /^\/api\/(?:mobile\/)?groceries(?:\/|$)/.test(request.path) ? groceryBody : /^\/api\/notes(?:\/|$)/.test(request.path) ? notesBody : /^\/api\/projects\/[^/]+\/vault\/entries$/.test(request.path) && request.method === "POST" ? vaultBody : /^\/api\/projects\/[^/]+\/playbooks\/form\/[^/]+\/source$/.test(request.path) && request.method === "POST" ? vaultBody : /^\/api\/projects\/[^/]+\/vault\/import\/preview$/.test(request.path) && request.method === "POST" ? vaultImportBody : /^\/api\/extension\/(?:lend|handover)\/[^/]+\/frame$/.test(request.path) ? lentFrameBody : request.path === "/api/todos/raw" ? rawTodoBody : request.path === "/api/plugins/install/preview" ? pluginInstallBody : /^\/api\/plugins\/[^/]+\/(?:routes|device)(?:\/|$)/.test(request.path) ? pluginRouteBody : request.path === "/api/ai/jobs" && request.method === "POST" ? aiJobBody : /^\/api\/admin\/systems\/(?:preview|apply)$/.test(request.path) && request.method === "POST" ? systemFileBody : request.path === "/api/google/tools/drive_upload" ? googleUploadBody : /^\/api\/projects\/[^/]+\/tracking\/[^/]+\/reports$/.test(request.path) && request.method === "POST" ? trackingReportBody : jsonBody)(request, response, next));
// Remove built-in plugin routes when disabled or uninstalled, including public routes and callbacks.
app.use("/api", (request, response, next) => (plugins.routeAllowed(request.originalUrl.split("?")[0], { admin: true }) ? next() : response.status(404).json({ error: "Plugin disabled.", code: "plugin-disabled" })));
app.use("/v1", gateway.relay);
// Former phone surface of Courses, now the devices of noyau-groceries: same path and replies (TODO remove after store review 0.285).
app.use("/api/mobile/groceries", pluginDeviceRoutes({ service: plugins, pluginId: "noyau-groceries" }));
// Paired devices of plugins (permission devices): bearer token, only the routes each plugin opened to devices.
app.use("/api/plugins/:id/device", pluginDeviceRoutes({ service: plugins }));
// A bank's or an OAuth provider's return to a plugin (contributes.returns), and the former Budget callback path.
const pluginReturns = pluginReturnRoutes({ service: plugins });
app.get("/api/plugins/:id/return/*path", pluginReturns);
app.get("/api/finance/banking/callback", pluginReturns);
// Incoming webhooks authenticate by secret URL and, when required, an HMAC signature.
// Mounted before the session check; the review service is created further down, with the task reviewer.
app.use(GITHUB_WEBHOOK_PATH, prReviewWebhookRoutes({ service: { receive: (input) => prReviews.receive(input) } }));
app.use("/api/webhooks/telegram", telegramWebhookRoutes({ telegram }));
app.use("/api/webhooks", webhookReceiver({ automations }));
app.get(ONENOTE_CALLBACK, oneNoteCallback({ onenote }));
app.get(GOOGLE_CALLBACK_PATH, googleCallback({ connect: googleConnect }));
app.get(MCP_OAUTH_CALLBACK_PATH, mcpOAuthCallback({ oauth: () => mcpOAuth }));
// Before session checks, allow background apps to fetch alerts using just their device token.
// Login, passkey/biometric, signup, invitation, switch, setup and logout answer before the session check, so its CSRF filter
// never sees them: a page on another localhost port could sign the user out or into an attacker's account.
const AUTH_WRITE_ROUTES = /^\/api\/(?:auth(?:\/|$)|logout$|setup$)/;
app.use((request, response, next) => {
  if (SAFE_METHODS.has(request.method) || !AUTH_WRITE_ROUTES.test(request.path) || !crossSiteWrite(request)) return next();
  response.status(403).json({ error: "Request refused: it does not come from the Noyau interface.", code: "cross-site" });
});
// Same short lifetime as before, but each device now has its own revocable entry in loginSessions.
const openDeviceSession = async (request, response, profileId, method, { deviceId = null } = {}) => {
  const session = await signInGate.enter(request, response, profileId, { method, deviceId, ttlMs: SESSION_MAX_AGE_MS });
  profileActivity.touch(profileId, "login");
  return session;
};
app.use("/api/auth/passkey", passkeySessionRoutes({ service: passkeyAuth, profiles: profileService, secret: signingSecret, throttle: createLoginThrottle(), openSession: openDeviceSession }));
app.use("/api/auth/biometric", biometricSessionRoutes({ service: biometricAuth, profiles: profileService, secret: signingSecret, throttle: createLoginThrottle(), openSession: openDeviceSession }));
app.use("/api/auth/oidc", oidcPublicRoutes({ service: oidcAuth, secret: signingSecret, audit: adminAudit, throttle: createLoginThrottle(), openSession: openDeviceSession, waitFor: (request, profileId) => (signInGate.mustWait(request, profileId, "oidc") ? signInGate.wait(request, { profileId, method: "oidc" }) : null), secureCookie: (request) => Boolean(request.secure || request.protocol === "https") }));

app.use(authRoutes({ adminAudit, authSettings, authenticated, clearSetupCode: async () => { setupCode = null; await fs.rm(setupCodeFile, { force: true }).catch(() => {}); }, ensureProfileRuntime, exchangesKey: isAppOrPage, gate: signInGate, identifierThrottle, identifierThrottleKey: (...args) => knownDevices.throttleKey(...args), invitations, issueSession, loginAttempts, loginSessions, loginThrottle, oidcStatus: () => oidcAuth.publicStatus(), primaryProfileId, profileService, requestAddress, sendAvatar, setupCodeMatches, signOutEverywhere, signupThrottle, throttled, tokenMatches }));
app.use(deviceApprovalPublicRoutes({ gate: signInGate, issueSession, profileService }));
app.use(publicAssetRoutes({ appVersion, isStranger, backgroundAlerts, buildGrantSecret, clientVersion, clientVersionEntry: () => clientVersionCache.entry, easyAuthority: async () => easyAddress.authority(), fileAccess, grantedBuild, httpsOrigin, primaryProfileId, profileService, projectFilesService, projectImages, projectLogos, root, store }));

const isProbeAllowed = (request) => !isStranger(request) || probeKeyMatches(accessToken, request.headers[PROBE_KEY_HEADER]);
registerExposureProbe(app, { instanceId, isAllowed: isProbeAllowed });
// Wi-Fi pairing (docs/audits/wifi-pairing.md): the admin switches live with the other sign-in settings.
const wifiSettings = () => ({ visible: authSettingsStore.get("wifiVisible")?.on !== false, pairing: authSettingsStore.get("wifiPairing")?.on !== false });
const wifiSecureHost = () => process.env.NOYAU_HTTPS_HOST || host;
const wifiOnLan = () => Boolean(secureServer) && reachableLanAddresses(wifiSecureHost()).length > 0;
const wifiPairing = new WifiPairing({
  spki: serverKeyPin,
  enabled: () => wifiSettings().pairing,
  // Signed-in pages show the request at once; the notification reaches the owner's devices when no page is open.
  // It carries no code: the one to compare is read on the Noyau screen itself.
  notify: ({ device }) => void push.send({ title: "A phone asks to connect", body: `${device} is waiting. Open Noyau and type the last 3 digits it shows.`, kind: "waiting", tag: "wifi-pairing-request", url: "/" }, primaryProfileId, null, { everywhere: true }).catch(() => {}),
  audit: (action, details) => { void adminAudit.record({ actorId: details?.profileId || null, action, targetId: details?.profileId || null, details }); },
  // Same kind of entry as a remembered sign-in: listed and revocable in the account's devices and in Administration.
  issue: async (profileId, { device, ip, approvedBy }) => {
    const session = await signInGate.enter({ headers: {}, ip }, null, profileId, { remember: true, method: "wifi-pairing", device, approvedBy });
    profileActivity.touch(profileId, "login");
    const token = createSessionToken({ profileId, issuedAt: session.createdAt, sessionId: session.id }, signingSecret);
    return { token, profile: { ...profileService.getPublic(profileId), id: profileId }, expiresAt: session.expiresAt, sessionId: session.id };
  },
});
const wifiDiscovery = new WifiDiscovery({ instanceId });
// Advertise only if HTTPS listens on the LAN and the administrator enables Wi-Fi visibility.
const syncWifiDiscovery = () => (wifiSettings().visible && wifiOnLan() ? wifiDiscovery.start({ port: httpsPort }) : wifiDiscovery.stop());
// A Wi-Fi joined after startup starts the announce; a quiet failure (no multicast) is retried at the same pace.
setInterval(syncWifiDiscovery, 60_000).unref();
// The easy name answers on the network only while Noyau itself does; the minute timer follows networks that come and go.
const easyName = new EasyNameResponder();
const localName = process.platform === "darwin" ? new LocalName() : null;
/** @type {EasyPorts | null} made once the front door exists, on macOS only: Linux redirects the ports in the kernel */
let easyPorts = null;
const syncEasyName = async () => {
  const name = await easyAddress.refresh();
  // A Mac already called "noyau" answers to noyau.local by itself: announcing it too could make macOS rename the Mac.
  const isOwn = Boolean(name && localName) && await ownName() === name;
  easyName.sync(wifiOnLan() && !platform.isWsl() && !isOwn ? name : "");
  localName?.sync(isOwn ? "" : name);
  // macOS then gives the other devices its IPv6 addresses too, which Noyau does not serve.
  easyPorts?.sync(easyAddress.ports(), { isIpv6: !isOwn });
};
setInterval(() => void syncEasyName(), 60_000).unref();
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => { wifiDiscovery.stop(); easyName.stop(); localName?.stop(); });
registerWifiPairingPublicRoutes(app, { pairing: wifiPairing, address: requestAddress, available: () => Boolean(secureServer) && !serverConfig.behindProxy, allowLoopback: process.env.NOYAU_TEST_PAIRING_LOOPBACK === "1" });
// Pairing with another Noyau (docs/backup-design.md section 8). Its public side takes a pairing token or nothing.
const peers = createPeers({
  dataDir, workspaceRoot, instanceId, spki: serverKeyPin, backup: backupService,
  // Test servers of one machine reach each other on loopback, which is never one of the network's addresses.
  addresses: () => (process.env.NOYAU_TEST_PAIRING_LOOPBACK === "1" ? [{ host: "127.0.0.1", port }]
    : secureServer ? reachableLanAddresses(wifiSecureHost()).map((address) => ({ host: address, port: httpsPort })) : []),
  projects: () => Object.entries(projects.all()).map(([id, project]) => ({ id, name: project.name, root: project.rootPath })),
  uploadNames: () => uploadNames.all(), flush: () => flushAllStores(3000), notify: (entry) => reminders.notify(primaryProfileId, entry),
  audit: (action, details) => { void adminAudit.record({ actorId: null, action, targetId: null, details }); }, log: (message) => console.log(`[peer] ${message}`),
  hold: () => outgoing.engage(), onStandby: () => standDown(), stopAgents, unfinished: taken?.status === "failed" ? taken : null,
  outgoing, restart: () => restartForRestore(), restartable: async () => !testInstance && Boolean(platform.service.restartCommand?.()) && Boolean((await platform.service.status().catch(() => null))?.installed),
  signedIn: (engine) => engineSignedIn(engine, { providers: engineProviders, claudeAccounts }),
});
app.use(peerKeeperRoutes({ keeper: peers.keeper, member: peers.member, auto: peers.auto, address: requestAddress, available: () => Boolean(secureServer) && !serverConfig.behindProxy, allowLoopback: process.env.NOYAU_TEST_PAIRING_LOOPBACK === "1" }));
// Replaced while this server was off: its agents are stopped by now, what it did alone can be listed.
void peers.member.compare().catch(swallow("peer.compare"));
if (process.env.NOYAU_BACKUP !== "off") {
  // Just taken over, the other machines get their copies from this one at once, outgoing actions still paused.
  if (taken?.status === "taken") peers.schedule.start(); else outgoing.start("paired-copies", () => peers.schedule.start());
  peers.watch();
}
/** Another machine took over: the services that were started here stop with a restart. */
async function standDown() {
  noyauHome.close();
  await restartForRestore();
}
const extensionPairing = new ExtensionPairing({ apiTokens, audit: (action, details) => { void adminAudit.record({ actorId: details?.profileId || null, action, targetId: details?.tokenId || null, details }); } });
registerChromeExtensionPublicRoutes(app, {
  pairing: extensionPairing, throttle: createLoginThrottle({ limit: 10 }), requestThrottle: createLoginThrottle({ limit: 6 }), address: requestAddress,
  // Security exception: a pairing code goes to every device, the request may come from another machine than the one in use.
  notifyRequest: ({ code, name }) => push.send({ title: "Connect this browser?", body: `${name} asks to connect to Noyau. Code ${code}: approve only if your browser shows it.`, kind: "waiting", tag: "chrome-extension-request", url: "/?view=settings&section=chrome" }, primaryProfileId, null, { everywhere: true }),
});
app.use("/api/runners", runnerPublicRoutes({ service: runnerService, bundle: loadRunnerBundle, pin: runnerPin }));
// A provider's redirect lands here before the session check: its one-time state is the proof. Set once the vault exists.
let playbookOAuth = null;
app.get(PLAYBOOK_OAUTH_PATH, (request, response, next) => (playbookOAuth ? playbookOAuthCallback({ oauth: playbookOAuth })(request, response) : next()));

app.use("/api", async (request, response, next) => {
  if (!authenticated(request)) return request.remoteKeyRefused ? response.status(401).json({ error: REMOTE_KEY_REFUSED, code: "remote-key-refused" }) : request.apiTokenDenied ? response.status(403).json({ error: "This API token cannot access this action." }) : response.status(401).json({ error: "Unauthorized." });
  // SameSite=Strict cookies can cross ports on one host, so cookie-authenticated writes must originate in the UI.
  if (request.cookieAuthenticated && !SAFE_METHODS.has(request.method) && crossSiteWrite(request)) return response.status(403).json({ error: "Request refused: it does not come from the Noyau interface.", code: "cross-site" });
  try {
    const requestedId = request.headers["x-noyau-profile"] || request.query.profile;
    const profileId = request.masterAuthenticated ? (requestedId || request.sessionProfileId) : request.sessionProfileId;
    request.profile = profileService.resolve(profileId);
    if (request.profile.disabled) return response.status(403).json({ error: "Account disabled. Contact an administrator.", code: "profile-disabled" });
    if (request.profile.pending) return response.status(403).json({ error: "Your account is awaiting an administrator's approval.", code: "profile-pending" });
    if (!request.masterAuthenticated || !requestedId) profileActivity.touch(request.profile.id);
    request.profileRuntime = await ensureProfileRuntime(request.profile.id);
    void ensurePersonalCoreAgent(request.profile.id);
    if (!plugins.routeAllowed(request.originalUrl.split("?")[0], { admin: isAdminRequest(request) })) return response.status(404).json({ error: "Plugin disabled.", code: "plugin-disabled" });
    next();
  } catch (error) {
    next(error);
  }
});

app.use("/api", liveConnections.trackStreams);
app.use(lastingAccessAlerts({ gate: signInGate }));

const machineMemory = (profileId) => memoryStatus({
  memoryGuard,
  readResources: () => heavyReads.get(`memory-consumers|${profileId}`, () => systemResources.read({
    sessions: Object.entries(store.all()).map(([id, value]) => ({ id, name: sessionVisible(profileId, id) ? value?.name || id : "Private agent" })),
  }), { fresh: 10_000, maxStale: 60_000 }),
});
app.use(healthRoutes({ appVersion, backgroundTasks, clientErrors, crashFile, dataDir, engineUpdates, healthMonitor, isAdminRequest, machineMemory, root }));

// Agent tokens are deny-by-default (agent-route-policy.js): a prompt-injected agent never reaches admin, SSH keys, plugins,
// automations, server/exposure config, file grants or its account's credentials, even for an admin's agent.
app.use("/api", (request, response, next) => {
  if (!request.agentSessionId || agentRouteAllowed(request.method, request.originalUrl.split("?")[0])) return next();
  response.status(403).json({ error: "This action requires a signed-in person and is not available to agents.", code: "person-only" });
});

// Replaced by another machine: an agent, an API token or a program writes to no agent here; a person only once told.
app.use(["/api/sessions", "/api/threads", "/api/map"], async (request, response, next) => {
  if (SAFE_METHODS.has(request.method)) return next();
  const refused = await standbyRefusal(dataDir, { byPerson: isSignedInPerson(request) }).catch(next);
  if (refused) return response.status(409).json({ error: refused.message, code: refused.code });
  if (refused === null) next();
});

app.use("/api", handledChanges({ file: path.join(dataDir, "handled-changes.json") }));

const serveProjectFile = projectFileDownload({ dataDir, fileAccess, primaryProfileId, projectFilesService, projectVisible });
// A file grant is honoured by the download handler alone: GET /files/sort and any later route of the same shape never see it.
app.get("/api/projects/:id/files/:filename", (request, response, next) => (request.fileGrant ? serveProjectFile(request, response, next) : next()));

// Enforce administrator-granted access on mounted prefixes with strict, case-sensitive routing:
// This applies to vault, Chrome, Claude Design, and inter-agent tool calls from agents.
const GRANT_REFUSALS = {
  vault: "The vault is for administrators or accounts they allow.",
  chrome: "Chrome is for administrators or accounts they allow.",
  agentTools: "Inter-agent tools are for administrators or accounts they allow.",
};
const grantGate = (grant, applies = () => true) => (request, response, next) => {
  if (!request.profile || !applies(request) || profileService.can(request.profile.id, grant)) return next();
  response.status(403).json({ error: GRANT_REFUSALS[grant], code: "grant-required", grant });
};
const agentCaller = (request) => Boolean(request.agentSessionId || request.body?.callerSessionId || request.query?.callerSessionId);
// Agents retain their own memory even without access to inter-agent tools.
const ownMemory = (request) => {
  const match = /^\/([^/]+)\/memory(?:\/|$)/.exec(request.path);
  const self = request.agentSessionId ? store.get(request.agentSessionId) : null;
  if (!match || !self) return false;
  let target;
  try { target = decodeURIComponent(match[1]); } catch { return false; }
  return target === request.agentSessionId || target === self.agentId || Boolean(self.agentAliases?.includes(target));
};
app.use("/api/vault", grantGate("vault"));
app.use("/api/projects/:id/vault", grantGate("vault"));
app.use("/api/agent-tools/chrome", grantGate("chrome"));
app.use("/api/agent-tools/claude-design", grantGate("agentTools"));
app.use("/api/agent-tools/agents", grantGate("agentTools", (request) => agentCaller(request) && !ownMemory(request)));
app.use("/api/agent-tools/team", grantGate("agentTools", agentCaller));

app.use(isolatedAgentGate({ sessions: store, resolve: async (target, profileId) => {
  try { return await agentCommunication.resolve(target, { profileId }); }
  catch (error) {
    const archived = await agentRevival.find(target, { profileId });
    if (!archived) throw error;
    return { sessionId: archived.id, isIsolated: archived.isolated };
  }
} }));

// Engine hooks are called by local agents with the access key, not by account sessions.
// Account sessions could otherwise rewrite another agent's state or transcript.
// An isolated agent may use its own token to report the end of its turn; other calls require the master key.
app.use("/api/hooks", (request, response, next) => {
  if (request.masterAuthenticated) return next();
  if (request.path === "/notify" && request.method === "POST" && request.agentSessionId && request.body?.sessionId === request.agentSessionId) return next();
  // Its own context window only: the handler ignores rate limits from an agent token (they drive the machine's account switching).
  if (request.path === "/claude-statusline" && request.method === "POST" && request.agentSessionId && request.get("x-noyau-session-id") === request.agentSessionId) return next();
  response.status(403).json({ error: "Only agents on this machine can use this." });
});

// A passkey made by a device that is itself new proves nothing more than that device.
const isSettledPasskey = ({ profileId, passkeyId }) => { const made = passkeyAuth.deviceIdOf(profileId, passkeyId); return !made || !knownDevices.isYoung(profileId, made); };
const youngCheck = createIdentityCheck({ name: "young-device", profiles: profileService, passkeys: passkeyAuth, secret: accessToken, throttle: createLoginThrottle({ limit: 5 }), rp: relyingParty, accepts: isSettledPasskey });
const youngGuard = createYoungDeviceGuard({ gate: signInGate, devices: knownDevices, identityCheck: youngCheck });
app.use(deviceApprovalRoutes({
  youngGuard, youngCheck,
  approvals: deviceApprovals, gate: signInGate, isAdmin: isAdminRequest, adminAudit,
  isLocalCommand: (request) => Boolean(request.masterAuthenticated) && loopbackRequest(request) && !fromInternet(request),
  settings: { get: () => ({ enabled: authSettingsStore.get("deviceApproval")?.on !== false, reachable: noyauHome.status().enabled || EXPOSED_MODES.has(serverConfig.exposure) || Boolean(serverConfig.publicUrl) }), set: (on) => authSettingsStore.set("deviceApproval", { on }) },
  identityCheck: createIdentityCheck({ name: "device-approval", profiles: profileService, passkeys: passkeyAuth, secret: accessToken, throttle: createLoginThrottle({ limit: 5 }), rp: relyingParty, accepts: isSettledPasskey }),
}));
app.use(accountRoutes({ gate: signInGate, youngGuard, loginSessions, loginThrottle, loopbackApi, profileService, removeProfileEverywhere, requestAddress, signOutEverywhere, throttled, verifyPasswordAsync }));

// Owner-only: settings and sharing (PATCH /), deletion, archiving, guardrails and account bindings. Everything else is open to teammates with write access.
const OWNER_ONLY_ACTIONS = new Set(["", "archive", "restrictions", "autonomy", "claude-account", "claude-auto-switch", "codex-account", "engine-account", "claude-sign-in"]);
// Only owners can write: return 404 for hidden agents and 403 for visible agents owned by someone else.
app.use("/api/sessions/:id", (request, response, next) => {
  const id = request.params.id;
  if (["GET", "HEAD", "OPTIONS"].includes(request.method) || !validSessionId(id) || !store.get(id) || sessionOwned(request.profile.id, id)) return next();
  // Driving a shared agent (answer, stop, restart, change engine) only needs write access; settings, sharing and deletion stay with the owner.
  if (!OWNER_ONLY_ACTIONS.has(request.path.split("/")[1] || "") && sessionWritable(request.profile.id, id)) return next();
  // Pins are personal, so a reader may organize the thread; the thread route refuses the shared fields itself.
  if (request.path === "/thread" && sessionVisible(request.profile.id, id)) return next();
  const visible = sessionVisible(request.profile.id, id);
  response.status(visible ? 403 : 404).json({ error: visible ? "Only the agent owner can modify it." : "Agent not found." });
});
app.use("/api/sessions", toolActivityRoutes({ visible: (request, id) => validSessionId(id) && sessionVisible(request.profile.id, id), metadata: (id) => store.get(id), transcriptFile: (metadata) => agentTranscriptFile(metadata, handover), session: async (id) => (await tmux.list()).find((item) => item.id === id), claudeConfigDir: (accountId) => claudeAccounts.configFor(accountId), agentSkillsDir: (meta, id) => agentSkillsDirFor(meta?.agentId || id), files: new WorkspaceFiles(), models: () => mentionModels({ catalog: engineCatalog, providers: engineProviders }) }));

const vault = new VaultService({ dataDir });
vault.onWrite = (scope) => { if (scope.startsWith("project-")) void playbooks.vaultChanged(scope.slice("project-".length)).catch(swallow("playbooks.vault-change")); };
const sweepVaults = () => vault.sweepKept().catch(swallow("vault.sweep-kept", { repeatMs: HOURLY }));
setTimeout(sweepVaults, 6 * 60 * 1000).unref();
setInterval(sweepVaults, 24 * 60 * 60 * 1000).unref();
const ownerAccess = new ProjectOwnerAccess({ projects, projectVisible, primaryProfileId, store });
const vaultProject = (scope) => scope.replace(/^project-/, "");
const vaultOwner = (scope) => projects.get(vaultProject(scope))?.profileId || primaryProfileId;
const vaultWaiting = new VaultWaiting({
  ownerOf: vaultOwner,
  ask: (owner, scope) => void inboxNotify(owner, { kind: "agent", title: "Unlock your vault", body: "Some work is waiting for it. One unlock opens every vault that has the same password.", tag: `vault-unlock-${Date.now()}`, group: "vault-unlock", url: `/?view=projects&project=${encodeURIComponent(vaultProject(scope))}&tab=vault` }).catch(swallow("vault.ask-unlock")),
  isProject: (scope) => Boolean(projects.get(vaultProject(scope))),
  isAgent: (id) => sessionIdsOfAgent(id).length > 0,
  hasWork: (scope) => accessSetups.waitingForVault().some((setup) => setup.projectId === vaultProject(scope)),
  // Opened on a restored machine that is still paused: the work goes on once outgoing actions are on.
  resume: (scope, agents) => outgoing.start("vault-waiting", () => {
    void accessSetups.resumeVault(vaultProject(scope)).catch(swallow("access-setup.vault-resume"));
    void playbooks.vaultChanged(vaultProject(scope)).catch(swallow("playbooks.vault-unlock"));
    for (const id of agents.map((agent) => sessionIdsOfAgent(agent)[0]).filter(Boolean)) void threadService.send(vaultOwner(scope), id, { message: "[Noyau] The vault of this project is open: go on where it stopped you.", full: true, callerName: "Noyau" }).catch(swallow("vault.resume-agent"));
  }),
});
// The inbox drops a tag it already holds: each request has its own, and the group keeps a single item.
setInterval(() => { if (!outgoing.held()) vaultWaiting.remind(); }, 15 * 60_000).unref();
vault.onUnlock = (scope) => { if (scope.startsWith("project-")) vaultWaiting.opened(scope); };
const vaultTransfer = new VaultTransfer({ vault, audit: ({ profileId, action, projectId, details }) => adminAudit.record({ actorId: profileId, action, targetId: projectId, details }) });
const vaultBackup = new VaultBackup({ vault, audit: ({ profileId, action, projectId, details }) => adminAudit.record({ actorId: profileId, action, targetId: projectId, details }) });
app.use(vaultRoutes({ vault, transfer: vaultTransfer, backup: vaultBackup, passkeys: passkeyAuth, relyingParty, ownerAccess, secretsProtected: (meta) => guardrailsOf(meta).secrets, waiting: vaultWaiting }));
app.use(googleRoutes({ connect: googleConnect, tools: googleTools, store, ownedProjects: (profileId) => Object.entries(projects.all()).filter(([, project]) => ownerAccess.ownedBy(project, profileId)).map(([id, project]) => ({ id, name: project.name || id })) }));
const pluginAgentDeps = {
  plugins, isAdmin: (profileId) => profileService.isAdmin(profileId),
  audit: (actorId, action, targetId, details) => adminAudit.record({ actorId, action, targetId, details }),
  notify: (profileId, entry) => reminders.notify(profileId, entry),
};
const agentPlugins = await new AgentPlugins({ ...pluginAgentDeps, file: path.join(dataDir, "plugins", "agent-access.json") }).load();
const pluginUpdates = await new PluginUpdates({
  ...pluginAgentDeps, file: path.join(dataDir, "plugins", "updates.json"), run: (work) => agentPlugins.run(work),
  adminIds: () => plugins.adminIds(), isCheckAllowed: () => updateChecker.settings().enabled,
}).load();
pluginUpdates.start();
const pluginConnections = new ConnectRequests({
  ...pluginAgentDeps, vault, canUseVault: (profileId) => profileService.can(profileId, "vault"),
  agentProject: (profileId, agentId) => {
    const meta = store.get(agentId);
    const project = ownerAccess.callerProject({ profile: { id: profileId } }, meta, "This agent is not attached to a project of its owner: each project has its own Vault.");
    return { id: meta.projectId, name: project.name, scope: vaultScope(meta.projectId), isProtected: guardrailsOf(meta).secrets };
  },
  visibleProjects: (profileId) => Object.entries(projects.all()).filter(([id]) => projectVisible(profileId, id)).map(([id, { name }]) => ({ id, name: name || id })),
});
// What waits for a service hears of it however it was connected.
plugins.onConnection = async ({ plugin, connection, projectId, profileId }) => {
  if (!projectId || !projectVisible(profileId, projectId)) return;
  pluginConnections.connected({ profileId, plugin, service: connection.id, projectId });
  if (connection.create) await playbooks.keyConnected({ projectId, plugin, service: connection.create });
};
app.use(agentPluginRoutes({ access: agentPlugins, updates: pluginUpdates, connections: pluginConnections, store }));

// Playbooks: the founder drives runs from the interface; agents only read their project's runs and move their own steps.
const playbookCaller = (request) => {
  const { id, meta } = ownerAccess.agentCaller(request);
  ownerAccess.callerProject(request, meta, "This agent is not attached to any project: each project has its own playbooks.");
  return { projectId: meta.projectId, agentId: id, name: meta.name || id };
};
playbookOAuth = new PlaybookOAuth({
  vault, redirect: playbookOAuthRedirect,
  onConnected: async ({ projectId, runId, itemId }, credentials) => {
    if (itemId === "youtube-comments" && credentials?.accessToken) {
      await youtubeCommentSender.connect(projectId, credentials).catch(swallow("comments.youtube-seal"));
    }
    await playbooks.serial(projectId, async () => playbooks.inventory(playbooks.owned(projectId, runId))).catch(swallow("playbooks.oauth-inventory"));
  },
});
// "Create it for me": an agent creates a service's key in the founder's Chrome, for a playbook run or a plugin.
// This computer first: the owner's click gives the screen to the one agent it starts, so no permission of the project counts
// here. A paired Chrome else.
const keyBrowsers = async (profileId) => {
  await helperPermissions?.refresh();
  let missing = missingPiece({ availability: screenControl.availability(), isOwner: profileId === primaryProfileId, isAllowed: true, permissions: helperPermissions?.current() });
  const silence = missing ? null : screenControl.silence();
  if (silence) missing = { code: "screenSilent", action: "computer", message: silence };
  return { computer: !missing, chrome: lentTabs.extensionReachable(profileId), missing };
};
const accessSetups = await new AccessSetupService({
  file: path.join(dataDir, "access-setups.json"), vault, vaultScope, scriptDir: path.join(root, "scripts"),
  deps: {
    project: (id) => projects.get(id),
    browsers: keyBrowsers,
    probe: () => screenControl.probe(),
    grantScreen: async (agentId, setupId) => { for (const id of sessionIdsOfAgent(agentId)) await playbookScreen.mark(id, setupId); },
    // allow, not mark: the right was taken back, and one the founder turned off stays off.
    regrantScreen: async (agentId, setupId) => {
      const ids = sessionIdsOfAgent(agentId);
      if (ids.some((id) => screenControl.isPaused(id))) return "paused";
      return (await Promise.all(ids.map((id) => playbookScreen.allow(id, setupId)))).some(Boolean) && screenControl.isMasterOn() ? true : "off";
    },
    releaseScreen: async (agentId, setupId) => { for (const id of sessionIdsOfAgent(agentId)) await playbookScreen.takeBack(id, setupId); },
    // Who turned it off: the master switch of this computer, or this agent's own.
    screenOff: (agentId) => (!screenControl.isMasterOn() ? "computer" : sessionIdsOfAgent(agentId).some((id) => store.get(id)?.screenControl === false && !screenControl.isPaused(id)) ? "agent" : null),
    startAgent: (profileId, input) => threadService.start(profileId, { ...input, full: true, callerName: "Noyau" }),
    sendAgent: (profileId, id, message) => threadService.send(profileId, id, { message, full: true, callerName: "Noyau" }),
    stopAgent: (profileId, id) => threadService.stop(profileId, id, { full: true }),
    agentAlive: (id) => sessionIdsOfAgent(id).length > 0,
    needsLink: async ({ projectId }, origin) => origin.kind === "playbook" && playbooks.needsLink(projectId, origin.run, origin.access),
    deliver: async ({ profileId, projectId }, origin, use, result) => {
      if (origin.kind === "playbook") {
        const link = playbooks.linker(projectId, origin.run, origin.access);
        let linked = {};
        if (link) await use(async (value) => { linked = await link(value); });
        await playbooks.recordAccess(projectId, origin.run, origin.access, { ...result, ...linked });
        return { ok: true };
      }
      let outcome = { ok: false, error: null };
      await use(async (value) => { outcome = await plugins.offerSecret(origin.plugin, origin.connection, value, { profileId, admin: profileService.isAdmin(profileId), projectId }); });
      return outcome;
    },
    notify: ({ status, error, origins }, { id, projectId, profileId, service }) => {
      if (status === "vault-locked") return vaultWaiting.add(vaultScope(projectId));
      const { name } = accessService(service);
      const text = { connected: [`${name} is connected`, "The key works. It is in the project's vault."], failed: [`${name} is not connected`, error] }[status];
      if (!text) return null;
      const [origin] = origins;
      const url = origin.kind === "playbook" ? `/?view=playbooks&project=${encodeURIComponent(projectId)}&run=${encodeURIComponent(origin.run)}` : `/?view=${encodeURIComponent(`plugin:${origin.plugin}/${plugins.entry(origin.plugin)?.manifest?.contributes?.views?.[0]?.id || ""}`)}`;
      return inboxNotify(profileId, { kind: "agent", title: text[0], body: text[1], tag: `access-setup-${id}-${status}`, url });
    },
  },
}).load();
for (const setup of accessSetups.waitingForVault()) vaultWaiting.add(vaultScope(setup.projectId));
// The live sessions of an agent: an engine switch or a restart gives it another one that names it.
function sessionIdsOfAgent(agentId) {
  return Object.entries(store.all()).filter(([id, meta]) => !meta?.archived && (id === agentId || meta?.agentId === agentId || (meta?.agentAliases || []).includes(agentId) || meta?.migratedFrom === agentId)).map(([id]) => id);
}
function agentNames(sessionId) { const meta = store.get(sessionId); return [sessionId, meta?.agentId, meta?.migratedFrom, ...(meta?.agentAliases || [])].filter(Boolean); }
const isCreatingKey = (sessionId) => agentNames(sessionId).some((id) => accessSetups.isCreating(id, store.get(sessionId)?.projectId));
app.use("/api/agent/access-setups", agentAccessSetupRoutes({
  setups: accessSetups,
  caller: (request) => { const { projectId, agentId } = playbookCaller(request); return { projectId, names: agentNames(agentId) }; },
}));
app.use("/api", accessSetupRoutes({
  setups: accessSetups, ownerProject: (request) => ownerAccess.requireOwner(request), canUseVault: (profileId) => profileService.can(profileId, "vault"),
  browsers: keyBrowsers,
  profilesOf: (projectId) => playbooks.provenProfiles(projectId),
  loginsOf: async (projectId, origin) => (origin.kind === "playbook" ? playbooks.accessLogins(projectId, origin.run, origin.access) : []),
  originOf: (projectId, profileId, { run, access, plugin, connection }, service) => {
    if (run) {
      const { item } = playbooks.accessItem(projectId, String(run), String(access));
      if (item.create !== service) throw Object.assign(new Error("This access has no key to create."), { statusCode: 400 });
      return { kind: "playbook", run: String(run), access: item.id };
    }
    const id = String(plugin || "");
    const declared = plugins.entry(id)?.manifest?.contributes?.connections?.find((item) => item.id === connection);
    if (declared?.create !== service || !plugins.availableTo(id, { admin: profileService.isAdmin(profileId) })) throw Object.assign(new Error("This plugin has no key to create for this service."), { statusCode: 404 });
    return { kind: "plugin", plugin: id, connection: declared.id };
  },
}));
app.use("/api/agent/playbooks", agentPlaybookRoutes({ playbooks, callerProject: playbookCaller, oauth: playbookOAuth, vaultScope, brandImages: playbookBrandImages }));
// "À valider" queue: approving closes the linked step; a refusal or a comment goes back to the agent that submitted.
const tellReviewer = (profileId, item, message) => item.createdBy?.agentId && store.get(item.createdBy.agentId)
  ? threadService.send(profileId, item.createdBy.agentId, { message: `${message}\nFeedback: node ${playbooks.scriptPath} comments ${item.id}; then applied ${item.id} once addressed.`, full: true, callerName: "Review queue" })
  : null;
app.use("/api/agent/comments", agentCommentRoutes({ comments, callerProject: playbookCaller }));
app.use("/api/comment-actions", commentActionRoutes({
  notices: sendNotices,
  mayComment: (profileId) => Object.entries(projects.all()).some(([id, project]) => (project.profileId || primaryProfileId) === profileId && comments.answersAlone(id)),
}));
const ownsProjectBrowser = (projectId, profileId) => {
  const project = projects.get(projectId);
  return Boolean(project) && (project.profileId || primaryProfileId) === primaryProfileId && profileId === primaryProfileId;
};
const projectBrowserChange = new ProjectBrowserChange({
  browsers: projectBrowsers, comments, isOwner: ownsProjectBrowser,
  projectName: (projectId) => projects.get(projectId)?.name || "",
  computerMissing: () => {
    const availability = screenControl.availability();
    const missing = missingPiece({ availability, isOwner: true, isAllowed: true, permissions: helperPermissions?.current() });
    return missing && { ...missing, reason: availability.reason || null, isUnavailable: !availability.available };
  },
});
app.use("/api", projectBrowserRoutes({
  browsers: projectBrowsers, comments, change: projectBrowserChange,
  ownerProject: (request) => {
    ownerAccess.requireOwner(request);
    const projectId = request.params.id;
    if (!ownsProjectBrowser(projectId, request.profile.id)) throw Object.assign(new Error("A project's browser is reserved for the computer owner."), { statusCode: 403 });
    return projectId;
  },
}));
const commentAccounts = (projectId, profileId, senders) => listCommentAccountCandidates({
  projectId, profileId: profileId || primaryProfileId, admin: profileService.isAdmin(profileId), senders, plugins,
  findLinks: (id, hosts) => findProjectLinks(projectImages.roots(id), hosts),
});
app.use("/api", commentRoutes({
  comments,
  readProject: (request) => requireProject(request, "read"),
  ownerProject: (request) => ownerAccess.requireOwner(request),
  listAccounts: (projectId, request, senders) => commentAccounts(projectId, request.profile?.id, senders),
}));
// An agent prepares a change of settings, its owner applies it with one tap in the conversation.
const changeRequests = await new ChangeRequests({
  file: path.join(dataDir, "change-requests.json"),
  kinds: {
    comments: new CommentChange({ comments, listAccounts: async (projectId, profileId) => (await commentAccounts(projectId, profileId, comments.view(projectId).senders)).accounts }),
    playbook: new PlaybookChange({ playbooks, project: (id) => projects.get(id), publishing: (projectId) => publishingAlone(comments, projectId) }),
    browser: projectBrowserChange,
    social: new SocialChange({
      plugins, isAdmin: (profileId) => profileService.isAdmin(profileId),
      listAccounts: async (projectId, profileId) => (await readPluginSocialAccounts({ plugins, projectId, profileId, admin: profileService.isAdmin(profileId) })).socialAccounts,
    }),
  },
  agentProject: (profileId, agentId) => {
    const meta = store.get(agentId);
    const project = ownerAccess.callerProject({ profile: { id: profileId } }, meta, "This agent is not attached to a project of its owner: it can only ask to change its own project.");
    return { id: meta.projectId, name: project.name || meta.projectId };
  },
  agentKey: (id) => store.get(id)?.agentId || id,
  personName: (profileId) => profileService.get(profileId)?.name || "",
  audit: pluginAgentDeps.audit, notify: pluginAgentDeps.notify,
}).load();
app.use(changeRequestRoutes({ requests: changeRequests, store }));
// The owner's own words in the app, in this agent's conversation: what another person or agent sends there counts for nothing.
const onPersonMessage = (request, sessionId, profileId) => {
  if (!isSignedInPerson(request) || (store.get(sessionId)?.profileId || primaryProfileId) !== profileId) return;
  void changeRequests.personWrote(sessionId).catch(swallow("change-requests.message"));
};
app.use("/api/agent/reviews", agentReviewRoutes({
  reviews, callerProject: playbookCaller,
  linkStep: ({ projectId, runId, stepId }) => playbooks.setStep(projectId, runId, stepId, { state: "waiting", by: "agent" }),
  onSubmitted: ({ projectId, agentId, item }) => waitingAlerts.review(agentId, item, `/?view=playbooks&project=${encodeURIComponent(projectId)}`),
}));
app.use(secretAccessRoutes({
  reviews, callerProject: playbookCaller,
  secretsProtected: (agentId) => guardrailsOf(store.get(agentId)).secrets,
  notify: ({ projectId, agentId, item }) => {
    const ownerId = projects.get(projectId)?.profileId || primaryProfileId;
    void inboxNotify(ownerId, { kind: "agent", title: "Your OK is needed", body: `${store.get(agentId)?.name || "An agent"} asks to read this project's secrets: ${item.text.slice(0, 160)}`, group: `agent:${agentId}`, url: "/?view=playbooks" }).catch(swallow("secret-access.notify"));
  },
}));
const restartWithNewSettings = async (id) => {
  const entry = store.get(id);
  if (!entry || !["claude", "claude-design"].includes(entry.assistant)) return;
  await tmux.restartAgent({ id, assistant: entry.assistant, cwd: entry.cwd, threadId: entry.agentSessionId, yolo: permissionModeOf(entry) === "full" });
};
app.use("/api", reviewRoutes({
  reviews,
  readProject: (request) => requireProject(request, "read"),
  ownerProject: (request) => ownerAccess.requireOwner(request),
  onComment: ({ profileId, item, comment }) => item.status === "pending" && tellReviewer(profileId, item, `Commentaire du fondateur sur « ${item.title} » (${item.id}) : ${comment.text}`),
  onDecided: async ({ profileId, projectId, item }) => {
    if (await applySecretAccessDecision({ item, store, restart: restartWithNewSettings, send: async (id, message) => tmux.deliverWhenReady(id, message) })) return;
    const approved = item.status === "approved";
    if (item.runId && item.stepId) await playbooks.setStep(projectId, item.runId, item.stepId, { state: approved ? "done" : "doing", by: "founder", note: approved ? `Approved: ${item.title}` : `Rejected: ${item.title}` }).catch(swallow("playbooks.setStep"));
    if (!approved) await tellReviewer(profileId, item, `The founder rejected "${item.title}" (${item.id}). Rework it according to the comments, then submit it again with review --id ${item.id}.`);
  },
}));
// The account form's AI texts and pictures (the runner and the workers are declared below).
const playbookWriter = createPlaybookWriter({
  proxyUrl: LLM_PROXY_URL,
  engines: (profileId) => quotaSwitchService.reviewerEngines({ assistant: null, profileId }),
  // Short texts: the light model is enough on Claude; the other engines keep their own default.
  run: ({ engine, prompt }) => taskReviewer.run({ engine, model: engine.startsWith("claude") ? "haiku" : null, prompt }),
  describe: (projectId) => projects.get(projectId)?.description || "",
  log: (message) => console.warn(message),
});
app.use("/api", playbookRoutes({
  writer: playbookWriter, imageAi: createPlaybookImageAi({ workers: () => aiWorkers }),
  playbooks, playbookEvals, vault, vaultToken, vaultScope, cloudflareCache: playbookCloudflare,
  agentBrowser: async (recorded) => {
    const running = await tmux.list().catch(() => []);
    // The run keeps the id it was given; an engine switch or a restart moved the agent to a session that names it.
    const names = (id, meta) => id === recorded || meta?.agentId === recorded || (meta?.agentAliases || []).includes(recorded) || meta?.migratedFrom === recorded;
    const liveId = running.map((item) => item.id).find((id) => names(id, store.get(id)));
    const sessionId = liveId || (store.get(recorded) ? recorded : Object.keys(store.all()).find((id) => names(id, store.get(id)) && !store.get(id)?.archived));
    const entry = sessionId ? store.get(sessionId) : null;
    if (!entry) return null;
    // working / waiting / idle, as the agent list shows it: the run's live card says it plainly.
    const session = running.find((item) => item.id === sessionId);
    const pane = session ? await tmux.capture(sessionId).catch(() => "") : "";
    const agentState = session ? agentStatus(session, entry, promptWatcher.isWaiting(sessionId), Date.now(), pane) : null;
    const status = agentState ? { state: agentState.state || "unknown", label: agentState.label || "", detail: agentState.detail || "" } : { state: "stopped", label: "", detail: "" };
    const lent = lentTabs.get(sessionId);
    const live = lent || missionBrowsers.get(sessionId);
    const state = live?.state?.() || null;
    // The last thing the agent did, for the run's activity line: what and where, never what was typed.
    const step = state?.steps?.at(-1) || null;
    const activity = step ? maskForAgent(sessionId, { action: step.action, actor: step.actor, url: step.target || step.url || "", name: step.name || "", key: step.key || "", atMs: step.atMs }) : null;
    // takenOver: the founder took the browser without an ask, so the agent waits for the hand-back.
    const takenOver = Boolean(state && state.controller === "user" && !state.handover && !state.ask);
    const onScreen = screenControl.get(sessionId);
    const screen = onScreen ? { controller: onScreen.controller, ask: Boolean(onScreen.ask) } : null;
    return { sessionId, name: entry.name || "", screen, open: Boolean(live), inChrome: Boolean(lent), takenOver, status, approval: state?.approval || null, page: state ? { url: state.url || "", title: state.title || "" } : null, activity, ask: browserAskOf(sessionId) };
  },
  brandImages: playbookBrandImages,
  readProject: (request) => requireProject(request, "read"),
  ownerProject: (request) => ownerAccess.requireOwner(request),
}));

// Shared AI workers: agents drop jobs, Noyau picks the worker (GPU PC, local, agy as fallback).
const aiWorkers = new AiWorkers({ dataDir, defaultProfileId: () => primaryProfileId });
outgoing.start("ai-workers", () => aiWorkers.start());
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => aiWorkers.stop());
app.use(aiWorkerRoutes({ aiWorkers, sessions: store, projects, isAdmin: (profileId) => profileService.isAdmin(profileId), validSessionId, sessionOwned, svgSandbox: SVG_SANDBOX }));
app.use("/api/auth/passkeys", noApiToken, passkeyManageRoutes({ service: passkeyAuth, profiles: profileService, secret: accessToken, signingSecret, throttle: createLoginThrottle(), deviceOf: signInGate.deviceOf, beforeRemoval: youngGuard.beforeRemoval }));
app.use(authDeviceRoutes({
  youngGuard,
  deviceOf: signInGate.deviceOf,
  apiTokens, biometricAuth, enrollThrottle: createLoginThrottle(), requestAddress,
  identityCheck: createIdentityCheck({ name: "api-token", profiles: profileService, passkeys: passkeyAuth, secret: accessToken, throttle: createLoginThrottle({ limit: 5 }), rp: relyingParty }),
}));
// Taken over without an ask, then handed back: the agent waited on this message and reads the page again before acting.
const tellBrowserHandedBack = (sessionId, url) => {
  const entry = store.get(sessionId);
  if (!entry) return null;
  const message = `[Noyau] The founder handed the browser back to you${url ? ` on ${maskForAgent(sessionId, url)}` : ""}. Read the page again (noyau-browser read) before acting: they may have filled fields or moved on. Go on from that state: do not start over or redo what they did.`;
  return threadService.send(entry.profileId || primaryProfileId, sessionId, { message, full: true, callerName: "Noyau" }).catch(swallow("browser.handBack"));
};
// An agent waits for a site to be allowed in the user's Chrome: the phone rings and opens the run (or the agent).
function notifySiteApproval(tab, site) {
  const run = playbooks.runOfAgent(tab.sessionId);
  const entry = store.get(tab.sessionId);
  const url = run ? `/?view=playbooks&project=${encodeURIComponent(run.projectId)}&run=${encodeURIComponent(run.id)}&browser=1` : `/?session=${encodeURIComponent(tab.sessionId)}`;
  void inboxNotify(tab.profileId || entry?.profileId, { kind: "agent", title: "Your OK is needed", body: `${entry?.name ? `${entry.name}: ` : ""}allow ${site} in your Chrome`, group: `agent:${tab.sessionId}`, url }).catch(swallow("lent-tabs.notify-approval"));
}
const lentTabs = new LentTabs({ onHandBack: tellBrowserHandedBack, onApproval: notifySiteApproval, blockedPorts: [port, httpsPort].filter(Boolean), pairedTokens: (profileId) => apiTokens.list(profileId).filter((token) => token.scope === "extension" && !token.expired).map((token) => token.id), pairedBrowsers: (profileId) => apiTokens.list(profileId).filter((token) => token.scope === "extension" && !token.expired), audit: (action, details) => { void adminAudit.record({ actorId: details?.profileId || null, action, targetId: details?.sessionId || null, details }); } });
registerChromeExtensionRoutes(app, { deviceOf: signInGate.deviceOf, pairing: extensionPairing, apiTokens, profileUploadDir, sessionWritable, store, appVersion, onRevoke: (tokenId) => lentTabs.stopForToken(tokenId), seesRequestCodes: (request) => request.profile?.id === primaryProfileId });
const allowedSites = new AllowedSites({ file: path.join(dataDir, "chrome-allowed-sites.json") });
registerLentTabRoutes(app, { lentTabs, sessionWritable, allowedSites });
const browserInstaller = new BrowserInstaller({ pairing: extensionPairing, lentTabs, apiTokens, serverOrigin: `${process.env.NOYAU_TLS_CERT && !serverConfig.behindProxy ? "https" : "http"}://127.0.0.1:${port}`, audit: (action, details) => { void adminAudit.record({ actorId: details?.profileId || null, action, targetId: details?.browser || null, details }); } });
// The accounts this person's agents run on, as last checked: nothing is asked of Claude Code here, the page polls it.
async function claudeChromeAccounts(profileId) {
  const owned = new Set(claudeAccounts.list().filter((account) => account.enabled !== false && (account.profileId || primaryProfileId) === profileId).map((account) => account.id));
  const views = claudeAccountQuotas.view().filter((view) => owned.has(view.id) || view.id === "primary");
  return Promise.all(views.map(async (view) => ({ id: view.id, name: view.name, chrome: claudeAccountChrome(view, await lacksChrome(view.id)) })));
}
registerChromeAgentRoutes(app, { allowedSites, installer: browserInstaller, extensionZip, lentTabs, pairing: extensionPairing, installed: installedAssistants, claudeChrome: () => process.env.NOYAU_CLAUDE_CHROME !== "0", claudeAccounts: claudeChromeAccounts, codexConfigFile: path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml"), isPrimary: (request) => request.profile?.id === primaryProfileId });
app.use("/api/gateway", noApiToken, gateway.api);

// MCP tools call back into this API over loopback with the caller's own credentials.
// Modules this account sees: Projects, Tasks, Notes at the core; Calendar, Groceries, Budget depending on their plugin.
function profileModules(request) {
  const admin = isAdminRequest(request);
  return { ...applyModuleRoles(resolveModules(featureStore.get("modules")), featureStore.get("moduleRoles"), admin), ...plugins.legacyFlags({ admin }) };
}

// Former module paths (/api/calendar/…) now answered by the catalogue plugin (TODO remove after store review 0.285).
app.use("/api/groceries", legacyGroceriesRoutes({ service: plugins, isAdmin: isAdminRequest }));
app.use("/api", legacyPluginRoutes({ service: plugins, isAdmin: isAdminRequest }));
app.use("/api/plugins", pluginRoutes({ service: plugins, isAdmin: isAdminRequest, audit: (request, action, targetId, details) => adminAudit.record({ actorId: request.profile.id, action, targetId, details }) }));

// One request to this server over the loopback, same front door as a client: HTTPS with its certificate, plain HTTP otherwise.
// `body` is already encoded (JSON text or bytes); the reply is parsed as JSON and a 4xx/5xx rejects with its message.
function loopbackCall(method, apiPath, { headers, body = null, contentType = "application/json", timeoutMs = 60_000 }) {
  return new Promise((resolve, reject) => {
    const payload = method === "GET" || body == null ? null : body;
    const outgoing = (secureServer ? https : http).request({
      host: "127.0.0.1", port, path: apiPath, method, rejectUnauthorized: false, timeout: timeoutMs,
      headers: payload ? { ...headers, "content-type": contentType, "content-length": Buffer.byteLength(payload) } : headers,
    }, (incoming) => {
      const chunks = [];
      incoming.on("data", (chunk) => chunks.push(chunk));
      incoming.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = {};
        try { json = text ? JSON.parse(text) : {}; } catch { json = { error: text.slice(0, 200) }; }
        if (incoming.statusCode >= 400) reject(Object.assign(new Error(json.error || `Noyau: error ${incoming.statusCode}`), { statusCode: incoming.statusCode }));
        else resolve(json);
      });
    });
    outgoing.on("timeout", () => outgoing.destroy(new Error("Noyau: timed out")));
    outgoing.on("error", reject);
    if (payload) outgoing.write(payload);
    outgoing.end();
  });
}

function loopbackApi(request) {
  const label = request.apiTokenName ? `MCP · ${request.apiTokenName}` : "MCP";
  const headers = { "x-noyau-caller": label, "x-noyau-caller-name": label };
  if (request.headers.authorization) headers.authorization = request.headers.authorization;
  else if (request.headers.cookie) headers.cookie = request.headers.cookie;
  if (request.masterAuthenticated && request.profile?.id) headers["x-noyau-profile"] = request.profile.id;
  return (method, apiPath, body) => loopbackCall(method, apiPath, { headers, body: body === undefined ? null : JSON.stringify(body) });
}
// Internal ctx.noyau calls use a signed plugin, profile, and route token, not the master key or X-Noyau-Profile.
const pluginApiTokens = createPluginApiTokens();
function pluginLoopback({ pluginId, profileId, name }, method, apiPath, body) {
  const headers = pluginLoopbackHeaders(pluginApiTokens, { pluginId, profileId, pluginName: name, method, path: apiPath });
  return loopbackCall(method, apiPath, { headers, body: body === undefined ? null : JSON.stringify(body), timeoutMs: 20_000 });
}
const mcpService = createMcpService({ version: appVersion, toolAllowed: (name, context) => plugins.toolAllowed(name, context), pluginTools: plugins });
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => plugins.stopAll());
app.use("/api/threads", threadRoutes({ threads: threadService }));
app.use(telegramRoutes({ telegram }));
app.use("/api/automations", automationRoutes({ automations, detected: (profileId) => agentMap.automations({ visibleProjects: scopedProjects(profileId) }) }));
// Plans: one board task and one agent per part; quota and tasks are read lazily, their services start further down.
const PLAN_ENGINES = ["claude", "codex", "antigravity"];
async function planEngines(profileId) {
  const quotas = quotaSwitchService.hostQuotas(profileId, providerState.get("codex"));
  const disabled = adminDisabledEngines();
  const ids = [...PLAN_ENGINES, ...GENERIC_ENGINES].filter((id) => installedAssistants[id] === true && !disabled.includes(id));
  return Promise.all(ids.map(async (id) => {
    const capacity = engineCapacity(quotas, id);
    const { models = [] } = await engineCatalog.options(id).catch(() => ({}));
    return { id, ...capacity, models: models.slice(0, 12).map((model) => ({ id: composeModel(model, null), label: model.label })), heavyModel: id === "claude" ? models.find((model) => /opus/i.test(model.id))?.id || null : null };
  }));
}
const plans = new PlanService({
  file: path.join(dataDir, "plans.json"),
  planner: (messages) => localLlm.chat(messages, { maxTokens: 700, temperature: 0.1 }),
  engines: planEngines,
  quotas: (profileId) => quotaSwitchService.hostQuotas(profileId, providerState.get("codex")),
  tasks: {
    create: async (profileId, { text, projectId }) => (await (await ensureProfileRuntime(profileId)).todoService.add({ text, projectId, kind: "agent", author: "Plan", links: { type: "feature" } })).todo,
    // inReview: the board's review column may carry a custom id.
    get: async (profileId, id) => {
      const todo = (await (await ensureProfileRuntime(profileId)).todoService.list()).todos.find((item) => item.id === id);
      if (!todo) return null;
      const { review } = await taskLifecycle.statuses(profileId);
      return { ...todo, inReview: Boolean(review) && todo.status === review };
    },
    start: async (profileId, id, sessionId) => {
      const service = (await ensureProfileRuntime(profileId)).todoService;
      const todo = (await service.list()).todos.find((item) => item.id === id);
      if (todo) await taskLifecycle.take(service, profileId, todo, sessionId);
    },
  },
  threads: threadService,
  notify: async (profileId, { kind, plan, summary }) => {
    const counts = summary ? `${summary.done.length} done, ${summary.failed.length} failed, ${summary.open.length} left` : "a part needs you";
    const title = { morning: "Overnight run", finished: "Plan finished", attention: "Plan needs you" }[kind] || "Plan";
    const level = kind === "attention" ? "action" : summary?.failed.length ? "alert" : "info";
    await inboxNotify(profileId, { kind: "plan", level, title: `${title}: ${plan.title}`, body: counts, group: `plan-${plan.id}`, url: `/?view=plans&plan=${encodeURIComponent(plan.id)}` });
  },
});
await plans.load();
outgoing.start("plans", () => plans.start());
app.use("/api/plans", planRoutes({ plans, planEngines, canFullAccess: (profileId) => profileService.can(profileId, "fullAccess"), projectVisible, projectWritable }));
const workflowEngine = new WorkflowEngine({ dataDir });
void workflowEngine.init().then(() => outgoing.start("workflows", () => workflowEngine.resumeInterrupted())).catch(swallow("workflows.resume"));
registerWorkflowRoutes(app, { engine: workflowEngine, isPrimary: (request) => request.profile?.id === primaryProfileId });
registerCopilotRoutes(app, {
  agentCommunication,
  // Same checks as closing an agent by hand: owned, not core, real metadata kept in the archive.
  archiveSession: async (profileId, id) => {
    if (!validSessionId(id)) throw new Error("Agent not found.");
    assertSessionOwned(profileId, id);
    if (store.get(id)?.core) throw new Error("Noyau base agent: cannot be deleted.");
    await sessionReset.archive(id);
  },
  localLlm,
  restartSession: async (profileId, id) => {
    assertSessionOwned(profileId, id);
    return relaunchAgent(id);
  },
  migrateSession: async (profileId, id, target) => {
    assertSessionOwned(profileId, id);
    const session = (await tmux.list()).find((item) => item.id === id);
    if (!session || session.assistant === target || !["codex", "claude", "antigravity"].includes(session.assistant) || !["codex", "claude", "antigravity"].includes(target)) throw new Error("Invalid switch for this agent.");
    if (installedAssistants[target] === false) throw new Error(`${assistantLabel(target)} is not installed on this computer.`);
    assertEngineAllowed((store.get(id) || {}).restrictions, target);
    const { history, created } = await sessionHandover.switchFromTranscript({ session, metadata: store.get(id) || {}, target });
    return { ok: true, state: "complete", mode: "transcript", history, target, session: created };
  },
});
app.use("/api/notes-sync", noteSyncRoutes({ notes, onenote, obsidian, files: noteFiles }));
app.use("/api/notes/files", noteFileRoutes({ files: noteFiles, notes }));
app.use("/api/notes", notesRoutes({ notes, onShared: announceSharing, rewrite: (input) => rewriteNote({ ...input, url: LLM_PROXY_URL }) }));
const reminderRouters = remindersRoutes({ reminders });
app.use("/api/reminders", reminderRouters.reminders);
app.use("/api/notifications/feed", reminderRouters.feed);
app.all("/api/mcp", mcpRoute({ service: mcpService, apiFor: loopbackApi, allowedOrigins: (request) => [`https://${request.headers.host}`], isAdmin: isAdminRequest }));

app.use("/api/mobile/ui", uiBundleRoutes({ distDir: path.join(root, "dist"), signingKey: await loadUiSigningKey(path.join(dataDir, "ui-signing-key.pem")) }));
app.use(mobileRoutes({ backgroundAlerts, dataDir, nativePush, nativeWebSocketTickets, sessionVisible }));

app.use(configRoutes({ applyCoreAgent, claudeAccounts, contextAutoCompact, contextCompactConfig, coreAgentEnabled, featureStore, isAdminRequest, plugins, profileModules, store, workspaceRoot }));

// LAN addresses, HTTPS port and VPN addresses make the link a phone opens; secureServer is only known once listening.
const lanAddresses = () => reachableLanAddresses(host);
const securePort = () => (secureServer ? httpsPort : null);
function phoneUrlFor(remote) {
  const vpn = (remote.tailscale?.ips || []).filter((ip) => !ip.includes(":"));
  return exposurePhoneUrl({ config: serverConfig, lan: lanAddresses(), securePort: securePort(), vpn });
}
app.use(setupRoutes({ adminDisabledEngines, agentsStatus, engineProviders, featureStore, isAdminRequest, lanAddresses, noyauHome, phoneUrlFor, port, profileModules, remoteStatus, securePort, serverConfig, systemStatus }));
// An engine installed from the guide is usable at once: without this, agents and pickers kept the boot-time "not installed".
registerEngineInstallRoutes(app, { isAdmin: isAdminRequest, onInstalled: async (id) => {
  const binary = await newestBinary(id);
  if (!path.isAbsolute(binary)) return;
  const ids = id === "claude" ? ["claude", "claude-design"] : [id];
  for (const key of ids) { installedAssistants[key] = true; tmux.commands[key] = binary; }
  if (id === "claude") claudeAccounts.binary = binary;
  // The sleeping agents that said this engine was missing stop saying it.
  for (const [agent, entry] of Object.entries(store.all())) if (entry.launchError?.code === ENGINE_MISSING && ids.includes(entry.assistant)) await tmux.checkCli(agent);
} });
// Setup assistant: each engine's accounts and a guided sign-in in a hidden tmux terminal (apps/server/setup-login.js).
const setupTmux = await findBinary("tmux");
const setupLogins = new LoginJobs({ tmux: setupTmux || "tmux" });
setupLogins.available = Boolean(setupTmux) && process.platform !== "win32";
const setupAdapters = createEngineLoginAdapters({ antigravityBinary, claudeAccounts, claudeBinary, codexAccounts, codexBinary, engineProviders, providerState, store });
registerSetupAccountRoutes(app, {
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  canManage: canManageSubscriptions,
  logins: setupLogins,
  adapters: setupAdapters,
  engines: async () => {
    const hidden = adminDisabledEngines();
    return (await agentsStatus({ providers: engineProviders })).filter((agent) => !hidden.includes(agent.id)).map(({ id, label, installed, version, install, docs }) => ({ id, label, installed, version, install, docs }));
  },
});
registerServerConfigRoutes(app, { isAdmin: isAdminRequest, dataDir, running: serverConfig, onSaved: reloadAllowedHosts });
registerNoyauHomeRoutes(app, { isAdmin: isAdminRequest, home: noyauHome });
registerExposureRoutes(app, {
  probeKey: () => createProbeKey(accessToken),
  isAdmin: isAdminRequest, dataDir, running: serverConfig, instanceId,
  onSaved: reloadAllowedHosts, automaticHosts: () => hostAllowed.automatic(),
  remote: () => remoteStatus(), lan: () => reachableLanAddresses(host),
  run: (file, args, options) => execFileAsync(file, args, options),
  tailscaleBin: async () => (await remoteStatus()).tailscale?.installed ? findBinary("tailscale") : null,
  localCa: () => (process.env.NOYAU_CA_CERT ? fs.readFile(process.env.NOYAU_CA_CERT).catch(() => null) : null),
  security: () => ({ auth: authSettings(), admins: profileService.activeAdminIds().map((id) => ({ name: profileService.get(id)?.name || id, passkeys: passkeyAuth.list(id).length })) }),
});
registerWifiPairingRoutes(app, {
  pairing: wifiPairing, isAdmin: isAdminRequest, address: requestAddress, deviceOf: signInGate.deviceOf,
  account: (request) => { const { name, avatarUrl = null } = profileService.getPublic(request.profile.id); return { name, avatarUrl }; },
  settings: {
    get: wifiSettings,
    set: async (changes, request) => {
      if ("visible" in changes) await authSettingsStore.set("wifiVisible", { on: changes.visible });
      if ("pairing" in changes) await authSettingsStore.set("wifiPairing", { on: changes.pairing });
      void adminAudit.record({ actorId: request.profile.id, action: "wifi-pairing.settings", details: changes });
      syncWifiDiscovery();
    },
  },
  discoveryState: () => ({ lan: wifiOnLan(), announcing: wifiDiscovery.running }),
  listen: () => listenState({ dataDir, running: serverConfig }),
  // The QR any account can show from its own settings; a LAN address also carries the server key pin.
  phoneLink: async () => {
    const remote = await remoteStatus().catch(() => ({}));
    const url = phoneUrlFor(remote);
    const pin = secureServer ? await serverKeyPin() : null;
    const withPin = (address) => (pin && isPrivateLanAddress(new URL(address).hostname) ? `${address}/?pin=${encodeURIComponent(pin)}` : address);
    const choices = phoneChoices({ url, lan: lanAddresses(), vpn: vpnAddresses().map((item) => item.address), securePort: securePort() });
    return { url, qr: withPin(url), choices: choices.map((choice) => ({ ...choice, qr: withPin(choice.url) })) };
  },
});
app.use(setupProgressRoutes({ featureStore, isAdminRequest }));



app.use(presenceRoutes({ presence, powerService, loopbackRequest, validSessionId, onLooked: (profileId) => void claudeAccountQuotas.look((id) => canUseSubscription(profileId, `claude:${id}`)).catch(swallow("claude-quotas.look")), onPage: (profileId, page) => { if (profileId === primaryProfileId) waitingAlerts.notePage(page); } }));

// Remove account access, tokens, automations, and linked data, but leave the profile directory on disk.
// Everything that would let a removed account (or its linked services) keep acting, whichever screen removed it.
async function forgetProfileAccess(id) {
  credentialBroker?.revoke({ profileId: id });
  await subscriptionShares.forget(id).catch(swallow("subscription-shares.forget"));
  if (accessOverrides(authSettingsStore)[id]) await setMemberAccess(authSettingsStore, { mode: null, profileId: id });
  await apiTokens.revokeProfile(id);
  await plugins.devices.removeProfile(id);
  await backgroundAlerts.removeProfile(id);
  await nativePush.removeProfile(id);
  for (const runnerId of await runnerService.removeProfile(id)) runnerHub.drop(runnerId, CLOSE_REVOKED, "Runner revoked.");
  await gateway.keys.revokeProfile(id);
  await gateway.policy.forgetProfile(id);
  await oidcAuth.removeProfileLinks(id);
  await automations.removeProfile(id);
  await notes.removeProfile(id);
  await onenote.removeProfile(id);
  await obsidian.removeProfile(id);
  await reminders.removeProfile(id);
  await gitAccounts.removeProfile(id);
  await jiraAccounts.removeProfile(id);
  await linearAccounts.remove(id);
  await googleConnect.removeProfile(id);
  for (const key of Object.keys(folderSharing.all())) if (key.startsWith(`todo:${id}/`)) await folderSharing.remove(key);
  await profileAvatars.remove(id);
}

// Agents stop like "Quit completely": no archive, and the processes they started stop too.
async function stopAgentCompletely(id) {
  const { kill } = await sessionProcesses(await processTable(), id, await listPanePids(tmux, id));
  await tmux.kill(id);
  await terminateProcesses(kill);
  await missionBrowsers.purge(id).catch(swallow("profile-erase.mission-browser"));
  await screenControl.purge(id).catch(swallow("profile-erase.screen-control"));
}

async function removeProfileEverywhere(id, { actorId, action, erase = false }) {
  const removed = profileService.getPublic(id);
  await profileService.remove(id);
  // The profile is gone, so nobody can retry: each step is logged when it fails and never skips the next ones.
  // Access goes before the data: whatever the erase meets, the account is signed out and its invitations revoked.
  const failed = [];
  const step = async (name, run) => {
    try { return await run(); } catch (error) { failed.push(name); console.warn(`Remove account ${id}: ${name}: ${error.message}`); return null; }
  };
  await step("sessions", () => loginSessions.revokeProfile(id));
  await step("devices", () => signInGate.forgetAll(id));
  await step("access", () => forgetProfileAccess(id));
  await step("invitations", () => invitations.revoke(id));
  await step("activity", () => profileActivity.forget(id));
  await step("plugins", () => agentPlugins.forget(id));
  const erased = erase ? await step("erase", () => eraseProfileData(id, {
    store, projects, archives: agentArchiveService, stopAgent: stopAgentCompletely, profilesDir: path.join(dataDir, "profiles"),
    forgetProject: (projectId, project) => (project.gitRemote ? gitRemote.remove(projectId) : null),
  })) : null;
  if (erase) profileRuntimes.delete(id);
  await adminAudit.record({ actorId, action, targetId: id, details: { name: removed?.name, ...(erased ? { erased } : {}), ...(failed.length ? { failed } : {}) } });
}

// Profile photo: same rights as editing the profile (oneself, or an admin for another account); any signed-in account sees it, as it sees the name.
async function sendAvatar(request, response, profile) {
  const file = profile.avatarVersion ? await profileAvatars.thumbnail(profile.id, request.query.s) : null;
  if (!file) return response.status(404).end();
  response.setHeader("Cache-Control", request.query.v === profile.avatarVersion ? "private, max-age=31536000, immutable" : "private, no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.vary("Cookie"); response.vary("Authorization");
  response.sendFile(file, { dotfiles: "allow", headers: { "Content-Type": "image/webp" } });
}

app.use(profileRoutes({ youngGuard, profileService, profileAvatars, primaryProfileId, isAdminRequest, ensureProfileRuntime, adminAudit, signOutEverywhere, resetProfileTodo, removeProfileEverywhere, sendAvatar }));

app.use(systemRoutes({ adminOnly: primaryProfileOnly, agentCommunication, agentIsolation, agentUser, ownIsolationStatus, setOwnIsolation, archiveSession: (id) => sessionReset.archive(id), assertSessionOwned, commandSandbox, hardwareService, heavyReads, isAdminRequest, loopbackRequest, powerService, projects, root, sessionOwned, sessionVisible, store, systemResources, tmux }));
app.use(storageRoutes({ storageUsage, storageMaintenance, categories: STORAGE_CATEGORIES, isAdminRequest, adminAudit }));
app.use(backupRoutes({ backup: backupService, isOwner: (request) => request.profile?.id === primaryProfileId, adminAudit, restart: restartForRestore }));
app.use(peerRoutes({ source: peers.source, keeper: peers.keeper, discover: peers.discover, takeover: peers.takeover, group: peers, auto: peers.auto, restart: restartForRestore, isOwner: (request) => request.profile?.id === primaryProfileId, adminAudit,
  state: async () => ({ ...await peers.state(), receiving: Boolean(secureServer) && !serverConfig.behindProxy && (process.env.NOYAU_TEST_PAIRING_LOOPBACK === "1" || reachableLanAddresses(wifiSecureHost()).length > 0), addresses: secureServer ? reachableLanAddresses(wifiSecureHost()).map((address) => `${address}:${httpsPort}`) : [] }),
  scheduleNow: () => { void peers.schedule.tick().catch((error) => console.log(`[peer] ${error.message}`)); },
  request: (id, options) => peers.schedule.request(id, options) }));

function primaryProfileOnly(request, response, next) {
  if (!isAdminRequest(request)) return response.status(403).json({ error: "Only administrators can run this command." });
  next();
}
app.use(powerRoutes({ powerService, adminOnly: primaryProfileOnly }));

app.use(weatherRoutes({ primaryProfileId, providerState }));

app.use(quotaRoutes({ antigravityQuota, claudeAccountQuotas, claudeQuota, codexQuota, dataDir, hostQuotas: (profileId, codexState) => quotaSwitchService.hostQuotas(profileId, codexState), primaryProfileId, projectVisible, projects, providerState, quotaNotifier, quotaStats, sessionVisible, store }));

app.use(voiceRoutes({ voiceService, voiceHolder, broadcastVoice, voiceClients, replayVoice, assertSessionWritable, adminOnly: primaryProfileOnly }));


// Task lifecycle (apps/server/task-lifecycle.js): git evidence of the session, PR state and reported commits drive task status.
const taskProjectProvider = (projectId) => providerWatchResolver({ accounts: gitAccounts, projectOf: (id) => projects.get(id), sessionOf: () => ({ projectId }) })(null);
async function taskRepo({ sessionId, projectId }) {
  const session = sessionId ? store.get(sessionId) : null;
  const cwd = session?.cwd || (projectId ? projects.get(projectId)?.rootPath : null) || null;
  return { cwd, projectId: session?.projectId || projectId || null, roots: memberGitRoots(session) };
}
async function taskPrRemote(projectId) {
  const remote = projectId ? await taskProjectProvider(projectId).catch(() => null) : null;
  return remote?.denied ? null : remote;
}
const taskLifecycle = new TaskLifecycle({
  lists: async () => Promise.all(profileService.list().filter((profile) => !profile.disabled).map(async (profile) => ({ profileId: profile.id, service: (await ensureProfileRuntime(profile.id)).todoService }))),
  settings: (profileId) => boardService.settings(profileId),
  // Changed since the turn began = the working tree differs from the snapshot taken when the prompt was sent.
  turnChanges: async (sessionId, session) => {
    if (!session?.cwd || session.assistant === "shell") return null;
    return withGitScope(memberGitRoots(session), () => gitTurnChanges(session.cwd, sessionId));
  },
  // The commit reached the remote default branch (as last fetched): strong evidence the work shipped.
  landed: async (where) => {
    const { cwd, roots } = await taskRepo(where);
    if (!cwd) return false;
    return withGitScope(roots, () => commitLanded((args) => projectGit(cwd, args, { allowFail: true, discover: true }), where.commit));
  },
  prState: async (where) => {
    const { cwd, projectId, roots } = await taskRepo(where);
    const remote = await taskPrRemote(projectId);
    if (remote) return (await remote.api.watchSnapshot(remote.repo, where.pr.number))?.state || null;
    if (!cwd) return null;
    return withGitScope(roots, async () => (await watchSnapshot(cwd, where.pr.number, { gh: ghRunner() }))?.state || null);
  },
  prForBranch: async (where) => {
    const { cwd, projectId, roots } = await taskRepo(where);
    const remote = await taskPrRemote(projectId);
    const pr = remote ? await remote.api.prForBranch(remote.repo, where.branch) : cwd ? await withGitScope(roots, () => pullRequestForBranch(cwd, where.branch, { gh: ghRunner() })) : null;
    return pr?.number ? { number: pr.number, url: pr.url, state: pr.state || "OPEN", provider: remote?.kind || "github" } : null;
  },
  onReview: ({ service, todo, session }) => taskReviews.onTaskReady({ service, todo, session }),
  log: (message) => console.warn(message),
});
// Board cards: branch, PR, CI and review of a task, from the project's connected account or the machine's gh.
const taskGit = new TaskGitService({
  pr: async ({ todo }) => {
    const where = { sessionId: todo.sessionId || null, projectId: todo.projectId || null };
    const { cwd, projectId, roots } = await taskRepo(where);
    const remote = await taskPrRemote(projectId);
    if (remote) {
      const number = todo.pr?.number || (todo.branch ? (await remote.api.prForBranch(remote.repo, todo.branch))?.number : null);
      return number ? remote.api.prDetail(remote.repo, number) : null;
    }
    if (!cwd) return null;
    return withGitScope(roots, async () => {
      const number = todo.pr?.number || (todo.branch ? (await pullRequestForBranch(cwd, todo.branch, { gh: ghRunner() }))?.number : null);
      return number ? pullRequestSummary(cwd, number, { gh: ghRunner() }) : null;
    });
  },
  branchDiff: async ({ todo }) => {
    const { cwd, roots } = await taskRepo({ sessionId: todo.sessionId || null, projectId: todo.projectId || null });
    if (!cwd) return null;
    return withGitScope(roots, () => localBranchDiff(cwd, todo.branch, (dir, args) => projectGit(dir, args, { allowFail: true, discover: true })));
  },
  log: (message) => console.warn(message),
});
// Second-model review: another engine reads the task branch against its base before it lands (project setting taskReview).
const taskReviewer = new TaskReviewerRunner({ claudeConfigFor: (id) => claudeAccounts.configFor(id) });
const taskReviews = new TaskReviewService({
  file: path.join(dataDir, "task-reviews.json"),
  settings: (projectId) => projects.get(projectId)?.taskReview || null,
  diff: async ({ session }) => {
    if (!session?.cwd || session.assistant === "shell") return null;
    const result = await withGitScope(memberGitRoots(session), () => diffSource(session.cwd, { source: "base" }));
    if (!result?.repo) return null;
    return { base: result.base, branch: result.branch, head: result.head, targetsDefault: targetsDefaultBranch(result), files: result.files.map((file) => ({ path: file.path })), patch: result.files.map((file) => file.patch).join("\n") };
  },
  engines: async ({ session }) => quotaSwitchService.reviewerEngines(session),
  run: ({ engine, model, prompt }) => taskReviewer.run({ engine, model, prompt }),
  sendToAuthor: ({ sessionId, message }) => agentCommunication.send(sessionId, { message, callerName: "Noyau review", profileId: store.get(sessionId)?.profileId || null }),
  merge: async ({ todo }) => {
    const { cwd, projectId, roots } = await taskRepo({ sessionId: todo.sessionId || null, projectId: todo.projectId || null });
    const remote = await taskPrRemote(projectId);
    if (remote) return remote.api.merge(remote.repo, todo.pr.number, {});
    if (!cwd) throw new Error("No repository for this task.");
    return withGitScope(roots, () => mergePullRequest(cwd, todo.pr.number, {}, { gh: ghRunner() }));
  },
  log: (message) => console.warn(message),
});
await taskReviews.load();
// "@noyau" on a GitHub PR (signed webhook) or "Review this PR": another engine of the owner's posts one review per head commit.
const prReviewBox = new SecretBox(path.join(dataDir, "pr-reviews", "secret.key"));
await prReviewBox.load();
const prReviews = new PrReviewService({
  file: path.join(dataDir, "pr-reviews", "state.json"),
  box: prReviewBox,
  projects: () => Object.entries(projects.all()).map(([id, project]) => ({ id, ...project })),
  forgeFor: projectForgeResolver({ accounts: gitAccounts }),
  engines: ({ profileId }) => quotaSwitchService.reviewerEngines({ assistant: null, profileId }),
  run: ({ engine, model, prompt }) => taskReviewer.run({ engine, model, prompt }),
  briefFor: async ({ projectId, number }) => {
    const project = projects.get(projectId);
    const { todos } = await (await ensureProfileRuntime(project?.profileId || primaryProfileId)).todoService.list();
    return todos.find((todo) => todo.projectId === projectId && todo.pr?.number === number)?.text || null;
  },
  log: (message) => console.warn(message),
});
await prReviews.load();
// Open tasks a merge of this session's PR would land: the review gate checks them.
async function tasksForMerge({ sessionId, prNumber }) {
  const found = [];
  for (const profile of profileService.list().filter((item) => !item.disabled)) {
    const { todos } = await (await ensureProfileRuntime(profile.id)).todoService.list();
    for (const todo of todos) if (isOpen(todo) && (todo.pr?.number ? todo.pr.number === Number(prNumber) : Boolean(sessionId) && todo.sessionId === sessionId)) found.push(todo);
  }
  return found;
}
// /clear, /new or /compact sent from Noyau: dated separator in the agent's thread.
function recordContextMarker(sessionId, text) {
  const latest = store.get(sessionId);
  const marker = latest && contextMarker(latest.assistant, text);
  // A /goal sent through Noyau is kept so a quota switch can restore it on the next account or engine.
  const withGoal = metadataWithGoal(latest, text);
  if (!marker && !withGoal) return;
  const next = withGoal || latest;
  Promise.resolve(store.set(sessionId, marker ? { ...next, contextEvents: appendContextEvent(latest.contextEvents, marker) } : next)).catch(swallow("store.contextEvents"));
}

const promptTriage = new PromptTriage({ store, projects, profileService, todoTriage, backgroundTasks, boardService, todosView, todoRuntime, taskLifecycle, projectTaskSettings, primaryProfileId, aiFetch: aiFetch.taskChecks });

app.use(todoRoutes({ adminShareList, announceShares, assertProjectWritable, boardService, ensureProfileRuntime, folderSharing, isAdminRequest, localLlm, profileService, projectVisible, projects, promptTriage, store, taskGit, taskLifecycle, taskReviews, textCorrector, todoAccessContext, todoRuntime, todoSeenService, todoUnreadCount, todosView }));

function moduleKnowledgePayload(payload) {
  if (!payload.knowledge) return payload;
  const status = knowledgeService.status(moduleService.get(payload.id));
  const setup = payload.knowledge.provider === "notion"
    ? { status: status.scoped ? "ready" : "required", label: status.label, description: status.scoped ? "Notion content is available in Noyau and to agents." : "In Notion: root page > ••• > Add connections > choose the integration." }
    : payload.setup;
  return { ...payload, setup, enabled: status.configured, state: status.scoped ? "ready" : "setup-required", knowledge: { ...payload.knowledge, status } };
}
// Module lists are heavy (project scans): served from a short cache shared by the route and the change stream.
const MODULE_LIST_FRESH_MS = 10_000;
const MODULE_LIST_MAX_STALE_MS = 120_000;
const listModules = (profileId) => heavyReads.get(`modules|${profileId}`, async () => {
  const result = await moduleService.list(scopedProjects(profileId));
  return { ...result, modules: result.modules.map(moduleKnowledgePayload) };
}, { fresh: MODULE_LIST_FRESH_MS, maxStale: MODULE_LIST_MAX_STALE_MS });

app.use(mapRoutes({ agentMap, tmux, reviveAgent, scopedProjects, projectWritable, sessionVisible, sessionWritable }));

const moduleTrackers = new ModuleTrackerStore(path.join(dataDir, "module-trackers"));
app.use(moduleRoutes({ assertModuleWritable, buildGrantSecret, httpsOrigin, knowledgeService, listModules, moduleKnowledgePayload, moduleOwned, moduleService, moduleTrackers, moduleWritable, writableProjects }));
// 404 without access to the project, 403 when writing is needed and the access is read-only.
function requireProject(request, need = "read") {
  const level = PROJECT_PATTERN.test(request.params.id) ? projectAccessLevel(request.profile.id, request.params.id) : null;
  const denied = accessError(level, need, "Project not found.");
  if (denied) throw denied;
  return request.params.id;
}

app.use(projectTrackingRoutes({ projectChat, projectVisible, requireProject, trackingService, onAnswered: (projectId, answered, answer) => { void reminders.dismissTag(primaryProfileId, questionTag(answered.boardId, answered.feature.id)).catch(swallow("missions.inbox")); return tellMissionAgent(projectId, answered.agentId, `[Noyau] The founder answered your question on "${answered.feature.title}" (#${answered.feature.id}, mission ${answered.boardId}): ${answer}. The feature is back in progress: go on.`, { restart: true }); } }));

app.use(missionRoutes({ scopedProjects, projectWritable, sessionVisible, sessions: store, trackingService }));
app.use(projectRoutes({ adminShareList, announceShares, assertProjectOwned, forbidden, gitRemote, isAdminRequest, normalizeBudgetItem, primaryProfileId, projectInput, projectManager, projectOrderStore, projectPayload, projectVisible, projectWritable, projects, prReviews, removeProjectFolder, scopedProjects, sessionOwned, store, trackingService }));
app.use(prReviewSettingsRoutes({ service: prReviews, projects, projectVisible, engines: ({ profileId }) => quotaSwitchService.reviewerEngines({ assistant: null, profileId }) }));

app.use(projectMediaRoutes({ projectMediaFiles, projectImages, projectLogos, projectVisible, projects, provenProfiles: (id) => playbooks.provenProfiles(id) }));
app.use(fileSortRoutes({ agentArchiveService, agentCommunication, fileSortService, projectFilesService, projects, requireProject, root, store, tmux }));
app.use(projectFileRoutes({ adminShareList, agentCommunication, announceShares, buildGrantSecret, dataDir, fileAccess, fileSortService, fileUpload, folderSharing, profileService, projectFilesService, projects, requireProject, serveProjectFile, store }));
app.use(uploadRoutes({ uploadNames, fileUpload, store, tmux, primaryProfileId, profileUploadDir, sessionVisible, sessionWritable, sendStoredFile }));

app.use(notificationRoutes({ push, tmux, projects, sessionVisible, notificationIcon, recordNotification: (profileId, entry) => reminders.notify(profileId, entry, { push: false }) }));

// The "done" alert rings only if the agent did not start again meanwhile (Stop hook, queued message)
// and is not just waiting for a background command or subagent that will wake it up.
const agentWorking = async (id) => {
  const metadata = store.get(id);
  if (!metadata) return false;
  const pane = await tmux.capture(id).catch(() => "");
  if (agentStatus(metadata, metadata, promptWatcher.isWaiting(id), Date.now(), pane).state === "working") return true;
  if (!metadata.transcriptPath) return false;
  const [subagents, pending] = await Promise.all([
    subagentReader.list(metadata.transcriptPath).catch(() => []),
    readPendingBackgroundTasks(metadata.transcriptPath).catch(() => []),
  ]);
  return liveSubagents(subagents, metadata).some((item) => item.running) || pending.length > 0;
};
// Codex has no blocking Stop hook: Noyau checks the project's rules at the end of its turn and sends back what fails.
const codexFinishStates = new Map();
async function codexFinishCheck(sessionId, source, metadata) {
  if (source !== "codex" || !metadata?.cwd || agentStop.isHeld(sessionId) || tmux.sandbox?.applies(metadata.profileId)) return;
  const { rules } = guardrailsOf(metadata);
  if (!hasFinishRules(rules)) return;
  const result = await checkFinishRules({ cwd: metadata.cwd, rules, state: codexFinishStates.get(sessionId) || {} });
  codexFinishStates.set(sessionId, result.state);
  if (!result.ok && !result.isGivingUp) tmux.deliverWhenReady(sessionId, finishMessage(result.reasons));
}
const turnHooks = new TurnHooks({ permissionWaits, finishCheck: codexFinishCheck, activeDevice, agentMemory, agentWorking, claudeAccounts, migrations, notificationIcon, notifyChannels, primaryProfileId, projectSetup, projects, promptTriage, push, recordNotification: (profileId, entry) => reminders.notify(profileId, entry, { push: false }), sandboxAccounts, schedulePermissionRestart, sessionHandover, store, tmux, transcriptFile: (metadata) => agentTranscriptFile(metadata, handover), watchingSession });
app.use(hookRoutes({ turnHooks }));

app.use(sessionPromptRoutes({ promptWatcher, relaunchClaude: (id) => claudeSignInRecovery.restart(id), sessionOwned, sessionVisible, sessionWritable, store, switchExpiredClaude: (id) => claudeSignInRecovery.switchExpired(id), tmux, permissionWaits, toolCalls: callsOfAgent }));
app.use(autonomyRoutes({ autonomousAgents, engineEnabled, estimatorForAccount, installedAssistants, newAgentAccount: (profileId) => bestClaudeAccount({ profileId }), projectVisible, sessionOwned, sessionVisible, store }));

const usagePrices = new UsagePrices({ file: path.join(dataDir, "usage-prices.json") });
await usagePrices.load();

const userDiskSizes = cachedSizes();
async function userUsage(profileId) {
  const owned = Object.entries(projects.all()).filter(([, project]) => (project.profileId || primaryProfileId) === profileId).map(([id]) => id);
  const agents = Object.values(store.all()).filter((session) => (session.profileId || primaryProfileId) === profileId).length;
  const profile = profileService.get(profileId);
  const disk = await userDiskSizes(profileId, [
    ["profile", path.join(dataDir, "profiles", profileId)],
    ...owned.map((id) => [`files:${id}`, path.join(projectFilesService.rootFilesDir, id)]),
    ...(profile?.todoFile && !profile.todoFile.startsWith(path.join(dataDir, "profiles", profileId)) ? [["todo", profile.todoFile]] : []),
  ].filter(Boolean));
  const files = Object.entries(disk.parts).filter(([key]) => key.startsWith("files:")).reduce((sum, [, size]) => sum + size, 0);
  return { projects: owned.length, agents, disk: { total: disk.total, profile: disk.parts.profile || 0, files, todo: disk.parts.todo || 0 } };
}

async function adminShareList() {
  const folderEntries = Object.entries(folderSharing.all());
  const names = new Map();
  for (const [key] of folderEntries) {
    const match = /^todo:([^/]+)\/(.+)$/.exec(key);
    if (!match || !profileService.get(match[1])) continue;
    const runtime = await ensureProfileRuntime(match[1]).catch(() => null);
    const folder = await runtime?.todoService.folder(match[2]).catch(() => null);
    if (folder?.name) names.set(key, folder.name);
  }
  return listShares({
    projects: Object.entries(projects.all()),
    folders: folderEntries,
    ownerOf: (project) => project.profileId || primaryProfileId,
    projectName: (id) => projects.get(id)?.name,
    todoFolderName: (owner, folderId) => names.get(`todo:${owner}/${folderId}`),
  });
}

// Filter the global share view down to shares for the requesting user.
async function adminAllShares() {
  return [
    ...await adminShareList(),
    ...listAgentShares({
      sessions: Object.entries(store.all()),
      ownerOf: (session) => session.profileId || primaryProfileId,
      projectName: (id) => projects.get(id)?.name,
    }),
    ...listNoteShares({ notes: Object.values(notes.notes.all()), notebooks: Object.values(notes.notebooks.all()) }),
  ];
}

function adminShareableAgents(ownerId) {
  return Object.entries(store.all())
    .filter(([, session]) => session && !session.archived && (session.profileId || primaryProfileId) === ownerId && session.assistant !== "shell")
    .map(([id, session]) => ({
      id,
      name: session.name || id,
      assistant: session.assistant || "claude",
      projectId: session.projectId || null,
      projectName: session.projectId ? (projects.get(session.projectId)?.name || null) : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

async function adminShareAgent({ ownerId, sessionId, userId, access = "read" }) {
  const session = store.get(sessionId);
  if (!session || session.archived || (session.profileId || primaryProfileId) !== ownerId) return false;
  if (!profileService.get(userId) || userId === ownerId) return false;
  const sharing = withUser(session.sharing, userId, access, { ownerId, knownProfile: (id) => Boolean(profileService.get(id)) });
  await store.set(sessionId, { ...session, sharing });
  return true;
}

async function adminToggleShare({ kind, key, paused }) {
  if (kind === "note" || kind === "notebook") {
    const targetStore = kind === "note" ? notes.notes : notes.notebooks;
    const item = targetStore.get(key);
    const sharing = item && withPaused(item.sharing, paused);
    if (!sharing) return false;
    await targetStore.set(key, { ...item, sharing });
    return true;
  }
  if (kind === "agent") {
    const session = store.get(key);
    const sharing = session && withPaused(session.sharing, paused);
    if (!sharing) return false;
    await store.set(key, { ...session, sharing });
    return true;
  }
  if (kind === "project") {
    const project = PROJECT_PATTERN.test(key) ? projects.get(key) : null;
    const sharing = project && withPaused(project.sharing, paused);
    if (!sharing) return false;
    const shared = sharing.mode !== "private" && !sharing.paused;
    await projects.set(key, { ...project, sharing, shared, updatedAt: new Date().toISOString() });
    return true;
  }
  const expected = kind === "todo-folder" ? "todo:" : "files:";
  if (!key.startsWith(expected)) return false;
  const sharing = withPaused(folderSharing.get(key), paused);
  if (!sharing) return false;
  await folderSharing.set(key, sharing);
  return true;
}

async function adminRevokeShare({ kind, key, userId }) {
  if (kind === "note" || kind === "notebook") {
    const targetStore = kind === "note" ? notes.notes : notes.notebooks;
    const item = targetStore.get(key);
    const sharing = item && withoutUser(item.sharing, userId);
    if (!sharing) return false;
    await targetStore.set(key, { ...item, sharing });
    return true;
  }
  if (kind === "agent") {
    const session = store.get(key);
    const sharing = session && withoutUser(session.sharing, userId);
    if (!sharing) return false;
    await store.set(key, { ...session, sharing });
    return true;
  }
  if (kind === "project") {
    const project = PROJECT_PATTERN.test(key) ? projects.get(key) : null;
    const sharing = project && withoutUser(project.sharing, userId);
    if (!sharing) return false;
    const shared = sharing.mode !== "private";
    await projects.set(key, { ...project, sharing, shared, updatedAt: new Date().toISOString() });
    if (Boolean(project.shared) !== shared) {
      const agents = Object.entries(store.all()).filter(([, session]) => session.projectId === key && (session.profileId || primaryProfileId) === (project.profileId || primaryProfileId));
      if (agents.length) await store.setMany(agents.map(([id, session]) => [id, { ...session, shared }]));
    }
    return true;
  }
  const expected = kind === "todo-folder" ? "todo:" : "files:";
  if (!key.startsWith(expected)) return false;
  const sharing = withoutUser(folderSharing.get(key), userId);
  if (!sharing) return false;
  if (sharing.mode === "private") await folderSharing.remove(key);
  else await folderSharing.set(key, sharing);
  return true;
}

// Apply revocation immediately: stop profile agents, keep conversations, and downgrade full access to supervised.
async function applyGrantChange(profileId, before, after) {
  const owned = Object.entries(store.all()).filter(([, entry]) => entry?.profileId === profileId && !entry.archived);
  for (const [id, entry] of owned) {
    if (before.agents && !after.agents) { await tmux.suspend(id).catch((error) => logEvent("warn", "agent_permission_suspend_failed", { sessionId: id, message: error.message })); continue; }
    if (!before.agents && after.agents && entry.suspendedAt) {
      await store.set(id, { ...store.get(id), suspendedAt: null });
      await tmux.restartAgent({ id, assistant: entry.assistant, model: entry.model, cwd: entry.cwd, threadId: entry.agentSessionId || entry.threadId || null, yolo: Boolean(entry.yolo) && after.fullAccess }).catch((error) => logEvent("warn", "agent_permission_resume_failed", { sessionId: id, message: error.message }));
      continue;
    }
    if (before.fullAccess && !after.fullAccess && (entry.yolo || entry.permissionMode === "full")) {
      await store.set(id, { ...store.get(id), yolo: false, permissionMode: "supervised" });
      if (await tmux.exists(id).catch(() => false)) await tmux.restartAgent({ id, assistant: entry.assistant, model: entry.model, cwd: entry.cwd, threadId: entry.agentSessionId || entry.threadId || null, yolo: false }).catch((error) => logEvent("warn", "agent_permission_restart_failed", { sessionId: id, message: error.message }));
      await store.set(id, { ...store.get(id), runningYolo: false, runningPermissionMode: "supervised" });
    }
  }
}

// Check for updates at startup and every six hours, and show them only to the administrator.
const updateChecker = new UpdateChecker({ file: path.join(dataDir, "update", "check.json"), currentVersion: appVersion, log: (line) => console.warn(line) });
if (!process.env.NOYAU_UPDATE_RUNNER) updateChecker.start();
app.use("/api/easy-address", easyAddressRoutes({
  dataDir, instanceId, config: serverConfig, system: systemFor({ isWsl: platform.isWsl() }), profiles: profileService, audit: adminAudit,
  identity: createIdentityCheck({ name: "easy-address", profiles: profileService, passkeys: passkeyAuth, secret: accessToken, throttle: createLoginThrottle({ limit: 5 }), rp: relyingParty }),
}));
app.use("/api/admin/update", updateRoutes({
  checker: updateChecker, profiles: profileService, passkeys: passkeyAuth, secret: accessToken, throttle: createLoginThrottle({ limit: 5 }),
  audit: adminAudit, appDir: root, dataDir, implementation: platform, port, host, rp: relyingParty,
}));

app.use("/api/admin", engineAdminRoutes({
  profiles: profileService,
  audit: adminAudit,
  enablement: engineEnablement,
  ollama,
  detected: (id) => (id === "ollama" ? ollamaDetected : installedAssistants[id] === true),
  onOllamaChanged: refreshOllama,
}));

app.use("/api/admin/import", toolImportRoutes({
  adminOnly: (req, res, next) => (isAdminRequest(req) ? next() : res.status(403).json({ error: "Only the administrator can access this." })),
  projects, projectInput, gateway, notes, log: console,
  services: {
    existing: async (profileId) => ({
      projects: Object.entries(projects.all()).filter(([id]) => projectVisible(profileId, id)).map(([id, project]) => ({ id, name: project.name, rootPath: project.rootPath })),
      mcpServers: mcpServersStore.list(),
      skills: (await fs.readdir(skillsManager.globalRoot, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory()).map((entry) => ({ name: entry.name })),
      automations: automations.list(profileId),
      agents: Object.values(store.all()).filter((entry) => entry && entry.profileId === profileId && !entry.archived).map((entry) => ({ name: entry.name, cwd: entry.cwd })),
    }),
    createProject: async (profileId, input) => {
      const id = `project-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
      await projects.set(id, await projectInput(input, { profileId, createdAt: new Date().toISOString() }));
      return { id };
    },
    addMcpServer: (input) => mcpServersStore.add(input),
    createSkill: async ({ name, content, files }) => {
      await skillsManager.create("global", 0, { name, content });
      for (const file of files) await skillsManager.writeFile("global", 0, name, file.relative, { base64: file.base64 });
    },
    createAutomation: (profileId, input) => automations.create(profileId, input),
    createAgent: async (profileId, { supervised, ...input }) => (await agentCommunication.create({ ...input, yolo: supervised === false ? true : null, profileId, description: input.prompt ? `Imported: ${input.prompt.slice(0, 200)}` : "Imported agent" })).agent,
  },
}));
app.use("/api/admin/google", noApiToken, (req, res, next) => (isAdminRequest(req) ? next() : res.status(403).json({ error: "Only the administrator can access this." })), googleAdminRoutes({ connect: googleConnect, audit: adminAudit }));
app.use("/api/admin/oidc", noApiToken, (req, res, next) => (isAdminRequest(req) ? next() : res.status(403).json({ error: "Only the administrator can access this." })), oidcAdminRoutes({ service: oidcAuth, audit: adminAudit }));
app.use("/api/admin", adminRoutes({
  onGrantsChanged: applyGrantChange,
  sandboxed: () => Boolean(tmux.sandbox),
  profiles: profileService,
  audit: adminAudit,
  invitations,
  activity: profileActivity,
  usage: userUsage,
  shares: adminAllShares,
  revokeShare: adminRevokeShare,
  toggleShare: adminToggleShare,
  shareAgent: adminShareAgent,
  shareableAgents: adminShareableAgents,
  sessions: loginSessions,
  signOut: signOutEverywhere,
  loginAttempts,
  system: () => ({ dataDir, startedAt: serverStartedAt, node: process.version, platform: `${os.type()} ${os.release()}`, hostname: os.hostname() }),
  settings: {
    // Show the bwrap member-agent sandbox option next to the Agents permission.
    get: () => ({ ...authSettings(), sandbox: Boolean(tmux.sandbox) }),
    set: async (input) => {
      if (typeof input.picker === "boolean") await authSettingsStore.set("picker", input.picker);
      if (SIGNUP_MODES.has(input.signup)) await authSettingsStore.set("signup", input.signup);
      if (typeof input.apiKey === "string") await brokerKeys.set("claude", input.apiKey);
      if (input.apiKey === null) {
        if ([instanceAccess(authSettingsStore), ...Object.values(accessOverrides(authSettingsStore))].includes("apiKey")) throw Object.assign(new Error("First choose another mode for the members who use the API key."), { statusCode: 400 });
        await brokerKeys.clear("claude");
        credentialBroker?.revoke({ all: true });
      }
      const apiKeyConfigured = () => brokerKeys.status("claude").configured;
      if (typeof input.shareSubscriptions === "boolean") await setMemberAccess(authSettingsStore, { mode: input.shareSubscriptions ? "subscription" : "own" });
      if (typeof input.memberAccess === "string") await setMemberAccess(authSettingsStore, { mode: input.memberAccess, apiKeyConfigured });
      if (input.memberAccessOverride && typeof input.memberAccessOverride.profileId === "string") {
        const { profileId, mode = null } = input.memberAccessOverride;
        if (!profileService.get(profileId) || profileService.isAdmin(profileId)) throw Object.assign(new Error("Unknown member."), { statusCode: 400 });
        await setMemberAccess(authSettingsStore, { mode, profileId, apiKeyConfigured });
      }
      return { ...authSettings(), sandbox: Boolean(tmux.sandbox) };
    },
  },
  onCreated: (profile) => ensureProfileRuntime(profile.id),
  onDisabled: (id) => { credentialBroker?.revoke({ profileId: id }); return gateway.keys.revokeProfile(id); },
  onRemoved: forgetProfileAccess,
}));

app.use(shareRoutes({ profileService, projects, ownedProjects, projectFilesService, folderSharing, todosView, notes, adminAllShares, adminRevokeShare }));

// Notify each new recipient in chat and push without delaying the response.
const activeProfileIds = () => profileService.list().map((profile) => profile.id).filter((id) => profileService.isActive(id));
async function notifyGrants(grants) {
  for (const grant of grants) {
    const ownerName = profileService.get(grant.share.ownerId)?.name || "Quelqu'un";
    await reminders.notify(grant.userId, shareNotice(grant, ownerName)).catch((error) => console.error(`Notification de partage : ${error.message}`));
  }
}
function announceShares(before) {
  adminShareList().then((after) => notifyGrants(newGrants(before, after, { activeIds: activeProfileIds() }))).catch((error) => console.error(`Notification de partage : ${error.message}`));
}
function announceSharing({ kind, key, label, ownerId, before, after }) {
  const activeIds = activeProfileIds();
  const grants = newGrants([{ kind, key, ...sharingAsShare(before, ownerId) }], [{ kind, key, label, ...sharingAsShare(after, ownerId) }], { activeIds });
  notifyGrants(grants).catch(swallow("sharing.notify"));
}

app.use("/api/usage", usageRoutes({ quotaStats, usagePrices, primaryProfileId, isAdmin: (id) => profileService.isAdmin(id) }));


// missionBrowsers is created further down; the getter runs per request.
// The ask an agent's browser waits on, as the conversation and the playbook run show it.
function browserAskOf(id) {
  const tab = lentTabs.get(id);
  // A site of the user's Chrome waiting for their OK is an ask too: they can give it from here, away from that Chrome.
  const approval = tab?.approval || null;
  const ask = tab?.askView() || missionBrowsers.get(id)?.askView() || screenControl.get(id)?.askView() || (approval ? { reason: "", lent: true, url: tab.url } : null);
  return ask && { ...ask, approval, chrome: lentTabs.extensionReachable(store.get(id)?.profileId || primaryProfileId), inChrome: Boolean(lentTabs.handoverOf(id)) };
}
const conversationService = new ConversationService({ permissionWaits, browserAsk: browserAskOf, CONTEXT_TRANSITION_MAX_MS, agentMap, autonomousAgents, dataDir, handover, mcpSignInPending, personalClaude, projectVisible, projects, promptWatcher, providerState, recoverExpiredClaude: (id) => claudeSignInRecovery.recoverExpired(id), restartHelpsClaude: (id) => claudeSignInRecovery.restartHelps(id), store, subagentReader, tmux, usage });
const buildSessionsResponse = createSessionsView({ adminDisabledEngines, engineUpdates, hostQuotas: (profileId, codexState) => quotaSwitchService.hostQuotas(profileId, codexState), installedAssistants, logoUrl, missionOf: async (profileId, session, metadata) => (projectVisible(profileId, session.projectId) ? trackingService.missionOf(session.projectId, [metadata.agentId, session.id]).catch(() => null) : null), primaryProfileId, profileService, projects, promptWatcher, providerState, screenControlEnabled, sessionVisible, sessionWritable, store, subagentReader, subscriptions, threadPins, tmux, usage, workClock });
const submitIds = new SubmitIds({ file: path.join(dataDir, "submitted-ids.json") });
app.use(sessionRoutes({ reviveAgent, FULL_ACCESS_REFUSAL, assertDirectoryAllowed, assertProfileLimits, assertSessionOwned, assertSessionWritable, buildSessionsResponse, conversationService, dataDir, engineEntry, heavyReads, installedAssistants, agentStop, localLlm, logoUrl, profileService, projectImages, projectLogos, projectSetup, projectVisible, projectWritable, projects, refusal, scratchDirectory, sessionHandover, sessionOwned, sessionVisible, signInScreen, submitIds, onPersonMessage, store, taskLifecycle, ticketToStart, tmux, usage, workspaceRoot }));

// One person's "not a question" choices: the primary keeps the legacy file, others their profile folder.
const notQuestionStores = new Map();
const notQuestionsFor = (profileId) => {
  const dir = profileId === primaryProfileId ? dataDir : path.join(dataDir, "profiles", profileId);
  if (!notQuestionStores.has(dir)) notQuestionStores.set(dir, new NotQuestionsStore({ dataDir: dir }));
  return notQuestionStores.get(dir);
};
app.use(agentSelfRoutes({ LLM_PROXY_URL, agentMap, aiFetch, aiJobs, assertSessionOwned, dataDir, handover, notQuestionsFor, projectAccessLevel, projectVisible, projects, scopedProjects, store, trackingService }));
async function measureTeam(sources, since) {
  const groups = [];
  const byAccount = new Map();
  for (const transcript of sources.claude || []) {
    const account = claudeAccountOfPath(transcript);
    if (!byAccount.has(account)) byAccount.set(account, []);
    byAccount.get(account).push(transcript);
  }
  for (const [account, list] of byAccount) groups.push({ provider: "claude", account, sources: { claude: list, codex: [] } });
  if (sources.codex?.length) groups.push({ provider: "codex", account: null, sources: { claude: [], codex: sources.codex } });
  const parts = [];
  for (const group of groups) {
    const estimator = estimatorForAccount(group.account);
    await estimator.refresh({ agents: [...autonomousAgents.entries().map(([, entry]) => entry.autonomy), { sources: group.sources }] });
    const window = estimator.windows()[group.provider];
    const value = estimator.budgetYield(group.provider);
    if (!estimator.lastScan || !window || value.reason) { parts.push({ status: "unmeasurable", reason: value.reason || (window ? "pending" : "no-quota"), provider: group.provider, account: group.account }); continue; }
    const usage = estimator.agentUsage({ sources: group.sources }, Math.max(window.start, since), group.provider);
    parts.push({ status: "ok", provider: group.provider, account: group.account, percent: Math.ceil(usagePercent(usage, value) * 10) / 10, tokens: usage.fresh + usage.cached });
  }
  return combineMeasures(parts);
}
const teamBudget = new TeamBudgetService({
  file: path.join(dataDir, "teams.json"),
  store,
  measure: measureTeam,
  interrupt: (id) => interruptSession(id),
  submit: (id, text) => tmux.submit(id, text, { force: true }),
  isWorking: async (id) => { const metadata = store.get(id); return Boolean(metadata) && await agentBusyNow(id, metadata); },
  notify: (team, title, body) => inboxNotify(team.profileId, { kind: "team", level: "alert", title, body, group: `team-${team.id}`, url: team.projectId ? `/?project=${encodeURIComponent(team.projectId)}` : "/" }),
});
await teamBudget.load({ onAside: reportDamagedFile });
teamBudget.start();
agentCommunication.teams = teamBudget;
app.use(agentMemoryRoutes({
  agentCommunication, facts: projectFacts, memory: agentMemory, projectVisible, projectWritable, sessionVisible, store,
  notifyRequest: ({ key, agent }) => reminders.notify(agent.metadata.profileId || primaryProfileId, { kind: "info", title: "Project fact to review", body: `${agent.metadata.name || "An agent"} asks to change ${key}. Approve or refuse it in the conversation.`, tag: `memory-request-${agent.sessionId}-${key}`, url: `/?session=${encodeURIComponent(agent.sessionId)}` }),
  tellAgent: async (id, text) => { if (!tmux.isHeld?.(id)) await tmux.submit(id, text, { durable: true }); },
}));
app.use(projectMemoryRoutes({
  facts: projectFacts, proposals: new FactProposals({ root: path.join(dataDir, "project-memory"), facts: projectFacts }), memory: agentMemory, projectVisible, projectWritable, sessionVisible, store,
  previewHandover: (session, metadata, onPart) => sessionHandover.preview({ session, metadata, onPart }),
}));
app.use(agentToolRoutes({ agentCommunication, chromeLock, chromeProfiles, claudeAccounts, claudeDesignTool, ensureChromeForAccount, primaryProfileId, profileService, projectWritable, relaunchAgent, relaunchBlocker, replacesChrome: (sessionId) => screenControl.replacesChrome(sessionId), lacksChrome, root, sessionOwned, sessionVisible, sessionWritable, store, subagentReader, teamBudget, tmux, usage, workspaceRoot }));
// Notification icon: the project's logo when one is found, otherwise the agent's own icon.
async function notificationIcon(sessionId) {
  if (!sessionId || !validSessionId(sessionId)) return null;
  const entry = store.get(sessionId);
  if (!entry) return null;
  if (!entry.projectLogo) return assistantIcon(entry.assistant);
  const file = (entry.projectId ? await projectImages.logoFile(entry.projectId) : null) || await projectLogos.find(entry.cwd).catch(() => null);
  return file ? `/notification-icon/${encodeURIComponent(sessionId)}.png` : assistantIcon(entry.assistant);
}

app.use(sessionMigrateRoutes({ engineCatalog, assertSessionWritable, claudeAccounts, canUseSubscription, claudeAccountsStore, installedAssistants, logoUrl, migrations, primaryProfileId, projects, notify: inboxNotify, sessionHandover, store, subscriptions, tmux }));
// For Noyau's own needs (reset, spending cap): no hold on the messages that follow.
async function interruptSession(id) {
  return (await agentStop.stop(id)).stopped;
}


// A manual restart reuses the same pane and resumes the current conversation.
// The live session of the agent that owns a mission: the board keeps its stable id or the session id it first ran in.
function missionSessionId(projectId, agentId) {
  const entries = Object.entries(store.all()).filter(([id, entry]) => entry?.projectId === projectId && (id === agentId || entry.agentId === agentId));
  return entries.sort(([, a], [, b]) => Date.parse(b.agentStateUpdatedAt || b.createdAt || 0) - Date.parse(a.agentStateUpdatedAt || a.createdAt || 0))[0]?.[0] || null;
}
async function restartMissionAgent(id, state) {
  if (state === "limited") await quotaSwitchService.tick().catch(() => {});
  if ((await threadService.state(id)).state === "stopped") { if (!(await tmux.restoreOne(id))) throw new Error("The session could not be recreated."); }
  else if (state !== "limited" || (await threadService.state(id)).state === "limited") await relaunchAgent(id);
}
// The founder's answer reaches the owner agent, restarted first when it is down (it then hears the answer from its next message).
async function tellMissionAgent(projectId, agentId, message, { restart = false } = {}) {
  const id = missionSessionId(projectId, agentId);
  if (!id) return false;
  const state = (await threadService.state(id)).state;
  if (restart && ["stopped", "limited", "error"].includes(state)) await restartMissionAgent(id, state).catch(swallow("missions.restart"));
  await threadService.send(primaryProfileId, id, { message, full: true, callerName: "Noyau" }).catch(swallow("missions.tell"));
  return true;
}
async function relaunchAgent(id) {
  const current = store.get(id);
  const threadId = current.assistant === "codex" ? current.threadId : current.agentSessionId;
  await tmux.restartAgent({ id, assistant: current.assistant, model: current.model, cwd: current.cwd, threadId, yolo: Boolean(current.yolo) });
  await store.set(id, {
    ...store.get(id),
    runningYolo: Boolean(current.yolo), runningPermissionMode: permissionModeOf(current),
    permissionRestartPending: false,
    permissionRestartError: null,
    claudeAuthRecoveredAt: current.assistant === "claude" || current.assistant === "claude-design" ? new Date().toISOString() : store.get(id)?.claudeAuthRecoveredAt,
    agentState: "available",
    agentStateUpdatedAt: new Date().toISOString(),
  });
  return { resumed: Boolean(threadId || current.conversationId) };
}

// Ignore whitespace when looking for text in the CLI input or queue because the CLI wraps long lines.
// Track the last submission per session so automatic resume does not duplicate an in-flight message.
const sendLedger = new SendLedger();

// CLI stuck on a sign-in or folder-trust screen: typed text would answer it. No capture for engines that never show one.
async function signInScreen(id) {
  const assistant = store.get(id)?.assistant;
  if (OWN_LAUNCH_HANDLING.has(assistant) && assistant !== "antigravity") return false;
  const screen = await tmux.captureVisible(id).catch(() => "");
  return blockedScreen(screen, assistant) || signInBlocking(screen, assistant);
}

async function textOnScreen(id, text) {
  const squash = (value) => String(value || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").replace(/\s+/g, "");
  const needle = squash(text).slice(0, 40);
  if (!needle) return false;
  return squash(await tmux.captureVisible(id).catch(() => "")).includes(needle);
}

const MENU_OPEN = "A menu is open in the agent's terminal. Close it first.";
// Restarting mid-turn or with a menu open would lose work or an unanswered question.
async function liveModelBlocker(id) {
  const pane = await tmux.capture(id).catch(() => "");
  if (terminalOverlay(pane, store.get(id)?.assistant)) return MENU_OPEN;
  if (parsePanePrompt(pane)) return "The agent is waiting for an answer. Reply to its question first.";
  return null;
}

async function relaunchBlocker(id) {
  const metadata = store.get(id);
  const pane = await tmux.capture(id).catch(() => "");
  // A sign-in menu over a refused message: nothing to lose, and the relaunch is what closes it.
  if (engineSetupPending(await tmux.captureVisible(id).catch(() => ""), metadata?.assistant)?.refused) return null;
  if (parsePanePrompt(pane)) return "The agent is waiting for an answer. Reply to its question first.";
  // A turn may be running behind it. A menu with no way back has none left, and the relaunch is what closes it.
  if (terminalOverlay(pane, metadata?.assistant)?.back) return MENU_OPEN;
  if (agentStatus(metadata, metadata, promptWatcher.isWaiting(id), Date.now(), pane).state === "working") return "The agent is working. Try again when it finishes.";
  return null;
}

// With nobody watching, a message refused longer ago than this is left alone: it may no longer be wanted.
const UNATTENDED_RESUME_MS = 24 * 3_600_000;
const claudeAccountSwitchService = createClaudeAccountSwitchService({
  bestClaudeAccount, canUseSubscription, claudeAccountQuotas, claudeAccounts, claudeAccountsStore, inputGate, migrations,
  noteQuotaSwitch: (id, event) => quotaSwitchService.noteQuotaSwitch(id, event),
  primaryProfileId, relaunchAgent, relaunchBlocker, sessionHandover, store, subagentReader, subscriptions, terminalClients, tmux, usage,
  recoverRefused: (id) => claudeSignInRecovery.recoverExpired(id, { maxAgeMs: UNATTENDED_RESUME_MS }),
  reloadOutdatedSignIn: (id, env) => claudeSignInRecovery.reloadOutdated(id, env),
});
const { claudeAccountHandover, claudeAccountSwitching, switchClaudeAccountInPlace } = claudeAccountSwitchService;
const claudeSignInRecovery = createClaudeSignInRecovery({
  autoSwitchEnabled: (profileId) => subscriptions.mode(profileId) !== "off",
  bestClaudeAccount, busy: (id) => claudeAccountHandover.blocker(id), canUseSubscription, claudeAccounts, liveEnv: claudeAccountSwitchService.liveClaudeEnv,
  personalClaude, primaryProfileId, relaunchAgent, store, switchAccount: switchClaudeAccountInPlace, tmux,
  resume: (id) => {
    for (const message of resumeWithGoal("claude", "Noyau: your last message was refused because the Claude sign-in had expired. It is renewed and you were relaunched on the same conversation; any background command was stopped. Answer that message now.", store.get(id)?.goal)) tmux.deliverWhenReady(id, message);
  },
});
setupLogins.onConnected = ({ engine }) => { if (engine === "claude") claudeAccountSwitchService.reconcileClaudeAccounts().catch(swallow("claude-accounts.signed-in")); };
outgoing.start("claude-account-switch", () => claudeAccountSwitchService.start());

app.use(sessionClaudeAccountRoutes({ canUseSubscription, claudeAccountQuotas, claudeAccounts, claudeAccountsStore, primaryProfileId, sessionOwned, store, subscriptions, switchClaudeAccountInPlace, tmux }));
app.use(inboxRoutes({ tmux, store, handover, agentMap, promptWatcher, heavyReads, sessionVisible, notQuestionsFor, toolCalls: callsOfAgent }));

// Review an agent's work by showing a diff, merging into its source branch, or opening a PR.
function changesSession(request) {
  const id = request.params.id;
  if (!validSessionId(id)) throw Object.assign(new Error("Agent not found."), { statusCode: 404 });
  assertSessionWritable(request.profile.id, id);
  const current = store.get(id);
  if (!current?.cwd) throw Object.assign(new Error("Agent not found."), { statusCode: 404 });
  return current;
}
// Folders a session's agent can write: its git dirs and merge target must stay there, never in a host repository.
const sessionGitRoots = (current) => [current?.projectId ? projects.get(current.projectId)?.rootPath : null, current?.cwd].filter(Boolean);
const memberGitRoots = (current) => (current && tmux.sandbox?.applies(current.profileId) ? sessionGitRoots(current) : null);
const gitScoped = (request, response, next) => withGitScope(validSessionId(request.params.id) ? memberGitRoots(store.get(request.params.id)) : null, () => next());
// The machine's gh login, git credentials and shell act as its owner: an admin person's call only (no agent, no API token).
const hostOwnerRequest = (request) => isAdminRequest(request) && !request.agentSessionId && !request.apiTokenId;
const refuseHostGitHub = (response) => response.status(403).json({ error: HOST_GITHUB_REFUSAL, code: "host-github" });
app.use("/api/sessions/:id/changes", gitScoped);
app.use("/api/sessions/:id/git", gitScoped);
app.use(sessionChangeRoutes({ changesSession, hostOwnerRequest, memberGitRoots, projectRootOf, projectVisible, projects, refuseHostGitHub, sessionVisible, sessionWritable, store, tmux }));

// Git and pull request wiring: diff sources, viewer, publishing, review, and status monitoring.
const prLinks = new PrLinks({ file: path.join(dataDir, "git-links.json") });
// Shorter polling only for the integration tests.
const prWatchInterval = process.env.NODE_ENV === "test" && Number(process.env.NOYAU_PR_WATCH_INTERVAL_MS) > 0 ? Number(process.env.NOYAU_PR_WATCH_INTERVAL_MS) : undefined;
const prWatcher = new PrWatcher({
  links: prLinks, cwdOf: (id) => store.get(id)?.cwd || null, notify: (id, text) => tmux.submit(id, text), intervalMs: prWatchInterval,
  providerOf: providerWatchResolver({ accounts: gitAccounts, projectOf: (id) => projects.get(id), sessionOf: (id) => store.get(id) }),
});
outgoing.start("prWatcher", () => prWatcher.start());
// A PR opened or linked on a session carries its tasks; the watcher's MERGED/CLOSED reaches them right away.
const linkPr = prLinks.link.bind(prLinks);
prLinks.link = async (sessionId, pr) => {
  const entry = await linkPr(sessionId, pr);
  const provider = (await taskPrRemote(store.get(sessionId)?.projectId))?.kind || "github";
  void taskLifecycle.onPrLinked(sessionId, { ...entry, provider }).catch((error) => console.warn(`PR tasks ${sessionId}: ${error.message}`));
  return entry;
};
const updatePr = prLinks.update.bind(prLinks);
prLinks.update = async (sessionId, prNumber, patch) => {
  const entry = await updatePr(sessionId, prNumber, patch);
  if (["MERGED", "CLOSED"].includes(patch?.state)) void taskLifecycle.onPrState(sessionId, prNumber, patch.state).catch((error) => console.warn(`PR tasks ${sessionId}: ${error.message}`));
  return entry;
};
const taskReconcileMs = process.env.NODE_ENV === "test" && Number(process.env.NOYAU_TASK_RECONCILE_MS) > 0 ? Number(process.env.NOYAU_TASK_RECONCILE_MS) : 10 * 60_000;
setInterval(() => {
  // Moving tasks leads to writing them back to Jira.
  if (outgoing.held()) return;
  void taskLifecycle.reconcile().catch((error) => console.warn(`Task lifecycle: ${error.message}`)).then(syncAllJira);
}, taskReconcileMs).unref?.();
const turnSnapshots = new Map();
// Queue a directory snapshot per submission to build per-turn diffs without blocking.
function snapshotSessionTurn(id, cwd, prompt) {
  if (!cwd) return Promise.resolve(null);
  const next = (turnSnapshots.get(cwd) || Promise.resolve()).then(() => withGitScope(memberGitRoots(store.get(id)), () => snapshotTurn(cwd, id, prompt))).catch(() => null);
  turnSnapshots.set(cwd, next);
  void next.finally(() => { if (turnSnapshots.get(cwd) === next) turnSnapshots.delete(cwd); });
  return next;
}
app.use("/api/runners", runnerRoutes({ service: runnerService, hub: runnerHub, mcp: runnerMcp, pin: runnerPin }));
// A session's folder may use the project's account only if it is a checkout of the project's own repository.
async function sameProjectRepo(top, project) {
  if (!project?.rootPath) return false;
  if (insidePath(top, project.rootPath)) return true;
  const common = async (dir) => { const out = (await projectGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { allowFail: true, discover: true }))?.trim(); return out ? path.resolve(out) : null; };
  const [mine, theirs] = await Promise.all([common(top), common(project.rootPath)]);
  return Boolean(mine && theirs && mine === theirs);
}
const gitProvider = providerContextResolver({ accounts: gitAccounts, remote: gitRemote, projectOf: (id) => projects.get(id), sameRepo: sameProjectRepo });
app.use("/api/sessions", gitRoutes({ session: changesSession, llm: localLlm, links: prLinks, watcher: prWatcher, hostGitHub: hostOwnerRequest, provider: gitProvider, prReview: prReviews, projectOf: (id) => projects.get(id), mergeGate: async ({ sessionId, prNumber }) => taskReviews.mergeRefusal(await tasksForMerge({ sessionId, prNumber })) }));

// New project from a connected account's repo: a fresh folder under the projects root, cloned through the Noyau mirror.
async function cloneProject({ request, account, token, info, branch, name }) {
  const profileId = request.profile.id;
  const id = `project-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const admin = profileService.isAdmin(profileId);
  // Admins otherwise may point a project at any folder: a clone always gets a new empty one, like a member's project.
  const rootPath = admin ? await memberProjectRoot(null, {}, name) : null;
  const project = await projectInput({ name, ...(rootPath ? { rootPath } : {}) }, { profileId, createdAt: new Date().toISOString() });
  try {
    if ((await fs.readdir(project.rootPath)).length) throw new Error("Le dossier du projet n'est pas vide.");
    pendingClones.set(path.resolve(project.rootPath), id);
    await gitRemote.clone({ projectId: id, provider: account.provider, cloneUrl: info.cloneUrl, token, branch, target: project.rootPath });
  } catch (error) {
    await fs.rm(project.rootPath, { recursive: true, force: true }).catch(swallow("gitRemote.cloneCleanup"));
    throw error;
  } finally {
    pendingClones.delete(path.resolve(project.rootPath));
  }
  await boardService.settings(profileId);
  // A cloned repository starts in Tickets mode unless the owner picked a default style of their own.
  const explicitDefault = TASK_MODES.includes(boardService.cache?.[profileId]?.defaultTaskMode);
  const saved = {
    ...project,
    ...(explicitDefault || project.taskMode ? {} : { taskMode: "tickets" }),
    gitRemote: { provider: account.provider, accountId: account.id, profileId, host: account.host, login: account.login, repo: info.path, repoId: info.id ?? null, defaultBranch: info.defaultBranch || branch, webUrl: info.webUrl, cloneUrl: info.cloneUrl, branch, clonedAt: new Date().toISOString() },
  };
  await projects.set(id, saved);
  return projectPayload(id, saved, profileId);
}
app.use("/api/git-accounts", gitAccountRoutes({ accounts: gitAccounts, cloneProject }));
app.use("/api/jira", jiraRoutes({ accounts: jiraAccounts, projectOf: (id) => projects.get(id), assertOwned: assertProjectOwned, saveBackend: saveTaskBackend, syncProject: syncJiraTasks }));
const mcpServersStore = new McpServersStore(path.join(dataDir, "mcp-servers.json"));
await mcpServersStore.load({ onAside: reportDamagedFile });
const mcpOAuth = new McpOAuthManager(path.join(dataDir, "mcp-oauth-tokens.json"), signingSecret);
await mcpOAuth.load({ onAside: reportDamagedFile });
app.use("/api/mcp-servers", mcpServersRoutes({ store: mcpServersStore, oauth: mcpOAuth, isPrimary: (req) => req.profile?.id === primaryProfileId }));
const linearAccounts = new LinearAccountStore(path.join(dataDir, "linear-accounts.json"), signingSecret);
await linearAccounts.load({ onAside: reportDamagedFile });
app.use("/api/linear", linearRoutes({ accounts: linearAccounts }));
const linkedEnvironments = new LinkedEnvironmentsStore(path.join(dataDir, "linked-environments.json"), signingSecret);
await linkedEnvironments.load({ onAside: reportDamagedFile });
app.use("/api/environments", linkedEnvironmentsRoutes({ store: linkedEnvironments, isPrimary: (req) => req.profile?.id === primaryProfileId, sessionHandover, sessionStore: store, tmux }));
app.use("/api/devices/simulators", deviceSimulatorsRoutes({ isPrimary: (req) => req.profile?.id === primaryProfileId }));

// Live preview: the project's dev server started in the agent's folder.
const previews = new PreviewService(devServerGate);
setInterval(async () => { if (previews.items.size) previews.forget(new Set((await tmux.list().catch(() => [])).map((session) => session.id))); }, 60_000).unref();
setInterval(async () => {
  if (!projectScripts.runs.size) return;
  const live = new Set((await tmux.list().catch(() => [])).map((session) => session.id));
  projectScripts.forget((scope) => live.has(scope) || scope.startsWith("project:") || scope.startsWith("wt:"));
}, 60_000).unref();
const missionBrowsers = new MissionBrowsers({ dataDir, blockedPorts: [port, httpsPort].filter(Boolean) });
setInterval(async () => {
  if (!missionBrowsers.sessions.size) return;
  const live = await tmux.list().catch(() => null);
  if (live?.length) missionBrowsers.forget(new Set(live.map((session) => session.id))).catch(() => {});
}, 60_000).unref();
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => { lentTabs.close(); return missionBrowsers.closeAll(); });
app.use(missionBrowserRoutes({
  signInCodes: new SignInCodes({ caller: (profileId) => googleTools.caller(profileId), mailboxOf: (profileId, projectId) => googleConnect.mailboxOf(profileId, projectId) }),
  isUnattended: (sessionId) => screenControl.modeOf(sessionId) === UNATTENDED,
  askForAddress: createAddressNotice({ settings: featureStore, notify: inboxNotify }),
  isCreatingKey, fillRefusal: (sessionId, fill) => accessSetups.fillRefusal(agentNames(sessionId), fill),
  sendGuard: commentSendGuard,
  claimPress,
  prefersExtension: (sessionId, url) => {
    const network = Object.keys(COMMENT_NETWORKS).find((id) => isOnNetwork(id, url));
    return Boolean(network) && isAnswerWork(sessionId, url) && answerWay(store.get(sessionId).projectId, network) === "extension";
  },
  missionBrowsers, lentTabs, notifyConfirm: (sessionId, confirmation) => notifyScreenConfirm(sessionId, confirmation), computerBrowser: { route: (options) => computerBrowser.route(options), get: (id) => computerBrowser.get(id), stop: (id) => computerBrowser.stop(id), usable: (id) => computerBrowser.usable(id) }, primaryProfileId, profileUploadDir, sessionVisible, store, vault, tellAgent: tellBrowserHandedBack,
  vaultProject: (projectId, profileId) => (ownerAccess.ownedBy(projects.get(projectId), profileId) ? vaultScope(projectId) : null),
  notifyAsk: (sessionId, ask) => {
    const entry = store.get(sessionId);
    // An agent working for a playbook run: the run view shows the ask with the steps it belongs to.
    const run = playbooks.runOfAgent(sessionId);
    const url = run
      ? `/?view=playbooks&project=${encodeURIComponent(run.projectId)}&run=${encodeURIComponent(run.id)}&browser=1`
      : `/?session=${encodeURIComponent(sessionId)}&browser=1`;
    return inboxNotify(entry?.profileId, { kind: "agent", title: "Your turn in the browser", body: `${entry?.name ? `${entry.name}: ` : ""}${ask.reason}`, group: `agent:${sessionId}`, url });
  },
}));
const notifyScreenConfirm = (sessionId, confirmation) => waitingAlerts.confirm(sessionId, confirmation);
const notifyEnableCard = (sessionId) => waitingAlerts.enable(sessionId);
function notifyScreenAsk(sessionId, ask) {
  const run = playbooks.runOfAgent(sessionId);
  return waitingAlerts.ask(sessionId, ask, run && `/?view=playbooks&project=${encodeURIComponent(run.projectId)}&run=${encodeURIComponent(run.id)}&browser=1`);
}
// Everything that waits for the person while an agent drives the screen. Test servers stay silent on the real computer.
const waitingAlerts = createWaitingAlerts({
  screenControl, notifier: systemNotifier({ helper: process.platform === "darwin" ? helperAlerts() : null }),
  isEnabled: () => process.env.NOYAU_SYSTEM_ALERTS !== "0" && !process.env.NODE_TEST_CONTEXT && !outgoing.held(),
  inboxNotify: (entry) => inboxNotify(primaryProfileId, entry),
  nameOf: (sessionId) => store.get(sessionId)?.name || "",
  ownerIsLooking: () => presence.attended(primaryProfileId).length > 0,
  localOrigin: () => `${secureServer ? "https" : "http"}://localhost:${frontDoor.address()?.port ?? port}`,
  reviewStatus: (item) => reviews.list(item.projectId, {}).find((entry) => entry.id === item.id)?.status || null,
});
// Agents an earlier Stop turned off get the one-tap card of a paused one; their setting stays off until the person taps.
if (!featureStore.get("screenStopPauses")) {
  await pauseStoppedBefore({
    entries: store.all(), pauses: screenControl.pauses, history: (sessionId) => screenControl.history(sessionId),
    settingChanges: async () => (await adminAudit.list({ limit: 10_000 })).filter((entry) => /^screen-control\.(stop|enable|disable)$/.test(entry.action)).map((entry) => ({ sessionId: entry.targetId, action: entry.action, atMs: Date.parse(entry.at) })),
  });
  await featureStore.set("screenStopPauses", { atMs: Date.now() });
}
screenControl.onKept = (sessionId) => { void waitingAlerts.kept(sessionId)?.catch(swallow("screen-control.kept-alert")); };
const computerTasks = new ComputerTasks({
  screenControl,
  createAgent: async ({ name, prompt, projectId, profileId }) => (await agentCommunication.create({ name, prompt, projectId, pickByQuota: true, callerName: "Computer task", profileId })).agent.sessionId,
  enable: async (sessionId) => setScreenControl(sessionId, true),
});
const computerBrowser = new ComputerBrowser({ screenControl, readsWhole: isAnswerWork, notifyEnable: notifyEnableCard, notifyAsk: notifyScreenAsk, prefersChrome: (sessionId) => playbooks.runOfAgent(sessionId)?.launchMode === "chrome" });
setInterval(async () => {
  if (!screenControl.sessionIds().length) return;
  const live = await tmux.list().catch(() => null);
  if (live?.length) screenControl.forget(new Set(live.map((session) => session.id))).catch(() => {});
}, 60_000).unref();
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => screenControl.closeAll());
app.use(computerTaskRoutes({ tasks: computerTasks, primaryProfileId }));
const macPermissions = createMacPermissions({ dataDir, paths: () => [workspaceRoot, ...Object.values(projects.all()).map((project) => project.rootPath), ...Object.values(store.all()).map((session) => session.cwd), ...obsidian.autoServerLinks().map(([, link]) => link.path)] });
app.use(macPermissionsRoutes({ macPermissions, primaryProfileId }));
app.use(remoteControlRoutes({ remoteControl: createRemoteControl({ dataDirectory: dataDir }), primaryProfileId }));
// The screen in the page, on a Mac: through the installed screen helper, which serves this service only.
const isRemoteScreenAvailable = () => Boolean(macScreenHelper) && isHelperInstalled({ isTest: isTestHelper() });
const remoteScreen = createRemoteScreen({
  connect: (onEvent) => connectHelper({ isTest: isTestHelper(), onEvent }),
  takeScreen: () => screenControl.takeForOwner(),
  giveScreenBack: () => screenControl.giveBackFromOwner(),
  record: (action, actorId, details) => { void adminAudit.record({ actorId, action, targetId: null, details }); },
});
const remoteScreenTickets = createUnlockTickets();
const isRemoteScreenOn = () => featureStore.get("remoteScreen")?.enabled === true;
app.use(remoteScreenRoutes({
  remoteScreen, tickets: remoteScreenTickets, isAvailable: isRemoteScreenAvailable, primaryProfileId, isEnabled: isRemoteScreenOn,
  setEnabled: async (enabled, actorId) => {
    await featureStore.set("remoteScreen", { enabled });
    await adminAudit.record({ actorId, action: enabled ? "remote-screen-on" : "remote-screen-off", targetId: null, details: {} });
  },
  // No server token here: agents of this computer can read it, a password or a passkey they cannot.
  identityCheck: createIdentityCheck({ name: "remote-screen", profiles: profileService, passkeys: passkeyAuth, secret: "", throttle: createLoginThrottle({ limit: 5 }), rp: relyingParty }),
}));
app.use(screenControlRoutes({
  helperApp: macScreenHelper,
  notifySetup: (sessionId) => waitingAlerts.setup(sessionId),
  alerts: waitingAlerts,
  isCreatingKey,
  sendGuard: commentSendGuard,
  screenControl, store, projects, primaryProfileId, sessionVisible, setEnabled: setScreenControl,
  setProjectEnabled: (projectId, isEnabled) => projects.set(projectId, { ...projects.get(projectId), screenControl: isEnabled }),
  onDeclined: (sessionId) => computerBrowser.noteDeclined(sessionId),
  setMaster: (isEnabled) => featureStore.set("computerControl", { ...featureStore.get("computerControl"), enabled: isEnabled }),
  permissionOf: screenPermissionOf, isAllAgents,
  setAllAgents: (allAgents) => featureStore.set("computerControl", { ...featureStore.get("computerControl"), allAgents }),
  getDefaultMode: () => screenControl.defaultMode(),
  setDefaultMode: (defaultMode) => featureStore.set("computerControl", { ...featureStore.get("computerControl"), defaultMode }),
  notifyConfirm: notifyScreenConfirm,
  notifyEnable: notifyEnableCard,
  audit: (action, details) => { void adminAudit.record({ actorId: details.profileId, action, targetId: details.sessionId || details.projectId, details }); },
  tellResumed: (sessionId) => threadService.send(primaryProfileId, sessionId, { message: "[Noyau] The person lets you use the screen again. Take a new screenshot (noyau-screen screenshot) before acting and go on from what it shows.", full: true, callerName: "Noyau" }).catch(swallow("screen-control.resume")),
  tellAgent: (sessionId) => threadService.send(primaryProfileId, sessionId, { message: "[Noyau] The founder gave the screen back to you. Take a new screenshot (noyau-screen screenshot) before acting: it says what they left and which of your actions was cut. Go on from that state: do not start over or redo what they did.", full: true, callerName: "Noyau" }).catch(swallow("screen-control.giveBack")),
  notifyAsk: notifyScreenAsk,
  onResult: (sessionId, summary, options) => computerTasks.setResult(sessionId, summary, options),
}));
app.use(sessionPreviewRoutes({ assertSessionWritable, changesSession, httpsPort, port, previews, primaryProfileId, projectSetup, projectVisible, projects, relaunchAgent, root, sessionVisible, store }));
app.use(sessionEngineRoutes({ engineCatalog, engineUpdates, inputGate, liveModelBlocker, primaryProfileId, relaunchAgent, relaunchBlocker, sessionVisible, sessionWritable, store, tmux }));
async function outdatedAgents(engine) {
  const sessions = (await tmux.list()).filter((session) => engineOf(session.assistant) === engine && store.get(session.id));
  const flags = await Promise.all(sessions.map((session) => engineUpdates.outdated(engine, session.panePid)));
  return sessions.filter((_, index) => flags[index]);
}

app.use(claudeAccountRoutes({ canManage: canManageSubscriptions, store, tmux, migrations, providerState, claudeAccounts, claudeAccountsStore, claudeAccountQuotas, primaryProfileId, personalClaude, personalClaudeConnected }));

registerEngineProviderRoutes(app, { providers: engineProviders, installedAssistants, adminDisabled: adminDisabledEngines, builtinVersions: () => engineUpdates.list(), isPrimary: (request) => request.profile?.id === primaryProfileId, canInstall: (request) => request.profile?.id === primaryProfileId || (profileService.can(request.profile?.id, "agents") && !profileService.get(request.profile?.id)?.disabled), acpStateRoot, engineUpdates });
const skillsManager = new SkillsManager({
  dataDir,
  accounts: () => claudeAccounts.list().map((account) => ({ id: account.id, name: account.name, dir: claudeAccounts.directory(account.id) })),
  agents: () => {
    const byAgent = new Map();
    const allProjects = projects.all();
    const stamp = (entry) => Math.max(0, ...["agentStateUpdatedAt", "lastClaudeTurnCompletedAt", "switchedAt", "restoredAt", "createdAt"].map((key) => Date.parse(entry[key] || "") || 0));
    for (const [id, entry] of Object.entries(store.all())) {
      if (!entry || entry.assistant === "shell") continue;
      const agentId = entry.agentId || id;
      const dir = agentSkillsDirFor(agentId);
      // Archived agents stay listed only while they still hold skills, so those remain reachable.
      if (entry.archived && !existsSync(dir)) continue;
      const recent = stamp(entry);
      const known = byAgent.get(agentId);
      if (known && known.recent >= recent) continue;
      byAgent.set(agentId, { id: agentId, name: entry.name || id, projectId: entry.projectId || null, projectName: (entry.projectId && allProjects[entry.projectId]?.name) || "", dir, recent, assistant: entry.assistant || "claude" });
    }
    return [...byAgent.values()];
  },
  projects: () => Object.entries(projects.all())
    .map(([id, project]) => ({ id, name: project?.name, root: project ? projectRootOf(project) : null }))
    .filter((project) => project.root),
});
const systems = createSystems(systemServices({
  store, projects, projectVisible: (profileId, id) => projectVisible(profileId, id), agentSkillsDir: agentSkillsDirFor, skillsManager, automations, mcpServers: mcpServersStore, projectFacts,
  vaultNames: (projectId) => vault.names(vaultScope(projectId)),
  engines: () => Promise.all(["claude", "codex", "antigravity", ...GENERIC_ENGINES].filter((id) => installedAssistants[id] === true && engineEnabled(id)).map(async (id) => {
    const models = (await engineCatalog.options(id).catch(() => null))?.models || [];
    return { id, models: models.map((model) => model.id), aliases: models.map((model) => model.family).filter(Boolean) };
  })),
  createAgent: (input) => agentCommunication.create(input),
}));
app.use("/api/admin/systems", noApiToken, (req, res, next) => (isAdminRequest(req) ? next() : res.status(403).json({ error: "Only the administrator can access this." })),
  systemsRoutes({ systems, audit: (actorId, action, details) => adminAudit.record({ actorId, action, details }) }));
const agentSkillAccess = (profileId, agentId, { write = false } = {}) => {
  for (const [id, entry] of Object.entries(store.all())) {
    if ((entry?.agentId || id) !== agentId) continue;
    if (write ? sessionOwned(profileId, id) : sessionVisible(profileId, id)) return true;
  }
  return false;
};
const certifiedSkills = new CertifiedSkills({ manager: skillsManager, log: (message) => console.warn(message) });
registerSkillsRoutes(app, {
  certified: certifiedSkills,
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  canAccess: (request) => request.profile?.id === primaryProfileId || profileService.can(request.profile?.id, "agents"),
  projectVisible,
  projectWritable,
  agentVisible: (profileId, agentId) => agentSkillAccess(profileId, agentId),
  agentWritable: (profileId, agentId) => agentSkillAccess(profileId, agentId, { write: true }),
  manager: skillsManager,
});
app.use(starterPackRoutes({ projects, projectInput, projectPayload, assertProjectOwned, forbidden, projectRoot: projectRootOf, certified: certifiedSkills }));
app.use(bugPatternRoutes({ automations, assertProjectOwned, forbidden, projectName: (id) => projects.get(id)?.name || null }));
registerNativeSessionRoutes(app, {
  nativeSessions: new NativeSessions({ claudeRoots: () => claudeAccounts.list().map((account) => claudeAccounts.directory(account.id)) }),
  store, tmux, projectVisible,
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  engineInstalled: (assistant) => installedAssistants[assistant] ?? engineProviders.installed(assistant),
});
const codexAccountRoutes = registerCodexAccountRoutes(app, {
  codexAccounts, store, tmux, sessionOwned, relaunchAgent,
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  canManage: canManageSubscriptions, canUse: canUseSubscription, primaryProfileId,
  agentWorking: async (id) => paneAgentState(await tmux.captureVisible(id)) === "working",
  codexBinary: () => (installedAssistants.codex ? codexBinary : null),
});

const engineAccountBinary = (engine) => {
  const bin = engine === "antigravity" ? (installedAssistants.antigravity ? antigravityBinary : null) : engineProviders.binary(engine);
  return bin && path.isAbsolute(bin) ? bin : null;
};
const engineAccountRoutes = registerEngineAccountRoutes(app, {
  accounts: engineAccounts, logins: setupLogins, store, tmux, primaryProfileId, sessionOwned, relaunchAgent, canUse: canUseSubscription,
  binary: engineAccountBinary,
  labels: assistantLabel,
  // Same sign-in as the machine's own account (engine registry), Antigravity's being its TUI.
  loginArgs: (engine) => (engine === "antigravity" ? [] : String(engineEntry(engine)?.login?.command || "").trim().split(/\s+/).slice(1).filter((arg) => arg && !arg.startsWith("#"))),
  agentWorking: async (id) => paneAgentState(await tmux.captureVisible(id)) === "working",
  readQuota: async (engine, env) => {
    if (engine !== "antigravity" || !engineAccountBinary("antigravity")) throw new Error("Quota non relevable.");
    const { stdout } = await execFileAsync(engineAccountBinary("antigravity"), ["-p", "/usage"], { cwd: workspaceRoot, env: { ...process.env, ...env }, timeout: 60_000, maxBuffer: 256 * 1024 });
    const quota = parseAntigravityUsage(stdout);
    if (!quota) throw new Error("Antigravity reading unreadable.");
    return quota;
  },
  // No detectPlan: Code Assist's loadCodeAssist gives no currentTier/paidTier for an Antigravity sign-in
  // (checked on 2026-11-30, docs/audits/comptes-multi-moteurs.md), so the owner picks the plan by hand.
  onChanged: () => {},
});

// On quota exhaustion, prefer accounts on the same engine before switching engines if allowed.
const quotaSwitchService = createQuotaSwitchService({ adminDisabledEngines, canUseSubscription, claudeAccountQuotas, claudeAccountSwitching, claudeAccounts, codexAccountRoutes, codexAccounts, engineAccountRoutes, engineProviders, inputGate, installedAssistants, migrations, primaryProfileId, projects, providerState, notify: inboxNotify, relaunchAgent, sessionHandover, store, subscriptions, tmux });
const { subscriptionItems } = quotaSwitchService;
outgoing.start("quotaSwitchService", () => quotaSwitchService.start());

app.use(subscriptionRoutes({ subscriptions, subscriptionItems, primaryProfileId, claudeAccounts, engineAccounts }));
app.use(subscriptionShareRoutes({ shares: subscriptionShares, subscriptionItems, profiles: profileService, canManage: canManageSubscriptions, canUse: canUseSubscription }));
registerMcpOAuthRoutes(app, { store, tmux, sessionOwned, panePids: (sessionId) => listPanePids(tmux, sessionId), processTree: (pid) => usage.processTree(pid) });
const threadSettings = new ThreadSettingsStore(path.join(dataDir, "thread-settings.json"));
await threadSettings.load().catch((error) => console.warn(`[threads] unreadable settings: ${error.message}`));
const threads = registerThreadRoutes(app, { store, tmux, owned: sessionWritable, visible: sessionVisible, settings: threadSettings, pins: threadPins, canConfigure: (request) => profileService.isAdmin(request.profile.id), statusOf: async (session) => agentToolsStatus.status(session.id, await tmux.capture(session.id), session, store.get(session.id) || {}) });
setInterval(() => { threads.sweep().catch((error) => console.warn(`[fils] balayage: ${error.message}`)); }, 5 * 60_000).unref();

app.use(engineRoutes({ engineProviders, engineUpdates, isAdminRequest, outdatedAgents, relaunchBlocker, relaunchAgent }));

outgoing.start("memory-check", () => new OutdatedCheck({
  facts: projectFacts, folderOf: (projectId) => projects.get(projectId)?.rootPath || null, list: () => tmux.list(), workedAt: ({ id }) => store.get(id)?.workedAt || null,
  send: (session, message) => agentCommunication.send(session.id, { message, callerName: "Noyau" }),
  sent: { get: () => featureStore.get("agentsMdRefresh"), set: (value) => featureStore.set("agentsMdRefresh", value) },
}).start());
agentCommunication.countTrial = createAgentCountTrial({
  file: path.join(dataDir, "agent-count-trial.json"), agentCommunication, heavyReads, memoryGuard, projects, sessionVisible, sessionWritable, store, systemResources,
  hostQuotas: (profileId) => quotaSwitchService.hostQuotas(profileId || primaryProfileId, providerState.get("codex")), transcriptFile: (entry) => agentTranscriptFile(entry, handover),
});
outgoing.start("agent-count-trial", () => agentCommunication.countTrial.start());
outgoing.start("engine-maintenance", () => startEngineMaintenance({ claudeAccountHandover, engineUpdates, outdatedAgents, promptWatcher, relaunchAgent, store, tmux }));

const historyFolders = createHistoryFolders({
  isSandboxed: (profileId) => Boolean(tmux.sandbox?.applies(profileId)),
  memberFolders: (profileId) => ({ home: sandboxHome(profileId), accounts: sandboxAccounts(profileId) }),
  claudeAccountsRoot: claudeAccounts.root,
});
const sessionReset = new SessionReset({ agentArchiveService, agentMap, agentMemory, conversationResponses: conversationService.responses, handover, historyFolders, interruptSession, store, subagentReader, tmux, todosView, usage });
agentCommunication.closeAgent = (id, details) => sessionReset.archive(id, details);
// Every message for an agent stays here until its conversation holds it.
const messageOutbox = tmux.outbox = new MessageOutbox({
  file: path.join(dataDir, "message-outbox.json"),
  isPaused: () => outgoing.held(),
  currentId: (id) => (store.get(id) ? id : Object.keys(store.all()).find((other) => agentNames(other).includes(id)) || null),
  incoming: async (id) => {
    const entry = store.get(id);
    const file = entry && await agentTranscriptFile(entry, handover).catch(() => null);
    // Claude names its file at its start and writes it with the first message: none yet means that nothing arrived. Never
    // named, there is nothing to look into.
    if (!file) return entry?.assistant === "claude" && entry.transcriptPath ? [] : null;
    return (await transcriptEntries(file, entry.assistant, agentMap, { depth: 50 })).filter((message) => message.role === "user");
  },
  stateOf: async (id, text) => {
    const entry = store.get(id);
    if (agentStop.isHeld(id)) return "stopped";
    if (inputGate.busy(id) || tmux.submitQueues?.has(id) || tmux.waking?.has(id) || sendLedger.inFlight(id, text)) return "busy";
    if (entry.hibernatedAt) return "free";
    tmux.invalidateReads(["capture-pane", "-t", id]);
    const [screen, history, styled] = await Promise.all([tmux.captureVisible(id), tmux.capture(id, 500), tmux.captureStyled(id)]);
    const { state } = agentStatus(entry, entry, promptWatcher.isWaiting(id), Date.now(), history);
    if (parsePanePrompt(screen) || terminalOverlay(screen, entry.assistant)) return "menu";
    // Pasted and not drawn yet: it is looked at again, even while the agent works.
    if (tmux.holdsPaste(id, text.trim())) return "typed";
    if (await tmux.holdsDraft(id, text)) return "draft";
    // An agent that ended with a question takes a message; a menu does not.
    // Only its screen counts: our own send is what stored "working", and a message lost since would pass for work done.
    if (paneAgentState(history) === "working") return "working";
    if (!screen.trim() || !["available", "waiting"].includes(state)) return "busy";
    if (inputHolds(screen, text)) return "typed";
    if (holdsMessage(history, text)) return "shown";
    // Someone else's text is in the input: ours would be glued to it. No input at all: a menu Noyau does not know.
    if (!["claude", "codex", "antigravity"].includes(entry.assistant) || inputIsEmpty(styled)) return "free";
    return hasInput(styled) ? "busy" : "menu";
  },
  hasWorkedSince: async (id, sinceMs) => {
    const entry = store.get(id);
    if (Date.parse(entry?.lastClaudeTurnCompletedAt || "") > sinceMs) return true;
    const file = entry && await agentTranscriptFile(entry, handover).catch(() => null);
    return Boolean(file) && (await transcriptEntries(file, entry.assistant, agentMap, { depth: 50 })).some((message) => message.role !== "user" && message.at > sinceMs);
  },
  send: async (id, text, isInInput, onEnter, onPaste, onLost) => {
    sendLedger.start(id, text);
    try {
      if (isInInput && !tmux.holdsPaste(id, text.trim())) await tmux.withSubmitLock(id, async () => { await onEnter(); await tmux.confirmSubmit(id, text, { delayMs: 0 }); });
      else return await tmux.sendKept(id, text, { onEnter, onPaste, onLost });
    } finally { sendLedger.settle(id); }
  },
  ownerOf: (id) => store.get(id)?.profileId || null,
  onArrived: (id, text) => tmux.pendingPastes?.forget(id, text.trim()),
  isAside: (id, text) => tmux.isPasteAside(id, text.trim()),
  onBlocked: (item, why) => tellAuthor(item, "Message waiting for", why === "unread"
    ? "it was called four times and has not read it. No more line is typed; the message stays in its inbox, so do not send it again."
    : why === "draft"
    ? "a text typed and not sent is in its terminal. Send or clear it there: the message goes out after that, so do not send it again."
    : "a menu or a question is open in its terminal. It goes out once that is closed, so do not send it again."),
  onFailed: (item, { reason, isDoubtful }) => (isDoubtful
    ? tellAuthor(item, "Message perhaps not received by", `${reason}. Check in the conversation before you send it again.`)
    : tellAuthor(item, "Message not delivered to", `${reason}.`)),
});
// Between agents, a message can be read from an inbox instead of typed: the same queue keeps it.
agentCommunication.inbox = new MessageInbox({
  outbox: messageOutbox,
  isEnabled: () => featureStore.get("agentInbox")?.enabled === true,
  type: (id, line) => tmux.submit(id, line),
  // Only these engines draw an input Noyau can read; a sleeping agent has none yet.
  isInputClear: async (id) => {
    const entry = store.get(id);
    return Boolean(entry?.hibernatedAt) || !["claude", "codex", "antigravity"].includes(entry?.assistant) || tmux.isInputEmpty(id);
  },
  // A line pasted and drawn late is settled, or it would hold everything behind it.
  enter: (id, line) => tmux.withSubmitLock(id, () => (tmux.holdsPaste(id, line) ? tmux.settlePaste(id, line) : tmux.confirmSubmit(id, line, { delayMs: 0 }))),
  maxBytes: (id) => inboxMaxBytes(store.get(id)?.assistant),
  hasProof: async (id, messageId, text) => {
    const entry = store.get(id);
    const file = entry && await agentTranscriptFile(entry, handover).catch(() => null);
    return Boolean(file) && await transcriptJoined(file, messageId, text);
  },
});
// What proves that a pasted text not drawn yet was lost: the agent at rest, and a conversation that does not hold it.
tmux.pasteProof = {
  hasDraft: (id) => inputGate.hasDraft(id),
  isAtRest: async (id) => {
    const entry = store.get(id);
    if (!entry) return false;
    const history = await tmux.capture(id, 500);
    return paneAgentState(history) !== "working" && ["available", "waiting"].includes(agentStatus(entry, entry, promptWatcher.isWaiting(id), Date.now(), history).state);
  },
  hasEndedTurnSince: async (id, sinceMs) => Date.parse(store.get(id)?.lastClaudeTurnCompletedAt || "") > sinceMs,
  hasArrived: async (id, text, sinceMs) => Boolean((await messageOutbox.incoming(id))?.some((message) => (!message.at || message.at >= sinceMs - (sinceMs % 1000)) && holdsMessage(message.text, text))),
};
/** Its author hears about a message that does not go: the account that wrote it, and the agent if it was one. */
async function tellAuthor({ sessionId, text, from, silentToldAtMs, failedAtMs }, title, why) {
  const name = store.get(sessionId)?.name || "an agent";
  // Never another account's inbox: without a known author, only the log tells.
  // One notification for a whole silence, and silentAgents sends it: an agent's message that waits tells only that agent.
  if (from?.profileId && (failedAtMs || !from.sessionId)) await inboxNotify(from.profileId, { kind: "agent", level: silentToldAtMs ? "info" : "alert", title: `${title} ${name}`, body: `${why} “${text.replace(/\s+/g, " ").slice(0, 160)}”`, group: `message-${sessionId}`, url: `/?session=${encodeURIComponent(sessionId)}` });
  // Not awaited: that agent may be busy, and other messages wait for this pass.
  if (from?.sessionId && store.get(from.sessionId)) void tmux.submit(from.sessionId, `Noyau: ${title.toLowerCase()} ${name}: ${why}\n“${text.replace(/\s+/g, " ").slice(0, 160)}”`).catch(swallow("message-outbox.tell-agent", { repeatMs: HOURLY }));
}
await messageOutbox.load().catch(swallow("message-outbox.load"));
for (const item of messageOutbox.pastedItems()) tmux.pending.note(item.sessionId, { text: item.text.trim(), pastedAtMs: item.pastedAtMs, panePid: item.panePid, onEnter: () => messageOutbox.entered(item), onLost: () => messageOutbox.lost(item) });
outgoing.start("message-outbox", () => messageOutbox.start());
const silentAgentOwner = (id) => store.get(id)?.profileId || primaryProfileId;
const silentAgents = new SilentAgents({
  isPaused: () => outgoing.held(),
  waiting: () => messageOutbox.waiting(),
  look: async (id) => {
    const entry = store.get(id);
    if (!entry || entry.assistant === "shell") return null;
    const known = { isStopped: agentStop.isHeld(id), isTyping: inputGate.busy(id), hasFailed: Boolean(entry.launchError), isAsleep: Boolean(entry.hibernatedAt) };
    if (Object.values(known).some(Boolean)) return silenceCause(known);
    tmux.invalidateReads(["capture-pane", "-t", id]);
    const [history, styled] = await Promise.all([tmux.capture(id, 500), tmux.captureStyled(id)]);
    const { state, blocked, menu } = agentStatus(entry, entry, promptWatcher.isWaiting(id), Date.now(), history);
    const isWorking = state === "working";
    const file = isWorking && await agentTranscriptFile(entry, handover).catch(() => null);
    const workedAt = file ? await lastWorkAt(file) : null;
    return silenceCause({
      state, isBlocked: blocked && !menu, hasMenu: Boolean(menu || promptWatcher.isWaiting(id) || parsePanePrompt(history)),
      hasText: hasInput(styled) && !inputIsEmpty(styled),
      hasSubagents: isWorking && Boolean(entry.transcriptPath) && (await subagentReader.list(entry.transcriptPath)).some((item) => item.running),
      quietMs: workedAt ? Date.now() - workedAt : null,
    });
  },
  retry: (id) => messageOutbox.retryNow(id),
  mark: (id, atMs) => messageOutbox.markSilent(id, atMs),
  // Straight to the inbox and the devices: the queue that is stuck plays no part.
  tell: (id, silence) => inboxNotify(silentAgentOwner(id), { kind: "agent", level: "alert", ...silenceNotice({ name: store.get(id)?.name || "An agent", ...silence }), tag: silentAgentTag(id), url: `/?session=${encodeURIComponent(id)}`, target: { kind: "session", id } }),
  alerts: () => profileService.list().flatMap((profile) => reminders.items(profile.id)).map((item) => item.tag || "").filter((tag) => tag.startsWith(silentAgentTag(""))).map((tag) => tag.slice(silentAgentTag("").length)),
  clear: async (id) => { for (const profile of profileService.list()) await reminders.dismissTag(profile.id, silentAgentTag(id)); },
});
outgoing.start("silent-agents", () => silentAgents.start());
const workingAgents = (projectId) => Object.entries(store.all()).filter(([, entry]) => entry?.projectId === projectId && entry.cwd && !entry.archived && !entry.migratedTo && !["shell", "custom"].includes(entry.assistant))
  .map(([sessionId, entry]) => ({ id: agentIdentity(sessionId, entry, store).agentId, sessionId, name: entry.name || "An agent", cwd: entry.cwd, profileId: entry.profileId || null, worktreeBranch: entry.worktree?.branch || null }));
async function isInTurn({ sessionId }) {
  const entry = store.get(sessionId);
  if (!entry || entry.archived || entry.hibernatedAt || agentStop.isHeld(sessionId) || await sendPending(sessionId)) return false;
  const pane = await tmux.capture(sessionId).catch(() => "");
  return agentStatus(entry, entry, promptWatcher.isWaiting(sessionId), Date.now(), pane).state === "working";
}
const conflictWatch = new ConflictWatch({
  file: path.join(dataDir, "branch-conflicts.json"),
  isPaused: () => outgoing.held(),
  projects: () => Object.keys(projects.all()),
  agents: workingAgents,
  callsOf: (agent) => callsOfAgent(agent.sessionId),
  scoped: (agent, task) => withGitScope(memberGitRoots(store.get(agent.sessionId)), task),
  isWorking: isInTurn,
  // Typed while its turn runs or not at all: the queue that keeps messages would wake it for this later.
  tell: async (agent, text) => { if (await isInTurn(agent)) await tmux.submit(agent.sessionId, text); },
});
outgoing.start("branch-conflicts", () => conflictWatch.start());
const agentProcesses = new AgentProcesses({ allPanePids: async () => (await tmux.run(["list-panes", "-a", "-F", "#{pane_pid}"])).stdout.split("\n").map(Number).filter((pid) => pid > 1) });
const agentAutoArchive = new AgentAutoArchive({
  store, tmux, archives: agentArchiveService,
  close: (id, options) => sessionReset.archive(id, options),
  settingOf: (profileId) => profileService.get(profileId || primaryProfileId)?.agentAutoArchive,
  isHeld: () => outgoing.held(),
  keepReason: createKeepReason({
    tmux,
    isPinned: (id, entry) => threadPins.isPinnedByAnyone(id, entry),
    isScheduled: (id) => Object.values(automations.store.all()).some((task) => task.enabled && agentNames(id).includes(task.boundThread?.id)) || agentNames(id).some((name) => playbooks.runOfAgent(name)) || isCreatingKey(id),
    isBusy: (id, entry) => migrations.has(id) || agentBusyNow(id, entry),
    statusOf: async (session, entry) => agentStatus(session, entry, promptWatcher.isWaiting(session.id), Date.now(), await tmux.captureVisible(session.id)),
    // Something of its own is in front of the person: a review, a mission question, a request on the screen or in its browser.
    isWaitedFor: async (id, entry) => {
      const names = agentNames(id);
      if (missionBrowsers.sessions.get(id)?.ask || screenControl.pendingRequests().some((request) => request.sessionId === id)) return true;
      if (!entry.projectId) return false;
      if (reviews.list(entry.projectId, { status: "pending" }).some((item) => names.includes(item.createdBy?.agentId))) return true;
      return (await trackingService.progressOf(entry.projectId, names)).some((board) => board.features.some((feature) => feature.status === "blocked" && feature.question));
    },
    messagesOf: async (entry) => (await readAgentConversation(entry, { handover, agentMap })).messages,
    ignoredQuestions: (entry) => notQuestionsFor(entry.profileId || primaryProfileId).ignored(),
    hasUnsent: (id) => inputGate.hasDraft(id) || inputGate.pending(id) > 0 || messageOutbox.has(agentNames(id)) || unsentDrafts.has(agentNames(id)),
    isOpen: (id) => Boolean(terminalClients.get(id)?.size),
    hasBackgroundWork: (id, entry, session) => projectScripts.list(id).length > 0 || previews.items.has(id) || missionBrowsers.sessions.has(id) || Boolean(screenControl.cardsOf(id)) || agentProcesses.hasWork(id, entry, session),
    hasUnpushedWork,
  }),
});
const autoArchiveMs = process.env.NODE_ENV === "test" && Number(process.env.NOYAU_AUTO_ARCHIVE_MS) > 0 ? Number(process.env.NOYAU_AUTO_ARCHIVE_MS) : undefined;
outgoing.start("auto-archive", () => agentAutoArchive.start({ firstMs: autoArchiveMs, everyMs: autoArchiveMs }));
app.use(sessionHistoryRoutes({ LLM_PROXY_URL, accessToken, activeProfileIds, agentArchiveService, agentMap, aiFetch, aiJobs, assertLaunchAllowed, assertSessionOwned, assertSessionWritable, handover, missionBrowsers, profileService, screenControl, sessionOwned, sessionReset, store, tmux, unsentDrafts }));
app.use(sessionContextRoutes({ agentSettingsFile, assertSessionWritable, contextAudit, recordContextMarker, sessionReset, store, tmux }));

// Return a JSON 404 for unknown API routes so newer clients do not receive Express's HTML page.
app.use("/api", (_request, response) => {
  response.status(404).json({ error: "This feature does not exist on this server: update Noyau.", code: "unknown-route" });
});

app.use((error, request, response, _next) => {
  logHttpError(error, request);
  if (error.code === "LIMIT_FILE_SIZE") {
    return response.status(413).json({ error: `File too large (maximum size: ${MAX_UPLOAD_MB} MB).` });
  }
  const status = httpErrorStatus(error);
  if (error.retryAfter) response.setHeader("Retry-After", String(error.retryAfter));
  response.status(status).json({ error: publicErrorMessage(error, { secrets: [accessToken] }), ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}), ...(typeof error.publicCode === "string" ? { code: error.publicCode } : {}) });
});

if (process.env.NODE_ENV === "production") {
  // It names the exact version; apps read it signed in, at /api/mobile/ui/manifest.
  app.use(hideBuildManifest);
  app.use(precompressedStatic(path.join(root, "dist")));
  app.use(express.static(path.join(root, "dist"), { index: false, setHeaders: staticCacheHeaders }));
  app.use((request, response, next) => {
    if (!["GET", "HEAD"].includes(request.method) || request.path.startsWith("/api/")) return next();
    // Return 404 for missing hashed assets; serving HTML as a JS module would leave a blank app.
    if (request.path.startsWith("/assets/") || path.extname(request.path)) return response.status(404).type("text/plain").send("Not found");
    // Set the send root explicitly because hidden worktree directories otherwise produce a 404.
    response.sendFile("index.html", { root: path.join(root, "dist") });
  });
} else if (process.env.NODE_ENV !== "test") {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({ configFile: path.join(root, "vite.config.js"), server: { middlewareMode: true }, appType: "spa" });
  app.use(vite.middlewares);
}

const server = http.createServer(app);
const localTls = !serverConfig.behindProxy && process.env.NOYAU_TLS_CERT && process.env.NOYAU_TLS_KEY
  ? await createLocalTlsServer(app, dataDir, process.env, { contextFor: easyAddress.contextFor })
  : null;
const secureServer = localTls?.server || null;
if (process.env.NOYAU_TLS_CERT) runnerPinValue = certificatePin(await fs.readFile(process.env.NOYAU_TLS_CERT, "utf8").catch(() => ""));
// A VPN or network joined after startup gets an address the local certificate must name, or phones refuse wss:// on it.
if (secureServer) setInterval(() => {
  void refreshLocalTls(dataDir).then(async (reissued) => {
    if (!reissued) return;
    await localTls.reload();
    console.log("Local HTTPS certificate reissued for the machine's new addresses.");
  }).catch((error) => console.warn(`Local HTTPS certificate not reissued: ${error.message}`));
}, 5 * 60_000).unref();
const realtimeSockets = createRealtimeSockets({
  TERMINAL_WRITE_TYPES, agentStop, app, authenticated, broadcastVoice, buildSessionsResponse, clearSkillsCache, connectionAllowed: httpAuth.connectionAllowed,
  heavyReads, hostAllowed, inputGate, instanceId, isProbeAllowed, listModules, liveConnections, nativeWebSocketTickets, noteRefusedHost, noyauHome,
  primaryProfileId, profileService, profileUploadDir, projectOrderStore, promptTriage, promptWatcher,
  recordContextMarker, runnerHub, scopedProjects, sendLedger, serverConfig, sessionVisible, sessionWritable,
  messageOutbox, onPersonMessage, setAgentState, signInScreen, submitIds, skillsManager, snapshotSessionTurn, store, terminalClients, terminalPtys,
  textOnScreen, tmux, uploadsDir, voiceEvents, voiceHolder, voiceService, workspaceRoot,
  onRemoteScreen: remoteScreenSocket({ remoteScreen, tickets: remoteScreenTickets, isEnabled: isRemoteScreenOn }),
});
const { sockets, voiceSockets, sessionChangeSockets } = realtimeSockets;
realtimeSockets.attach(server, secureServer);
// Last resort: one failed request must not take the whole server down (Node exits on an unhandled rejection by default).
process.on("unhandledRejection", (reason) => logEvent("error", "unhandled_rejection", { message: String(reason?.message || reason), stack: String(reason?.stack || "") }));

// Serve both protocols on one port: the first byte 0x16 indicates a TLS handshake.
// Forward everything else to HTTP so clients do not need to choose a port by protocol.
const onFrontDoor = secureServer
  ? (socket) => {
      socket.setTimeout(15_000);
      socket.once("timeout", () => socket.destroy());
      socket.once("error", () => socket.destroy());
      // Peek at the first byte without starting flowing mode so TLS receives the remaining bytes intact.
      socket.once("readable", () => {
        const first = socket.read(1);
        if (!first) return socket.destroy();
        socket.setTimeout(0);
        socket.unshift(first);
        (first[0] === 0x16 ? secureServer : server).emit("connection", socket);
      });
    }
  : null;
const frontDoor = onFrontDoor ? net.createServer(onFrontDoor) : server;
if (onFrontDoor && process.platform === "darwin") easyPorts = new EasyPorts({ onConnection: onFrontDoor, isOpenToNetwork: () => listensOnLan(host), onError: (error) => logEvent("warn", "easy_address_port", { message: error.message }) });

// apps/server/start.js waits on this promise when another process starts the server.
export const ready = new Promise((resolve, reject) => {
  frontDoor.once("error", reject);
  frontDoor.once("listening", () => resolve({ port: frontDoor.address()?.port ?? port, host, secure: Boolean(secureServer) }));
});
// Port taken or refused: a server nobody can reach must not keep running its timers on the same data. No store is flushed:
// another Noyau may own that data. The failure code makes the service manager try again. Started by start.js, the caller decides.
ready.catch((error) => {
  logEvent("error", "listen_failed", { message: error.message });
  if (isMainScript(import.meta.url)) process.exit(1);
});

// Browsers here load an unpacked Noyau for Chrome: give them this version (they reload themselves).
if (process.env.NODE_ENV !== "test") void syncExtensionCopies({ log: (result) => logEvent(result.error ? "warn" : "info", "chrome_extension_synced", result) });
// After every dependency of the playbooks (the vault, the threads) exists: the first pass tells agents where to resume.
outgoing.start("playbooks", () => playbooks.startWatchdog());
const missionEnv = (name) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : undefined);
const missionWatchdog = new MissionWatchdog({
  timings: Object.fromEntries(Object.entries({ idleMs: missionEnv("NOYAU_MISSION_IDLE_MS"), stallMs: missionEnv("NOYAU_MISSION_STALL_MS"), tickMs: missionEnv("NOYAU_MISSION_TICK_MS") }).filter(([, value]) => value)),
  deps: {
    projectIds: () => Object.keys(projects.all()),
    boards: (projectId) => trackingService.watchable(projectId),
    patch: (projectId, slug, change) => trackingService.patchWatch(projectId, slug, change),
    landed: (projectId, sessionId, commit) => taskLifecycle.landed({ projectId, sessionId, commit }),
    closeFeature: (projectId, slug, featureId, commit) => trackingService.closeFeature(projectId, slug, featureId, { commit }),
    sessionOf: (projectId, agentId) => missionSessionId(projectId, agentId),
    agentState: async (id) => {
      const state = (await threadService.state(id)).state;
      return { state, at: Date.parse(store.get(id)?.agentStateUpdatedAt || "") || 0 };
    },
    restartAgent: (id, state) => restartMissionAgent(id, state),
    tell: (id, message) => threadService.send(primaryProfileId, id, { message, full: true, callerName: "Noyau" }),
    notifyQuestion: (projectId, board, feature) => inboxNotify(primaryProfileId, { kind: "agent", title: "Your answer is needed", body: `${board.agentName ? `${board.agentName}: ` : ""}${feature.question.text}`, tag: questionTag(board.id, feature.id), group: `mission:${board.id}:${feature.id}`, url: `/?view=missions&project=${encodeURIComponent(projectId)}` }),
    clearQuestion: (_projectId, board, featureId) => reminders.dismissTag(primaryProfileId, questionTag(board.id, featureId)),
    notifyStalled: (projectId, board, feature, { reason }) => inboxNotify(primaryProfileId, { kind: "agent", title: "A mission is stuck", body: `${board.title}: ${reason === "idle" ? "no progress for a day" : "the agent did not move after several reminders"} at "${feature.title}".`, tag: `mission-stalled-${board.id}`, url: `/?view=missions&project=${encodeURIComponent(projectId)}` }),
  },
});
outgoing.start("missions", () => missionWatchdog.start());
frontDoor.listen(port, host, () => {
  noyauHome.localPort = frontDoor.address()?.port ?? port;
  // On standby this machine holds the same Noyau Connect identity as the active one: it stays off.
  void standbyState(dataDir).then((standby) => (standby ? null : noyauHome.load())).catch((error) => console.warn(`Noyau Connect not started: ${error.message}`));
  const addresses = reachableLanAddresses(host);
  console.log(`Noyau actif: ${secureServer ? "https" : "http"}://localhost:${port}`);
  for (const address of addresses) console.log(`Network/VPN: ${secureServer ? "https" : "http"}://${address}:${port}`);
  syncWifiDiscovery();
  void syncEasyName();
  easyAddress.onChange(() => void syncEasyName());
  // macOS: a service made before the screen helper gets the option it asks for, once, after an update has settled.
  if (process.platform === "darwin") leaveWithApp();
  if (process.platform === "darwin") setTimeout(() => { void upgradeOwnService({ dataDir, port: serverConfig.port, host: serverConfig.host, version: appVersion, isBusy: async () => (await readUpdateStatus(dataDir))?.state === "running" }).catch((error) => console.warn(`Service update: ${error.message}`)); }, SERVICE_UPGRADE_DELAY_MS).unref();
  // Former modules that left the core come back from the signed catalogue, in the background; a failure shows the admin banner.
  setTimeout(() => { void plugins.reinstallPending().catch((error) => console.warn(`Plugin reinstall: ${error.message}`)); }, 5000).unref();
});

if (secureServer) {
  const securePort = httpsPort;
  listenSecure(secureServer, securePort, process.env.NOYAU_HTTPS_HOST || host);
}

promptWatcher.start();
claudeQuota.start();
claudeAccountQuotas.start();
void claudeAccounts.applyAutoCompactAll(nativeCompactTokens()).catch(swallow("claude-accounts.auto-compact"));
// Reconcile Claude accounts with the running process instead of rebinding on restart.
void claudeAccountQuotas.refresh().catch(swallow("claude-quotas.refresh"));
antigravityQuota.start();
codexQuota.start();
quotaNotifier.start();
outgoing.start("codexCapacityRetry", () => codexCapacityRetry.start());
outgoing.start("autonomousAgents", () => autonomousAgents.start());
quotaStats.start();
usageWatch.start();
outgoing.start("context-auto-fresh", () => contextAutoFresh.start());
outgoing.start("context-auto-compact", () => contextAutoCompact.start());
void removeOrphanFolders().then((count) => { if (count) logEvent("info", "orphan_todo_folders_removed", { count }); });
outgoing.start("background-schedulers", () => startBackgroundSchedulers({ agentMap, ensureProfileRuntime, profileService, projectVisible, projects, remindersService: reminders }));
