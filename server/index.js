// SPDX-License-Identifier: AGPL-3.0-only
import "./threadpool.js";
import { setHostExecPolicy } from "./host-exec-guard.js";
import { httpErrorStatus, logHttpError, publicErrorMessage } from "./http-error.js";
import { selectClaudeAccount, selectClaudeFallback } from "./claude-account-selection.js";
import { answeredQuestions, classifyInBackground, judgedNotQuestion } from "./question-status.js";
import { NotQuestionsStore } from "./not-questions.js";
import { applyAntigravityLiveModel } from "./antigravity-live-model.js";
import { claudeNeedsAttention } from "./agent-notification.js";
import { autoCloseCandidates, finishedTodos } from "./todo-autoclose.js";
import { ensureLocalTls, refreshLocalTls } from "./local-tls.js";
import { totalTodoUnread } from "../shared/todo-unread.js";
import { DevicePresence } from "./device-presence.js";
import { geminiPrivacySettings } from "./engine-privacy.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import express from "express";
import multer from "multer";
import pty from "node-pty";
import sharp from "sharp";
import { WebSocketServer } from "ws";
import { guardSocket, pumpTerminalOutput, startHeartbeat } from "./websocket-guards.js";
import { SessionStore, flushAllStores, pendingStoreWrites } from "./session-store.js";
import { SessionsStore } from "./conversation-history.js";
import { BackgroundTasks, ClientErrorLog, HealthMonitor, lastCrash, recordCrash, requestIdMiddleware } from "./observability.js";
import { jsonWriteStats } from "./json-file.js";
import { InputGate, draftAfterInput } from "./input-gate.js";
import { resolveModules, sanitizeModules, migratedModules, applyModuleRoles, sanitizeModuleRoles } from "./app-modules.js";
import { LoginAttempts } from "./login-attempts.js";
import { PluginService } from "./plugin-service.js";
import { legacyPluginRoutes, pluginDeviceRoutes, pluginFrameRoute, pluginRoutes } from "./plugin-routes.js";
import { cleanAllowedWidgets } from "../shared/home-widgets.js";
import { claudeSignInKeys, engineSetupPending } from "./engine-setup.js";
import { agentsStatus, remoteStatus, reachableLanAddresses, systemStatus, findBinary } from "./setup-status.js";
import { registerEngineInstallRoutes } from "./engine-install.js";
import { migrateListenHost, readServerConfig, resolveServerConfig } from "./server-config.js";
import { registerServerConfigRoutes } from "./server-config-routes.js";
import { createHostPolicy, hostName, loopbackPort, refuseHttp, refuseUpgrade, gateHosts, startHostGate } from "./host-guard.js";
import { listenState, registerExposureProbe, registerExposureRoutes, probeSocket } from "./exposure-routes.js";
import { NoyauHome } from "./noyau-home.js";
import { registerNoyauHomeRoutes, relayedRequestMiddleware } from "./noyau-home-routes.js";
import { ensureInstanceId, phoneUrl as exposurePhoneUrl } from "./exposure.js";
import { WifiPairing } from "./wifi-pairing.js";
import { isPrivateLanAddress, registerWifiPairingPublicRoutes, registerWifiPairingRoutes } from "./wifi-pairing-routes.js";
import { WifiDiscovery } from "./wifi-discovery.js";
import { CredentialMirror } from "./credential-mirror.js";
import { accountOverlay, bwrapAvailable, memberCredentials, referencedFiles, sandboxCommand, SCOPE_SCRIPT, scopePrefix, seedCommand, sharedCredentialEngine, sharedCredentialConfigDirectory } from "./sandbox.js";
import { configureProjectExec, projectExecFile } from "./project-exec.js";
import { agentUserStatus, resolveAgentUser } from "./agent-user.js";
import { shareOwnFiles } from "./agent-runner.mjs";
import { TmuxController, batchTmuxCommands, literalKeyCommands, opensShell, submitTextCommands, validSessionId } from "./tmux.js";
import { PushService } from "./push-service.js";
import { UsageService, lastClaudeMessage, parseClaudeRateLimits, refreshExpiredQuota } from "./usage.js";
import { ProjectLogoService, IMAGE_EXTENSIONS } from "./project-logo.js";
import { sendMobileRelease } from "./mobile-releases.js";
import { ProjectFilesService } from "./project-files-service.js";
import { FileSortService, TRASH_DAYS, PROTECTED_HOURS, EXPIRE_DAYS } from "./file-sort-service.js";
import { agentNotificationTitle, PromptWatcher } from "./prompt-watcher.js";
import { agentAlertTitle, agentAlertBody } from "../shared/agent-alerts.js";
import { MIN_NATIVE_APP } from "../shared/native-compat.js";
import { loadUiSigningKey, uiBundleRoutes } from "./ui-bundle-routes.js";
import { HandoverService } from "./handover.js";
import { SessionReaper } from "./session-reaper.js";
import { AgentArchiveService } from "./agent-archive-service.js";
import { BoardService, TASK_MODES, taskStatuses } from "./board-service.js";
import { TaskLifecycle, decorateStale, findDuplicate, gitTurnChanges, isOpen as todoOpen, projectPrefix, ticketBranch, ticketType, validPrefix } from "./task-lifecycle.js";
import { TrackingService, MAX_REPORT_BYTES } from "./tracking-service.js";
import { TodoSeenService } from "./todo-seen-service.js";
import { VoiceService } from "./voice-service.js";
import { LocalLlm } from "./local-llm.js";
import { reapTmuxClients, TerminalRegistry } from "./process-reaper.js";
import { TodoTriage, suggestEmojiForFolder } from "./todo-triage.js";
import { suggestAgentDescription } from "./agent-description.js";
import { AntigravityQuotaService, parseAntigravityUsage } from "./antigravity-quota.js";
import { ClaudeQuotaService } from "./claude-quota.js";
import { ClaudeAccountQuotas, claudeStatusQuotaKey } from "./claude-account-quotas.js";
import { ClaudeAutoSwitch } from "./claude-auto-switch.js";
import { AccountAutoSwitch, CodexAutoSwitch, EngineAutoSwitch, Subscriptions, AUTO_SWITCH_MODES, pickAccount } from "./quota-switch.js";
import { quotaFallbacks, subscriptionKey } from "../shared/quota-fallback.js";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeAccountHandover } from "./claude-account-handover.js";
import { applyClaudeLiveModel } from "./claude-live-model.js";
import { CodexQuotaService } from "./codex-quota.js";
import { planBadge, readCodexHomePlan } from "./subscription-plan.js";
import { contextAdvice, optimizeCommand } from "./context-advice.js";
import { ContextAudit } from "./context-audit.js";
import { ModuleService } from "./module-service.js";
import { createBuildGrant, createProjectFileGrant, iosInstallManifest, verifyBuildGrant, verifyProjectFileGrant } from "./build-grant.js";
import { KnowledgeService } from "./knowledge-service.js";
import { normalizeProjectOrder, sortProjects } from "./project-order.js";
import { FinanceService, setCategoryTerms } from "./finance-service.js";
import { setBanks } from "./bank-catalog.js";
import { FinanceAdvisor } from "./finance-advisor.js";
import { EnableBankingService } from "./enable-banking.js";
import { agentStatus, withSubagents, paneAgentState } from "./agent-status.js";
import { newestBinary } from "./command-path.js";
import { ROOT_FOLDER, TodoService } from "./todo-service.js";
import { TextCorrector } from "./text-corrector.js";
import { ProfileService } from "./profile-service.js";
import { AVATAR_MAX_BYTES, ProfileAvatarService } from "./profile-avatar.js";
import { AdminAudit } from "./admin-audit.js";
import { adminRoutes } from "./admin-routes.js";
import { toolImportRoutes } from "./tool-import-routes.js";
import { listShares, listNoteShares, withoutUser } from "./admin-shares.js";
import { sharesFor } from "./shared-with-me.js";
import { cachedSizes } from "./disk-usage.js";
import { Invitations } from "./invitations.js";
import { ProfileActivity } from "./profile-activity.js";
import { accessLevel, isShared, leaveSharing, normalizeSharing, sharingFromLegacy } from "./access-control.js";
import { newGrants, sharingAsShare, shareNotice } from "./share-notify.js";
import { createProjectAccess } from "./project-access.js";
import { accessError, folderAccessLevel, todoAccessLevel, visibleForeignFolders } from "./todo-access.js";
import { fileFolderAccess, filesSharingKey, scopedFilesListing } from "./files-access.js";
import { QuotaNotifier } from "./quota-notifier.js";
import { CodexCapacityRetry } from "./codex-capacity-retry.js";
import { ClaudeDesignTool } from "./claude-design-tool.js";
import { createDirectoryAllowed } from "./directory-access.js";
import { canonicalPath, realInside } from "./real-path.js";
import { AgentCommunicationService, resolveProjectId, worktreePrompt } from "./agent-tools.js";
import { AgentsMdRefresher } from "./agents-md-refresh.js";
import { MemoryGuard } from "./memory-guard.js";
import platform from "./platform/index.js";
import { backgroundCommands, demoteAgents } from "./process-priority.js";
import { VaultService } from "./vault.js";
import { PlaybookService } from "./playbooks.js";
import { agentPlaybookRoutes, playbookRoutes } from "./playbook-routes.js";
import { ReviewService } from "./reviews.js";
import { agentReviewRoutes, reviewRoutes } from "./review-routes.js";
import { AiWorkers } from "./ai-workers.js";
import { initializeAgentIdentities } from "./agent-identity.js";
import { AgentMemoryService } from "./agent-memory.js";
import { ProjectChatService, projectChatSystemPrompt } from "./project-chat.js";
import { GroceriesService } from "./groceries-service.js";
import { RecipeImportJobs } from "./recipe-import-jobs.js";
import { groceryRoutes, publicGroceryRoutes } from "./groceries-routes.js";
import { NATIVE_ORIGINS, NativeWebSocketTickets } from "./native-websocket.js";
import { SAFE_METHODS, crossSiteWrite } from "./csrf.js";
import { redirectTarget, sessionTokenExposable, withoutWebToken } from "./session-exposure.js";
import { NativePushService, NotificationGateway } from "./native-push-service.js";
import { BackgroundAlertService } from "./background-alerts.js";
import { staticCacheHeaders } from "./static-cache.js";
import { compressJson, precompressedStatic } from "./http-compression.js";
import { BiometricAuthService, biometricSessionRoutes } from "./biometric-auth.js";
import { PasskeyService, passkeyManageRoutes, passkeySessionRoutes, relyingParty } from "./passkey-auth.js";
import { UpdateChecker } from "./update-check.js";
import { updateRoutes } from "./update-routes.js";
import { ApiTokenService, apiTokenAllows, apiTokenScopeAtLeast } from "./api-tokens.js";
import { buildAccountExport } from "./account-export.js";
import { authenticatePluginRequest, createPluginApiTokens, isPluginApiToken, pluginLoopbackHeaders } from "./plugin-api-token.js";
import { createGateway } from "./gateway-routes.js";
import { createMcpService, mcpRoute } from "./mcp-server.js";
import { ThreadService } from "./threads.js";
import { threadRoutes } from "./thread-routes.js";
import { AutomationService, automationSecretKey } from "./automations.js";
import { automationRoutes, webhookReceiver } from "./automation-routes.js";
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
import { AgentMapService, redact } from "./agent-map.js";
import { AutonomousAgents } from "./autonomous-agents.js";
import { AutonomyEstimator, usagePercent } from "./autonomy-estimate.js";
import { TeamBudgetService, combineMeasures } from "./team-budget.js";
import { SwrCache } from "./swr-cache.js";
import { HOST_GITHUB_REFUSAL, gitRoutes } from "./git-routes.js";
import { RunnerService } from "./runner-service.js";
import { RunnerHub } from "./runner-hub.js";
import { RunnerMcp } from "./runner-mcp.js";
import { certificatePin, runnerBundle, runnerPublicRoutes, runnerRoutes } from "./runner-routes.js";
import { git as projectGit, repoState, snapshotTurn } from "./git-review.js";
import { describeRemoteAccess } from "./remote-access.js";
import { GitAccountStore } from "./git-accounts.js";
import { JiraAccountStore } from "./jira-accounts.js";
import { jiraRoutes } from "./jira-routes.js";
import { syncJiraProject } from "./jira-sync.js";
import { gitAccountRoutes, providerContextResolver, providerWatchResolver } from "./git-provider-routes.js";
import { createGitRemote } from "./git-remote.js";
import { PrLinks, PrWatcher, watchSnapshot } from "./pr-watch.js";
import { ghRunner, pullRequestForBranch } from "./git-hosting.js";
import { ChangesCache, discardChanges, inspectChanges, mergeChanges, openPullRequest, restoreDiscard, restoreRewind, rewindTo, undoState, withGitScope } from "./agent-changes.js";
import { PreviewService } from "./agent-preview.js";
import { registerBrowserPreviewRoutes } from "./browser-preview-routes.js";
import { projectServers } from "./project-servers.js";
import { InboxService, inboxItem } from "./inbox.js";
import { addQuotaEstimates, filterQuotaStats, parseQuotaPeriod, QuotaLinks, QuotaStatsService } from "./quota-stats-service.js";
import { UsagePrices } from "./usage-prices.js";
import { usageRoutes } from "./usage-routes.js";
import { AUTONOMY_ASSISTANTS, levelTurnKey, missionActive, missionStatus, MISSION_DEFAULTS, newAutonomy, validBudget, validCadence } from "./autonomy.js";
import { effectivePermissionMode, permissionModeOf, resolvePermissionMode, validPermissionMode } from "../shared/permission-modes.js";
import { readConfined, sendConfined } from "./safe-file.js";
import { parseCookies } from "./cookies.js";
import { agentToken, agentTokenSession, isAgentToken } from "./agent-tokens.js";
import { agentRouteAllowed } from "./agent-route-policy.js";
import { allowedLevels, assertDesignAllowed, assertEngineAllowed, closestLevel, engineOf, modelAllowed, normalizeRestrictions } from "./agent-restrictions.js";
import { SubagentReader } from "./subagents.js";
import { registerSubagentPromoteRoutes } from "./subagent-promote.js";
import { AiJobs } from "./ai-jobs.js";
import { suggestMissions } from "./mission-suggestions.js";
import { folderName, resolveAgentDirectory } from "./agent-directory.js";
import { freshStartPrompt, replaceContext } from "./fresh-start.js";
import { cutBefore, rewindPrompt } from "./rewind.js";
import { NextPromptService, heuristicNextPrompt, lastFinalAnswer } from "./next-prompt.js";
import { boundSource, ContextAutoFresh } from "./context-autofresh.js";
import { CONTEXT_COMPACT_DEFAULTS, ContextAutoCompact, sanitizeContextCompact } from "./context-autocompact.js";
import { phaseTimer, slowSummary } from "./conversation-timing.js";
import { readAgentConversation, setConversationHistoryReader, storedHistory, liveActivity, codexPaneQuotaExhausted, paneEngineError, clearConversationCache, agentTranscriptFile } from "./agent-conversation.js";
import { toolsForWindow } from "./tool-activity.js";
import { toolActivityRoutes } from "./tool-activity-routes.js";
import { WorkspaceFiles, mentionModels } from "./composer-mentions.js";
import { appendContextEvent, contextMarker } from "../shared/context-markers.js";
import { MapScanStore } from "./map-scanner.js";
import { summarizeRequestPrompt } from "./prompt-recap.js";
import { rewriteNote } from "./note-ai.js";
import { answerKeys, parsePanePrompt } from "./pane-prompt.js";
import { deliveriesFromCalls, readFileDeliveries, recordFileDelivery } from "./file-deliveries.js";
import { IMAGE_MAX as TRACKER_IMAGE_MAX, ModuleTrackerStore } from "./module-tracker.js";
import { normalizeProjectLayout } from "../shared/project-layout.js";
import { bridgeSockets, ChromeLock, ChromeProfiles, claudeAccountEmail } from "./chrome-profiles.js";
import { composeModel, currentSelection, defaultModelEntry, EngineCatalog, transcriptModel } from "./engine-catalog.js";
import { EngineUpdates } from "./engine-updates.js";
import { NativeSessions } from "./native-sessions.js";
import { registerNativeSessionRoutes } from "./native-session-routes.js";
import { SkillsManager } from "./skills-manager.js";
import { clearSkillsCache } from "./skills-catalog.js";
import { importChatSkill } from "./chat-skill-import.js";
import { registerSkillsRoutes } from "./skills-routes.js";
import { CodexAccounts, parseCodexLoginStatus } from "./codex-accounts.js";
import { LoginJobs } from "./setup-login.js";
import { registerSetupAccountRoutes } from "./setup-accounts.js";
import { SETUP_AGENTS } from "./setup-status.js";
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "./claude-account-env.js";
import { registerCodexAccountRoutes } from "./codex-account-routes.js";
import { EngineAccounts, accountEngines, effectivePlan, manualPlan as manualPlanBadge, planChoices, validManualPlan } from "./engine-accounts.js";
import { registerEngineAccountRoutes } from "./engine-account-routes.js";
import { registerMcpOAuthRoutes } from "./mcp-oauth-routes.js";
import { mcpSignInPending } from "./mcp-oauth.js";
import { OWN_LAUNCH_HANDLING, SendLedger, TERMINAL_WRITE_TYPES, blockedScreen, sendNowPlan, stillInInput, unstickPlan } from "./submit-confirm.js";
import { TerminalScroller } from "./terminal-scroll.js";
import { EngineProviders } from "./engine-providers.js";
import { registerEngineProviderRoutes } from "./engine-provider-routes.js";
import { EngineEnablement } from "./engine-enablement.js";
import { OllamaService } from "./ollama.js";
import { engineAdminRoutes } from "./engine-admin-routes.js";
import { registerThreadRoutes, ThreadSettingsStore, scratchDirectory, scratchOwner } from "./thread-organization.js";
import { ThreadPinStore } from "./thread-pins.js";
import { ProjectSetupService, registerProjectSetupRoutes } from "./project-setup.js";
import { ProjectScriptsService } from "./project-scripts.js";
import { AutoPullService } from "./auto-pull.js";
import { engineEntry, GENERIC_ENGINES } from "./engine-registry.js";
import { StorageUsage } from "./storage-usage.js";
import { StorageMaintenance, CATEGORIES as STORAGE_CATEGORIES } from "./storage-maintenance.js";
import { logoThumbnail } from "./logo-thumbnail.js";
import { PowerService } from "./power-service.js";
import { HardwareService } from "./hardware-service.js";
import { SystemResourcesService, optimizationPrompt, swapPrompt, processTable, descendants, ancestors, sessionProcesses, AGENT_BINARY } from "./system-resources.js";
import { LoginSessions, REMEMBER_SESSION_MS } from "./login-sessions.js";
import { identifierThrottleKey, rememberKnownDevice } from "./known-device.js";
import { createLoginThrottle, createSessionToken, loadAccessToken, loadSigningSecret, sameWebSocketOrigin, SESSION_MAX_AGE_MS, SESSION_MAX_AGE_SECONDS, verifySessionToken, verifyPasswordAsync } from "./security.js";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const packageMetadata = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const appVersion = String(packageMetadata.version || "0.0.0");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const crashFile = path.join(dataDir, "last-crash.json");
// Monitor only: Node's default handler still prints the stack and exits, systemd restarts the service.
process.on("uncaughtExceptionMonitor", (error, origin) => {
  console.error(`[noyau] ${origin === "unhandledRejection" ? "unhandled rejection" : "uncaught exception"} : ${error?.stack || error}`);
  recordCrash(crashFile, error);
});
const backgroundTasks = new BackgroundTasks();
await migrateListenHost(dataDir, { log: (line) => console.log(line) });
const serverConfig = resolveServerConfig({ file: await readServerConfig(dataDir) });
// Noms ajoutés par l'admin et URL publique enregistrée : relus après chaque enregistrement, sans redémarrage.
let extraHosts = [];
async function reloadAllowedHosts() {
  const saved = resolveServerConfig({ file: await readServerConfig(dataDir) });
  let publicName = "";
  try { publicName = saved.publicUrl ? hostName(new URL(saved.publicUrl).host) : ""; } catch { /* URL invalide ignorée */ }
  extraHosts = [...saved.allowedHosts, ...(publicName ? [publicName] : [])];
}
await reloadAllowedHosts();
const hostAllowed = createHostPolicy({ publicUrl: serverConfig.publicUrl, extra: () => extraHosts });
// Aperçus et scripts de projet : le serveur de dev écoute sur 127.0.0.1, le port public passe par le même contrôle.
const devServerGate = { gate: ({ port: publicPort, target }) => startHostGate({ port: publicPort, target, host: gateHosts(serverConfig.host), allowed: hostAllowed }), innerPort: loopbackPort };
const refusedHosts = new Set();
function noteRefusedHost(header) {
  const name = hostName(header).slice(0, 120);
  if (refusedHosts.has(name) || refusedHosts.size > 200) return;
  refusedHosts.add(name);
  console.warn(`[http] Host refusé : ${name} (DNS rebinding ou nom à ajouter dans Accès extérieur › Noms acceptés)`);
}
// Derrière un reverse proxy, c'est lui qui porte le HTTPS : pas de certificat local ni de second port.
// HTTPS intégré avec un certificat reconnu (Let's Encrypt…) : il remplace le certificat local.
if (!serverConfig.behindProxy && serverConfig.tlsCert && serverConfig.tlsKey) { process.env.NOYAU_TLS_CERT = serverConfig.tlsCert; process.env.NOYAU_TLS_KEY = serverConfig.tlsKey; }
const instanceId = await ensureInstanceId(dataDir);
// A new local authority also covers the public name and accepted hosts set by the admin.
const tlsExtraNames = [serverConfig.publicUrl ? new URL(serverConfig.publicUrl).hostname : "", ...(serverConfig.allowedHosts || [])].filter(Boolean);
if (!serverConfig.behindProxy) await ensureLocalTls(dataDir, process.env, { extraNames: tlsExtraNames }).catch((error) => console.warn(`HTTPS local non généré (openssl requis) : ${error.message}`));
const workspaceRoot = path.resolve(process.env.NOYAU_WORKSPACE_ROOT || path.join(os.homedir(), "projects"));
const { port, host, httpsPort } = serverConfig;
// Adresse de ce serveur pour les hooks et outils lancés par les agents (port réglable, pas toujours 4242).
const localApiHost = !host || ["0.0.0.0", "::"].includes(host) ? "127.0.0.1" : host;
const localApiUrl = `${serverConfig.behindProxy ? "http" : "https"}://${localApiHost.includes(":") ? `[${localApiHost}]` : localApiHost}:${port}`;
// Version = empreinte du build. Change a chaque `npm run build` => purge de cache automatique cote client.
let clientVersionCache = { key: "", value: "dev", entry: null };
async function clientVersion() {
  if (process.env.NODE_ENV !== "production") return "dev";
  try {
    const file = path.join(root, "dist", "index.html");
    const stat = await fs.stat(file);
    const key = `${stat.mtimeMs}:${stat.size}`;
    if (key !== clientVersionCache.key) {
      const html = await fs.readFile(file);
      // entry : script d'entrée du build, pour qu'une page déjà à jour ne propose pas de recharger.
      clientVersionCache = { key, value: crypto.createHash("sha1").update(html).digest("hex").slice(0, 12), entry: String(html).match(/<script type="module"[^>]*\ssrc="([^"]+)"/)?.[1] || null };
    }
    return clientVersionCache.value;
  } catch {
    return "dev";
  }
}
const PROJECT_PATTERN = /^project-[a-z0-9]+-[a-f0-9]{6}$/;

await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
const uploadsDir = path.join(dataDir, "uploads");
await fs.mkdir(uploadsDir, { recursive: true, mode: 0o700 });
const profileUploadDir = (profileId) => path.join(uploadsDir, "profiles", String(profileId || "default").replace(/[^\w-]/g, "_"));
const agentSkillsDirFor = (agentId) => path.join(dataDir, "agent-skills", String(agentId || "default").replace(/[^\w.-]/g, "_"));
// Un allegement de contexte appartient a un agent, pas au dossier: chaque agent a son fichier de reglages.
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

// Un outil peut s'installer sous plusieurs noms: on retient le premier reellement present.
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
if (signingSecret !== accessToken) console.warn("Clé d'accès Noyau courte : sessions et jetons d'agent signés avec une clé distincte (.data/signing-key). Choisis une clé d'au moins 32 caractères.");
if (accessTokenState.rotated) console.warn("Clé d’accès Noyau faible remplacée. Reconnexion requise avec .data/access-token.");
const buildGrantSecret = crypto.randomBytes(32);
const store = new SessionsStore(path.join(dataDir, "sessions.json"));
await store.load();
setConversationHistoryReader((metadata) => store.conversationHistory(metadata));
await initializeAgentIdentities(store);
const groceries = new GroceriesService({ file: path.join(dataDir, "groceries.json"), automaticScans: true });
await groceries.load();
const recipeImportJobs = new RecipeImportJobs({ file: path.join(dataDir, "recipe-import-jobs.json"), importer: (url) => groceries.importRecipe(url) });
await recipeImportJobs.load();
const projects = new SessionStore(path.join(dataDir, "projects.json"));
await projects.load();
const moduleStore = new SessionStore(path.join(dataDir, "modules.json"));
await moduleStore.load();
const knowledgeConfigStore = new SessionStore(path.join(dataDir, "knowledge-config.json"));
await knowledgeConfigStore.load();
const projectOrderStore = new SessionStore(path.join(dataDir, "project-order.json"));
const featureStore = new SessionStore(path.join(dataDir, "features.json"));
// Sans relecture, chaque redémarrage repartait des valeurs par défaut (compactage coupé, modules réaffichés).
await featureStore.load();
{
  // Installation existante (projets ou réglages déjà là) : garder tous ses modules visibles ; nouvelle installation : l'essentiel seulement.
  const migrated = migratedModules(featureStore.get("modules"), Object.keys(projects.all()).length > 0 || Object.keys(featureStore.all()).length > 0);
  if (migrated) await featureStore.set("modules", migrated);
  if (!featureStore.get("setup")) await featureStore.set("setup", { completed: Object.keys(projects.all()).length > 0 });
}
// Courses, Budget et Calendrier sont des plugins intégrés ; leur état reprend features.json au premier démarrage.
const plugins = new PluginService({
  pluginsDir: path.join(root, "plugins"),
  dataDir,
  version: appVersion,
  legacyModules: () => resolveModules(featureStore.get("modules")),
  onLegacyChange: (module, enabled) => featureStore.set("modules", { ...resolveModules(featureStore.get("modules")), [module]: enabled }),
  // Plugins tiers : ctx.noyau appelle l'API au nom du compte appelant, jamais d'un autre.
  noyauApi: (caller) => (method, apiPath, body) => pluginLoopback(caller, method, apiPath, body),
  notify: (profileId, entry) => reminders.notify(profileId, entry),
  adminIds: () => profileService.list().filter((profile) => profileService.isAdmin(profile.id) && profileService.isActive(profile.id)).map((profile) => profile.id),
  // Called only after startup (legacy data import on reinstall), once profileService exists.
  primaryProfileId: () => profileService.primaryId(),
  // ai:complete: Noyau's model proxy, tagged with the account the call is charged to. Text only, no tools.
  aiComplete: async ({ profileId, system, prompt, json, maxTokens, signal }) => {
    const response = await fetch(process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-noyau-profile": profileId },
      body: JSON.stringify({ model: "auto", max_tokens: maxTokens, ...(json ? { response_format: { type: "json_object" } } : {}), messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }] }),
      signal,
    });
    if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
    return { text: (await response.json())?.choices?.[0]?.message?.content || "" };
  },
  // Sizes and duration only, never the text (adminAudit is created further down, called at run time).
  audit: async ({ action, pluginId, profileId, ...details }) => adminAudit.record({ actorId: profileId, action, targetId: pluginId, details }),
});
await plugins.load();
plugins.startSchedules();
for (const problem of plugins.problems) console.warn(`Plugin ignoré (${problem.dir}) : ${problem.error}`);
await projectOrderStore.load();
const financeStore = new SessionStore(path.join(dataDir, "finance.json"));
await financeStore.load();
const bankingStore = new SessionStore(path.join(dataDir, "enable-banking.json"));
await bankingStore.load();
const providerState = new SessionStore(path.join(dataDir, "provider-state.json"));
await providerState.load();
const claudeAccountsStore = new SessionStore(path.join(dataDir, "claude-accounts.json"));
await claudeAccountsStore.load();
const claudeAccounts = new ClaudeAccounts({ store: claudeAccountsStore });
const codexAccountsStore = new SessionStore(path.join(dataDir, "codex-accounts.json"));
await codexAccountsStore.load();
// Abonnements désactivés (ni proposés, ni choisis automatiquement) et mode de bascule de chaque profil.
const subscriptionStore = new SessionStore(path.join(dataDir, "subscriptions.json"));
await subscriptionStore.load();
const subscriptions = new Subscriptions({ store: subscriptionStore });
claudeAccounts.isEnabled = (id) => subscriptions.enabled("claude", id);
// Partage des dossiers (Todo et Fichiers), cle "todo:<proprietaire>/<dossier>" ou "files:<projet>/<chemin>".
const folderSharing = new SessionStore(path.join(dataDir, "folder-sharing.json"));
await folderSharing.load();
const invitationStore = new SessionStore(path.join(dataDir, "invitations.json"));
await invitationStore.load();
const invitations = new Invitations({ store: invitationStore });
const loginSessionStore = new SessionStore(path.join(dataDir, "login-sessions.json"));
await loginSessionStore.load();
const loginSessions = new LoginSessions({ store: loginSessionStore });
// picker : liste des comptes sur l'écran de connexion (usage familial local). signup : closed, open ou approval.
const authSettingsStore = new SessionStore(path.join(dataDir, "auth-settings.json"));
await authSettingsStore.load();
const SIGNUP_MODES = new Set(["closed", "open", "approval"]);
const authSettings = () => ({
  picker: authSettingsStore.get("picker") === true,
  signup: SIGNUP_MODES.has(authSettingsStore.get("signup")) ? authSettingsStore.get("signup") : "closed",
  shareSubscriptions: authSettingsStore.get("shareSubscriptions") !== false,
});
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
const profileAvatars = new ProfileAvatarService({ dir: path.join(dataDir, "avatars") });
// Code d'installation à usage unique, distinct de la clé d'accès : il peut passer par une URL (#setup-code=…) sans rien exposer d'autre.
const setupCodeFile = path.join(dataDir, "setup-code");
let setupCode = null;
if (profileService.setupNeeded()) {
  setupCode = (await fs.readFile(setupCodeFile, "utf8").catch(() => "")).trim();
  if (!/^[a-f0-9]{32}$/.test(setupCode)) {
    setupCode = crypto.randomBytes(16).toString("hex");
    await fs.writeFile(setupCodeFile, `${setupCode}\n`, { mode: 0o600 });
  }
  await fs.chmod(setupCodeFile, 0o600).catch(() => {});
  console.log(`\nInstallation : ouvre Noyau et saisis ce code d'installation pour créer le compte administrateur :\n\n    ${setupCode}\n\n(Il reste aussi dans ${setupCodeFile} jusqu'à la fin de l'installation.)\n`);
} else await fs.rm(setupCodeFile, { force: true }).catch(() => {});
const setupCodeMatches = (value) => {
  const given = Buffer.from(String(value || "").trim());
  return Boolean(setupCode) && given.length === setupCode.length && crypto.timingSafeEqual(given, Buffer.from(setupCode));
};
const biometricAuth = new BiometricAuthService({ file: path.join(dataDir, "biometric-devices.json"), profiles: profileService, secret: accessToken });
await biometricAuth.load();
const passkeyAuth = new PasskeyService({ file: path.join(dataDir, "passkeys.json"), profiles: profileService, secret: accessToken });
await passkeyAuth.load();
const apiTokens = new ApiTokenService({ file: path.join(dataDir, "api-tokens.json"), profiles: profileService });
await apiTokens.load();
const runnerService = new RunnerService({ dataDir });
await runnerService.load();
let runnerFiles = null;
const loadRunnerBundle = async () => (runnerFiles ||= await runnerBundle());
const runnerHub = new RunnerHub({ service: runnerService, bundle: () => runnerFiles && { hash: runnerFiles.hash } });
void loadRunnerBundle().catch(() => {});
const runnerMcp = new RunnerMcp({ service: runnerService, hub: runnerHub });
let runnerPinValue;
const runnerPin = () => runnerPinValue;
const primaryProfileId = profileService.primaryId();
const legacySessions = Object.entries(store.all()).filter(([, session]) => !session.profileId).map(([id, session]) => [id, { ...session, profileId: primaryProfileId, shared: false }]);
if (legacySessions.length) await store.setMany(legacySessions);
const legacyProjects = Object.entries(projects.all()).filter(([, project]) => !project.profileId).map(([id, project]) => [id, { ...project, profileId: primaryProfileId }]);
if (legacyProjects.length) await projects.setMany(legacyProjects);
const { projectAccessLevel, projectVisible, projectWritable, projectOwned, scopedProjects, ownedProjects, foreignSharedProjects, sessionVisible, sessionWritable, sessionOwned, migrateLegacySharing } = createProjectAccess({ projects, sessions: store, profiles: profileService, primaryProfileId: () => primaryProfileId, sandboxed: (profileId) => Boolean(tmux.sandbox?.applies(profileId)) });
await migrateLegacySharing();
// Agent de base du Noyau: il travaille sur le depot lui-meme, il reste protege contre la suppression.
// Permanent unless an admin turns it off in Settings: then it becomes an ordinary agent (archivable, movable).
const coreAgentEnabled = () => featureStore.get("core-agent")?.enabled !== false;
async function applyCoreAgent() {
  const all = Object.entries(store.all());
  if (!coreAgentEnabled()) {
    const flagged = all.filter(([, session]) => session.core).map(([id, session]) => [id, { ...session, core: false }]);
    if (flagged.length) await store.setMany(flagged);
    return;
  }
  if (all.some(([, session]) => session.core)) return;
  const [coreId, coreSession] = all
    .filter(([, session]) => !session.archived && path.resolve(session.cwd || "/") === root)
    .sort(([, a], [, b]) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] || [];
  if (coreId) await store.set(coreId, { ...coreSession, core: true, autoRestore: true });
}
await applyCoreAgent();
const claudeQuota = new ClaudeQuotaService({ store: providerState });
const claudeAccountQuotas = new ClaudeAccountQuotas({ accounts: claudeAccounts, store: providerState, primaryQuota: claudeQuota });
const webPush = new PushService({ dataDir, defaultProfileId: primaryProfileId });
await webPush.load();
// Noyau Connect : tunnel sortant vers le relais ; démarré une fois le port local à l'écoute.
const noyauHome = new NoyauHome({ dataDir, localPort: port, localHost: localApiHost, name: os.hostname() });
const nativePush = new NativePushService({ file: path.join(dataDir, "native-push-devices.json"), relay: noyauHome });
await nativePush.load();
const backgroundAlerts = new BackgroundAlertService({ file: path.join(dataDir, "background-alerts.json") });
await backgroundAlerts.load();
const push = new NotificationGateway(webPush, nativePush, backgroundAlerts, { contentFree: (profileId) => Boolean(profileService.get(profileId || primaryProfileId)?.privateNotifications) });
const todoService = new TodoService({
  file: process.env.NOYAU_TODO_FILE || path.join(dataDir, "TO DO.md"),
  mountUri: process.env.NOYAU_TODO_MOUNT_URI || null,
});
const agentArchiveService = new AgentArchiveService({ file: path.join(dataDir, "agent-archives.json") });
const boardService = new BoardService({ file: path.join(dataDir, "todo-boards.json") });
const trackingService = new TrackingService({ dir: path.join(dataDir, "tracking") });
const todoSeenService = new TodoSeenService({ file: path.join(dataDir, "todo-seen.json") });
// Flux vocaux : réponse SSE -> compte qui écoute.
const voiceClients = new Map();
// Un seul micro pour la machine : il sert un compte à la fois, qui ne voit et ne pilote que ses agents et projets.
let voiceOwner = null;

function broadcastVoice(payload) {
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const [client, profileId] of voiceClients) {
    if (profileId !== voiceOwner) continue;
    try { client.write(frame); } catch { voiceClients.delete(client); }
  }
}

function voiceBusy() {
  const state = voiceService.state();
  return Boolean(state.listening || state.dictation);
}

// Prend la voix pour ce compte, ou refuse si un autre compte l'utilise déjà.
function claimVoice(profileId) {
  if (voiceOwner && voiceOwner !== profileId && voiceBusy()) throw Object.assign(new Error("La commande vocale est déjà utilisée par un autre compte sur cette machine."), { statusCode: 409 });
  voiceOwner = profileId;
}

function voiceAllowed(sessionId) {
  return Boolean(voiceOwner) && sessionWritable(voiceOwner, sessionId);
}

const voiceService = new VoiceService({
  root,
  dataDir,
  profileId: () => voiceOwner,
  defaultProfileId: () => primaryProfileId,
  listAgents: async () => {
    // Seules les sessions reellement vivantes sont pilotables a la voix.
    const live = await tmux.list().catch(() => []);
    return live
      .filter((session) => session.managed && session.name && voiceOwner && sessionVisible(voiceOwner, session.id))
      .map((session) => ({ id: session.id, name: session.name }));
  },
  listProjects: () => Object.entries(projects.all()).filter(([id]) => voiceOwner && projectVisible(voiceOwner, id)).map(([id, project]) => ({ id, name: project.name })),
  // La dictee ecrit dans le terminal ouvert sans valider: l'utilisateur relit avant d'envoyer.
  onDictation: async (dictated) => {
    broadcastVoice({ type: "action", action: dictated });
  },
  // Ce qui est entendu s'affiche pendant qu'on parle: on voit venir l'action avant qu'elle parte.
  onPartial: (partial) => {
    broadcastVoice({ type: "partial", partial });
  },
  onAction: async (action) => {
    broadcastVoice({ type: "action", action });
    // Lire suffit pour ouvrir ; agir sur un agent demande de pouvoir lui écrire.
    if (["send-agent", "optimize", "restart", "interrupt"].includes(action.action) && action.id && !voiceAllowed(action.id)) {
      await voiceService.say(`Je ne peux pas agir sur ${action.name}.`);
      return;
    }
    if (action.action === "open-agent") await voiceService.say(`J'ouvre ${action.name}.`);
    else if (action.action === "open-project") await voiceService.say(`J'ouvre le projet ${action.name}.`);
    else if (action.action === "unknown") await voiceService.say("Je n'ai pas compris.");
    // Noyau orchestre: la demande part dans l'agent vise sans que l'utilisateur ouvre sa vue.
    else if (action.action === "send-agent") {
      try {
        await tmux.submit(action.id, action.text, { force: true });
        trackComposerPrompt(action.id, store.get(action.id)?.profileId || null, action.text);
        await voiceService.say(`C'est passé à ${action.name}.`);
      } catch {
        await voiceService.say(`Je n'ai pas pu écrire à ${action.name}.`);
      }
    } else if (action.action === "optimize") {
      try {
        const command = optimizeCommand(store.get(action.id)?.assistant, action.mode);
        await tmux.submit(action.id, command, { force: true });
        recordContextMarker(action.id, command);
        await voiceService.say(action.mode === "clear" ? `${action.name} repart propre.` : `Je compacte ${action.name}.`);
      } catch {
        await voiceService.say(`Je n'ai pas pu alléger ${action.name}.`);
      }
    } else if (action.action === "restart") {
      const current = store.get(action.id);
      if (current && await restartWithSettings(action.id, current)) await voiceService.say(`Je relance ${action.name}.`);
      else await voiceService.say(`Je n'ai pas pu relancer ${action.name}.`);
    } else if (action.action === "interrupt" && action.id) {
      try {
        await interruptSession(action.id);
        await voiceService.say(`J'arrête ${action.name}.`);
      } catch {
        await voiceService.say(`Je n'ai pas pu arrêter ${action.name}.`);
      }
    }
  },
});
const claudeRootForAccount = (id) => path.join(claudeAccounts.configFor(id), "projects");
const acpStateRoot = path.join(dataDir, "acp");
const usage = new UsageService({ providerState, claudeRootForAccount, acpRoot: acpStateRoot });
const projectLogos = new ProjectLogoService();
const migrations = new Map();
const notificationTestCursor = new Map();
// Presence: on sait quel appareil est aux commandes, et quel agent il regarde.
const presence = new DevicePresence();
function watchingSession(profileId, sessionId) { return presence.watching(profileId, sessionId); }
function activeDevice(profileId) { return presence.active(profileId); }
const weatherCache = new Map();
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
    await tmux.submit(sessionId, message);
  },
  onActionComplete: async ({ module, action, result }) => {
    const profileId = projects.get(module.projectId)?.profileId || primaryProfileId;
    await push.send({
      title: `${module.name} · ${result.state === "success" ? "Terminé" : "Erreur"}`,
      body: result.state === "success" ? `${action.label} terminé.` : `${action.label}: ${result.output || "échec"}`,
      tag: `module-${module.id}-${action.id}`,
      url: `/?view=projects&profile=${encodeURIComponent(profileId)}`,
    }, profileId);
  },
  onBuildComplete: async ({ module, run }) => {
    const profileId = projects.get(module.projectId)?.profileId || primaryProfileId;
    const platformLabel = run.platform === "android" ? "APK" : "IPA";
    let title = `${module.name} · Build ${platformLabel}`;
    let body = "";
    if (run.state === "installed") {
      title = `${module.name} · Installé sur appareil`;
      body = run.output || `Build installé sur ${run.device?.serial || "l'appareil"}.`;
    } else if (run.state === "download-ready") {
      title = `${module.name} · APK prête`;
      body = run.output || "APK prête au téléchargement.";
    } else if (run.state === "installation-requested") {
      title = `${module.name} · IPA prête`;
      body = run.output || "IPA prête. Demande transmise à l'agent.";
    } else if (run.state === "error") {
      title = `${module.name} · Échec build ${platformLabel}`;
      body = run.output || "Erreur pendant la production du build.";
    } else {
      body = run.output || "Build terminé.";
    }
    await push.send({
      title,
      body,
      tag: `module-${module.id}-build`,
      url: `/?view=projects&profile=${encodeURIComponent(profileId)}`,
    }, profileId);
  },
});
const knowledgeService = new KnowledgeService({ configStore: knowledgeConfigStore });
setCategoryTerms(await fs.readFile(path.join(dataDir, "finance-categories.json"), "utf8").then(JSON.parse).catch(() => ({})));
setBanks(await fs.readFile(path.join(dataDir, "finance-banks.json"), "utf8").then(JSON.parse).catch(() => []));
const financeService = new FinanceService({
  store: financeStore,
});
await financeService.migrateLegacyModules();
const environmentBankingConfig = process.env.NOYAU_ENABLE_BANKING_APP_ID && process.env.NOYAU_ENABLE_BANKING_PRIVATE_KEY && process.env.NOYAU_ENABLE_BANKING_REDIRECT_URL
  ? {
      appId: process.env.NOYAU_ENABLE_BANKING_APP_ID,
      privateKey: process.env.NOYAU_ENABLE_BANKING_PRIVATE_KEY,
      redirectUrl: process.env.NOYAU_ENABLE_BANKING_REDIRECT_URL,
    }
  : null;
const enableBanking = new EnableBankingService({ store: bankingStore, finance: financeService, environmentConfig: environmentBankingConfig });
financeService.setAggregatorConfigured(enableBanking.configured());
const codexBinary = process.env.CODEX_BIN || (await newestBinary("codex"));
const claudeBinary = process.env.CLAUDE_BIN || (await newestBinary("claude"));
claudeAccounts.binary = claudeBinary;
const antigravityBinary = process.env.ANTIGRAVITY_BIN || (await firstCommandPath(["antigravity", "agy"]));
const handover = new HandoverService({ claudeRootForAccount });
// Mémoire commune trop longue: réécrite plus courte via llm-proxy, l'original reste dans l'historique.
async function compactMemoryText(notes, { target }) {
  const prompt = [
    `Voici les notes durables d'un agent IA (mémoire commune Noyau). Réécris-les en ${target} caractères maximum.`,
    "Garde : décisions, contraintes, préférences du fondateur, état courant, prochaines étapes, chemins, commandes et identifiants utiles.",
    "Fusionne les doublons. Les notes plus bas sont les plus récentes : en cas de contradiction, garde la plus récente. Pour un historique de versions, ne garde que l'essentiel et le dernier état.",
    "Supprime ce qui est obsolète ou terminé sans conséquence. N'invente rien. Aucun secret.",
    "Format : puces courtes groupées par thème, en français. Réponds uniquement avec les notes réécrites, sans introduction.",
    "",
    "<notes>",
    notes,
    "</notes>",
  ].join("\n");
  const response = await fetch(LLM_PROXY_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "auto", messages: [{ role: "user", content: prompt }] }), signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
  return String((await response.json())?.choices?.[0]?.message?.content || "").replace(/^\s*<notes>\s*|\s*<\/notes>\s*$/g, "");
}
const agentMemory = new AgentMemoryService({ root: path.join(dataDir, "agent-memory"), store, handover, script: path.join(root, "scripts/noyau-agent.mjs"), compactor: compactMemoryText, terse: () => featureStore.get("terseReplies")?.enabled === true });
setInterval(() => { void agentMemory.autoCompact().catch(() => {}); }, 30 * 60_000).unref();
// Daily snapshots cover persisted agent memories, including agents currently stopped.
const backupMemories = () => backgroundTasks.run("memory-backup", () => agentMemory.backupDailyAll(), { label: "Sauvegarde des mémoires" });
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
configureProjectExec({ socket: agentIsolation?.runnerSocket || null });
if (agentUser.mode === "isolated") console.log(`[noyau] agents isolés sous l'utilisateur ${agentUser.config.user}`);
if (agentUser.mode === "error") console.warn(`[noyau] utilisateur des agents configuré mais inutilisable (${agentUser.reason}) : agents bloqués. NOYAU_AGENT_USER=0 pour revenir au mode habituel.`);
const sharedAccountRoots = () => [claudeAccounts.root, codexAccounts.root, engineAccounts.root].filter(Boolean);
if (agentUser.mode === "isolated") setInterval(() => { try { shareOwnFiles(sharedAccountRoots()); } catch { /* next round */ } }, 15_000).unref();
const privateDirMode = agentIsolation ? 0o770 : 0o700;
const pendingCredentialAlerts = [];
let credentialNotify = (entry) => new Promise((resolve, reject) => pendingCredentialAlerts.push({ entry, resolve, reject }));

const tmux = new TmuxController({
  isolation: agentIsolation,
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
  // Chaque agent reçoit un jeton lié à son compte ; l'accès complet (yolo) suit le droit du compte, relu à chaque lancement.
  agentToken: (id) => agentToken(signingSecret, id),
  // Zero telemetry: the documented opt-outs of each engine CLI (Claude Code usage and error reports, Gemini CLI OpenTelemetry and usage statistics, generic DO_NOT_TRACK).
  agentEnv: { NOYAU_API_URL: localApiUrl, NOYAU_DATA_DIR: dataDir, DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_BUG_COMMAND: "1", GEMINI_TELEMETRY_ENABLED: "false", GEMINI_CLI_SYSTEM_SETTINGS_PATH: geminiPrivacySettings(dataDir), DO_NOT_TRACK: "1", ...(agentIsolation ? { NOYAU_AGENT_ISOLATED: "1" } : {}) },
  fullAccessAllowed: (profileId) => profileService.can(profileId, "fullAccess"),
  agentsAllowed: (profileId) => profileService.can(profileId, "agents"),
  terminalAllowed: (profileId) => profileService.can(profileId, "terminal"),
  launchAllowed: (profileId, target) => launchAllowed(profileId, target),
  // Serveur tmux hors de noyau.service : un arrêt de Noyau (oomd, crash) n'emporte plus tous les agents.
  serverScope: process.platform === "linux" && process.env.NOYAU_AGENTS_SCOPE !== "0" ? { unit: "noyau-agents" } : null,
  sandbox: agentSandbox(),
});
const sandboxHome = (profileId) => path.join(dataDir, "sandbox-homes", String(profileId).replace(/[^\w-]/g, "_"));
// A member's private copies of the owner's Claude/Codex accounts: outside its HOME so it cannot redirect where they are created.
const sandboxAccounts = (profileId) => path.join(dataDir, "sandbox-accounts", String(profileId).replace(/[^\w-]/g, "_"));
// Agent Claude d'un membre sans compte de l'instance : il utilise ~/.claude de son espace isolé, donc son propre compte.
const personalClaude = (profileId, metadata) => Boolean(tmux.sandbox?.applies(profileId)) && !metadata?.claudeAccountId;
const personalClaudeConnected = (profileId) => fs.access(path.join(sandboxHome(profileId), ".claude", ".credentials.json")).then(() => true, () => false);
// Lot U3 : agents et terminaux des comptes non administrateurs dans bwrap (NOYAU_SANDBOX=0 pour couper, =1 pour exiger bwrap).
function agentSandbox() {
  const mode = process.env.NOYAU_SANDBOX ?? "auto";
  if (mode === "0" || process.platform !== "linux") return null;
  if (!bwrapAvailable()) {
    if (mode === "1") throw new Error("NOYAU_SANDBOX=1 mais bwrap est absent ou refusé (espaces de noms utilisateur).");
    console.warn("[noyau] bwrap indisponible : les agents des membres ne sont pas isolés.");
    return null;
  }
  const credentialMirror = new CredentialMirror(path.join(dataDir, "credential-mirrors"), { enabled: () => authSettingsStore.get("shareSubscriptions") !== false, onExpiring: (engine, expiry, source) => {
    const name = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" }[engine] || engine;
    return credentialNotify({ kind: "info", title: "Compte partagé à renouveler", body: `Le compte ${name} partagé expire, ouvre un agent avec ce compte pour le renouveler.`, tag: `shared-credential-${crypto.createHash("sha256").update(`${source}:${expiry}`).digest("hex").slice(0, 16)}`, url: "/" });
  } });
  for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => credentialMirror.close());
  const realDir = (binary) => { try { return path.dirname(realpathSync(binary)); } catch { return null; } };
  const prefix = scopePrefix();
  if (!prefix) console.warn("[noyau] Landlock indisponible (noyau < 6.12 ou python3 absent) : l'écran de la machine reste joignable depuis le bac à sable.");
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
      const share = authSettingsStore.get("shareSubscriptions") !== false;
      await fs.mkdir(sandboxAccounts(profileId), { recursive: true, mode: privateDirMode });
      const engine = sharedCredentialEngine(command, { claude: claudeBinary, codex: codexBinary, antigravity: antigravityBinary });
      const accountDir = sharedCredentialConfigDirectory(command, engine);
      const base = { ...options(cwd, home, command), credentialMirror, credentialEngine: engine, mountCredentialMirror: !agentIsolation, ...memberCredentials({ hostHome: os.homedir(), share, engine, accountDir, overlayRoot: sandboxAccounts(profileId), accountRoots: [claudeAccounts.root, codexAccounts.root] }) };
      const seed = seedCommand(command, base, { share });
      if (seed) await execFileAsync(seed[0], seed.slice(1), { timeout: 10_000 }).catch(() => {});
      return sandboxCommand(command, { ...base, readable: [...base.readable, uploadDir, ...(skillsDir ? [skillsDir] : [])], env });
    },
    // Commande ponctuelle du serveur (git, npm, script) dans la zone d'un membre : zone montée, départ dans le sous-dossier.
    wrapSync(command, { cwd, profileId, chdir }) {
      const home = sandboxHome(profileId);
      mkdirSync(home, { recursive: true, mode: privateDirMode });
      return sandboxCommand(command, { ...options(cwd, home, command), ...memberCredentials({ hostHome: os.homedir(), share: false, overlayRoot: sandboxAccounts(profileId), accountRoots: [claudeAccounts.root, codexAccounts.root] }), readable: [], chdir });
    },
  };
}

// Zone qu'un membre contrôle (son agent ou ses envois y écrivent) : la plus large qui contient le dossier.
function memberArea(dir) {
  const target = canonicalPath(dir);
  let best = null;
  const consider = (base, profileId) => {
    if (!base) return;
    const zone = canonicalPath(base);
    if (insideDir(target, zone) && (!best || zone.length < best.root.length)) best = { root: zone, profileId };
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

// Refus lisible : la commande ne part pas, elle échoue avec ce message.
const refusedCommand = (message) => ({ command: [process.execPath, "-e", `process.stderr.write(${JSON.stringify(message + "\n")}); process.exit(126)`] });

setHostExecPolicy((dir, command) => {
  let area;
  try { area = memberArea(dir); } catch { return null; } // démarrage : stores pas encore prêts, aucun membre n'agit encore
  // Zone qui contient Noyau lui-même : bwrap la refuse ; un membre n'y lance pas d'agent, ses commandes de mise à jour restent sur l'hôte.
  if (!area || insideDir(root, area.root)) return null;
  if (!tmux.sandbox) return null; // sans bwrap, pas de bac à sable (limite documentée)
  try {
    return { command: tmux.sandbox.wrapSync(command, { cwd: area.root, profileId: area.profileId, chdir: dir }), env: { EMAIL: `${area.profileId}@noyau.local`, GIT_TERMINAL_PROMPT: "0" } };
  } catch (error) {
    return refusedCommand(`Noyau : commande refusée dans ce dossier (${error.message}).`);
  }
});
// Compte des réglages le plus disponible: jamais le profil ~/.claude, dont l'identité change à chaque /login.
function bestClaudeAccount({ exclude = null } = {}) {
  const remaining = (quota) => { const values = [quota?.fiveHour?.remainingPercent, quota?.sevenDay?.remainingPercent].filter(Number.isFinite); return values.length ? Math.min(...values) : 50; };
  const candidates = claudeAccountQuotas.snapshot().filter((account) => account.id !== "primary" && !account.router && account.enabled !== false && account.id !== exclude && (account.connected || !claudeAccountQuotas.checkedAt));
  return candidates.sort((a, b) => remaining(b.quota) - remaining(a.quota) || a.id.localeCompare(b.id))[0]?.id || null;
}
// Member agent (sandboxed): inherits the shared Claude account when subscription sharing is enabled (default).
tmux.defaultClaudeAccount = async (entry) => (entry?.profileId && tmux.sandbox?.applies(entry.profileId) && authSettingsStore.get("shareSubscriptions") === false ? null : bestClaudeAccount());
// Compactage natif des moteurs aligné sur le réglage global de Noyau (Réglages > Compactage automatique).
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
const chromeLock = new ChromeLock({ alive: (id) => Boolean(store.get(id)) });
async function ensureChromeForAccount(accountId, options) {
  const email = await claudeAccountEmail(accountId && accountId !== "primary" ? claudeAccounts.configFor(accountId) : null);
  return chromeProfiles.ensure(email, options);
}
tmux.ensureChromeForAccount = (accountId) => ensureChromeForAccount(accountId);
// Clients terminal ouverts par agent: on leur signale les messages automatiques retenus.
const terminalClients = new Map();
const inputGate = new InputGate({
  onChange: (id, pending) => {
    for (const client of terminalClients.get(id) || []) {
      if (client.readyState === client.OPEN) client.send(JSON.stringify({ type: "held", pending }));
    }
  },
});
tmux.inputGate = inputGate;
// `which` renvoie un chemin absolu quand l'outil est installe, sinon le nom brut.
const installedAssistants = {
  codex: path.isAbsolute(codexBinary),
  claude: path.isAbsolute(claudeBinary),
  "claude-design": path.isAbsolute(claudeBinary),
  antigravity: path.isAbsolute(antigravityBinary),
  shell: true,
};
const engineBinaries = Object.fromEntries([["claude", claudeBinary], ["codex", codexBinary], ["antigravity", antigravityBinary]].filter(([, binary]) => path.isAbsolute(binary)));
const engineUpdates = new EngineUpdates({ binaries: engineBinaries });
// Moteurs du registre (OpenCode, Cursor, Grok…) : détectés avant la reprise des agents qui les utilisent.
const engineProviders = new EngineProviders({ manualPlan: (id) => manualPlanBadge(id, subscriptions.manualPlan(subscriptionKey(id))) });
await engineProviders.detectInstalled();
for (const id of GENERIC_ENGINES) Object.defineProperty(installedAssistants, id, { enumerable: true, get: () => engineProviders.installed(id) });
tmux.engineBinary = (id) => engineProviders.binary(id);
// Ollama de l'instance et moteurs actifs : sans choix de l'admin, actif = détecté ou configuré.
const ollama = await new OllamaService({ file: path.join(dataDir, "ollama.json") }).load();
let ollamaDetected = false;
const engineEnablement = await new EngineEnablement({
  file: path.join(dataDir, "engine-enablement.json"),
  detected: (id) => (id === "ollama" ? ollamaDetected : id === "claude-design" ? installedAssistants.claude === true : installedAssistants[id] === true),
}).load();
const engineEnabled = (id) => engineEnablement.enabled(id === "claude-design" ? "claude" : id);
// Passerelle de modèles (/v1 compatible OpenAI) : clés ny_ par utilisateur, fournisseurs amont réglés par l'admin, plus l'Ollama de l'instance tant que son moteur est actif.
// usagePrices est créé plus bas : lu seulement au moment des requêtes.
const gateway = await createGateway({ dataDir, profiles: profileService, ollama, engineEnabled, priceOverrides: () => usagePrices.overrides });
// Moteurs que l'admin a éteints : cachés des sélecteurs ; un moteur non détecté reste « absent » comme avant.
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
  // La liste des modèles d'OpenCode dépend de ce fichier : on la relit au prochain affichage.
  if (ready || ready !== opencodeOllamaReady) engineProviders.modelCache?.delete("opencode");
  opencodeOllamaReady = ready;
}
if (process.env.NODE_ENV !== "test" || process.env.NOYAU_OLLAMA_PROBE === "1") void refreshOllama().catch(() => {});
// OpenCode lit OPENCODE_CONFIG en plus de sa propre configuration : les modèles Ollama y apparaissent sous ollama/<nom>.
const opencodeEnvironment = () => (opencodeOllamaReady ? { OPENCODE_CONFIG: opencodeOllamaConfig } : {});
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
await tmux.applyScrollDefaults();
const restorePlan = await tmux.initializeRestorePlan();
// Au repos depuis 30 min et sans mission autonome en cours : repris en veille, réveillé au prochain message.
tmux.restoreAsleep = (id, entry) => !neverHibernate(entry) && entry.agentState === "available" && Date.now() - Date.parse(entry.agentStateUpdatedAt || 0) > 30 * 60_000
  && !(entry.autonomy?.enabled && missionActive(entry.autonomy) && !entry.autonomy.paused);
const restoreResult = await tmux.restorePersisted();
if (restorePlan.migrated || restoreResult.restored.length || restoreResult.failed.length) {
  console.log(`Restauration agents: ${restoreResult.restored.length} repris, ${restoreResult.failed.length} échecs, ${restorePlan.migrated} états initialisés.`);
}
// Quota du compte: on envoie l'agent finances vers le fournisseur qui peut encore repondre.
function providerRemaining(quota) {
  const values = [quota?.fiveHour?.remainingPercent, quota?.sevenDay?.remainingPercent, ...(quota?.windows || []).map(({ remainingPercent }) => remainingPercent)]
    .filter((value) => Number.isFinite(value));
  return values.length ? Math.min(...values) : null;
}

const localLlm = new LocalLlm({ dataDir });
void localLlm.reapOrphans().then((count) => { if (count) console.log(`[modèle local] ${count} copie(s) orpheline(s) arrêtée(s)`); });
void reapTmuxClients().then((count) => { if (count) console.log(`[terminal] ${count} client(s) tmux orphelin(s) fermé(s)`); });
const terminalPtys = new TerminalRegistry();
// KillMode=process keeps the agents' tmux servers alive: our own children (model, attach clients) are stopped here and waited for.
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, async () => {
  try { previews.stopAll(); projectScripts.stopAll(); } catch { /* pas encore créé */ }
  const [, , flushed] = await Promise.all([localLlm.stopAndWait(4000), terminalPtys.closeAll(2000), flushAllStores(3000)]);
  if (!flushed) console.warn("[arrêt] écritures encore en cours après 3 s : sortie quand même.");
  process.exit(0);
});
const contextAudit = new ContextAudit({ localLlm });
// Le catalogue de la derniere analyse: on n'applique que ce qui a ete montre a l'ecran.
const auditCatalog = new Map();
const financeAdvisor = new FinanceAdvisor({ binary: codexBinary, claudeBinary, antigravityBinary: installedAssistants.antigravity ? antigravityBinary : null, cwd: root });
const todoTriage = new TodoTriage({ localLlm });
backgroundTasks.define("todo-triage", { label: "Tri des tâches", baseMs: 60_000, maxMs: 30 * 60_000 }).define("memory-backup", { label: "Sauvegarde des mémoires" });
const textCorrector = new TextCorrector({ localLlm });
const profileRuntimes = new Map();

function configureFinanceRuntime(profileId, runtime) {
  runtime.financeService.setAdvisor(({ message, month, action }) => financeAdvisor.answer({ message, month, action, payload: financePayload(profileId, month), history: runtime.financeService.agentHistory() }));
  runtime.financeService.setClassifier((groups, categories) => financeAdvisor.classify(groups, categories));
}

const primaryRuntime = { profileId: primaryProfileId, financeService, enableBanking, todoService };
profileRuntimes.set(primaryProfileId, primaryRuntime);
configureFinanceRuntime(primaryProfileId, primaryRuntime);

async function ensureProfileRuntime(profileId) {
  const known = profileRuntimes.get(profileId);
  if (known) return known;
  const profile = profileService.get(profileId);
  if (!profile) throw new Error("Profil introuvable.");
  const profileDir = path.join(dataDir, "profiles", profileId);
  await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
  const scopedFinanceStore = new SessionStore(path.join(profileDir, "finance.json"));
  const scopedBankingStore = new SessionStore(path.join(profileDir, "enable-banking.json"));
  await Promise.all([scopedFinanceStore.load(), scopedBankingStore.load()]);
  const scopedFinance = new FinanceService({ store: scopedFinanceStore });
  await scopedFinance.migrateLegacyModules();
  const scopedBanking = new EnableBankingService({ store: scopedBankingStore, finance: scopedFinance });
  scopedFinance.setAggregatorConfigured(scopedBanking.configured());
  const runtime = {
    profileId,
    financeService: scopedFinance,
    enableBanking: scopedBanking,
    todoService: new TodoService({ file: profile.todoFile, mountUri: profile.todoMountUri }),
  };
  profileRuntimes.set(profileId, runtime);
  configureFinanceRuntime(profileId, runtime);
  return runtime;
}

function resetProfileTodo(profileId) {
  const runtime = profileRuntimes.get(profileId);
  const profile = profileService.get(profileId);
  if (runtime && profile) runtime.todoService = new TodoService({ file: profile.todoFile, mountUri: profile.todoMountUri });
}
const MIGRATION_FALLBACK_MS = 90 * 1000;
const QUOTA_EXHAUSTED_PERCENT = 5;
const promptWatcher = new PromptWatcher({
  shouldNotify: (sessionId, profileId) => !watchingSession(profileId || primaryProfileId, sessionId),
  sessionDevice: (session) => activeDevice(session.profileId || primaryProfileId),
  tmux,
  push,
  sessionLabel: (session) => agentAlertTitle(session.projectId ? projects.get(session.projectId)?.name : null, session.name),
  sessionIcon: (sessionId) => notificationIcon(sessionId),
});
const quotaNotifier = new QuotaNotifier({
  push,
  providerState,
  profileService,
});
const codexCapacityRetry = new CodexCapacityRetry({ tmux, providerState });
const claudeDesignTool = new ClaudeDesignTool({ claudeBinary, store, projects, workspaceRoot: root });
const projectFilesService = new ProjectFilesService({ dataDir });
const fileSortService = new FileSortService({ dataDir });
const sweepSharedFiles = () => fileSortService.purgeAll({ expire: process.env.NOYAU_FILES_AUTO_EXPIRE !== "0" }).catch(() => {});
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
  sweepSharedTrash: () => fileSortService.purgeAll({ expire: process.env.NOYAU_FILES_AUTO_EXPIRE !== "0" }),
  log: (message) => console.log(`[stockage] ${message}`),
});
agentArchiveService.beforeRestore = (entry) => storageMaintenance.inflate(entry);
if (process.env.NOYAU_STORAGE_MAINTENANCE !== "off") storageMaintenance.start();
// Même calcul que l'interface: sans lui, la liste des agents disait toujours « disponible ».
// noyau.json : dossiers séparés, scripts de projet et pull automatique.
const projectScripts = new ProjectScriptsService(devServerGate);
const projectSetup = new ProjectSetupService({
  projects, featureStore, scripts: projectScripts,
  pathAllowed: (projectId, dir) => { const owner = projects.get(projectId)?.profileId || primaryProfileId; return profileService.isAdmin(owner) || directoryAllowed(owner, dir); },
});
projectSetup.autoPull = new AutoPullService({ projects: () => projectSetup.autoPullTargets(), onPulled: ({ projectId, results }) => console.log(`[pull auto] ${projects.get(projectId)?.name || projectId} : ${results.filter((item) => item.status === "pulled").map((item) => `${path.basename(item.path)} +${item.commits}`).join(", ")}`) });
projectSetup.autoPull.start();
// Garde-fou mémoire : lancements d'agents un par un et retenus quand la RAM manque, agents au repos mis en veille.
// NOYAU_MEMORY_GUARD=off : serveurs isolés des e2e, qui ne doivent ni attendre ni mettre en veille selon la RAM de la machine.
const memoryGuard = new MemoryGuard({ hibernate: (state) => hibernateIdleAgents(state), ...(process.env.NOYAU_MEMORY_GUARD === "off" ? { read: async () => null } : {}) });
tmux.memoryGate = (label) => memoryGuard.gate(label);
tmux.wake = async (id) => { await relaunchAgent(id); console.log(`[mémoire] ${store.get(id)?.name || id} réveillé`); };
const HIBERNATE_IDLE_MS = { ok: 8 * 3_600_000, tight: 45 * 60_000, critical: 10 * 60_000 };
let hibernating = false;
// L'agent « Noyau » est l'agent par défaut du fondateur : il reste toujours éveillé.
function neverHibernate(metadata) { return metadata?.noHibernate === true || /^noyau$/i.test(String(metadata?.name || "").trim()); }
async function hibernateIdleAgents(state) {
  if (hibernating) return 0;
  hibernating = true;
  try {
    const idleFor = HIBERNATE_IDLE_MS[state.level] ?? HIBERNATE_IDLE_MS.ok;
    const now = Date.now();
    const candidates = (await tmux.list()).map((session) => ({ session, metadata: store.get(session.id) })).filter(({ session, metadata }) => metadata && !metadata.hibernatedAt
      && ["claude", "codex"].includes(metadata.assistant) && ["claude", "codex"].includes(session.assistant) && /claude|codex|node/.test(session.command || "")
      && metadata.agentState === "available" && now - Date.parse(metadata.agentStateUpdatedAt || 0) > idleFor
      && now - Date.parse(session.activityAt || 0) > Math.min(idleFor, 10 * 60_000)
      && !(metadata.autonomy?.enabled && missionActive(metadata.autonomy) && !metadata.autonomy.paused)
      && !tmux.submitQueues?.has(session.id) && !tmux.waking?.has(session.id)
      && !neverHibernate(metadata))
      .sort((a, b) => Date.parse(a.metadata.agentStateUpdatedAt || 0) - Date.parse(b.metadata.agentStateUpdatedAt || 0));
    let done = 0;
    for (const { session, metadata } of candidates.slice(0, state.level === "ok" ? 2 : 4)) {
      // Un agent « disponible » peut encore faire tourner un testeur ou un shell en arrière-plan : la veille le couperait.
      if ((await backgroundCommands(session.panePid).catch(() => [])).length) continue;
      const pane = await tmux.capture(session.id).catch(() => "");
      if (parsePanePrompt(pane) || agentStatus(metadata, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane).state === "working") continue;
      if (await tmux.hibernate(session.id).catch((error) => { console.warn(`[mémoire] veille ${session.id}: ${error.message}`); return false; })) {
        done += 1; console.log(`[mémoire] ${metadata.name || session.id} mis en veille (${state.level}, ${state.availableMb ?? "?"} Mo libres)`);
      }
    }
    return done;
  } finally { hibernating = false; }
}
setInterval(() => { memoryGuard.tick().catch(() => {}); }, 15_000).unref();
// L'agent Noyau a pu être mis en veille avant cette règle : on le réveille au démarrage.
setTimeout(() => { for (const [id, metadata] of Object.entries(store.all())) if (metadata?.hibernatedAt && neverHibernate(metadata)) tmux.wakeIfAsleep(id).catch((error) => console.warn(`[mémoire] réveil ${id}: ${error.message}`)); }, 5_000).unref();
// En temps normal, les agents oubliés depuis 8 h rendent aussi leur RAM.
setInterval(() => { hibernateIdleAgents({ level: "ok" }).catch(() => {}); }, 10 * 60_000).unref();
// Agents un cran derrière Noyau et le bureau (CPU), et premiers désignés en cas de manque de RAM.
async function demoteAgentProcesses() {
  const { stdout } = await tmux.run(["list-panes", "-a", "-F", "#{pid} #{pane_pid}"]).catch(() => ({ stdout: "" }));
  const roots = [...new Set(stdout.split(/\s+/).map(Number).filter((pid) => pid > 1))];
  if (roots.length) await demoteAgents(roots);
}
setTimeout(() => { demoteAgentProcesses().catch(() => {}); }, 20_000).unref();
setInterval(() => { demoteAgentProcesses().catch(() => {}); }, 60_000).unref();
const agentToolsStatus = { status: (id, pane, session, metadata) => agentStatus(session, metadata, promptWatcher.isWaiting(id), Date.now(), pane) };
const threadPins = await new ThreadPinStore(path.join(dataDir, "thread-pins.json")).load();
const agentCommunication = new AgentCommunicationService({ tmux, store, projects, handover, agentStatus: agentToolsStatus, workspaceRoot: root, projectFiles: projectFilesService, memory: agentMemory, projectSetup, access: { pinned: (profileId, id, metadata) => threadPins.view(profileId, id, metadata).favorite, sessionVisible: (...args) => sessionVisible(...args), sessionWritable: (...args) => sessionWritable(...args), projectVisible: (...args) => projectVisible(...args), projectWritable: (...args) => projectWritable(...args), assertLimits: (profileId, assistant) => assertProfileLimits(profileId, assistant), assertDirectory: (profileId, directory) => assertDirectoryAllowed(profileId, directory), defaultDirectory: (profileId, name) => (profileService.isAdmin(profileId) ? null : scratchDirectory(dataDir, name || "agent", undefined, undefined, profileId)) } });
const threadService = new ThreadService({
  agents: agentCommunication, store, tmux, agentStatus: agentToolsStatus,
  resolveProject: (profileId, raw) => { const id = resolveProjectId(raw, projects); return id && projectVisible(profileId, id) ? id : null; },
});
const automations = new AutomationService({ file: path.join(dataDir, "automations.json"), threads: threadService, secretKey: automationSecretKey(accessToken) });
await automations.load();
automations.start();
// Playbooks: Cloudflare names are cached per project once a token verified, so the inventory never re-reads the vault.
const playbookCloudflare = new Map();
const reviews = new ReviewService({ file: path.join(dataDir, "reviews.json") });
await reviews.load();
const playbooks = new PlaybookService({
  file: path.join(dataDir, "playbooks.json"), catalogDir: path.join(root, "playbooks"), scriptPath: path.join(root, "scripts", "noyau-playbook.mjs"),
  deps: {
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
  },
});
await playbooks.load();
// Le carnet d'un projet suit le niveau d'accès au projet (modèle commun du lot U).
const notes = new NotesService({
  dir: dataDir,
  projectAccess: (profileId, projectId) => projectAccessLevel(profileId, projectId),
  projectInfo: (projectId) => { const project = projects.get(projectId); return project ? { name: project.name, ownerId: project.profileId || primaryProfileId } : null; },
  knownProfile: (id) => Boolean(profileService.get(id)),
  remindAt: (profileId, id) => reminders.nextFor(profileId, "note", id),
});
await notes.load();
// OneNote : jeton Microsoft chiffré par une clé dérivée du secret maître ; synchro horaire des sections reliées.
const noteFiles = new NoteFiles({ dir: dataDir, notes });
notes.attachmentTexts = (body) => noteFiles.attachmentTexts(body);
notes.citable = (profileId, body, previous) => noteFiles.citable(profileId, body, previous);
await noteFiles.load();
noteFiles.start();
const onenote = new OneNoteSync({ dir: dataDir, notes, files: noteFiles, secretKey: oneNoteSecretKey(accessToken) });
await onenote.load();
onenote.start();
const obsidian = new ObsidianSync({ dir: dataDir, notes, files: noteFiles, isAdmin: (id) => profileService.isAdmin(id), dataDir, appRoot: root });
await obsidian.load();
obsidian.start();
// Rappels sur notes et tâches : fil in-app par profil, puis Web Push et APNs via la passerelle commune.
async function reminderTarget(profileId, { kind, id }) {
  if (kind === "note") {
    const note = notes.notes.get(id);
    if (!note || note.trashedAt || !notes.readableNote(note, profileId)) return null;
    return { title: note.title || "Note sans titre", detail: notes.notebooks.get(note.notebookId)?.name || "", url: `/?view=notes&note=${encodeURIComponent(id)}` };
  }
  const profile = profileService.get(profileId);
  if (!profile) return null;
  const todo = (await todosView(profile)).todos.find((item) => item.id === id);
  if (!todo || todo.status === "done") return null;
  const project = todo.projectId && projectVisible(profileId, todo.projectId) ? projects.get(todo.projectId) : null;
  return { title: todo.text, detail: project?.name || "", url: `/?view=todos&todo=${encodeURIComponent(id)}` };
}
const reminders = new RemindersService({
  dir: dataDir,
  resolveTarget: reminderTarget,
  deliver: (payload, profileId) => push.send({ ...payload, actions: [{ action: "open", title: "Ouvrir" }] }, profileId),
});
await reminders.load();
reminders.start();
credentialNotify = (entry) => reminders.notify(primaryProfileId, entry);
for (const pending of pendingCredentialAlerts.splice(0)) credentialNotify(pending.entry).then(pending.resolve, pending.reject);
const mapScanStore = new MapScanStore({ file: path.join(dataDir, "map-scan.json"), overridesFile: path.join(dataDir, "map-overrides.json"), providersFile: path.join(dataDir, "map-providers.json") });
await mapScanStore.load();
const LLM_PROXY_URL = process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions";
// Fiches de la carte rédigées via llm-proxy (loopback, sans jeton): preuves = noms seulement.
async function mapSheetLlm(prompt) {
  const response = await fetch(LLM_PROXY_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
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
      headers: { "content-type": "application/json", ...(backend && backend !== "auto" ? { "x-llm-backend": backend } : {}) },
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
    const knowledge = await agentMemory.projectKnowledge({ projectId, cwd: project?.rootPath || null }, null, { limit: 3000 }).catch(() => "");
    return projectChatSystemPrompt({ project, agents, knowledge });
  },
});
const subagentReader = new SubagentReader();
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
const quotaExhausted = (entry) => {
  // Chaque compte Claude a son propre quota: jamais celui du profil principal.
  const key = entry.assistant === "claude" && entry.claudeAccountId ? `claude-account:${entry.claudeAccountId}` : entry.assistant;
  const quota = refreshExpiredQuota(providerState.get(key));
  const windows = entry.assistant === "claude" ? [quota?.fiveHour, quota?.sevenDay] : quota?.windows || [];
  return windows.some((window) => window && window.remainingPercent === 0);
};
const autonomyEstimator = new AutonomyEstimator({ quota: (provider) => providerState.get(provider), yieldFile: path.join(dataDir, "autonomy-yields.json") });
const quotaLinks = new QuotaLinks({ file: path.join(dataDir, "quota-links.json") });
const quotaStats = new QuotaStatsService({
  links: quotaLinks,
  scanner: { stateDir: path.join(dataDir, "quota-stats") },
  onScan: () => void agentArchiveService.list().then((archives) => quotaLinks.sync(store.all(), archives)).catch(() => {}),
});
// Tout changement de transcript passe par le store: le lien est enregistré avant qu'un redémarrage à neuf ne l'efface.
await quotaLinks.load();
quotaLinks.sync(store.all(), await agentArchiveService.list());
void quotaLinks.importMemory(path.join(dataDir, "agent-memory"));
store.onChange = (id, value) => quotaLinks.observe(id, value);
const missionJournalDir = path.join(dataDir, "mission-journals");
const MISSION_JOURNAL_MAX_BYTES = 32 * 1024;
const MISSION_JOURNAL_TEMPLATE = "# Journal de mission\n\nObservations, tests lancés, résultats, prochaines étapes. Tenu par l'agent, relu au début de chaque cycle.\n";
const FAILED_NODE_TYPES = new Set(["service", "timer", "cron", "module"]);
async function agentBusyNow(id, metadata) {
  const session = (await tmux.list()).find((item) => item.id === id);
  if (!session) return true;
  const pane = await tmux.capture(id).catch(() => "");
  if (agentStatus(session, metadata, promptWatcher.isWaiting(id), Date.now(), pane).state !== "available") return true;
  const subagents = metadata.transcriptPath ? await subagentReader.list(metadata.transcriptPath).catch(() => []) : [];
  return subagents.some((item) => item.running);
}
// Brouillon en cours ou message en file: relancer le mêlerait au prompt de reprise, ou le perdrait.
const sendPending = async (id) => Boolean(tmux.inputGate?.busy(id) || tmux.submitQueues?.has(id));
const autonomousAgents = new AutonomousAgents({
  store,
  tmux,
  estimator: autonomyEstimator,
  isMigrating: (id) => migrations.has(id),
  sources: {
    modules: async (projectId, entry) => (scopedProjects(entry.profileId)[projectId] ? moduleService.failedModules([projectId]) : []),
    map: async (projectId, entry) => {
      const visibleProjects = scopedProjects(entry.profileId);
      if (!visibleProjects[projectId]) return [];
      const snapshot = await agentMap.snapshot({ projectId, window: "24h", visibleProjects, sessionVisible: (id) => sessionVisible(entry.profileId, id) });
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
  agentBusy: agentBusyNow,
  // Limite atteinte: le message partirait dans le vide.
  quotaBlocked: (entry) => quotaExhausted(entry),
  currentThread: async (id) => {
    const session = (await tmux.list()).find((item) => item.id === id);
    return session?.panePid ? usage.discoverCodexThread(session.panePid) : null;
  },
  notify: (entry, title, body) => push.send({ title, body, tag: `autonomy-${entry.agentId || "agent"}`, url: "/" }, entry.profileId),
  boardCommand: path.join(root, "scripts/noyau-board.mjs"),
  // Ni brouillon en cours, ni message du fondateur resté sans réponse, ni envoi en file: un cycle viderait le contexte dessous.
  cycleBusy: async (id, metadata) => {
    if (await sendPending(id)) return "busy";
    const { messages = [] } = await readAgentConversation(metadata, { handover, agentMap, working: false });
    const last = messages.filter((message) => !(message.direction === "in" && message.kind === "incident")).at(-1);
    return last?.direction === "in" && last.kind === "founder" ? "founder" : null;
  },
  freshStart: async (id, text) => {
    const current = store.get(id);
    const { messages = [] } = await readAgentConversation(current, { handover, agentMap, working: false }).catch(async () => ({ messages: await storedHistory(current) }));
    const { delivered } = await replaceContext({ id, tmux, store, messages, paneState: paneAgentState, buildPrompt: () => text });
    await delivered;
  },
  // Par identité d'agent: le journal survit aux bascules de moteur et à la désactivation.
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
// Fichier inchangé depuis le dernier relevé: agent inactif, inutile de relire sa fin à chaque minute.
const autoFreshUsage = new Map();
// Sans écran ni pid: seule la mesure du transcript lié compte, jamais une estimation.
const measureBoundContext = async (session, entry) => {
    const source = boundSource(entry);
    const file = entry.assistant === "claude" ? source : entry.assistant === "codex" ? await usage.codexFile(source).catch(() => null) : path.join(usage.antigravityRoot, "conversations", `${source}.db`);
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
  blocker: async (id, entry) => migrations.has(id) || quotaExhausted(entry) || await sendPending(id) || await agentBusyNow(id, entry),
  pane: (id) => tmux.captureStyled(id).catch(() => ""),
  submit: (id, command) => tmux.submit(id, command, { force: true }),
});
const contextAutoFresh = new ContextAutoFresh({
  store,
  list: async () => (await tmux.list()).filter((session) => session.managed),
  measure: measureBoundContext,
  blocker: async (id, entry) => migrations.has(id) || quotaExhausted(entry) || await sendPending(id) || await agentBusyNow(id, entry),
  fresh: (id) => startFresh(id, { profile: profileService.resolve(store.get(id)?.profileId), auto: true }),
  notify: (entry, title, body) => push.send({ title, body, tag: `autofresh-${entry.agentId || "agent"}`, url: `/?session=${encodeURIComponent(entry.agentId || "")}` }, entry.profileId),
});
let powerAgentSnapshot = null; let powerAgentSnapshotAt = 0;
const powerService = new PowerService({
  file: path.join(dataDir, "power-state.json"),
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
setInterval(() => {
  powerService.tick().catch(() => {});
}, 60_000);
const hardwareService = new HardwareService();
const heavyReads = new SwrCache();
const storageUsage = new StorageUsage({ file: path.join(dataDir, "storage-usage.json") });
void storageUsage.load();
const systemResources = new SystemResourcesService({
  listPanes: async () => {
    const { stdout } = await tmux.run(["list-panes", "-a", "-F", "#{session_name} #{pane_pid}"]);
    return stdout.trim().split("\n").filter(Boolean).map((line) => {
      const [sessionId, pid] = line.split(" ");
      return { sessionId, pid: Number(pid) };
    });
  },
});
const OPTIMIZER_AGENT_NAME = "Optimisation PC";
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_SIZE_MB || 500);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const fileUpload = multer({
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

const AUTO_SYNC_KEY = "auto-sync";

function parisNow(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function currentMonthParis() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}`;
}

const SAVINGS_ACCOUNT = /livret|\blep\b|\bldds?\b|\bpel\b|\bcel\b|epargne|épargne/i;
const INVESTED_ACCOUNT = /\bpea\b|assurance vie|compte titres|\btitres\b|bourse|\bper\b/i;

function financePayload(profileId, month = currentMonthParis()) {
  const runtime = profileRuntimes.get(profileId);
  if (!runtime) throw new Error("Profil finances indisponible.");
  const payload = runtime.financeService.payload(month);
  const status = runtime.enableBanking.status();
  const currentAccounts = status.connections.flatMap((connection) => connection.accounts
    .filter((account) => Number.isFinite(account.balance) && account.balanceType !== "OTHR" && !/carte|livret|\blep\b|\bpea\b|epargne|assurance vie|compte titres/i.test(account.name))
    .map((account) => ({ bank: connection.bankName, name: account.name, balance: account.balance, currency: account.currency, balanceAt: account.balanceAt })));
  const currentCash = Math.round(currentAccounts.reduce((total, account) => total + account.balance, 0) * 100) / 100;
  // Les livrets et placements suivent les soldes reels: un virement vers le LEP se voit sans saisie manuelle.
  const savingsAccounts = status.connections.flatMap((connection) => connection.accounts
    .filter((account) => Number.isFinite(account.balance) && account.balanceType !== "OTHR" && (SAVINGS_ACCOUNT.test(account.name) || INVESTED_ACCOUNT.test(account.name)))
    .map((account) => ({
      id: `bank-${connection.bankName}-${account.name}`.replace(/\s+/g, "-").toLowerCase(),
      name: account.name,
      institution: connection.bankName,
      amount: account.balance,
      bucket: INVESTED_ACCOUNT.test(account.name) ? "invested" : "liquid",
      balanceAt: account.balanceAt,
      source: "banque",
    })));
  const bankAssets = {
    liquid: Math.round(savingsAccounts.filter(({ bucket }) => bucket === "liquid").reduce((total, account) => total + account.amount, 0) * 100) / 100,
    invested: Math.round(savingsAccounts.filter(({ bucket }) => bucket === "invested").reduce((total, account) => total + account.amount, 0) * 100) / 100,
  };
  const manualAssets = payload.summary.assets.entries.filter((asset) => !savingsAccounts.some((account) => account.name.toLowerCase() === asset.name.toLowerCase()));
  const assetEntries = [...savingsAccounts, ...manualAssets];
  const assets = savingsAccounts.length
    ? {
        liquid: Math.round((bankAssets.liquid + manualAssets.filter(({ bucket }) => bucket === "liquid").reduce((total, asset) => total + asset.amount, 0)) * 100) / 100,
        invested: Math.round((bankAssets.invested + manualAssets.filter(({ bucket }) => bucket === "invested").reduce((total, asset) => total + asset.amount, 0)) * 100) / 100,
        total: Math.round(assetEntries.reduce((total, asset) => total + asset.amount, 0) * 100) / 100,
        entries: assetEntries,
        source: "banque",
      }
    : { ...payload.summary.assets, source: "modules" };
  // Ce qui est parti vers l'epargne ce mois-ci, transferts internes compris.
  const savedThisMonth = Math.round(payload.transactions
    .filter((item) => item.date.startsWith(month) && item.excluded && item.exclusionReason === "placement" && item.amount < 0)
    .reduce((total, item) => total + Math.abs(item.amount), 0) * 100) / 100;
  const expectedIncomeRemaining = month === currentMonthParis() ? Math.max(0, Math.round((payload.summary.inferredIncome - payload.summary.recordedSalary) * 100) / 100) : 0;
  const forecastBalance = Math.round((currentCash + expectedIncomeRemaining - payload.summary.remainingPlannedExpenses) * 100) / 100;
  const cashSafeToSpend = Math.max(0, Math.round((forecastBalance - payload.summary.safetyBuffer - payload.summary.protectedSavings) * 100) / 100);
  const safeToSpend = currentAccounts.length && month === currentMonthParis() ? Math.max(0, Math.min(cashSafeToSpend, payload.summary.safeToSpend)) : payload.summary.safeToSpend;
  const dailyAllowance = payload.summary.daysRemaining ? Math.round((safeToSpend / payload.summary.daysRemaining) * 100) / 100 : 0;
  const warnings = payload.summary.warnings.filter(({ id }) => id !== "safe-spend");
  if (payload.summary.income > 0 && safeToSpend === 0) warnings.push({ id: "safe-spend", tone: "danger", title: "Pause dépenses libres", detail: "Solde prévu réservé aux charges, imprévus et épargne soutenable." });
  const lastSyncAt = status.connections.map((connection) => connection.lastSyncAt).filter(Boolean).sort().at(-1) || null;
  return {
    ...payload,
    summary: { ...payload.summary, currentCash, currentAccounts, savingsAccounts, assets, savedThisMonth, expectedIncomeRemaining, forecastBalance, safeToSpend, dailyAllowance, warnings },
    banking: { ...payload.banking, status, lastSyncAt, autoSync: runtime.enableBanking.store.get(AUTO_SYNC_KEY) || null },
  };
}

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

function normalizeBudgetItem(item) {
  if (!item || typeof item !== "object") return null;
  const name = String(item.name || "").trim().slice(0, 100);
  if (!name) return null;
  const amount = Math.max(0, Math.round((Number(item.amount) || 0) * 100) / 100);
  const cadence = ["monthly", "yearly", "weekly", "once"].includes(item.cadence) ? item.cadence : "monthly";
  const kind = ["subscription", "recurring"].includes(item.kind) ? item.kind : "recurring";
  const category = String(item.category || (kind === "subscription" ? "Abonnement SaaS" : "Hébergement / Cloud")).trim().slice(0, 50);
  const billingDay = item.billingDay ? Math.min(31, Math.max(1, parseInt(item.billingDay, 10))) : null;
  const notes = String(item.notes || "").trim().slice(0, 200);
  const active = item.active !== false;
  const id = item.id && /^item-[a-z0-9-]+$/.test(item.id) ? item.id : `item-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const createdAt = item.createdAt || new Date().toISOString();
  return { id, name, amount, cadence, kind, category, billingDay, notes, active, createdAt };
}

function normalizeProjectBudget(raw) {
  if (!raw || typeof raw !== "object") return { items: [] };
  const items = Array.isArray(raw.items) ? raw.items.map(normalizeBudgetItem).filter(Boolean) : [];
  return { items };
}

function projectPayload(id, project, profileId = project.profileId || primaryProfileId) {
  const owner = profileService.resolve(project.profileId);
  const v = project.updatedAt ? `&v=${encodeURIComponent(project.updatedAt)}` : "";
  return {
    id,
    ...project,
    budget: project.budget || { items: [] },
    layouts: undefined,
    layout: project.layouts?.[profileId] ? normalizeProjectLayout(project.layouts[profileId]) : null,
    canEdit: (project.profileId || primaryProfileId) === profileId,
    access: projectAccessLevel(profileId, id),
    sharing: (project.profileId || primaryProfileId) === profileId ? project.sharing : undefined,
    owner: { id: owner.id, name: owner.name },
    logoUrl: `/api/projects/${encodeURIComponent(id)}/logo?profile=${encodeURIComponent(project.profileId || primaryProfileId)}&s=192${v}`,
  };
}

const forbidden = (message) => Object.assign(new Error(message), { statusCode: 403 });
const insideDir = (child, parent) => { const rel = path.relative(path.resolve(parent), path.resolve(child)); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); };

// Dossier du projet d'un membre : celui qu'il a déjà, ou un dossier neuf sous le dossier projets.
// Un dossier existant peut être le dépôt d'un autre compte : le prendre ouvrirait ses fichiers à l'agent du membre.
async function memberProjectRoot(requested, current, name) {
  const kept = current.rootPath ? path.resolve(current.rootPath) : null;
  if (requested && requested === kept) return kept;
  if (!requested && kept) return kept;
  if (requested) {
    if (requested === workspaceRoot || !insideDir(requested, workspaceRoot)) throw forbidden("Un projet de membre vit dans un dossier neuf du dossier projets.");
    if (await fs.lstat(requested).catch(() => null)) throw forbidden("Ce dossier existe déjà : choisis un nom de dossier neuf pour ce projet.");
    await fs.mkdir(requested, { recursive: true });
    return requested;
  }
  // Sans dossier : le dossier homonyme peut appartenir à quelqu'un d'autre, on en crée un libre.
  const base = path.join(workspaceRoot, folderName(name) || "projet");
  for (let index = 1; index < 100; index += 1) {
    const candidate = index === 1 ? base : `${base}-${index}`;
    if (await fs.lstat(candidate).catch(() => null)) continue;
    await fs.mkdir(candidate, { recursive: true });
    return candidate;
  }
  throw new Error("Aucun dossier libre pour ce projet.");
}

async function projectInput(body, current = {}, { projectId = null } = {}) {
  const name = body?.name === undefined ? current.name : String(body.name).trim().slice(0, 80);
  if (!name) throw new Error("Nom projet requis.");
  const requestedRoot = body?.rootPath === undefined ? current.rootPath : body.rootPath;
  const member = !profileService.isAdmin(current.profileId || body?.profileId || primaryProfileId);
  // Nom simple ou ~/… accepté : relatif au dossier projets, créé vide s'il y manque.
  const wantedRoot = requestedRoot ? path.resolve(workspaceRoot, String(requestedRoot).trim().replace(/^~(?=$|\/)/, os.homedir())) : null;
  const rootPath = member ? await memberProjectRoot(wantedRoot, current, name) : wantedRoot;
  if (rootPath) {
    let stat = await fs.stat(rootPath).catch(() => null);
    if (!stat && (rootPath === workspaceRoot || rootPath.startsWith(`${workspaceRoot}${path.sep}`))) { await fs.mkdir(rootPath, { recursive: true }); stat = await fs.stat(rootPath); }
    if (!stat) throw new Error(`Dossier introuvable : ${rootPath}`);
    if (!stat.isDirectory()) throw new Error("Dossier projet invalide.");
  }
  const ownerId = current.profileId || body?.profileId || null;
  let sharing = current.sharing || { mode: "private", users: [] };
  if (body?.sharing !== undefined) sharing = normalizeSharing(body.sharing, { ownerId, knownProfile: (id) => Boolean(profileService.get(id)) });
  else if (body?.shared !== undefined && Boolean(body.shared) !== isShared(sharing)) sharing = sharingFromLegacy(Boolean(body.shared), ownerId, profileService.list().filter((profile) => !profile.disabled).map((profile) => profile.id));
  const shared = isShared(sharing);
  // Suivi to-do actif par defaut: un projet existant garde son reglage tant qu'on n'y touche pas.
  const todoTracking = body?.todoTracking === undefined ? current.todoTracking !== false : Boolean(body.todoTracking);
  let logoPath = current.logoPath || null;
  if (body?.logoPath !== undefined) {
    if (body.logoPath === null || body.logoPath === "") {
      logoPath = null;
    } else {
      const resolvedLogo = path.resolve(String(body.logoPath));
      // Une image du projet seulement : le logo est servi tel quel, un autre fichier du disque fuirait (clé, ~/.ssh).
      if (!IMAGE_EXTENSIONS.has(path.extname(resolvedLogo).toLowerCase())) throw new Error("Le logo doit être une image.");
      const allowed = [rootPath, ...(projectId ? projectRoots(projectId) : [])].filter(Boolean);
      if (member && !allowed.some((dir) => insideDir(resolvedLogo, dir))) throw forbidden("Le logo doit être une image du dossier du projet.");
      const stat = await fs.stat(resolvedLogo);
      if (!stat.isFile()) throw new Error("Fichier logo introuvable.");
      logoPath = resolvedLogo;
    }
  }
  const budget = body?.budget !== undefined ? normalizeProjectBudget(body.budget) : (current.budget || { items: [] });
  // Mode d'autorisation proposé aux nouveaux agents du projet ; null = accès complet, comme avant.
  const defaultPermissionMode = body?.defaultPermissionMode === undefined ? validPermissionMode(current.defaultPermissionMode) : validPermissionMode(body.defaultPermissionMode);
  // Task style of the project: null follows the owner's default (Simple / Kanban or Tickets); the ticket prefix keys its tasks.
  const taskMode = body?.taskMode === undefined ? current.taskMode ?? null : body.taskMode === null || TASK_MODES.includes(body.taskMode) ? body.taskMode : current.taskMode ?? null;
  const prefix = body?.ticketPrefix === undefined ? current.ticketPrefix ?? null : body.ticketPrefix ? String(body.ticketPrefix).trim().toUpperCase() : null;
  if (prefix && !validPrefix(prefix)) throw new Error("Préfixe de ticket invalide : 1 à 10 lettres ou chiffres, commençant par une lettre.");
  return { ...current, name, rootPath, sharing, shared, todoTracking, logoPath, budget, defaultPermissionMode, taskMode, ticketPrefix: prefix, updatedAt: new Date().toISOString() };
}








function resolveFolderProjectId(folder, folderList) {
  let cur = folder;
  while (cur) {
    if (cur.projectId) return cur.projectId;
    cur = cur.parentId ? folderList.find((f) => f.id === cur.parentId) : null;
  }
  return null;
}

async function syncAndCleanForeignSharedProjects(profile, view, runtime) {
  // Ne deplace des taches locales que vers les projets ou ce profil peut ecrire.
  const foreign = new Map([...foreignSharedProjects(profile.id)].map(([ownerId, owned]) => [ownerId, new Map([...owned].filter(([id]) => projectWritable(profile.id, id)))]).filter(([, owned]) => owned.size));
  if (!foreign.size) return { folders: [...view.folders], todos: [...view.todos] };

  const foreignProjectIds = new Set();
  for (const [, owned] of foreign) {
    for (const pid of owned.keys()) foreignProjectIds.add(pid);
  }

  // Dossiers orphelins locaux appartenant à un projet partagé distant
  const orphanLocalFolders = view.folders.filter((f) => {
    const pId = resolveFolderProjectId(f, view.folders);
    return pId && foreignProjectIds.has(pId);
  });

  const orphanFolderIds = new Set(orphanLocalFolders.map((f) => f.id));
  const localTasksToMigrate = view.todos.filter((t) =>
    orphanFolderIds.has(t.folderId) || (t.projectId && foreignProjectIds.has(t.projectId))
  );

  if (orphanLocalFolders.length > 0 || localTasksToMigrate.length > 0) {
    for (const [ownerId, owned] of foreign) {
      const ownerRuntime = await ensureProfileRuntime(ownerId);
      const ownerProjects = [...owned].map(([id, project]) => ({ id, name: project.name }));
      const ownerView = await ownerRuntime.todoService.syncProjectFolders(ownerProjects);

      for (const task of localTasksToMigrate) {
        const localFolder = orphanLocalFolders.find((f) => f.id === task.folderId);
        const pId = task.projectId || resolveFolderProjectId(localFolder, view.folders);
        if (!pId || !owned.has(pId)) continue;

        const exists = ownerView.todos.some((t) => t.id === task.id || t.text.trim().toLowerCase() === task.text.trim().toLowerCase());
        if (!exists) {
          let destFolderId = null;
          const ownerRootFolder = ownerView.folders.find((f) => f.projectId === pId && !f.parentId);
          const ownerSubFolders = ownerView.folders.filter((f) => f.parentId === ownerRootFolder?.id);

          if (localFolder && localFolder.name) {
            const cleanLocalName = localFolder.name.replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim().toLowerCase();
            const matchedSub = ownerSubFolders.find((f) =>
              f.name.replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim().toLowerCase() === cleanLocalName
            );
            if (matchedSub) destFolderId = matchedSub.id;
          }
          if (!destFolderId) {
            const isDesign = /design|graphisme|visuel|maquette|fond|octane|arrière-plan|bulle|perle|badge|logo|couleur|asset/i.test(task.text);
            if (isDesign) {
              let designSub = ownerSubFolders.find((f) => /design|graphisme|visuel/i.test(f.name));
              if (!designSub && ownerRootFolder) {
                const res = await ownerRuntime.todoService.addFolder({
                  name: "🎨 Design",
                  parentId: ownerRootFolder.id,
                  projectId: pId,
                });
                designSub = res.folders.find((f) => f.parentId === ownerRootFolder.id && /design/i.test(f.name));
                if (designSub) ownerSubFolders.push(designSub);
              }
              if (designSub) destFolderId = designSub.id;
            }
          }
          if (!destFolderId) {
            const devSub = ownerSubFolders.find((f) => /développement|dev/i.test(f.name));
            destFolderId = devSub ? devSub.id : ownerRootFolder?.id;
          }

          const { todo: added } = await ownerRuntime.todoService.add({
            text: task.text,
            dueDate: task.dueDate || null,
            priority: task.priority || "medium",
            status: task.status || "todo",
            folderId: destFolderId,
            projectId: pId,
            kind: task.kind || "user",
            author: task.author || profile.name,
          });
          if (task.comments && task.comments.length > 0) {
            await ownerRuntime.todoService.update(added.id, { comments: task.comments });
          }
        }
        await runtime.todoService.remove(task.id).catch(() => {});
      }

      for (const folder of orphanLocalFolders) {
        await runtime.todoService.removeFolder(folder.id, { force: true }).catch(() => {});
      }
    }
  }

  const cleanFolders = view.folders.filter((f) => {
    const pId = resolveFolderProjectId(f, view.folders);
    return !pId || !foreignProjectIds.has(pId);
  });
  const cleanFolderIds = new Set(cleanFolders.map((f) => f.id));
  const cleanTodos = view.todos.filter((t) =>
    cleanFolderIds.has(t.folderId) && (!t.projectId || !foreignProjectIds.has(t.projectId))
  );

  return { folders: cleanFolders, todos: cleanTodos };
}

// Badge count cache: any todo file write, seen marker, mutating request or external file edit changes the signature.
let todoStateGeneration = 0;
const todoUnreadCache = new Map();
const TODO_UNREAD_TTL_MS = 60_000;

async function todoUnreadSignature(profile) {
  const parts = [todoStateGeneration, TodoService.writes, todoSeenService.version];
  const ids = [profile.id, ...profileService.list().filter((other) => other.id !== profile.id && !other.disabled).map((other) => other.id)];
  for (const id of ids) {
    const runtime = await ensureProfileRuntime(id);
    const stat = await fs.stat(await runtime.todoService.resolvedFile()).catch(() => null);
    parts.push(`${id}:${stat ? `${stat.mtimeMs}:${stat.size}` : "-"}`);
  }
  return parts.join("|");
}

async function todoUnreadCount(profile) {
  const signature = await todoUnreadSignature(profile);
  const cached = todoUnreadCache.get(profile.id);
  if (cached && cached.signature === signature && Date.now() - cached.at < TODO_UNREAD_TTL_MS) return cached.unread;
  return (await todosView(profile, signature)).unread || 0;
}

// Task style of a project: its own setting, else its owner's default; tickets carry PREFIX-n keys.
function projectTaskSettings(projectId) {
  const project = projects.get(projectId);
  const mode = project?.taskMode || boardService.cache?.[project?.profileId]?.defaultTaskMode || "kanban";
  // codeRepo lets the Tasks view suggest Tickets for a Kanban project whose folder is a Git repository.
  const codeRepo = Boolean(project?.gitRemote || (project?.rootPath && existsSync(path.join(project.rootPath, ".git"))));
  return { mode: TASK_MODES.includes(mode) ? mode : "kanban", prefix: project?.ticketPrefix || projectPrefix(project?.name), backend: project?.taskBackend?.kind === "jira" ? "jira" : "noyau", codeRepo };
}

// Projects in Tickets mode: tasks without a key get the next one, oldest first; nothing else changes.
async function assignTicketKeys(profileId, todoService) {
  await boardService.settings(profileId);
  // A project linked to Jira takes its keys from Jira.
  const prefixes = Object.fromEntries(ownedProjects(profileId).map(([id]) => [id, projectTaskSettings(id)]).filter(([, task]) => task.mode === "tickets" && task.backend !== "jira").map(([id, task]) => [id, task.prefix]));
  if (Object.keys(prefixes).length) await todoService.assignTicketKeys(prefixes);
}

// Jira-backed project: one sync pass with the owner's Jira site.
async function syncJiraTasks(projectId) {
  const link = projects.get(projectId)?.taskBackend;
  if (link?.kind !== "jira" || !link.profileId) return null;
  const { api } = jiraAccounts.client(link.profileId);
  const { todoService } = await ensureProfileRuntime(link.profileId);
  return syncJiraProject({ projectId, link, api, service: todoService, statuses: taskStatuses(await boardService.settings(link.profileId)) });
}

async function syncAllJira() {
  for (const [id, project] of Object.entries(projects.all())) {
    if (project?.taskBackend?.kind !== "jira") continue;
    try { await syncJiraTasks(id); } catch (error) { console.warn(`Jira ${id}: ${error.message}`); }
  }
}

// Linking makes the project a ticket project (Jira keys name the branches); unlinking keeps its tasks and keys.
async function saveTaskBackend(id, backend, profileId) {
  const current = projects.get(id);
  const next = { ...current, updatedAt: new Date().toISOString() };
  if (backend) Object.assign(next, { taskBackend: backend, taskMode: "tickets" });
  else delete next.taskBackend;
  await projects.set(id, next);
  return projectPayload(id, next, profileId);
}

async function ticketToStart(request, todoId) {
  const runtime = await todoRuntime(request.profile, { todoId: String(todoId) });
  const todo = (await runtime.todoService.list()).todos.find((item) => item.id === todoId);
  if (!todo) throw Object.assign(new Error("Tâche introuvable."), { statusCode: 404 });
  if (!todo.projectId) throw new Error("Rattache la tâche à un projet pour y démarrer un agent.");
  if (request.body.projectId && request.body.projectId !== todo.projectId) throw new Error("La tâche appartient à un autre projet.");
  const label = todo.key || `tache-${todo.id.split("-").pop().slice(-4)}`;
  const branch = todo.branch || ticketBranch(label, todo.text);
  const comments = (todo.comments || []).filter((comment) => comment.kind === "user").slice(-3).map((comment) => `- ${comment.text}`);
  const prompt = [`${todo.key ? `${todo.key} · ` : ""}${todo.text}`, comments.length ? `Précisions :\n${comments.join("\n")}` : null].filter(Boolean).join("\n\n");
  return { runtime, todo, branch, prompt };
}

async function todosView(profile, signature = null) {
  signature ??= await todoUnreadSignature(profile);
  const runtime = await ensureProfileRuntime(profile.id);
  const mine = ownedProjects(profile.id).map(([id, project]) => ({ id, name: project.name }));
  await assignTicketKeys(profile.id, runtime.todoService);
  const view = await runtime.todoService.syncProjectFolders(mine);
  const clean = await syncAndCleanForeignSharedProjects(profile, view, runtime);
  const cleanTodos = clean.todos.map((t) => {
    const proj = t.projectId ? projects.get(t.projectId) : null;
    const visibleToOthers = t.shared === true || (isShared(proj?.sharing) && t.shared !== false);
    return { ...t, shared: visibleToOthers, ownerProfileId: profile.id, ownerName: profile.name };
  });
  const merged = { todos: cleanTodos, folders: clean.folders.map((folder) => {
    const sharing = folderSharing.get(`todo:${profile.id}/${folder.id}`);
    return sharing ? { ...folder, sharing } : folder;
  }) };

  // Listes des autres profils : seuls les dossiers et taches que ce profil atteint (projet, dossier partage, assignation).
  const existingTodoIds = new Set(merged.todos.map((t) => t.id));
  const foreign = foreignSharedProjects(profile.id);
  for (const other of profileService.list()) {
    if (other.id === profile.id || other.disabled) continue;
    const ownerRuntime = await ensureProfileRuntime(other.id);
    const owned = foreign.get(other.id);
    const remote = owned ? await ownerRuntime.todoService.syncProjectFolders([...owned].map(([id, project]) => ({ id, name: project.name }))) : await ownerRuntime.todoService.list();
    const ctx = todoAccessContext(other.id, profile.id, remote.folders);
    for (const folder of visibleForeignFolders(ctx)) {
      merged.folders.push({ ...folder, projectId: resolveFolderProjectId(folder, remote.folders), ownerProfileId: other.id, ownerName: other.name });
    }
    for (const todo of remote.todos) {
      if (existingTodoIds.has(todo.id)) continue;
      const access = todoAccessLevel(todo, ctx);
      if (!access) continue;
      existingTodoIds.add(todo.id);
      merged.todos.push({ ...todo, shared: true, access, ownerProfileId: other.id, ownerName: other.name });
    }
  }

  const boardSettings = await boardService.settings(profile.id);
  merged.columns = boardSettings.columns;
  merged.correction = boardSettings.correction;
  merged.taskSettings = { defaultTaskMode: boardSettings.defaultTaskMode, staleDays: boardSettings.staleDays, autoClose: boardSettings.autoClose };
  merged.projectTasks = Object.fromEntries([...new Set(merged.todos.map((todo) => todo.projectId).concat(ownedProjects(profile.id).map(([id]) => id)).filter((id) => id && projects.get(id)))].map((id) => [id, projectTaskSettings(id)]));
  merged.todos = decorateStale(merged.todos, { staleDays: boardSettings.staleDays }).map((todo) => {
    const agent = todo.sessionId ? store.get(todo.sessionId) : null;
    return agent ? { ...todo, sessionName: agent.name || null, sessionArchived: Boolean(agent.archived) } : todo;
  });
  const reviewCol = boardSettings.columns?.find((c) => c.id === "review" || c.kind === "review");
  if (reviewCol && reviewCol.enabled === false) {
    for (const todo of merged.todos) {
      if (todo.status === "review") {
        todo.status = "done";
        todo.completed = true;
      }
    }
  }
  const seen = await todoSeenService.bootstrap(profile.id, merged.todos);
  merged.todos = todoSeenService.decorate(merged.todos, seen);
  merged.unread = totalTodoUnread(merged.todos);
  todoUnreadCache.set(profile.id, { signature, unread: merged.unread, at: Date.now() });
  return merged;
}

function todoAccessContext(ownerId, viewerId, folders) {
  return { ownerId, viewerId, folders, projectLevel: (projectId) => projectAccessLevel(viewerId, projectId), ownerWrites: (projectId) => projectWritable(ownerId, projectId), folderSharing: (owner, folderId) => folderSharing.get(`todo:${owner}/${folderId}`) };
}

// Liste Todo ou ecrire : celle du proprietaire du projet, du dossier ou de la tache. 404 si invisible, 403 si lecture seule.
// A task or folder tied to a project needs write access to that project, not just sight of it.
function assertProjectWritable(profileId, projectId) {
  const error = projectId ? accessError(projectAccessLevel(profileId, projectId), "write", "Projet introuvable.") : null;
  if (error) throw error;
}

async function todoRuntime(profile, { todoId = null, folderId = null, projectId = null }, need = "write") {
  if (projectId && !folderId && !todoId) {
    const level = projectAccessLevel(profile.id, projectId);
    const error = accessError(level, need, "Projet introuvable.");
    if (error) throw error;
    return await ensureProfileRuntime(level === "owner" ? profile.id : projects.get(projectId).profileId);
  }
  const ownRt = await ensureProfileRuntime(profile.id);
  if (folderId && folderId !== ROOT_FOLDER) {
    if (await ownRt.todoService.folder(folderId)) return ownRt;
    for (const other of profileService.list()) {
      if (other.id === profile.id) continue;
      const ownerRt = await ensureProfileRuntime(other.id);
      if (!(await ownerRt.todoService.folder(folderId))) continue;
      const { folders } = await ownerRt.todoService.list();
      const error = accessError(folderAccessLevel(folderId, todoAccessContext(other.id, profile.id, folders)), need, "Dossier introuvable.");
      if (error) throw error;
      return ownerRt;
    }
    throw Object.assign(new Error("Dossier introuvable."), { statusCode: 404 });
  }
  if (todoId) {
    if (await ownRt.todoService.find(todoId)) return ownRt;
    for (const other of profileService.list()) {
      if (other.id === profile.id) continue;
      const ownerRt = await ensureProfileRuntime(other.id);
      if (!(await ownerRt.todoService.find(todoId))) continue;
      const { folders, todos } = await ownerRt.todoService.list();
      const error = accessError(todoAccessLevel(todos.find((item) => item.id === todoId), todoAccessContext(other.id, profile.id, folders)), need, "Tâche introuvable.");
      if (error) throw error;
      return ownerRt;
    }
    throw Object.assign(new Error("Tâche introuvable."), { statusCode: 404 });
  }
  return ownRt;
}




function moduleOwned(profileId, moduleId) {
  const module = moduleStore.get(moduleId);
  return Boolean(module && projectVisible(profileId, module.projectId));
}

// Lancer, régler ou retirer un module demande d'écrire dans son projet ; le voir suffit pour le lire.
function moduleWritable(profileId, moduleId) {
  const module = moduleStore.get(moduleId);
  return Boolean(module && projectWritable(profileId, module.projectId));
}

// Seen but not changeable answers 403; unseen stays 404 so the caller never learns it exists.
function refusal(visible, refused, hidden) {
  return Object.assign(new Error(visible ? refused : hidden), { statusCode: visible ? 403 : 404 });
}
function assertSessionWritable(profileId, id) {
  if (!sessionWritable(profileId, id)) throw refusal(sessionVisible(profileId, id), "Cet agent est partagé avec toi en lecture seule.", "Agent introuvable.");
}
function assertSessionOwned(profileId, id) {
  if (!sessionOwned(profileId, id)) throw refusal(sessionVisible(profileId, id), "Seul le propriétaire de l'agent peut le modifier.", "Agent introuvable.");
}
function assertModuleWritable(profileId, id) {
  if (!moduleWritable(profileId, id)) throw refusal(moduleOwned(profileId, id), "Ce module est partagé avec toi en lecture seule.", "Module introuvable.");
}
function assertProjectOwned(profileId, id) {
  if (!PROJECT_PATTERN.test(id) || !projectOwned(profileId, id)) throw refusal(PROJECT_PATTERN.test(id) && projectVisible(profileId, id), "Seul le propriétaire du projet peut le modifier.", "Projet introuvable.");
}

// Racine d'un projet : son dossier, ou le dossier homonyme du workspace pour un projet d'admin sans dossier.
function projectRootOf(project) {
  return project.rootPath || (profileService.isAdmin(project.profileId) && folderName(project.name) ? path.join(workspaceRoot, folderName(project.name)) : null);
}

// Dossier de travail d'un agent : un membre reste dans les projets qu'il peut modifier, ses propres agents et ses brouillons.
function directoryAllowed(profileId, directory) {
  return createDirectoryAllowed({
    isAdmin: (id) => profileService.isAdmin(id), allProjects: () => projects.all(), projectRootOf, projectWritable,
    allSessions: () => store.all(), dataDir, scratchOwner, workspaceRoot,
  })(profileId, directory);
}

// An agent of this account may (re)start here: the folder is still its own, and so is write access to the project.
function launchAllowed(profileId, { cwd = null, projectId = null } = {}) {
  if (profileService.isAdmin(profileId)) return true;
  if (projectId && projects.get(projectId) && !projectWritable(profileId, projectId)) return false;
  return directoryAllowed(profileId, cwd);
}

function assertLaunchAllowed(profileId, target) {
  if (!launchAllowed(profileId, target)) throw Object.assign(new Error("Ce dossier ou ce projet n'est plus ouvert à ton compte : l'agent ne peut pas repartir."), { statusCode: 403 });
}

function assertDirectoryAllowed(profileId, directory) {
  if (directoryAllowed(profileId, directory)) return;
  throw Object.assign(new Error("Ce dossier n'est pas dans tes projets : choisis un dossier d'un projet que tu peux modifier."), { statusCode: 403 });
}

const writableProjects = (profileId) => Object.fromEntries(Object.entries(scopedProjects(profileId)).filter(([id]) => projectWritable(profileId, id)));

// Une bascule interrompue par un redemarrage ne doit pas laisser l'agent bloque sur "Récap en cours".
for (const [id, entry] of Object.entries(store.all())) {
  if (entry.migrationState === "summarizing") await store.set(id, { ...entry, migrationState: null, migrationTarget: null });
}

const sessionReaper = new SessionReaper({
  tmux,
  store,
  archiveService: agentArchiveService,
  isMigrating: (id) => migrations.has(id),
  onReap: (id) => console.log(`Agent ${id} terminé: archivé et retiré des sessions actives.`),
  onMassLoss: async (ids) => {
    console.warn(`${ids.length} agents perdus d'un coup (serveur tmux tombé?): conservés, restauration automatique.`);
    const { restored, failed } = await tmux.restorePersisted();
    console.log(`Restauration après perte tmux: ${restored.length} relancés, ${failed.length} échecs.`);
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
      console.error(`Redémarrage permissions ${sessionId}: ${error.message}`);
    }
  }, 800);
}

function tokenMatches(candidate = "") {
  const expected = crypto.createHash("sha256").update(accessToken).digest();
  const actual = crypto.createHash("sha256").update(String(candidate)).digest();
  return crypto.timingSafeEqual(expected, actual);
}

// Jeton de connexion : signé, pas antérieur à une déconnexion forcée et, s'il porte une session, encore enregistrée.
// Sans session (passkey, biométrie, anciens jetons) il garde la durée courte d'origine.
function verifyLoginToken(token) {
  const verified = verifySessionToken(token, signingSecret, REMEMBER_SESSION_MS);
  if (!verified || !profileService.tokenValid(verified.profileId, verified.issuedAt)) return null;
  if (verified.sessionId) return loginSessions.check(verified.sessionId, verified.profileId) ? verified : null;
  return Date.now() - verified.issuedAt <= SESSION_MAX_AGE_MS ? verified : null;
}

// Derrière un proxy de confiance, request.ip est l'adresse du visiteur (X-Forwarded-For) : sinon tous partageraient le quota de tentatives.
const loginAttempts = new LoginAttempts();
const serverStartedAt = Date.now();
const healthMonitor = new HealthMonitor({ startedAt: serverStartedAt });
const clientErrors = new ClientErrorLog();
function requestAddress(request) {
  return String(request.ip || request.socket.remoteAddress || "inconnu");
}

// Ouvre une session enregistrée (visible et révocable par l'admin) et pose le cookie ; « Se souvenir de moi » le garde 30 jours.
async function issueSession(request, response, profile, { remember = false, method = "password" } = {}) {
  const session = await loginSessions.create(profile.id, { remember, userAgent: request.headers["user-agent"], address: requestAddress(request), method });
  const token = createSessionToken({ profileId: profile.id, issuedAt: session.createdAt, sessionId: session.id }, signingSecret);
  const maxAge = remember ? `Max-Age=${Math.floor((session.expiresAt - session.createdAt) / 1000)}; ` : "";
  response.setHeader("Set-Cookie", `noyau_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; ${maxAge}Secure`);
  profileActivity.touch(profile.id, "login");
  return withoutWebToken(request, { ok: true, profile, token, expiresAt: session.expiresAt });
}

// Déconnexion forcée : sessions enregistrées, jetons déjà émis (passkey, biométrie, anciens) et terminaux ouverts.
async function signOutEverywhere(profileId, { except = null } = {}) {
  const count = await loginSessions.revokeProfile(profileId, { except });
  if (!except) await profileService.revokeTokens(profileId);
  if (!except) for (const server of [sockets, voiceSockets]) for (const client of server.clients) if (client.noyauProfileId === profileId) client.close(4401, "signed-out");
  return count;
}

// Moteurs permis et nombre d'agents fixés par l'admin pour ce compte (remplacer un agent ne compte pas comme un de plus).
function assertProfileLimits(profileId, assistant, replaceId = null) {
  const fail = (message) => { throw Object.assign(new Error(message), { statusCode: 403 }); };
  const engine = assistant === "claude-design" ? "claude" : assistant;
  // Sans sandbox, un agent voit toute la machine : un membre n'en lance que si un admin lui a fait confiance.
  if (!profileService.can(profileId, "agents")) fail("Les agents ne sont pas ouverts à ton compte : un administrateur doit te les autoriser.");
  if (opensShell(assistant) && !profileService.can(profileId, "terminal")) fail("Le terminal de la machine est réservé aux administrateurs.");
  if (!profileService.engineAllowed(profileId, engine)) fail(`${assistantLabel(assistant)} n'est pas autorisé pour ton compte. Demande à un administrateur.`);
  if (!replaceId && engine !== "shell" && adminDisabledEngines().includes(engine)) fail(`${assistantLabel(assistant)} est désactivé sur cette instance. Un administrateur peut le réactiver dans Administration > Moteurs.`);
  const max = profileService.get(profileId)?.limits?.maxAgents;
  if (max === null || max === undefined) return;
  const owned = Object.entries(store.all()).filter(([id, entry]) => id !== replaceId && entry?.profileId === profileId && !entry.archived).length;
  if (owned >= max) fail(`Limite atteinte : ${max} agent${max > 1 ? "s" : ""} pour ton compte. Archive un agent ou demande à un administrateur.`);
}

const FULL_ACCESS_REFUSAL = "L'accès complet (sans validation des commandes) est réservé aux administrateurs ou aux comptes qu'ils y autorisent.";

function throttled(response, ...waits) {
  const retryAfter = Math.max(0, ...waits);
  if (!retryAfter) return false;
  response.setHeader("Retry-After", String(retryAfter));
  response.status(429).json({ error: "Trop de tentatives. Réessaie plus tard.", retryAfter });
  return true;
}

const SIGNED_TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;
const masterKeyThrottle = createLoginThrottle({ limit: 20 });
function authenticated(request) {
  // Authorization header only: a credential in the URL leaks through history, Referer and proxy logs (browsers use the cookie).
  const bearer = request.headers.authorization?.replace(/^Bearer\s+/i, "") || "";
  if (bearer) {
    if (isPluginApiToken(bearer)) {
      const plugin = authenticatePluginRequest(request, pluginApiTokens, { allowed: ({ pluginId, profileId }) => Boolean(profileService.get(profileId)) && plugins.thirdParty.has(pluginId) && plugins.availableTo(pluginId, { admin: profileService.isAdmin(profileId) }) });
      if (!plugin || plugin.denied) { request.apiTokenDenied = true; return false; }
      request.sessionProfileId = plugin.profileId;
      request.pluginApiId = plugin.pluginId;
      return true;
    }
    // Jeton d'agent : vaut le compte propriétaire de l'agent, jamais plus ; X-Noyau-Profile est ignoré.
    // En-tête Authorization seulement (jamais ?token=, qui finit dans les journaux) ; agent archivé ou sans compte = refusé.
    if (isAgentToken(bearer)) {
      if (!request.headers.authorization) return false;
      const sessionId = agentTokenSession(signingSecret, bearer);
      const entry = sessionId ? store.get(sessionId) : null;
      const owner = entry && !entry.archived ? entry.profileId || null : null;
      if (!owner || !profileService.can(owner, "agents")) return false;
      request.sessionProfileId = owner;
      request.agentSessionId = sessionId;
      return true;
    }
    // Anything not shaped like a signed or prefixed token is a master key guess: throttled per address, bearer has no other limit.
    const keyGuess = !bearer.startsWith("nyk_") && !SIGNED_TOKEN_SHAPE.test(bearer);
    if (keyGuess && masterKeyThrottle.retryAfter(requestAddress(request))) return false;
    if (tokenMatches(bearer)) {
      request.sessionProfileId = primaryProfileId;
      request.masterAuthenticated = true;
      request.rawSessionToken = bearer;
      return true;
    }
    // Per-client API tokens: only on allowlisted routes for their scope.
    const apiToken = apiTokens.authenticate(bearer);
    if (apiToken) {
      if (!apiTokenAllows({ method: request.method, url: request.originalUrl || request.url, scope: apiToken.scope })) {
        request.apiTokenDenied = true;
        return false;
      }
      request.sessionProfileId = apiToken.profileId;
      request.apiTokenId = apiToken.tokenId;
      request.apiTokenName = apiToken.name;
      request.apiTokenScope = apiToken.scope;
      return true;
    }
    const verified = verifyLoginToken(bearer);
    if (verified && profileService.get(verified.profileId) && (!verified.biometricDeviceId || biometricAuth.active(verified.biometricDeviceId, verified.profileId)) && (!verified.passkeyId || passkeyAuth.active(verified.passkeyId, verified.profileId))) {
      request.sessionProfileId = verified.profileId;
      request.rawSessionToken = bearer;
      request.loginSessionId = verified.sessionId || null;
      return true;
    }
    if (keyGuess) masterKeyThrottle.fail(requestAddress(request));
  }
  // A file grant opens one file for reading, nothing else: never the rest of the API, and never for a deleted account.
  if (request.query?.grant && (request.method === "GET" || request.method === "HEAD") && FILE_GRANT_ROUTE.test(String(request.originalUrl || "").split("?")[0])) {
    const verified = verifyProjectFileGrant(buildGrantSecret, request.query.grant);
    if (verified && profileService.get(verified.profileId)) {
      request.sessionProfileId = verified.profileId;
      request.fileGrant = verified;
      return true;
    }
  }
  const cookie = parseCookies(request.headers.cookie).noyau_session;
  if (cookie) {
    const verified = verifyLoginToken(cookie);
    if (verified && profileService.get(verified.profileId) && (!verified.biometricDeviceId || biometricAuth.active(verified.biometricDeviceId, verified.profileId)) && (!verified.passkeyId || passkeyAuth.active(verified.passkeyId, verified.profileId))) {
      request.sessionProfileId = verified.profileId;
      request.rawSessionToken = cookie;
      request.loginSessionId = verified.sessionId || null;
      request.cookieAuthenticated = true;
      return true;
    }
  }
  return false;
}

const FILE_GRANT_ROUTE = /^\/api\/projects\/[^/]+\/files\/[^/]+$/;

function httpsOrigin(request) {
  if (!request.secure) {
    const error = new Error("HTTPS requis pour installer ou télécharger build sur appareil distant.");
    error.statusCode = 400;
    throw error;
  }
  const host = String(request.headers.host || "");
  if (!/^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/.test(host)) {
    const error = new Error("Hôte HTTPS invalide.");
    error.statusCode = 400;
    throw error;
  }
  return `https://${host}`;
}

async function grantedBuild(request) {
  const grant = verifyBuildGrant(buildGrantSecret, request.params.grant);
  if (!grant || !moduleOwned(grant.profileId, grant.moduleId)) return null;
  const artifact = await moduleService.buildFile(grant.moduleId, grant.buildId).catch(() => null);
  if (!artifact) return null;
  return { grant, artifact, module: moduleService.get(grant.moduleId) };
}

// Administrateur actif (le profil principal l'est toujours) : reglages de l'instance et gestion des comptes.
function isAdminRequest(request) {
  return profileService.isAdmin(request.profile?.id);
}

function loopbackRequest(request) {
  const address = String(request.socket.remoteAddress || "").replace(/^::ffff:/, "");
  const hostname = String(request.hostname || "").replace(/^\[|\]$/g, "");
  // Une requête relayée par un proxy local vient de 127.0.0.1 sans être faite depuis ce PC.
  return ["127.0.0.1", "::1"].includes(address) && ["127.0.0.1", "::1", "localhost"].includes(hostname) && !request.headers["x-forwarded-for"];
}

const app = express();
// /api/Vault ou /api/vault/ ne doivent jamais atteindre une route en contournant un contrôle monté sur le chemin exact.
app.set("case sensitive routing", true);
app.set("strict routing", true);
// Par adresse : large, une famille ou un bureau partage souvent la même IP. Par identifiant : serré.
const loginThrottle = createLoginThrottle({ limit: 20 });
const identifierThrottle = createLoginThrottle({ limit: 5 });
const signupThrottle = createLoginThrottle({ limit: 5, windowMs: 60 * 60 * 1000 });
const nativeWebSocketTickets = new NativeWebSocketTickets();
app.disable("x-powered-by");
app.use(requestIdMiddleware);
app.use(compressJson());
// Requêtes du tunnel Noyau Connect : reconnues par leur secret local avant le contrôle d'hôte (leur Host est l'adresse publique du relais).
app.use(relayedRequestMiddleware(noyauHome));
// Anti DNS rebinding : en premier, avant toute route (interface, API, fichiers, WebSocket plus bas dans upgradeTerminal).
app.use((request, response, next) => {
  if (request.noyauHome || hostAllowed(request.headers.host) || request.path.startsWith("/api/webhooks/")) return next();
  noteRefusedHost(request.headers.host);
  refuseHttp(response);
});
// Mode reverse proxy : X-Forwarded-Proto/Host/For ne sont crus que venant des proxys déclarés.
if (serverConfig.behindProxy) app.set("trust proxy", serverConfig.trustProxy.split(",").map((item) => item.trim()).filter(Boolean));
// Une action de l'utilisateur ou d'un agent: les lectures suivantes repartent du frais.
app.use((request, response, next) => {
  if (request.method !== "GET" && request.method !== "HEAD" && request.path.startsWith("/api/") && !/^\/api\/(?:hooks|presence|voice\/events|client-log)/.test(request.path)) {
    heavyReads.clear();
    response.on("finish", () => heavyReads.clear());
  }
  next();
});
app.use((request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'",
  );
  if (request.secure) response.setHeader("Strict-Transport-Security", "max-age=31536000");
  next();
});
// Vues de plugins en iframe : sans session, le jeton signé du chemin suffit ; la page reçoit sa propre CSP (sandbox, sans réseau).
app.get("/plugin-frame/:token/*file", pluginFrameRoute({ service: plugins }));
app.use((request, response, next) => {
  if (request.secure || serverConfig.behindProxy || !process.env.NOYAU_TLS_CERT || request.path === "/noyau-ca.cer" || request.path.startsWith("/api/hooks/") || request.path.startsWith("/api/webhooks/")) return next();
  // Passerelle /v1 : en clair seulement depuis la machine elle-même ; une redirection aurait déjà fait fuiter la clé.
  if (request.path === "/v1" || request.path.startsWith("/v1/")) {
    if (loopbackRequest(request)) return next();
    return response.status(403).json({ error: { message: "HTTPS is required for the Noyau model gateway: use https://<server>/v1.", type: "invalid_request_error", param: null, code: "https_required" } });
  }
  const host = String(request.headers.host || "");
  if (!/^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/.test(host)) return response.status(400).end();
  response.redirect(308, `https://${host}${redirectTarget(request.originalUrl)}`);
});
const BACKGROUND_AUTOMATED_PATHS = new Set([
  "/api/presence",
  "/api/system/hardware",
  "/api/system/resources",
  "/api/system/power",
  "/api/system/power/sleep",
  "/api/system/power/wake",
  "/api/system/power/schedule",
  "/api/system/activity",
  "/api/quotas",
  "/api/sessions",
  "/api/map",
  "/api/todos",
  "/api/todos/unread",
  "/api/weather",
  "/api/voice/status",
  "/api/agent-settings",
  "/api/version",
  "/version.json",
  "/sw.js",
]);

function isHumanActivity(request) {
  if (BACKGROUND_AUTOMATED_PATHS.has(request.path)) return false;
  if (request.path.startsWith("/api/system/power") || request.path.startsWith("/api/system/activity")) return false;
  if (request.path.startsWith("/assets/") || request.path.startsWith("/fonts/") || request.path.startsWith("/icons/") || request.path.startsWith("/backgrounds/")) {
    return false;
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
    return true;
  }
  return false;
}

app.use((request, response, next) => {
  if (isHumanActivity(request)) {
    powerService.touchActivity();
    if (powerService.canWakeOnActivity()) {
      powerService.wakeUp().catch((error) => console.warn(`Réveil auto sur activité échoué: ${error.message}`));
    }
  }
  if (request.path === "/sw.js" || request.headers.accept?.includes("text/html")) {
    response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  }
  next();
});
// Le Markdown brut des todos depasse largement 32 Ko: seule cette route accepte un gros corps.
const jsonBody = express.json({ limit: "32kb" });
const rawTodoBody = express.json({ limit: "4mb" });
const groceryBody = express.json({ limit: "512kb" });
// Une note va jusqu'à 200 000 caractères (MAX_BODY) : 32 Ko ne suffisent pas.
const notesBody = express.json({ limit: "1mb" });
const questionBody = express.json({ limit: "256kb" });
const vaultBody = express.json({ limit: "4mb" });
// Rapports de suivi: fichier encode en base64 dans le JSON (10 Mo max une fois decode).
const trackingReportBody = express.json({ limit: `${Math.ceil(MAX_REPORT_BYTES * 1.4 / 1024 / 1024)}mb` });
// Travaux IA : jusqu'à 8 images de 20 Mo en base64.
const aiJobBody = express.json({ limit: "180mb" });
// Archive de plugin envoyée en base64 (20 Mo au plus une fois décodée) ; routes propres d'un plugin : 1 Mo.
const pluginInstallBody = express.json({ limit: "28mb" });
const pluginRouteBody = express.json({ limit: "1mb" });
app.use((request, response, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return next();
  // Bumped at start and end so a count computed while the write runs is not kept.
  todoStateGeneration += 1;
  response.once("finish", () => { todoStateGeneration += 1; });
  response.once("close", () => { todoStateGeneration += 1; });
  return next();
});
app.use((request, response, next) => (request.path.startsWith("/api/webhooks/") || request.path === "/v1" || request.path.startsWith("/v1/") || /^\/api\/skills(?:\/|$)/.test(request.path) ? (_request, _response, pass) => pass() : /^\/api\/(?:mobile\/)?groceries(?:\/|$)/.test(request.path) ? groceryBody : /^\/api\/notes(?:\/|$)/.test(request.path) ? notesBody : /^\/api\/projects\/[^/]+\/vault\/entries$/.test(request.path) && request.method === "POST" ? vaultBody : request.path === "/api/agent/question-status" ? questionBody : request.path === "/api/todos/raw" ? rawTodoBody : request.path === "/api/plugins/install/preview" ? pluginInstallBody : /^\/api\/plugins\/[^/]+\/(?:routes|device)(?:\/|$)/.test(request.path) ? pluginRouteBody : request.path === "/api/ai/jobs" && request.method === "POST" ? aiJobBody : /^\/api\/projects\/[^/]+\/tracking\/[^/]+\/reports$/.test(request.path) && request.method === "POST" ? trackingReportBody : jsonBody)(request, response, next));
// Plugin intégré désactivé ou désinstallé : ses routes n'existent plus (y compris les routes publiques et de rappel).
app.use("/api", (request, response, next) => (plugins.routeAllowed(request.originalUrl.split("?")[0], { admin: true }) ? next() : response.status(404).json({ error: "Plugin désactivé.", code: "plugin-disabled" })));
// The only remotely exposable mobile surface: a revocable, profile-bound grocery capability.
app.use("/v1", gateway.relay);
app.use("/api/mobile/groceries", publicGroceryRoutes(groceries));
// Paired devices of plugins (permission devices): bearer token, only the routes each plugin opened to devices.
app.use("/api/plugins/:id/device", pluginDeviceRoutes({ service: plugins }));
// Webhooks entrants : authentifiés par leur URL secrète et, si exigée, leur signature HMAC.
app.use("/api/webhooks", webhookReceiver({ automations }));
app.get(ONENOTE_CALLBACK, oneNoteCallback({ onenote }));
// Avant le controle de session: l'app en arriere-plan releve ses alertes avec son seul jeton d'appareil.
app.get("/api/mobile/background-alerts/poll", (request, response) => {
  const token = String(request.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const result = backgroundAlerts.poll(token, request.query.after);
  response.set("Cache-Control", "no-store");
  if (!result) return response.status(401).json({ error: "Appareil non enregistré." });
  response.json(result);
});
// Login, passkey/biometric, signup, invitation, switch, setup and logout answer before the session check, so its CSRF filter
// never sees them: a page on another localhost port could sign the user out or into an attacker's account.
const AUTH_WRITE_ROUTES = /^\/api\/(?:auth(?:\/|$)|logout$|setup$)/;
app.use((request, response, next) => {
  if (SAFE_METHODS.has(request.method) || !AUTH_WRITE_ROUTES.test(request.path) || !crossSiteWrite(request)) return next();
  response.status(403).json({ error: "Requête refusée : elle ne vient pas de l'interface de Noyau.", code: "cross-site" });
});
// Same short lifetime as before, but each device now has its own revocable entry in loginSessions.
const openDeviceSession = async (request, profileId, method) => {
  const session = await loginSessions.create(profileId, { userAgent: request.headers["user-agent"], address: requestAddress(request), method, ttlMs: SESSION_MAX_AGE_MS });
  profileActivity.touch(profileId, "login");
  return session;
};
app.use("/api/auth/passkey", passkeySessionRoutes({ service: passkeyAuth, profiles: profileService, secret: signingSecret, throttle: createLoginThrottle(), openSession: openDeviceSession }));
app.use("/api/auth/biometric", biometricSessionRoutes({ service: biometricAuth, profiles: profileService, secret: signingSecret, throttle: createLoginThrottle(), openSession: openDeviceSession }));

// Écran de connexion : aucune liste de comptes, sauf si l'admin active le choix de profil (usage familial local).
app.get("/api/auth/profiles", (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const settings = authSettings();
  const setupNeeded = profileService.setupNeeded();
  const profiles = settings.picker && !setupNeeded
    ? profileService.list().filter(pickerProfile).map(({ id, name, theme, primary, avatarVersion }) => ({ id, name, theme, primary, avatarUrl: avatarVersion ? `/api/auth/profiles/${encodeURIComponent(id)}/avatar?s=128&v=${encodeURIComponent(avatarVersion)}` : null }))
    : [];
  response.json({ profiles, picker: settings.picker, signup: settings.signup, setupNeeded });
});
const pickerProfile = (profile) => profileService.isActive(profile.id) && profile.hasPassword;

// The login picker already shows these names before sign-in: their photos follow, and nothing when the picker is off.
app.get("/api/auth/profiles/:id/avatar", async (request, response, next) => {
  try {
    const profile = authSettings().picker && !profileService.setupNeeded() ? profileService.getPublic(request.params.id) : null;
    if (!profile || !pickerProfile(profile)) return response.status(404).end();
    await sendAvatar(request, response, profile);
  } catch (error) {
    next(error);
  }
});

// First admin of a fresh install. The setup code is the access key printed at startup:
// whoever reaches the port first must not become admin of a machine that runs agents.
app.post("/api/setup", async (request, response, next) => {
  try {
    const remote = requestAddress(request);
    if (throttled(response, loginThrottle.retryAfter(remote))) return;
    if (!profileService.setupNeeded()) return response.status(409).json({ error: "Installation déjà terminée." });
    // La clé d'accès reste acceptée pour les installations déjà lancées avant ce code.
    if (!setupCodeMatches(request.body?.code) && !tokenMatches(request.body?.code)) {
      loginThrottle.fail(remote);
      return response.status(401).json({ error: "Code d'installation incorrect." });
    }
    loginThrottle.clear(remote);
    const profile = await profileService.completeSetup(request.body);
    setupCode = null;
    await fs.rm(setupCodeFile, { force: true }).catch(() => {});
    await adminAudit.record({ actorId: profile.id, action: "instance.setup", targetId: profile.id });
    response.json(await issueSession(request, response, profile, { remember: Boolean(request.body?.remember) }));
  } catch (error) {
    next(error);
  }
});

const LOGIN_REFUSED = {
  invalid: [401, "Identifiant ou mot de passe incorrect.", "invalid-credentials"],
  disabled: [403, "Compte désactivé. Contacte un administrateur.", "profile-disabled"],
  pending: [403, "Ton compte attend la validation d'un administrateur.", "profile-pending"],
};

// Identifiant (nom de compte, e-mail ou nom affiché) + mot de passe. Sans identifiant, seule la clé d'accès de la machine
// est acceptée (compte principal). Essais limités par adresse et par identifiant.
app.post("/api/auth", async (request, response, next) => {
  try {
    const remote = requestAddress(request);
    const credential = String(request.body?.password || request.body?.token || "");
    const identifier = String(request.body?.identifier || request.body?.profileId || "").trim().toLowerCase().slice(0, 254);
    const identifierKey = identifier ? identifierThrottleKey(request, identifier, profileService.findByIdentifier(identifier), signingSecret) : null;
    if (throttled(response, loginThrottle.retryAfter(remote), identifierKey ? identifierThrottle.retryAfter(identifierKey) : 0)) { loginAttempts.record({ outcome: "blocked", address: remote, identifier }); return; }
    let result;
    if (identifier) result = await profileService.loginAsync(identifier, credential);
    else result = tokenMatches(credential) ? { status: "ok", profile: { ...profileService.getPublic(primaryProfileId), id: primaryProfileId } } : { status: "invalid" };
    if (result.status !== "ok") {
      loginThrottle.fail(remote);
      if (identifierKey) identifierThrottle.fail(identifierKey);
      const [code, error, reason] = LOGIN_REFUSED[result.status] || LOGIN_REFUSED.invalid;
      loginAttempts.record({ outcome: "failed", address: remote, identifier, method: identifier ? "password" : "access-key", reason });
      return response.status(code).json({ error, code: reason });
    }
    loginAttempts.record({ outcome: "ok", address: remote, identifier: identifier || result.profile?.name, method: identifier ? "password" : "access-key" });
    loginThrottle.clear(remote);
    if (identifierKey) identifierThrottle.clear(identifierKey);
    const session = await issueSession(request, response, result.profile, { remember: Boolean(request.body?.remember), method: identifier ? "password" : "access-key" });
    rememberKnownDevice(request, response, result.profile?.id, signingSecret);
    response.json(session);
  } catch (error) {
    next(error);
  }
});

// Inscription libre ou sur validation, selon le réglage de l'admin. Fermée par défaut.
app.post("/api/auth/signup", async (request, response, next) => {
  try {
    const remote = requestAddress(request);
    if (throttled(response, signupThrottle.retryAfter(remote))) return;
    const { signup } = authSettings();
    if (signup === "closed" || profileService.setupNeeded()) return response.status(403).json({ error: "Les inscriptions sont fermées. Demande une invitation à un administrateur.", code: "signup-closed" });
    signupThrottle.fail(remote);
    const { name, email, password } = request.body || {};
    if (!String(password || "").trim()) return response.status(400).json({ error: "Mot de passe requis." });
    if (!String(email || "").trim()) return response.status(400).json({ error: "Adresse e-mail requise." });
    const pending = signup === "approval";
    const profile = await profileService.create({ name, email, password, role: "user", pending });
    await ensureProfileRuntime(profile.id);
    await adminAudit.record({ actorId: profile.id, action: pending ? "user.signup-request" : "user.signup", targetId: profile.id });
    if (pending) return response.status(202).json({ ok: true, pending: true });
    response.status(201).json(await issueSession(request, response, profile));
  } catch (error) {
    if (!error.statusCode && /e-mail|Nom|Mot de passe|caractères|simple/.test(error.message)) error.statusCode = 400;
    next(error);
  }
});

// Invitation ou lien de réinitialisation : la personne choisit son mot de passe avec le code reçu, puis entre directement.
app.get("/api/auth/invitation", (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  // Même limite que l'activation : un code ne se cherche pas à l'aveugle par la lecture.
  const remote = requestAddress(request);
  if (throttled(response, loginThrottle.retryAfter(remote))) return;
  const entry = invitations.peek(String(request.query.code || ""));
  const profile = entry && profileService.isActive(entry.profileId) ? profileService.getPublic(entry.profileId) : null;
  if (!profile) { loginThrottle.fail(remote); return response.status(404).json({ error: "Invitation invalide ou expirée." }); }
  response.json({ profile: { id: entry.profileId, name: profile.name }, kind: entry.kind || "invite", expiresAt: entry.expiresAt });
});

app.post("/api/auth/invitation", async (request, response, next) => {
  try {
    const remote = requestAddress(request);
    if (throttled(response, loginThrottle.retryAfter(remote))) return;
    const entry = invitations.peek(String(request.body?.code || ""));
    if (!entry || !profileService.isActive(entry.profileId)) {
      loginThrottle.fail(remote);
      return response.status(404).json({ error: "Invitation invalide ou expirée." });
    }
    if (!String(request.body?.password || "").trim()) return response.status(400).json({ error: "Mot de passe requis." });
    const profile = await profileService.setPassword(entry.profileId, request.body.password);
    await invitations.consume(request.body.code);
    loginThrottle.clear(remote);
    const reset = entry.kind === "reset";
    // Nouveau mot de passe : les appareils encore connectés avec l'ancien sont déconnectés.
    if (reset) await signOutEverywhere(profile.id);
    await adminAudit.record({ actorId: profile.id, action: reset ? "user.password-reset-done" : "user.invite-accept", targetId: profile.id });
    response.json(await issueSession(request, response, profile, { method: reset ? "reset" : "invite" }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/switch", async (request, response, next) => {
  try {
    const remote = requestAddress(request);
    const profileId = request.body?.profileId || null;
    if (!profileId) return response.status(400).json({ error: "Identifiant de profil requis." });
    const identifierKey = identifierThrottleKey(request, String(profileId).toLowerCase(), String(profileId), signingSecret);
    if (throttled(response, loginThrottle.retryAfter(remote), identifierThrottle.retryAfter(identifierKey))) return;
    const result = await profileService.loginAsync(profileId, request.body?.password || request.body?.token);
    if (result.status !== "ok") {
      loginThrottle.fail(remote);
      identifierThrottle.fail(identifierKey);
      const [code, error, reason] = LOGIN_REFUSED[result.status] || LOGIN_REFUSED.invalid;
      return response.status(code).json({ error: result.status === "invalid" ? "Mot de passe incorrect pour ce profil." : error, code: reason });
    }
    loginThrottle.clear(remote);
    identifierThrottle.clear(identifierKey);
    const session = await issueSession(request, response, result.profile);
    rememberKnownDevice(request, response, result.profile?.id, signingSecret);
    response.json(session);
  } catch (error) {
    next(error);
  }
});

app.post("/api/logout", async (request, response, next) => {
  try {
    if (authenticated(request) && request.loginSessionId) await loginSessions.revoke(request.loginSessionId);
    response.setHeader("Set-Cookie", "noyau_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure");
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/session", (request, response) => {
  // An agent token must not be swapped for its owner's login token (that would escape the agent route policy).
  const ok = authenticated(request) && !request.agentSessionId && profileService.isActive(request.sessionProfileId || primaryProfileId);
  const profile = ok ? profileService.getPublic(request.sessionProfileId || primaryProfileId) : null;
  // A web page never gets the token back: it authenticates with the HttpOnly cookie only.
  if (!sessionTokenExposable(request)) return response.status(ok ? 200 : 401).json({ authenticated: ok, profile });
  const token = ok && profile ? (request.rawSessionToken || createSessionToken({ profileId: profile.id, issuedAt: Date.now() }, signingSecret)) : null;
  response.status(ok ? 200 : 401).json({ authenticated: ok, profile, token });
});

app.get("/noyau-ca.cer", async (_request, response, next) => {
  try {
    if (!process.env.NOYAU_CA_CERT) return response.status(404).end();
    response.type("application/x-x509-ca-cert");
    response.setHeader("Content-Disposition", "attachment; filename=noyau-local-ca.cer");
    response.send(await fs.readFile(process.env.NOYAU_CA_CERT));
  } catch (error) {
    next(error);
  }
});

app.get("/version.json", async (_request, response, next) => {
  try {
    response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const build = await clientVersion();
    // AGPL-3.0 article 13 : les utilisateurs à distance doivent pouvoir obtenir le code source de la version qui tourne.
    response.json({ version: appVersion, build, release: `${appVersion}+${build}`, minApp: MIN_NATIVE_APP, entry: build === "dev" ? null : clientVersionCache.entry, license: "AGPL-3.0-only", sourceUrl: process.env.NOYAU_SOURCE_URL || "https://github.com/getnoyau/noyau" });
  } catch (error) {
    next(error);
  }
});

// Manifeste par profil: chaque compte installe son app (nom, couleurs, profil d'ouverture) sur son telephone.
const MANIFEST_COLORS = { noyau: "#080b0a", "moving-castle": "#0f1119" };
const SHARE_TARGET = { action: "/share-target", method: "POST", enctype: "multipart/form-data", params: { title: "title", text: "text", url: "url", files: [{ name: "files", accept: ["*/*"] }] } };

app.get("/manifest.webmanifest", (request, response) => {
  const profile = profileService.resolve(request.query.profile);
  const color = MANIFEST_COLORS[profile.theme] || MANIFEST_COLORS.noyau;
  const suffix = profile.id === primaryProfileId ? "" : ` · ${profile.name}`;
  response.setHeader("Cache-Control", "no-store");
  response.type("application/manifest+json").send(JSON.stringify({
    name: `Noyau${suffix} — Centre de commande`,
    short_name: `Noyau${suffix}`,
    description: "Centre de commande local pour agents, projets et automatisations.",
    id: `/?profile=${profile.id}`,
    start_url: `/?profile=${encodeURIComponent(profile.id)}`,
    scope: "/",
    display: "standalone",
    background_color: color,
    theme_color: color,
    orientation: "any",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    share_target: SHARE_TARGET,
  }));
});

// Reached only when the service worker could not take the share (first launch, worker not installed yet).
app.post("/share-target", (_request, response) => response.redirect(303, "/?share=unavailable"));

app.get("/install/build/:grant/manifest.plist", async (request, response, next) => {
  try {
    const resolved = await grantedBuild(request);
    if (!resolved || resolved.artifact.platform !== "ios" || !resolved.module.deviceBuild?.ios) return response.status(404).end();
    const origin = httpsOrigin(request);
    const artifactUrl = `${origin}/install/build/${encodeURIComponent(request.params.grant)}/${encodeURIComponent(resolved.artifact.name)}`;
    response.setHeader("Cache-Control", "no-store");
    response.type("text/xml").send(iosInstallManifest({
      artifactUrl,
      bundleId: resolved.module.deviceBuild.ios.bundleId,
      bundleVersion: resolved.module.deviceBuild.ios.bundleVersion,
      title: resolved.module.deviceBuild.ios.title,
    }));
  } catch (error) {
    next(error);
  }
});

app.get("/install/build/:grant/:filename", async (request, response, next) => {
  try {
    const resolved = await grantedBuild(request);
    if (!resolved || request.params.filename !== resolved.artifact.name) return response.status(404).end();
    response.setHeader("Cache-Control", "no-store");
    response.type(resolved.artifact.platform === "ios" ? "application/octet-stream" : "application/vnd.android.package-archive");
    response.download(resolved.artifact.file, resolved.artifact.name, { dotfiles: "allow" });
  } catch (error) {
    next(error);
  }
});

app.get("/download/project-file/:grant/:filename", async (request, response, next) => {
  try {
    const verified = verifyProjectFileGrant(buildGrantSecret, request.params.grant);
    if (!verified || verified.filename !== request.params.filename || !(await fileGrantStillReadable(verified))) return response.status(404).end();
    const filePath = await projectFilesService.getFilePath(verified.projectId, verified.filename);
    const isInline = request.query.inline === "1" || request.query.inline === "true" || request.query.preview === "1";
    const disposition = isInline ? "inline" : "attachment";
    response.setHeader("Content-Disposition", `${disposition}; filename="${encodeURIComponent(verified.filename)}"`);
    if (isInline) {
      response.setHeader("X-Frame-Options", "SAMEORIGIN");
      response.setHeader("Content-Security-Policy", "default-src 'self' blob: data:; script-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; sandbox");
    }
    const ext = path.extname(verified.filename).toLowerCase();
    if ([".md", ".markdown"].includes(ext)) {
      response.setHeader("Content-Type", "text/markdown; charset=utf-8");
    } else if ([".csv", ".tsv"].includes(ext)) {
      response.setHeader("Content-Type", "text/csv; charset=utf-8");
    } else if ([".txt", ".log", ".env", ".sh", ".bash", ".zsh", ".conf", ".ini", ".toml", ".yml", ".yaml"].includes(ext)) {
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
    } else if ([".json"].includes(ext)) {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
    } else {
      response.type(ext || "application/octet-stream");
    }
    await sendConfined(request, response, filePath, [path.dirname(filePath)]);
  } catch (error) {
    next(error);
  }
});

// Icone de notification: le navigateur la telecharge hors session applicative, donc sans cle.
// On n'expose qu'une image (logo de projet ou icone d'agent), jamais de donnee de session.
app.get("/notification-icon/:id", async (request, response, next) => {
  try {
    const id = String(request.params.id).replace(/\.png$/, "");
    const session = validSessionId(id) ? store.get(id) : null;
    const file = session?.projectLogo
      ? (session.projectId ? await projectLogoFile(session.projectId) : null) || await projectLogos.find(session.cwd).catch(() => null)
      : null;
    response.setHeader("Cache-Control", "public, max-age=300");
    // Adresse publique (lue par le système de notifications) : vignette seulement, jamais de SVG.
    if (file && await sendLogo(response, file, session.projectId ? logoRoots(session.projectId, file) : [session.cwd], { svg: false })) return;
    const fallback = assistantIcon(session?.assistant);
    if (!fallback) return response.status(404).end();
    response.sendFile(fallback, { root: path.join(root, process.env.NODE_ENV === "production" ? "dist" : "public") });
  } catch (error) {
    next(error);
  }
});

app.get("/api/finance/banking/callback", async (request, response) => {
  try {
    const pendingId = `pending-${String(request.query.state || "").slice(0, 80)}`;
    const runtime = [...profileRuntimes.values()].find((item) => item.enableBanking.store.get(pendingId));
    if (!runtime) throw new Error("Retour bancaire expiré ou invalide.");
    await runtime.enableBanking.complete({
      code: request.query.code,
      state: request.query.state,
      error: request.query.error,
      errorDescription: request.query.error_description,
    });
    response.redirect(303, `/?view=finances&bank=connected&profile=${encodeURIComponent(runtime.profileId)}`);
  } catch (error) {
    response.redirect(303, `/?view=finances&bankError=${encodeURIComponent(error.message)}`);
  }
});

registerExposureProbe(app, { instanceId });
// Wi-Fi pairing (docs/audits/wifi-pairing.md): the admin switches live with the other sign-in settings.
const wifiSettings = () => ({ visible: authSettingsStore.get("wifiVisible")?.on !== false, pairing: authSettingsStore.get("wifiPairing")?.on !== false });
const wifiSecureHost = () => process.env.NOYAU_HTTPS_HOST || host;
const wifiOnLan = () => Boolean(secureServer) && reachableLanAddresses(wifiSecureHost()).length > 0;
const serverKeyPin = async () => certificatePin(await fs.readFile(process.env.NOYAU_TLS_CERT || "", "utf8").catch(() => ""))?.replace(/^sha256\/\//, "") || null;
const wifiPairing = new WifiPairing({
  spki: serverKeyPin,
  enabled: () => wifiSettings().pairing,
  audit: (action, details) => { void adminAudit.record({ actorId: details?.profileId || null, action, targetId: details?.profileId || null, details }); },
  // Same kind of entry as a remembered sign-in: listed and revocable in the account's devices and in Administration.
  issue: async (profileId, { device, ip }) => {
    const session = await loginSessions.create(profileId, { remember: true, address: ip, method: "wifi-pairing", device });
    profileActivity.touch(profileId, "login");
    const token = createSessionToken({ profileId, issuedAt: session.createdAt, sessionId: session.id }, signingSecret);
    return { token, profile: { ...profileService.getPublic(profileId), id: profileId }, expiresAt: session.expiresAt, sessionId: session.id };
  },
});
const wifiDiscovery = new WifiDiscovery({ instanceId });
// Announced only when the HTTPS server listens on the LAN and the admin left « Visible sur le Wi-Fi » on.
const syncWifiDiscovery = () => (wifiSettings().visible && wifiOnLan() ? wifiDiscovery.start({ port: httpsPort }) : wifiDiscovery.stop());
// A Wi-Fi joined after startup starts the announce; a quiet failure (no multicast) is retried at the same pace.
setInterval(syncWifiDiscovery, 60_000).unref();
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => wifiDiscovery.stop());
registerWifiPairingPublicRoutes(app, { pairing: wifiPairing, address: requestAddress, available: () => Boolean(secureServer) && !serverConfig.behindProxy });
app.use("/api/runners", runnerPublicRoutes({ service: runnerService, bundle: loadRunnerBundle, pin: runnerPin }));

app.use("/api", async (request, response, next) => {
  if (!authenticated(request)) return request.apiTokenDenied ? response.status(403).json({ error: "Ce jeton API n'a pas accès à cette action." }) : response.status(401).json({ error: "Non autorisé." });
  // CSRF : le cookie SameSite=Strict part aussi depuis un autre port du même hôte (serveur de dev d'un agent) ; une écriture par cookie doit venir de l'interface elle-même.
  if (request.cookieAuthenticated && !SAFE_METHODS.has(request.method) && crossSiteWrite(request)) return response.status(403).json({ error: "Requête refusée : elle ne vient pas de l'interface de Noyau.", code: "cross-site" });
  try {
    const requestedId = request.headers["x-noyau-profile"] || request.query.profile;
    const profileId = request.masterAuthenticated ? (requestedId || request.sessionProfileId) : request.sessionProfileId;
    request.profile = profileService.resolve(profileId);
    if (request.profile.disabled) return response.status(403).json({ error: "Compte désactivé. Contacte un administrateur.", code: "profile-disabled" });
    if (request.profile.pending) return response.status(403).json({ error: "Ton compte attend la validation d'un administrateur.", code: "profile-pending" });
    if (!request.masterAuthenticated || !requestedId) profileActivity.touch(request.profile.id);
    request.profileRuntime = await ensureProfileRuntime(request.profile.id);
    if (!plugins.routeAllowed(request.originalUrl.split("?")[0], { admin: isAdminRequest(request) })) return response.status(404).json({ error: "Plugin désactivé.", code: "plugin-disabled" });
    next();
  } catch (error) {
    next(error);
  }
});

app.post("/api/client-log", (request, response) => {
  const accepted = clientErrors.record(request.profile.id, request.body || {});
  response.status(accepted ? 204 : 429).end();
});
app.get("/api/health", async (request, response) => {
  if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
  response.json({
    ...healthMonitor.snapshot(),
    writes: { json: jsonWriteStats(), stores: pendingStoreWrites() },
    background: backgroundTasks.list(),
    clientErrors: clientErrors.recent(),
    lastCrash: await lastCrash(crashFile),
  });
});

// Agent tokens are deny-by-default (agent-route-policy.js): a prompt-injected agent never reaches admin, SSH keys, plugins,
// automations, server/exposure config, file grants or its account's credentials, even for an admin's agent.
app.use("/api", (request, response, next) => {
  if (!request.agentSessionId || agentRouteAllowed(request.method, request.originalUrl.split("?")[0])) return next();
  response.status(403).json({ error: "Réservé à une personne connectée : cette action n'est pas ouverte aux agents.", code: "person-only" });
});

// A file grant is honoured by the download handler alone: GET /files/sort and any later route of the same shape never see it.
app.get("/api/projects/:id/files/:filename", (request, response, next) => (request.fileGrant ? serveProjectFile(request, response, next) : next()));

// Droits accordés par l'admin, contrôlés par préfixe monté (routage sensible à la casse et strict) :
// coffre, Chrome, Claude Design, et outils inter-agents quand c'est un agent qui appelle.
const GRANT_REFUSALS = {
  vault: "Le coffre est réservé aux administrateurs ou aux comptes qu'ils y autorisent.",
  chrome: "Chrome est réservé aux administrateurs ou aux comptes qu'ils y autorisent.",
  agentTools: "Les outils inter-agents sont réservés aux administrateurs ou aux comptes qu'ils y autorisent.",
};
const grantGate = (grant, applies = () => true) => (request, response, next) => {
  if (!request.profile || !applies(request) || profileService.can(request.profile.id, grant)) return next();
  response.status(403).json({ error: GRANT_REFUSALS[grant], code: "grant-required", grant });
};
const agentCaller = (request) => Boolean(request.agentSessionId || request.body?.callerSessionId || request.query?.callerSessionId);
// Sa propre mémoire reste à l'agent, même sans les outils inter-agents.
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

// Hooks des moteurs : appelés par les agents de la machine avec la clé d'accès, jamais par la session d'un compte
// (sinon on pourrait réécrire l'état ou le transcript d'un agent qui n'est pas à soi).
// Clé maîtresse seulement, sauf l'agent isolé (bac à sable U3) qui signale la fin de son propre tour avec son jeton.
app.use("/api/hooks", (request, response, next) => {
  if (request.masterAuthenticated) return next();
  if (request.path === "/notify" && request.method === "POST" && request.agentSessionId && request.body?.sessionId === request.agentSessionId) return next();
  // Its own context window only: the handler ignores rate limits from an agent token (they drive the machine's account switching).
  if (request.path === "/claude-statusline" && request.method === "POST" && request.agentSessionId && request.get("x-noyau-session-id") === request.agentSessionId) return next();
  response.status(403).json({ error: "Réservé aux agents de cette machine." });
});

// Mes appareils connectés : chacun voit et ferme ses propres sessions, jamais celles des autres.
app.get("/api/auth/sessions", (request, response) => {
  response.json({ sessions: loginSessions.list(request.profile.id).map((session) => ({ ...session, current: session.id === request.loginSessionId })) });
});

app.delete("/api/auth/sessions/:id", async (request, response, next) => {
  try {
    const session = loginSessions.list(request.profile.id).find((item) => item.id === request.params.id);
    if (!session) return response.status(404).json({ error: "Session introuvable." });
    await loginSessions.revoke(session.id);
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Suppression de son propre compte (App Store 5.1.1(v)) : mot de passe redemandé ; le compte principal du serveur ne se supprime pas.
app.delete("/api/auth/account", noApiToken, async (request, response, next) => {
  try {
    const self = profileService.get(request.profile.id);
    if (request.sessionProfileId !== request.profile.id || !self) return response.status(403).json({ error: "Seule la personne connectée peut supprimer son compte." });
    if (self.primary) return response.status(409).json({ error: "Le compte principal appartient au propriétaire du serveur : il ne se supprime pas. Désinstaller Noyau efface tout.", code: "primary-account" });
    // Checked before signing out everywhere, so a refusal leaves the sessions alone.
    if (self.role === "admin" && !profileService.activeAdminIds(self.id).length) return response.status(409).json({ error: "Tu es le seul administrateur de ce serveur : nomme d'abord quelqu'un d'autre administrateur (Administration › Comptes), puis supprime ton compte.", code: "last-admin" });
    const remote = requestAddress(request);
    if (throttled(response, loginThrottle.retryAfter(remote))) return;
    const password = String(request.body?.password || "");
    const ok = self.passwordHash && password ? await verifyPasswordAsync(password, self.passwordHash, self.passwordSalt) : false;
    if (!ok) { loginThrottle.fail(remote); return response.status(403).json({ error: "Mot de passe incorrect.", code: "invalid-password" }); }
    const id = request.profile.id;
    await signOutEverywhere(id);
    await removeProfileEverywhere(id, { actorId: id, action: "user.self-remove" });
    response.setHeader("Set-Cookie", "noyau_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure");
    response.json({ ok: true });
  } catch (error) {
    if (/administrateur/.test(error.message || "")) error.statusCode = 409;
    next(error);
  }
});

// Export of one's own data (GDPR access and portability), from the routes this person can already read.
app.get("/api/auth/account/export", noApiToken, async (request, response, next) => {
  try {
    if (request.sessionProfileId !== request.profile.id || !profileService.get(request.profile.id)) return response.status(403).json({ error: "Seule la personne connectée peut exporter ses données." });
    const exported = await buildAccountExport(loopbackApi(request), { server: request.headers.host || "" });
    const day = exported.exportedAt.slice(0, 10);
    response.setHeader("Content-Disposition", `attachment; filename="noyau-export-${day}.json"`);
    response.setHeader("Cache-Control", "no-store");
    response.json(exported);
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/sessions/sign-out-others", async (request, response, next) => {
  try {
    response.json({ ok: true, count: await loginSessions.revokeProfile(request.profile.id, { except: request.loginSessionId || "-" }) });
  } catch (error) {
    next(error);
  }
});

// Owner-only: settings and sharing (PATCH /), deletion, archiving, guardrails and account bindings. Everything else is open to teammates with write access.
const OWNER_ONLY_ACTIONS = new Set(["", "archive", "restrictions", "autonomy", "claude-account", "claude-auto-switch", "codex-account", "engine-account", "claude-sign-in"]);
// Agents : toute écriture est réservée au propriétaire. Invisible => 404, visible sans être à soi => 403.
app.use("/api/sessions/:id", (request, response, next) => {
  const id = request.params.id;
  if (["GET", "HEAD", "OPTIONS"].includes(request.method) || !validSessionId(id) || !store.get(id) || sessionOwned(request.profile.id, id)) return next();
  // Driving a shared agent (answer, stop, restart, change engine) only needs write access; settings, sharing and deletion stay with the owner.
  if (!OWNER_ONLY_ACTIONS.has(request.path.split("/")[1] || "") && sessionWritable(request.profile.id, id)) return next();
  // Pins are personal, so a reader may organize the thread; the thread route refuses the shared fields itself.
  if (request.path === "/thread" && sessionVisible(request.profile.id, id)) return next();
  const visible = sessionVisible(request.profile.id, id);
  response.status(visible ? 403 : 404).json({ error: visible ? "Seul le propriétaire de l'agent peut le modifier." : "Agent introuvable." });
});
app.use("/api/sessions", toolActivityRoutes({ visible: (request, id) => validSessionId(id) && sessionVisible(request.profile.id, id), metadata: (id) => store.get(id), transcriptFile: (metadata) => agentTranscriptFile(metadata, handover), session: async (id) => (await tmux.list()).find((item) => item.id === id), claudeConfigDir: (accountId) => claudeAccounts.configFor(accountId), agentSkillsDir: (meta, id) => agentSkillsDirFor(meta?.agentId || id), files: new WorkspaceFiles(), models: () => mentionModels({ catalog: engineCatalog, providers: engineProviders }) }));
app.use("/api/groceries", groceryRoutes({ service: groceries, profile: (request) => request.profile.id }));

// Coffre, un par projet : l'interface lit et écrit avec le jeton remis au déverrouillage ; un agent ne fait que lister, demander et injecter dans son projet.
const vault = new VaultService({ dataDir });
const vaultToken = (request) => request.headers["x-noyau-vault"];
const vaultScope = (projectId) => `project-${projectId}`;
const vaultRoute = (work) => async (request, response, next) => {
  if (request.apiTokenId) return response.status(403).json({ error: "Le coffre n'est pas accessible avec un jeton API." });
  try { response.set("Cache-Control", "no-store").json(await work(request)); }
  catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
};
// Seul le propriétaire du projet ouvre son coffre, même si le projet est partagé.
const vaultProject = (request) => {
  const project = projects.get(request.params.id);
  if (!project || (project.profileId || primaryProfileId) !== request.profile.id) throw refusal(Boolean(project) && projectVisible(request.profile.id, request.params.id), "Seul le propriétaire du projet ouvre son coffre.", "Projet introuvable.");
  return vaultScope(request.params.id);
};
const vaultCaller = (request) => {
  const id = request.headers["x-noyau-caller"];
  // Un agent avec son jeton ne parle que pour lui-même.
  if (request.agentSessionId && id !== request.agentSessionId) throw Object.assign(new Error("Agent appelant inconnu : lance la commande depuis un agent Noyau."), { statusCode: 403 });
  const meta = id ? store.get(id) : null;
  if (!meta) throw Object.assign(new Error("Agent appelant inconnu : lance la commande depuis un agent Noyau."), { statusCode: 403 });
  const project = meta.projectId ? projects.get(meta.projectId) : null;
  if (!project || (project.profileId || primaryProfileId) !== request.profile.id) throw Object.assign(new Error("Cet agent n'est rattaché à aucun projet : le Coffre est propre à chaque projet."), { statusCode: 403 });
  return { name: meta.name || id, cwd: meta.cwd, scope: vaultScope(meta.projectId), project: project.name };
};
const V = "/api/projects/:id/vault";
app.get(`${V}/status`, vaultRoute((request) => vault.status(vaultProject(request), vaultToken(request))));
app.post(`${V}/setup`, vaultRoute((request) => vault.setup(vaultProject(request), request.body?.password)));
app.post(`${V}/unlock`, vaultRoute((request) => vault.unlock(vaultProject(request), request.body?.password)));
app.post(`${V}/lock`, vaultRoute(async (request) => { const scope = vaultProject(request); vault.requireUi(scope, vaultToken(request)); vault.lock(scope); await vault.log(scope, { action: "lock", actor: "fondateur" }); return { ok: true }; }));
app.post(`${V}/password`, vaultRoute((request) => vault.changePassword(vaultProject(request), vaultToken(request), request.body?.current, request.body?.next)));
app.get(`${V}/entries`, vaultRoute(async (request) => ({ entries: await vault.entries(vaultProject(request), vaultToken(request)) })));
app.post(`${V}/entries`, vaultRoute((request) => vault.save(vaultProject(request), vaultToken(request), request.body || {})));
app.delete(`${V}/entries/:entry`, vaultRoute((request) => vault.remove(vaultProject(request), vaultToken(request), request.params.entry)));
app.post(`${V}/entries/:entry/reveal`, vaultRoute((request) => vault.reveal(vaultProject(request), vaultToken(request), request.params.entry, String(request.body?.name || ""), { action: request.body?.action })));
app.post(`${V}/entries/:entry/file`, vaultRoute((request) => vault.readFile(vaultProject(request), vaultToken(request), request.params.entry, String(request.body?.name || ""))));
app.get(`${V}/log`, vaultRoute(async (request) => { const scope = vaultProject(request); vault.requireUi(scope, vaultToken(request)); return { events: await vault.history(scope) }; }));
app.get("/api/vault/names", vaultRoute(async (request) => { const caller = vaultCaller(request); return { project: caller.project, ...await vault.names(caller.scope) }; }));
app.post("/api/vault/requests", vaultRoute((request) => { const caller = vaultCaller(request); return vault.request(caller.scope, { service: request.body?.service, names: Array.isArray(request.body?.names) ? request.body.names : [], note: request.body?.note, agent: caller.name }); }));
app.post("/api/vault/inject", vaultRoute((request) => { const caller = vaultCaller(request); return vault.inject(caller.scope, { entry: request.body?.entry, name: String(request.body?.name || ""), envKey: request.body?.key, file: request.body?.file || ".env", cwd: caller.cwd, agent: caller.name }); }));

// Playbooks: the founder drives runs from the interface; agents only read their project's runs and move their own steps.
const playbookCaller = (request) => {
  const id = request.headers["x-noyau-caller"];
  if (request.agentSessionId && id !== request.agentSessionId) throw Object.assign(new Error("Agent appelant inconnu : lance la commande depuis un agent Noyau."), { statusCode: 403 });
  const meta = id ? store.get(id) : null;
  const project = meta?.projectId ? projects.get(meta.projectId) : null;
  if (!project || (project.profileId || primaryProfileId) !== request.profile.id) throw Object.assign(new Error("Cet agent n'est rattaché à aucun projet : les playbooks sont propres à chaque projet."), { statusCode: 403 });
  return { projectId: meta.projectId, agentId: id, name: meta.name || id };
};
app.use("/api/agent/playbooks", agentPlaybookRoutes({ playbooks, callerProject: playbookCaller }));
// "À valider" queue: approving closes the linked step; a refusal or a comment goes back to the agent that submitted.
const tellReviewer = (profileId, item, message) => item.createdBy?.agentId && store.get(item.createdBy.agentId)
  ? threadService.send(profileId, item.createdBy.agentId, { message: `${message}\nRetours : node ${playbooks.scriptPath} comments ${item.id} ; puis applied ${item.id} une fois pris en compte.`, full: true, callerName: "À valider" })
  : null;
app.use("/api/agent/reviews", agentReviewRoutes({
  reviews, callerProject: playbookCaller,
  linkStep: ({ projectId, runId, stepId }) => playbooks.setStep(projectId, runId, stepId, { state: "waiting", by: "agent" }),
}));
app.use("/api", reviewRoutes({
  reviews,
  readProject: (request) => requireProject(request, "read"),
  ownerProject: (request) => { vaultProject(request); return request.params.id; },
  onComment: ({ profileId, item, comment }) => item.status === "pending" && tellReviewer(profileId, item, `Commentaire du fondateur sur « ${item.title} » (${item.id}) : ${comment.text}`),
  onDecided: async ({ profileId, projectId, item }) => {
    const approved = item.status === "approved";
    if (item.runId && item.stepId) await playbooks.setStep(projectId, item.runId, item.stepId, { state: approved ? "done" : "doing", by: "founder", note: approved ? `Validé : ${item.title}` : `Refusé : ${item.title}` }).catch(() => {});
    if (!approved) await tellReviewer(profileId, item, `Le fondateur a refusé « ${item.title} » (${item.id}). Reprends-le en tenant compte de ses commentaires, puis soumets-le à nouveau avec review --id ${item.id}.`);
  },
}));
app.use("/api", playbookRoutes({
  playbooks, vault, vaultToken, vaultScope, cloudflareCache: playbookCloudflare,
  readProject: (request) => requireProject(request, "read"),
  ownerProject: (request) => { vaultProject(request); return request.params.id; },
}));

// Workers IA partagés : les agents déposent des travaux, Noyau choisit le worker (PC GPU, local, agy en secours).
const aiWorkers = new AiWorkers({ dataDir, defaultProfileId: () => primaryProfileId });
aiWorkers.start();
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => aiWorkers.stop());
const aiRoute = (work) => async (request, response, next) => {
  if (request.apiTokenId) return response.status(403).json({ error: "Les workers IA ne sont pas accessibles avec un jeton API." });
  try { response.set("Cache-Control", "no-store").json(await work(request, response)); }
  catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
};
const aiCaller = (request) => {
  const id = request.headers["x-noyau-caller"];
  // The header only names an agent of the caller's own account; an agent token always speaks for itself.
  const callerId = request.agentSessionId || (id && validSessionId(String(id)) && sessionOwned(request.profile.id, String(id)) ? String(id) : null);
  const meta = callerId ? store.get(callerId) : null;
  const project = meta?.projectId ? projects.get(meta.projectId) : null;
  return { agent: meta ? meta.name || id : (id || request.agentSessionId ? null : "fondateur"), project: project?.name || null, isAgent: Boolean(id || request.agentSessionId) };
};
// Le registre se gère depuis l'interface ; un agent peut le lire mais pas le modifier.
// Les workers IA servent toute la machine : seul un admin les règle, et jamais par l'intermédiaire d'un agent.
const aiInstanceAdmin = (request) => { if (!profileService.isAdmin(request.profile.id)) throw Object.assign(new Error("Réservé aux administrateurs."), { statusCode: 403 }); };
const aiAdmin = (request) => { aiInstanceAdmin(request); if (aiCaller(request).isAgent) throw Object.assign(new Error("Seul le fondateur gère les workers IA (Réglages)."), { statusCode: 403 }); };
app.get("/api/ai/workers", aiRoute(async () => ({ workers: await aiWorkers.listWorkers() })));
app.post("/api/ai/workers", aiRoute((request) => { aiAdmin(request); return aiWorkers.saveWorker(request.body || {}); }));
app.delete("/api/ai/workers/:id", aiRoute((request) => { aiAdmin(request); return aiWorkers.removeWorker(request.params.id); }));
app.post("/api/ai/workers/:id/check", aiRoute((request) => { aiInstanceAdmin(request); return aiWorkers.checkWorker(request.params.id); }));
app.get("/api/ai/jobs", aiRoute(async (request) => ({ jobs: await aiWorkers.listJobs(request.profile.id) })));
app.post("/api/ai/jobs", aiRoute((request) => { const caller = aiCaller(request); const body = request.body || {}; return aiWorkers.submit({ capability: body.capability, params: body.params, inputs: body.inputs || [], priority: body.priority, worker: body.worker || null, noFallback: Boolean(body.noFallback), profileId: request.profile.id, project: caller.project, agent: caller.agent }); }));
app.get("/api/ai/jobs/:id", aiRoute(async (request) => aiWorkers.publicJob(await aiWorkers.getJob(request.params.id, request.profile.id))));
app.post("/api/ai/jobs/:id/cancel", aiRoute((request) => aiWorkers.cancel(request.params.id, request.profile.id)));
app.get("/api/ai/jobs/:id/outputs/:name", async (request, response, next) => {
  if (request.apiTokenId) return response.status(403).json({ error: "Les workers IA ne sont pas accessibles avec un jeton API." });
  try { const data = await aiWorkers.output(request.params.id, request.params.name, request.profile.id); response.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": SVG_SANDBOX }).type(/^\.(png|jpe?g|webp|gif|avif|mp3|wav|ogg|mp4|webm|json|txt)$/i.test(path.extname(request.params.name)) ? path.extname(request.params.name) : "application/octet-stream").send(data); }
  catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
});
const biometricEnrollThrottle = createLoginThrottle();
app.use("/api/auth/passkeys", noApiToken, passkeyManageRoutes({ service: passkeyAuth, profiles: profileService, secret: accessToken, signingSecret, throttle: createLoginThrottle() }));
app.get("/api/auth/biometric/devices", (request, response) => response.set("Cache-Control", "no-store").json({ devices: biometricAuth.list(request.profile.id) }));
app.post("/api/auth/biometric/devices", async (request, response, next) => {
  const remote = requestAddress(request); const retry = biometricEnrollThrottle.retryAfter(remote);
  if (retry) return response.status(429).set("Retry-After", String(retry)).json({ error: "Trop de tentatives. Réessaie plus tard.", code: "RATE_LIMITED" });
  try { const device = await biometricAuth.enroll(request.profile.id, request.body); biometricEnrollThrottle.clear(remote); response.set("Cache-Control", "no-store").status(201).json(device); }
  catch (error) { if (error.statusCode === 401) biometricEnrollThrottle.fail(remote); next(error); }
});
function noApiToken(request, response, next) {
  if (request.apiTokenId) return response.status(403).json({ error: "Un jeton API ne peut pas gérer les jetons." });
  next();
}
app.use("/api/gateway", noApiToken, gateway.api);
app.get("/api/auth/api-tokens", noApiToken, (request, response) => response.set("Cache-Control", "no-store").json({ tokens: apiTokens.list(request.profile.id) }));
app.post("/api/auth/api-tokens", noApiToken, async (request, response, next) => {
  try { response.set("Cache-Control", "no-store").status(201).json(await apiTokens.create(request.profile.id, request.body)); } catch (error) { next(error); }
});
app.delete("/api/auth/api-tokens/:id", noApiToken, async (request, response, next) => {
  try { response.sendStatus((await apiTokens.revoke(request.profile.id, request.params.id)) ? 204 : 404); } catch (error) { next(error); }
});

// MCP tools call back into this API over loopback with the caller's own credentials.
// Modules vus par ce compte : Projets, Tâches, Notes au cœur ; Calendrier, Courses, Budget selon leur plugin.
function profileModules(request) {
  const admin = isAdminRequest(request);
  return { ...applyModuleRoles(resolveModules(featureStore.get("modules")), featureStore.get("moduleRoles"), admin), ...plugins.legacyFlags({ admin }) };
}

// Former module paths (/api/calendar/…) now answered by the catalogue plugin (TODO remove after store review 0.285).
app.use("/api", legacyPluginRoutes({ service: plugins, isAdmin: isAdminRequest }));
app.use("/api/plugins", pluginRoutes({ service: plugins, isAdmin: isAdminRequest, audit: (request, action, targetId, details) => adminAudit.record({ actorId: request.profile.id, action, targetId, details }) }));

function loopbackApi(request) {
  const label = request.apiTokenName ? `MCP · ${request.apiTokenName}` : "MCP";
  const headers = { "content-type": "application/json", "x-noyau-caller": label, "x-noyau-caller-name": label };
  if (request.headers.authorization) headers.authorization = request.headers.authorization;
  else if (request.headers.cookie) headers.cookie = request.headers.cookie;
  if (request.masterAuthenticated && request.profile?.id) headers["x-noyau-profile"] = request.profile.id;
  return (method, apiPath, body) => new Promise((resolve, reject) => {
    const payload = method === "GET" || body === undefined ? null : JSON.stringify(body);
    // Same front door as the caller: HTTPS when Noyau has its certificate, plain HTTP otherwise (fresh installs).
    const outgoing = (secureServer ? https : http).request({
      host: "127.0.0.1", port, path: apiPath, method, rejectUnauthorized: false, timeout: 60_000,
      headers: payload ? { ...headers, "content-length": Buffer.byteLength(payload) } : headers,
    }, (incoming) => {
      const chunks = [];
      incoming.on("data", (chunk) => chunks.push(chunk));
      incoming.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = {};
        try { json = text ? JSON.parse(text) : {}; } catch { json = { error: text.slice(0, 200) }; }
        if (incoming.statusCode >= 400) reject(new Error(json.error || `Noyau: erreur ${incoming.statusCode}`));
        else resolve(json);
      });
    });
    outgoing.on("timeout", () => outgoing.destroy(new Error("Noyau: délai dépassé")));
    outgoing.on("error", reject);
    if (payload) outgoing.write(payload);
    outgoing.end();
  });
}
// Appel interne de ctx.noyau : jeton restreint signé (plugin, compte, route), jamais le jeton maître ni X-Noyau-Profile.
const pluginApiTokens = createPluginApiTokens();
function pluginLoopback({ pluginId, profileId, name }, method, apiPath, body) {
  const headers = pluginLoopbackHeaders(pluginApiTokens, { pluginId, profileId, pluginName: name, method, path: apiPath });
  return new Promise((resolve, reject) => {
    const payload = method === "GET" || body === undefined ? null : JSON.stringify(body);
    const outgoing = (secureServer ? https : http).request({
      host: "127.0.0.1", port, path: apiPath, method, rejectUnauthorized: false, timeout: 20_000,
      headers: payload ? { ...headers, "content-length": Buffer.byteLength(payload) } : headers,
    }, (incoming) => {
      const chunks = [];
      incoming.on("data", (chunk) => chunks.push(chunk));
      incoming.on("end", () => {
        let json = {};
        try { json = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { json = {}; }
        if (incoming.statusCode >= 400) reject(Object.assign(new Error(json.error || `Noyau : erreur ${incoming.statusCode}`), { statusCode: incoming.statusCode }));
        else resolve(json);
      });
    });
    outgoing.on("timeout", () => outgoing.destroy(new Error("Noyau : délai dépassé")));
    outgoing.on("error", reject);
    if (payload) outgoing.write(payload);
    outgoing.end();
  });
}
const mcpService = createMcpService({ version: appVersion, toolAllowed: (name, context) => plugins.toolAllowed(name, context), pluginTools: plugins });
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => plugins.stopAll());
app.use("/api/threads", threadRoutes({ threads: threadService }));
app.use("/api/automations", automationRoutes({ automations }));
const workflowEngine = new WorkflowEngine({ dataDir });
void workflowEngine.init().then(() => workflowEngine.resumeInterrupted()).catch(() => {});
registerWorkflowRoutes(app, { engine: workflowEngine, isPrimary: (request) => request.profile?.id === primaryProfileId });
registerCopilotRoutes(app, {
  agentCommunication,
  // Same checks as closing an agent by hand: owned, not core, real metadata kept in the archive.
  archiveSession: async (profileId, id) => {
    if (!validSessionId(id)) throw new Error("Agent introuvable.");
    assertSessionOwned(profileId, id);
    if (store.get(id)?.core) throw new Error("Agent de base du Noyau: non supprimable.");
    await agentArchiveService.archive(id, store.get(id) || {}, { reason: "closed" });
    await tmux.kill(id);
  },
  localLlm,
  restartSession: async (profileId, id) => {
    assertSessionOwned(profileId, id);
    return relaunchAgent(id);
  },
  migrateSession: async (profileId, id, target) => {
    assertSessionOwned(profileId, id);
    const session = (await tmux.list()).find((item) => item.id === id);
    if (!session || session.assistant === target || !["codex", "claude", "antigravity"].includes(session.assistant) || !["codex", "claude", "antigravity"].includes(target)) throw new Error("Bascule invalide pour cet agent.");
    if (installedAssistants[target] === false) throw new Error(`${assistantLabel(target)} n'est pas installé sur ce PC.`);
    assertEngineAllowed((store.get(id) || {}).restrictions, target);
    return migrateByTranscript(session, target, undefined);
  },
});
app.use("/api/notes-sync", noteSyncRoutes({ notes, onenote, obsidian, files: noteFiles }));
app.use("/api/notes/files", noteFileRoutes({ files: noteFiles, notes }));
app.use("/api/notes", notesRoutes({ notes, onShared: announceSharing, rewrite: (input) => rewriteNote({ ...input, url: LLM_PROXY_URL }) }));
const reminderRouters = remindersRoutes({ reminders });
app.use("/api/reminders", reminderRouters.reminders);
app.use("/api/notifications/feed", reminderRouters.feed);
app.all("/api/mcp", mcpRoute({ service: mcpService, apiFor: loopbackApi, allowedOrigins: (request) => [`https://${request.headers.host}`], isAdmin: isAdminRequest }));

app.delete("/api/auth/biometric/devices/:id", async (request, response, next) => { try { await biometricAuth.revoke(request.profile.id, request.params.id); response.sendStatus(204); } catch (error) { next(error); } });
app.use("/api/mobile/ui", uiBundleRoutes({ distDir: path.join(root, "dist"), signingKey: await loadUiSigningKey(path.join(dataDir, "ui-signing-key.pem")) }));
app.get("/api/mobile/releases", async (_request, response, next) => { try { response.json(await fs.readFile(path.join(dataDir, "mobile-releases.json"), "utf8").then(JSON.parse).catch((error) => { if (error.code === "ENOENT") return { android: null, ios: null }; throw error; })); } catch (error) { next(error); } });
app.get("/api/mobile/releases/:platform/file", (request, response, next) => sendMobileRelease(dataDir, request.params.platform, response, next));
app.post("/api/mobile/ws-ticket", async (request, response, next) => {
  try {
    const target = String(request.body?.path || ""); const match = target.match(/^\/ws\/terminal\/([a-zA-Z0-9_-]{1,80})$/);
    if (target !== "/ws/voice" && (!match || !sessionVisible(request.profile.id, match[1]))) throw new Error("Session mobile inaccessible.");
    response.set("Cache-Control", "no-store").json(nativeWebSocketTickets.issue(request.profile.id, target));
  } catch (error) { next(error); }
});
app.get("/api/mobile/push-status", (request, response) => response.json({ configured: nativePush.status(), devices: nativePush.devices(request.profile.id).map(({ token, ...device }) => device), backgroundDevices: backgroundAlerts.devices(request.profile.id).length }));
app.post("/api/mobile/background-alerts", async (request, response, next) => { try { response.set("Cache-Control", "no-store").status(201).json(await backgroundAlerts.register(request.profile.id, request.body || {})); } catch (error) { next(error); } });
app.delete("/api/mobile/background-alerts", async (request, response, next) => { try { await backgroundAlerts.unregister(request.profile.id, request.body?.deviceId); response.sendStatus(204); } catch (error) { next(error); } });
app.post("/api/mobile/push", async (request, response, next) => { try { await nativePush.subscribe(request.profile.id, request.body || {}); response.sendStatus(204); } catch (error) { next(error); } });
app.delete("/api/mobile/push", async (request, response, next) => { try { await nativePush.unsubscribe(request.profile.id, request.body?.deviceId); response.sendStatus(204); } catch (error) { next(error); } });
app.get("/api/groceries/devices", (request, response) => response.json({ devices: groceries.devices(request.profile.id) }));
app.post("/api/groceries/devices", async (request, response, next) => { try { response.status(201).json(await groceries.addDevice(request.profile.id, request.body?.name)); } catch (error) { next(error); } });
app.delete("/api/groceries/devices/:id", async (request, response, next) => { try { await groceries.revokeDevice(request.profile.id, request.params.id); response.sendStatus(204); } catch (error) { next(error); } });
app.post("/api/groceries/share", async (request, response, next) => { try {
  if (request.profile.id !== primaryProfileId) return response.status(403).json({ error: "Seul le profil principal peut partager Courses." });
  const memberId = String(request.body?.profileId || ""); if (!profileService.get(memberId)) return response.status(404).json({ error: "Profil introuvable." });
  response.json(await groceries.shareProfiles(primaryProfileId, memberId));
} catch (error) { next(error); } });
app.get("/api/groceries/import-jobs", (request, response) => response.set("Cache-Control", "no-store").json({ jobs: recipeImportJobs.list(request.profile.id) }));
app.post("/api/groceries/import-jobs", async (request, response, next) => { try { response.status(202).json({ job: await recipeImportJobs.enqueue(request.profile.id, request.body?.url) }); } catch (error) { next(error); } });
app.get("/api/groceries/import-jobs/:id", (request, response) => { const job = recipeImportJobs.get(request.profile.id, request.params.id); if (!job) return response.status(404).json({ error: "Import introuvable." }); return response.set("Cache-Control", "no-store").json({ job }); });
app.delete("/api/groceries/import-jobs/:id", async (request, response, next) => { try { if (!await recipeImportJobs.remove(request.profile.id, request.params.id)) return response.status(404).json({ error: "Import introuvable." }); response.sendStatus(204); } catch (error) { next(error); } });
app.post("/api/groceries/import-jobs/:id/retry", async (request, response, next) => { try { if (!await recipeImportJobs.retry(request.profile.id, request.params.id)) return response.status(400).json({ error: "Import non réessayable." }); response.json({ ok: true }); } catch (error) { next(error); } });
app.post("/api/groceries/recipe-import", async (request, response, next) => { try { response.json(await groceries.importRecipe(request.body?.url)); } catch (error) { next(error); } });
app.post("/api/groceries/product-page", async (request, response, next) => { try { response.json(await groceries.publicProduct(request.body?.url, request.body?.storeId)); } catch (error) { next(error); } });

app.get("/api/config", (request, response) => response.json({ workspaceRoot, modules: profileModules(request), homeWidgets: cleanAllowedWidgets(featureStore.get("homeWidgets")), setupCompleted: featureStore.get("setup")?.completed === true, setupSkipped: featureStore.get("setup")?.skipped || [] }));
app.get("/api/config/context-compact", (request, response) => response.json({ ...contextCompactConfig(), admin: isAdminRequest(request) }));
app.get("/api/config/context-compact/status", (request, response) => {
  if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
  response.json(contextAutoCompact.status());
});
app.put("/api/config/context-compact", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Seul un administrateur peut changer ce réglage." });
    const value = sanitizeContextCompact(request.body, contextCompactConfig());
    await featureStore.set("contextCompact", value);
    await claudeAccounts.applyAutoCompactAll(value.enabled ? value.thresholdTokens : null);
    response.json(value);
  } catch (error) {
    next(error);
  }
});

app.get("/api/config/terse-replies", (request, response) => response.json({ enabled: featureStore.get("terseReplies")?.enabled === true, admin: isAdminRequest(request) }));
app.put("/api/config/terse-replies", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Seul un administrateur peut changer ce réglage." });
    const value = { enabled: request.body?.enabled === true };
    await featureStore.set("terseReplies", value);
    response.json(value);
  } catch (error) { next(error); }
});

app.get("/api/setup/status", async (request, response, next) => {
  try {
    const [allAgents, remote, system] = await Promise.all([agentsStatus({ providers: engineProviders }), remoteStatus(), systemStatus()]);
    const hidden = adminDisabledEngines();
    const agents = allAgents.filter((agent) => !hidden.includes(agent.id));
    response.set("Cache-Control", "no-store").json({ setup: featureStore.get("setup") || { completed: false }, modules: profileModules(request), agents, remote, system, lan: reachableLanAddresses(host), port, securePort: secureServer ? httpsPort : null, publicUrl: serverConfig.publicUrl || null, behindProxy: serverConfig.behindProxy, exposure: serverConfig.exposure, phoneUrl: exposurePhoneUrl({ config: serverConfig, lan: reachableLanAddresses(host), securePort: secureServer ? httpsPort : null, vpn: (remote.tailscale?.ips || []).filter((ip) => !ip.includes(":")) }), phoneSeenAt: featureStore.get("phoneSeen")?.at || null, noyauHomeUrl: noyauHome.status().phase === "online" ? noyauHome.status().url : null });
  } catch (error) { next(error); }
});
registerEngineInstallRoutes(app, { isAdmin: isAdminRequest });
// Assistant : comptes de chaque moteur et connexion guidée dans un terminal tmux caché (server/setup-login.js).
const setupTmux = await findBinary("tmux");
const setupLogins = new LoginJobs({ tmux: setupTmux || "tmux" });
setupLogins.available = Boolean(setupTmux) && process.platform !== "win32";
const shellQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
// Moteur installé après le démarrage (bouton « Installer » de l'assistant) : cherché à nouveau au moment de se connecter.
const engineBin = async (known, name) => (known && path.isAbsolute(known) ? known : (await findBinary(name)) || name);
// Aucun navigateur ouvert sur le serveur : le lien s'affiche dans l'assistant.
const loginEnv = "BROWSER=true NO_BROWSER=true";
const claudeUnset = CLAUDE_ACCOUNT_PROVIDER_ENV.map((key) => `-u ${key}`).join(" ");
const singleAccount = (agent) => ({
  multi: false,
  list: async () => [{ id: "main", name: "Compte principal", main: true }],
  connected: async () => {
    if (engineProviders.entry(agent.id) && !engineProviders.entry(agent.id).builtin) await engineProviders.check(agent.id).catch(() => {});
    const [state] = await agentsStatus({ providers: engineProviders, agents: [agent] });
    return { connected: Boolean(state?.signedIn), plan: state?.signedIn ? engineProviders.entry(agent.id) && engineProviders.state.get(agent.id)?.auth?.plan || null : null };
  },
  loginCommand: async () => {
    if (agent.id === "antigravity") {
      const bin = await engineBin(antigravityBinary, "agy");
      return path.isAbsolute(bin) ? `${loginEnv} ${shellQuote(bin)}` : null;
    }
    const login = SETUP_AGENTS.find((item) => item.id === agent.id)?.login;
    const bin = engineProviders.binary(agent.id);
    if (!login || !bin) return null;
    const [, ...args] = login.split(/\s+/);
    return `${loginEnv} ${shellQuote(bin)} ${args.map(shellQuote).join(" ")}`.trim();
  },
});
const setupAdapters = {
  ...Object.fromEntries(SETUP_AGENTS.filter((agent) => !["claude", "codex"].includes(agent.id)).map((agent) => [agent.id, singleAccount(agent)])),
  claude: {
    multi: true,
    list: async () => [{ id: "main", name: "Compte principal", main: true }, ...claudeAccounts.list().filter((account) => !account.router).map(({ id, name }) => ({ id, name }))],
    connected: async (id) => { const state = await claudeAccounts.inspect(id === "main" ? null : id); return { connected: state.connected, plan: state.plan }; },
    loginCommand: async (id) => {
      const bin = shellQuote(await engineBin(claudeBinary, "claude"));
      const dir = id === "main" ? "-u CLAUDE_CONFIG_DIR" : `CLAUDE_CONFIG_DIR=${shellQuote(claudeAccounts.directory(id))}`;
      return `${loginEnv} env ${claudeUnset} ${dir} ${bin} auth login --claudeai`;
    },
    add: (name) => claudeAccounts.add(name),
    remove: async (id) => { await claudeAccounts.remove(id, store.all()); await providerState.remove(`claude-account:${id}`); },
  },
  codex: {
    multi: true,
    list: async () => [{ id: "main", name: "Compte principal", main: true }, ...codexAccounts.list().map(({ id, name }) => ({ id, name }))],
    connected: async (id) => {
      if (id !== "main") { const state = await codexAccounts.inspect(id); return { connected: state.connected, plan: state.plan || null }; }
      const env = { ...process.env }; delete env.CODEX_HOME;
      const binary = await engineBin(codexBinary, "codex");
      const text = await execFileAsync(binary, ["login", "status"], { env, timeout: 20_000, maxBuffer: 256 * 1024 }).then(({ stdout, stderr }) => `${stdout}\n${stderr}`, (error) => `${error.stdout || ""}\n${error.stderr || ""}`);
      const connected = parseCodexLoginStatus(text).connected;
      return { connected, plan: connected ? providerState.get("codex")?.plan || await readCodexHomePlan(path.join(os.homedir(), ".codex")).catch(() => null) : null };
    },
    loginCommand: async (id) => {
      const bin = shellQuote(await engineBin(codexBinary, "codex"));
      const home = id === "main" ? "env -u CODEX_HOME" : `CODEX_HOME=${shellQuote(codexAccounts.homeFor(id))}`;
      return `${loginEnv} ${home} ${bin} login --device-auth`;
    },
    add: (name) => codexAccounts.add(name),
    remove: (id) => codexAccounts.remove(id, store.all()),
  },
};
registerSetupAccountRoutes(app, {
  isPrimary: (request) => request.profile?.id === primaryProfileId,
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
  isAdmin: isAdminRequest, dataDir, running: serverConfig, instanceId,
  onSaved: reloadAllowedHosts, automaticHosts: () => hostAllowed.automatic(),
  remote: () => remoteStatus(), lan: () => reachableLanAddresses(host),
  run: (file, args, options) => execFileAsync(file, args, options),
  tailscaleBin: async () => (await remoteStatus()).tailscale?.installed ? findBinary("tailscale") : null,
  localCa: () => (process.env.NOYAU_CA_CERT ? fs.readFile(process.env.NOYAU_CA_CERT).catch(() => null) : null),
  security: () => ({ auth: authSettings(), admins: profileService.activeAdminIds().map((id) => ({ name: profileService.get(id)?.name || id, passkeys: passkeyAuth.list(id).length })) }),
});
registerWifiPairingRoutes(app, {
  pairing: wifiPairing, isAdmin: isAdminRequest,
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
    const url = exposurePhoneUrl({ config: serverConfig, lan: reachableLanAddresses(host), securePort: secureServer ? httpsPort : null, vpn: (remote.tailscale?.ips || []).filter((ip) => !ip.includes(":")) });
    const pin = secureServer && isPrivateLanAddress(new URL(url).hostname) ? await serverKeyPin() : null;
    return { url, qr: pin ? `${url}/?pin=${encodeURIComponent(pin)}` : url };
  },
});
// Checklist « Prise en main » : un téléphone a ouvert Noyau au moins une fois.
app.post("/api/setup/phone-seen", async (_request, response, next) => {
  try {
    const at = featureStore.get("phoneSeen")?.at || new Date().toISOString();
    if (!featureStore.get("phoneSeen")) await featureStore.set("phoneSeen", { at });
    response.json({ phoneSeenAt: at });
  } catch (error) { next(error); }
});
const SETUP_STEP_IDS = ["usage", "accounts", "access", "project", "modules"];
app.put("/api/setup", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    const previous = featureStore.get("setup") || {};
    const body = request.body || {};
    const value = {
      completed: body.completed === true,
      remote: ["wireguard", "tailscale", "cloudflare", "local", "vpn", "tunnel", "proxy", "direct", "noyau-home"].includes(body.remote) ? body.remote : previous.remote || null,
      audience: ["solo", "team"].includes(body.audience) ? body.audience : previous.audience || null,
      // Écrans passés avec « Plus tard » : l'assistant les repropose depuis Réglages.
      skipped: Array.isArray(body.skipped) ? [...new Set(body.skipped.filter((step) => SETUP_STEP_IDS.includes(step)))] : previous.skipped || [],
    };
    await featureStore.set("setup", value);
    response.json({ setup: value });
  } catch (error) { next(error); }
});

app.get("/api/config/core-agent", (request, response) => {
  const core = Object.entries(store.all()).find(([, session]) => session.core);
  response.set("Cache-Control", "no-store").json({ enabled: coreAgentEnabled(), agent: core ? { id: core[0], name: core[1].name || null } : null, admin: isAdminRequest(request) });
});
app.put("/api/config/core-agent", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    await featureStore.set("core-agent", { enabled: request.body?.enabled !== false });
    await applyCoreAgent();
    const core = Object.entries(store.all()).find(([, session]) => session.core);
    response.json({ enabled: coreAgentEnabled(), agent: core ? { id: core[0], name: core[1].name || null } : null });
  } catch (error) { next(error); }
});

// Widgets de l'accueil que l'administrateur autorise pour tous les profils ; chacun choisit ensuite les siens.
app.put("/api/config/home-widgets", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Seul un administrateur peut masquer des widgets pour tous." });
    const current = cleanAllowedWidgets(featureStore.get("homeWidgets"));
    const homeWidgets = cleanAllowedWidgets({ ...current, ...Object.fromEntries(Object.entries(request.body?.homeWidgets || {}).filter(([, value]) => typeof value === "boolean")) });
    await featureStore.set("homeWidgets", homeWidgets);
    response.json({ homeWidgets });
  } catch (error) {
    next(error);
  }
});

// Administration > Plugins et modules : état de l'instance (et non de l'admin qui regarde) et rôles.
app.get("/api/config/modules", (request, response) => {
  if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
  response.json({ modules: profileModules(request), instance: resolveModules(featureStore.get("modules")), roles: featureStore.get("moduleRoles") || {} });
});
app.put("/api/config/modules", async (request, response, next) => {
  try {
    // Reglage de toute l'instance: reserve au profil principal.
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Seul un administrateur peut changer les modules." });
    const requested = request.body?.modules || {};
    // Calendrier, Courses et Budget : l'interrupteur historique pilote désormais leur plugin.
    const core = {};
    for (const [module, enabled] of Object.entries(requested)) if (typeof enabled !== "boolean" || !await plugins.setLegacy(module, enabled)) core[module] = enabled;
    await featureStore.set("modules", sanitizeModules(core, resolveModules(featureStore.get("modules"))));
    if (request.body?.roles) await featureStore.set("moduleRoles", sanitizeModuleRoles(request.body.roles, featureStore.get("moduleRoles") || {}));
    response.json({ modules: profileModules(request), instance: resolveModules(featureStore.get("modules")), roles: featureStore.get("moduleRoles") || {} });
  } catch (error) {
    next(error);
  }
});

app.post("/api/presence", (request, response) => {
  const deviceId = String(request.body?.deviceId || "").slice(0, 64);
  const sessionId = validSessionId(String(request.body?.sessionId || "")) ? request.body.sessionId : null;
  presence.update(request.profile.id, deviceId, sessionId, request.body?.visible !== false);
  // Ecran distant ouvert = quelqu'un lit. Le kiosque local reste allume sans personne devant: il ne compte pas.
  if (request.body?.visible !== false && !loopbackRequest(request)) powerService.touchClient();
  response.status(204).end();
});

app.get("/api/profiles", (request, response) => {
  // Un utilisateur voit les autres comptes pour partager avec eux et copier leur apparence, sans leurs chemins ni autres reglages.
  const admin = isAdminRequest(request);
  const profiles = profileService.list().map((profile) => (admin || profile.id === request.profile.id ? profile : { id: profile.id, name: profile.name, theme: profile.theme, appearance: profile.appearance, primary: profile.primary, role: profile.role, disabled: profile.disabled, avatarUrl: profile.avatarUrl }));
  response.json({ profiles, activeProfileId: request.profile.id, primaryProfileId, isAdmin: admin });
});

app.post("/api/profiles", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    const profile = await profileService.create(request.body);
    await ensureProfileRuntime(profile.id);
    await adminAudit.record({ actorId: request.profile.id, action: "user.create", targetId: profile.id, details: { name: profile.name, role: profile.role } });
    response.status(201).json({ profile });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/profiles/:id", async (request, response, next) => {
  try {
    if (request.profile.id !== request.params.id && !isAdminRequest(request)) {
      throw new Error("Bascule sur profil avant modification.");
    }
    const self = request.profile.id === request.params.id;
    // The Todo file is read and written by the server as is: a member pointing it elsewhere would open another account's list or any host file.
    const current = profileService.get(request.params.id) || {};
    const wantedFile = request.body?.todoFile === undefined ? current.todoFile : String(request.body.todoFile || "").trim() ? path.resolve(String(request.body.todoFile).trim()) : profileService.profileTodoFile(request.params.id);
    const wantedMount = request.body?.todoMountUri === undefined ? current.todoMountUri || null : String(request.body.todoMountUri || "").trim() || null;
    const movesTodo = wantedFile !== current.todoFile || wantedMount !== (current.todoMountUri || null);
    if (movesTodo && (!isAdminRequest(request) || request.agentSessionId || request.apiTokenId)) return response.status(403).json({ error: "Seul un administrateur choisit le fichier Todo d'un compte." });
    const changesPassword = request.body?.password !== undefined;
    const passwordRefused = changesPassword && (passwordChangeRefused(request.params.id, request.body.password, self) || await ownPasswordUnconfirmed(request, self));
    if (passwordRefused) return response.status(passwordRefused[0]).json(passwordRefused[1]);
    const profile = await profileService.update(request.params.id, request.body);
    if (changesPassword && self) await signOutEverywhere(request.params.id, { except: request.loginSessionId || "-" });
    resetProfileTodo(profile.id);
    response.json({ profile });
  } catch (error) {
    next(error);
  }
});

// Compte retiré partout : accès, jetons, automatisations et données liées ; le dossier du profil reste sur le disque.
async function removeProfileEverywhere(id, { actorId, action }) {
  const removed = profileService.getPublic(id);
  await profileService.remove(id);
  await apiTokens.revokeProfile(id);
  await gateway.keys.revokeProfile(id);
  await gateway.policy.forgetProfile(id);
  await automations.removeProfile(id);
  await notes.removeProfile(id);
  await onenote.removeProfile(id);
  await obsidian.removeProfile(id);
  await reminders.removeProfile(id);
  await gitAccounts.removeProfile(id);
  await jiraAccounts.removeProfile(id);
  await invitations.revoke(id);
  await profileActivity.forget(id);
  await profileAvatars.remove(id);
  await adminAudit.record({ actorId, action, targetId: id, details: { name: removed?.name } });
}

app.delete("/api/profiles/:id", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    await removeProfileEverywhere(request.params.id, { actorId: request.profile.id, action: "user.remove" });
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Profile photo: same rights as editing the profile (oneself, or an admin for another account); any signed-in account sees it, as it sees the name.
async function sendAvatar(request, response, profile) {
  const file = profile.avatarVersion ? await profileAvatars.thumbnail(profile.id, request.query.s) : null;
  if (!file) return response.status(404).end();
  response.setHeader("Cache-Control", request.query.v === profile.avatarVersion ? "private, max-age=31536000, immutable" : "private, no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.vary("Cookie"); response.vary("Authorization");
  response.sendFile(file, { dotfiles: "allow", headers: { "Content-Type": "image/webp" } });
}

function avatarEditable(request) {
  return request.profile.id === request.params.id || isAdminRequest(request);
}

app.get("/api/profiles/:id/avatar", async (request, response, next) => {
  try {
    const profile = profileService.getPublic(request.params.id);
    if (!profile) return response.status(404).end();
    await sendAvatar(request, response, profile);
  } catch (error) {
    next(error);
  }
});

const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: AVATAR_MAX_BYTES, files: 1, fields: 0 } });
app.post("/api/profiles/:id/avatar", (request, response, next) => {
  if (!avatarEditable(request)) return response.status(403).json({ error: "Seul ce compte ou un administrateur change sa photo." });
  if (!profileService.get(request.params.id)) return response.status(404).json({ error: "Profil introuvable." });
  avatarUpload.single("avatar")(request, response, async (error) => {
    try {
      if (error) throw Object.assign(new Error(error.code === "LIMIT_FILE_SIZE" ? "Image trop lourde (5 Mo au plus)." : "Envoi invalide."), { statusCode: error.code === "LIMIT_FILE_SIZE" ? 413 : 400 });
      await profileAvatars.save(request.params.id, request.file?.buffer);
      const profile = await profileService.setAvatarVersion(request.params.id, Date.now().toString(36));
      if (request.profile.id !== request.params.id) await adminAudit.record({ actorId: request.profile.id, action: "user.avatar-set", targetId: request.params.id });
      response.json({ profile, avatarUrl: profile.avatarUrl });
    } catch (reason) {
      next(reason);
    }
  });
});

app.delete("/api/profiles/:id/avatar", async (request, response, next) => {
  try {
    if (!avatarEditable(request)) return response.status(403).json({ error: "Seul ce compte ou un administrateur retire sa photo." });
    if (!profileService.get(request.params.id)) return response.status(404).json({ error: "Profil introuvable." });
    await profileAvatars.remove(request.params.id);
    const profile = await profileService.setAvatarVersion(request.params.id, null);
    if (request.profile.id !== request.params.id) await adminAudit.record({ actorId: request.profile.id, action: "user.avatar-remove", targetId: request.params.id });
    response.json({ profile, avatarUrl: null });
  } catch (error) {
    next(error);
  }
});

// Un admin ne choisit pas le mot de passe d'un compte déjà actif (il pourrait s'y connecter) : il envoie un lien de réinitialisation.
// Seul le compte principal peut rester sans mot de passe (la clé de secours de la machine l'ouvre).
function passwordChangeRefused(profileId, password, self) {
  const target = profileService.get(profileId);
  if (!target) return [404, { error: "Profil introuvable." }];
  if (!self && target.passwordHash) return [403, { error: "Ce compte a déjà un mot de passe : envoie-lui plutôt un lien de réinitialisation.", code: "use-reset-link" }];
  if (!String(password ?? "").trim() && !target.primary) return [400, { error: "Un mot de passe est requis pour ce compte.", code: "password-required" }];
  return null;
}

// Changing or clearing one's own password needs the current one: a stolen session cookie must not become a permanent takeover.
const passwordConfirmThrottle = createLoginThrottle({ limit: 5 });
async function ownPasswordUnconfirmed(request, self) {
  if (!self) return null;
  if (request.agentSessionId || request.apiTokenId) return [403, { error: "Un agent ou un jeton d'API ne change pas le mot de passe du compte." }];
  const target = profileService.get(request.params.id);
  if (!target?.passwordHash) return null;
  const key = `password-change:${target.id || request.params.id}`;
  const retry = passwordConfirmThrottle.retryAfter(key);
  if (retry) return [429, { error: "Trop de tentatives. Réessaie plus tard.", retryAfter: retry }];
  const current = String(request.body?.currentPassword || "");
  if (current && await verifyPasswordAsync(current, target.passwordHash, target.passwordSalt)) { passwordConfirmThrottle.clear(key); return null; }
  passwordConfirmThrottle.fail(key);
  return [403, { error: current ? "Mot de passe actuel incorrect." : "Indique ton mot de passe actuel pour le changer.", code: "current-password-required" }];
}

app.post("/api/profiles/:id/password", async (request, response, next) => {
  try {
    if (request.profile.id !== request.params.id && !isAdminRequest(request)) {
      throw new Error("Bascule sur profil avant modification du mot de passe.");
    }
    const { password } = request.body || {};
    const self = request.profile.id === request.params.id;
    const refused = passwordChangeRefused(request.params.id, password, self) || await ownPasswordUnconfirmed(request, self);
    if (refused) return response.status(refused[0]).json(refused[1]);
    const profile = await profileService.setPassword(request.params.id, password);
    if (self) await signOutEverywhere(request.params.id, { except: request.loginSessionId || "-" });
    if (!self) await adminAudit.record({ actorId: request.profile.id, action: password ? "user.password-reset" : "user.password-clear", targetId: request.params.id });
    response.json({ profile });
  } catch (error) {
    next(error);
  }
});

app.post("/api/system/display/sleep", async (request, response, next) => {
  if (!loopbackRequest(request)) return response.status(403).json({ error: "Commande écran disponible uniquement depuis ce PC." });
  try {
    await execFileAsync("/usr/bin/xset", ["-display", process.env.DISPLAY || ":0", "dpms", "force", "off"], { timeout: 5000 });
    response.json({ ok: true });
  } catch (error) {
    next(new Error(`Mise en veille écran impossible: ${error.message}`));
  }
});

app.post("/api/system/activity", (_request, response) => {
  powerService.touchActivity();
  if (powerService.canWakeOnActivity()) {
    powerService.wakeUp().catch((error) => console.warn(`Réveil auto sur activité échoué: ${error.message}`));
  }
  response.json({ ok: true, active: true });
});

app.get("/api/system/hardware", async (_request, response, next) => {
  try {
    response.json(await heavyReads.get("hardware", () => hardwareService.read(), { fresh: 4000, maxStale: 120_000 }));
  } catch (error) {
    next(error);
  }
});

// Command lines and folders of other accounts' processes carry paths, prompts and sometimes keys: a member sees names only.
function memberResources(snapshot) {
  const names = (list) => (list || []).map((proc) => ({ ...proc, command: proc.name }));
  return {
    ...snapshot,
    topCpu: names(snapshot.topCpu), topMemory: names(snapshot.topMemory), topSwap: names(snapshot.topSwap),
    agents: (snapshot.agents || []).map((agent) => (agent.kind === "external" ? { ...agent, command: null, projectName: null, killable: false } : agent)),
  };
}

function resourceSessions(profileId) {
  return Object.entries(store.all ? store.all() : {}).map(([id, value]) => {
    if (!sessionVisible(profileId, id)) return { id, name: "Agent privé", killable: false };
    return {
      id,
      name: value?.name || id,
      projectName: value?.projectId ? projects.get(value.projectId)?.name || null : null,
      assistant: value?.assistant || null,
      killable: sessionOwned(profileId, id) && !value?.core,
    };
  });
}

async function listPanePids(sessionId) {
  const { stdout } = await tmux.run(["list-panes", "-s", "-t", `=${sessionId}:`, "-F", "#{pane_pid}"]).catch(() => ({ stdout: "" }));
  return stdout.split("\n").map(Number).filter((pid) => pid > 1);
}

// TERM puis KILL sur ce qui survit; le serveur Noyau et sa lignee ne sont jamais vises.
async function terminateProcesses(pids) {
  const protectedPids = ancestors(await processTable(), process.pid);
  const targets = [...pids].filter((pid) => pid > 1 && !protectedPids.has(pid));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const pid of targets) { try { process.kill(pid, "SIGTERM"); } catch {} }
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const survivors = targets.filter(alive);
  for (const pid of survivors) { try { process.kill(pid, "SIGKILL"); } catch {} }
  return { signalled: targets.length, forced: survivors.length };
}

app.get("/api/system/resources", async (request, response, next) => {
  try {
    const snapshot = await heavyReads.get(`resources|${request.profile.id}`, () => systemResources.read({ sessions: resourceSessions(request.profile.id) }), { fresh: 5000, maxStale: 60_000 });
    response.json(isAdminRequest(request) ? snapshot : memberResources(snapshot));
  } catch (error) {
    next(error);
  }
});

// Confie l'analyse a un agent dedie: il diagnostique librement mais doit demander avant tout arret.
// Liste tous les dossiers de la machine: réservé au profil administrateur.
app.get("/api/system/storage", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Détail du stockage réservé aux administrateurs." });
    response.set("Cache-Control", "no-store").json(await storageUsage.view({ refresh: request.query.refresh === "1" }));
  } catch (error) { next(error); }
});

// Storage retention: every profile sees and sets its own data; machine-wide categories are for admins.
const storageScope = (request) => ({ profileId: request.profile.id, admin: isAdminRequest(request) });
app.get("/api/storage/maintenance", async (request, response, next) => {
  try { response.set("Cache-Control", "no-store").json(await storageMaintenance.view(storageScope(request))); } catch (error) { next(error); }
});
app.put("/api/storage/maintenance", async (request, response, next) => {
  try {
    const scope = storageScope(request);
    const { key, enabled, days, keep, auto } = request.body || {};
    const category = key ? STORAGE_CATEGORIES.find((item) => item.key === key) : null;
    if (key && !category) return response.status(400).json({ error: "Catégorie inconnue." });
    if ((auto !== undefined || category?.scope === "machine") && !scope.admin) return response.status(403).json({ error: "Réservé aux administrateurs." });
    await storageMaintenance.update({ key, enabled, days, keep, auto, profileId: scope.profileId });
    response.json(await storageMaintenance.view(scope));
  } catch (error) { if (/inconnue|invalide/.test(error.message)) return response.status(400).json({ error: error.message }); next(error); }
});
app.post("/api/storage/maintenance/preview", async (request, response, next) => {
  try { response.set("Cache-Control", "no-store").json(await storageMaintenance.plan({ ...storageScope(request), samples: true })); } catch (error) { next(error); }
});
app.post("/api/storage/maintenance/run", async (request, response, next) => {
  try {
    const scope = storageScope(request);
    const keys = Array.isArray(request.body?.keys) ? request.body.keys.map(String).filter((key) => STORAGE_CATEGORIES.some((item) => item.key === key)) : null;
    const run = await storageMaintenance.run({ keys, admin: scope.admin, profileIds: [scope.profileId], profileId: scope.profileId });
    if (scope.admin) await adminAudit.record({ actorId: scope.profileId, action: "storage.cleanup", targetId: null, details: { categories: run.categories.filter((item) => item.done).map((item) => item.key) } }).catch(() => {});
    response.json({ run: storageMaintenance.publicRun(run, scope), view: await storageMaintenance.view(scope) });
  } catch (error) { next(error); }
});

app.post("/api/system/resources/optimize", async (request, response, next) => {
  try {
    const raw = await systemResources.read({ sessions: resourceSessions(request.profile.id) });
    const snapshot = isAdminRequest(request) ? raw : memberResources(raw);
    const prompt = request.body?.focus === "swap" ? swapPrompt(snapshot) : optimizationPrompt(snapshot);
    const agents = await agentCommunication.list({ profileId: request.profile.id });
    const existing = agents.find((agent) => agent.name === OPTIMIZER_AGENT_NAME);
    if (existing) {
      await agentCommunication.send(existing.id, { message: `Nouvel instantané à analyser.\n\n${prompt}`, callerName: "Tableau de bord", profileId: request.profile.id });
      return response.json({ agentId: existing.id, reused: true });
    }
    // Sans rootPath, path.resolve("") vaut le cwd (= root): il faut l'exclure sinon le premier projet sans dossier gagne.
    const profileProjects = Object.entries(projects.all ? projects.all() : {}).filter(([, project]) => project.profileId === request.profile.id);
    const noyauProject = profileProjects.find(([, project]) => project.rootPath && path.resolve(project.rootPath) === root)
      || profileProjects.find(([, project]) => project.name?.trim().toLowerCase() === "noyau");
    const result = await agentCommunication.create({
      name: OPTIMIZER_AGENT_NAME,
      assistant: "claude",
      projectId: noyauProject?.[0] || null,
      cwd: os.homedir(),
      prompt,
      description: "Analyse CPU/GPU/RAM et propose des optimisations, sans rien arrêter sans confirmation.",
      callerName: "Tableau de bord",
      profileId: request.profile.id,
    });
    response.status(201).json({ agentId: result.agent.id, reused: false });
  } catch (error) {
    next(error);
  }
});

// Libere la RAM: archive la session Noyau (restaurable) puis tue tout son arbre de processus,
// y compris ce qui s'est detache de tmux. Une session hors Noyau est simplement tuee.
app.post("/api/system/resources/kill", async (request, response, next) => {
  try {
    const sessionId = request.body?.sessionId ? String(request.body.sessionId) : null;
    const pid = Number(request.body?.pid) || null;
    if (sessionId) {
      assertSessionOwned(request.profile.id, sessionId);
      const current = store.get(sessionId);
      if (!current) throw new Error("Session Noyau introuvable.");
      if (current.core) throw new Error("Agent de base du Noyau: non archivable.");
      const { kill, spared } = await sessionProcesses(await processTable(), sessionId, await listPanePids(sessionId));
      const archived = await archiveSession(sessionId, current);
      const result = await terminateProcesses(kill);
      return response.json({ archived: Boolean(archived), name: current.name, spared, ...result });
    }
    if (pid) {
      // Un processus hors Noyau n'a pas de propriétaire connu : seul un admin peut l'arrêter.
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Arrêter un processus de la machine est réservé aux administrateurs." });
      const table = await processTable();
      const proc = table.get(pid);
      if (!proc || !AGENT_BINARY.test(proc.name)) throw new Error("Processus introuvable ou pas une session IA.");
      const panePids = new Set((await systemResources.listPanes()).map((pane) => pane.pid));
      if ([...ancestors(table, pid)].some((p) => panePids.has(p))) throw new Error("Session gérée par Noyau: archive-la via son agent.");
      const result = await terminateProcesses(descendants(table, [pid]));
      return response.json({ archived: false, name: proc.name, ...result });
    }
    throw new Error("sessionId ou pid requis.");
  } catch (error) {
    next(error);
  }
});

app.get("/api/system/power", async (_request, response, next) => {
  try {
    response.json(await powerService.getStatus());
  } catch (error) {
    next(error);
  }
});

function primaryProfileOnly(request, response, next) {
  if (!isAdminRequest(request)) return response.status(403).json({ error: "Commande réservée aux administrateurs." });
  next();
}


app.post("/api/system/power/sleep", primaryProfileOnly, async (request, response) => {
  try {
    const force = request.body?.force === true;
    const result = await powerService.enterSleep({ force });
    response.json(result);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/system/power/wake", primaryProfileOnly, async (_request, response) => {
  try {
    const result = await powerService.wakeUp();
    response.json(result);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.patch("/api/system/power/schedule", primaryProfileOnly, async (request, response) => {
  try {
    const schedule = await powerService.updateSchedule(request.body || {});
    response.json({ schedule });
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

// Settings > Administration: is the isolated agent user on, and are its tmux server and runner reachable. Names and paths only.
app.get("/api/system/agent-user", primaryProfileOnly, async (_request, response) => {
  const status = await agentUserStatus(agentUser, { tmuxCheck: agentIsolation && !agentIsolation.blocked ? () => tmux.run(["display-message", "-p", "ok"]) : null });
  response.json({ ...status, enableCommand: `sudo ${path.join(root, "scripts", "enable-agent-user.sh")}`, disableCommand: `sudo ${path.join(root, "scripts", "enable-agent-user.sh")} --disable` });
});

app.get("/api/system/ssh-key", primaryProfileOnly, async (_request, response) => {
  try {
    const authKeysPath = path.join(os.homedir(), ".ssh", "authorized_keys");
    let count = 0;
    try {
      const content = await fs.readFile(authKeysPath, "utf8");
      count = content.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length;
    } catch {}
    response.json({ count, user: os.userInfo().username, host: os.hostname() });
  } catch (error) {
    response.status(500).json({ error: error.message });
  }
});

app.post("/api/system/ssh-key", primaryProfileOnly, async (request, response) => {
  try {
    const rawKey = String(request.body?.publicKey || "").trim();
    if (!rawKey) return response.status(400).json({ error: "Clé publique SSH requise." });

    const validPrefixes = [
      "ssh-ed25519",
      "ssh-rsa",
      "ecdsa-sha2-nistp256",
      "ecdsa-sha2-nistp384",
      "ecdsa-sha2-nistp521",
      "sk-ssh-ed25519@openssh.com",
      "sk-ecdsa-sha2-nistp256@openssh.com",
    ];
    const lines = rawKey.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
    const validKeys = [];
    for (const line of lines) {
      const parts = line.split(/\s+/);
      if (parts.length >= 2 && validPrefixes.includes(parts[0])) {
        validKeys.push(line);
      }
    }
    if (!validKeys.length) {
      return response.status(400).json({
        error: "Format de clé SSH invalide. La clé doit commencer par ssh-ed25519, ssh-rsa, ecdsa-sha2-nistp...",
      });
    }

    const sshDir = path.join(os.homedir(), ".ssh");
    const authKeysPath = path.join(sshDir, "authorized_keys");
    await fs.mkdir(sshDir, { recursive: true, mode: 0o700 });

    let existingContent = "";
    try {
      existingContent = await fs.readFile(authKeysPath, "utf8");
    } catch {}

    const existingLines = existingContent.split("\n").map((l) => l.trim()).filter(Boolean);
    const added = [];
    for (const k of validKeys) {
      const kParts = k.split(/\s+/);
      const isAlreadyPresent = existingLines.some((existing) => {
        const eParts = existing.split(/\s+/);
        return eParts[0] === kParts[0] && eParts[1] === kParts[1];
      });
      if (!isAlreadyPresent) {
        added.push(k);
      }
    }

    if (added.length) {
      const newContent = (existingContent.trimEnd() ? existingContent.trimEnd() + "\n" : "") + added.join("\n") + "\n";
      await fs.writeFile(authKeysPath, newContent, { mode: 0o600 });
      await fs.chmod(authKeysPath, 0o600).catch(() => {});
    }

    response.json({ ok: true, added: added.length, total: existingLines.length + added.length });
  } catch (error) {
    response.status(500).json({ error: error.message });
  }
});

app.get("/api/weather", async (request, response, next) => {
  try {
    const asked = request.query.latitude !== undefined || request.query.longitude !== undefined;
    // Sans geolocalisation (http en local, permission refusee sur iOS) on repart de la derniere
    // position connue, sinon de la position configuree au service.
    // The last position is one person's location: each account keeps its own (the primary keeps the legacy key).
    const weatherKey = request.profile.id === primaryProfileId ? "weather" : `weather:${request.profile.id}`;
    const fallback = providerState.get(weatherKey) || {
      latitude: Number(process.env.NOYAU_WEATHER_LATITUDE),
      longitude: Number(process.env.NOYAU_WEATHER_LONGITUDE),
    };
    // About 1 km: enough for the weather, and neither stored nor sent to Open-Meteo more precisely.
    const coarse = (value) => Math.round(Number(value) * 100) / 100;
    const latitude = coarse(asked ? request.query.latitude : fallback.latitude);
    const longitude = coarse(asked ? request.query.longitude : fallback.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      // Aucune position connue : réponse vide, l'accueil n'affiche simplement pas la météo.
      return asked ? response.status(400).json({ error: "Position météo inconnue." }) : response.json({ unavailable: true });
    }
    if (asked) await providerState.set(weatherKey, { latitude, longitude, updatedAt: new Date().toISOString() });
    const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
    const cached = weatherCache.get(key);
    if (cached && Date.now() - cached.cachedAt < 10 * 60 * 1000) return response.json(cached.payload);
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", latitude.toFixed(2));
    url.searchParams.set("longitude", longitude.toFixed(2));
    url.searchParams.set("current", "temperature_2m,apparent_temperature,weather_code,is_day");
    url.searchParams.set("timezone", "auto");
    const upstream = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!upstream.ok) throw new Error(`Météo indisponible (${upstream.status}).`);
    const data = await upstream.json();
    if (!Number.isFinite(data.current?.temperature_2m)) throw new Error("Réponse météo invalide.");
    const payload = {
      temperature: data.current.temperature_2m,
      apparentTemperature: data.current.apparent_temperature,
      code: data.current.weather_code,
      isDay: data.current.is_day === 1,
      retrievedAt: new Date().toISOString(),
    };
    weatherCache.set(key, { cachedAt: Date.now(), payload });
    if (weatherCache.size > 100) weatherCache.delete(weatherCache.keys().next().value);
    response.json(payload);
  } catch (error) {
    next(error);
  }
});

app.get("/api/finance", (request, response, next) => {
  try {
    response.json(financePayload(request.profile.id, request.query.month || currentMonthParis()));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/finance/settings", async (request, response, next) => {
  try {
    await request.profileRuntime.financeService.updateSettings(request.body);
    response.json(financePayload(request.profile.id, request.body?.month || currentMonthParis()));
  } catch (error) {
    next(error);
  }
});

app.post("/api/finance/modules", async (request, response, next) => {
  try {
    const module = await request.profileRuntime.financeService.addModule(request.body);
    response.status(201).json({ module });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/finance/modules/:id", async (request, response, next) => {
  try {
    response.json({ module: await request.profileRuntime.financeService.updateModule(request.params.id, request.body) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/finance/modules/:id", async (request, response, next) => {
  try {
    await request.profileRuntime.financeService.removeModule(request.params.id);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post("/api/finance/transactions", async (request, response, next) => {
  try {
    const transaction = await request.profileRuntime.financeService.addTransaction(request.body);
    response.status(201).json({ transaction });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/finance/transactions/:id", async (request, response, next) => {
  try {
    await request.profileRuntime.financeService.assignTransactionAsset(request.params.id, request.body?.assetId || null);
    response.json({ finance: financePayload(request.profile.id, request.body?.month || currentMonthParis()) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/finance/transactions/categorize", async (request, response, next) => {
  try {
    const month = request.body?.all ? null : request.body?.month || currentMonthParis();
    const result = await request.profileRuntime.financeService.categorizeTransactions({ force: Boolean(request.body?.force), month });
    response.json({ result, finance: financePayload(request.profile.id, request.body?.month || currentMonthParis()) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/finance/transactions/:id", async (request, response, next) => {
  try {
    await request.profileRuntime.financeService.removeTransaction(request.params.id);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get("/api/finance/banking/status", (request, response) => {
  response.json(request.profileRuntime.enableBanking.status());
});

app.patch("/api/finance/banking/config", async (request, response, next) => {
  try {
    const status = await request.profileRuntime.enableBanking.saveConfig(request.body);
    request.profileRuntime.financeService.setAggregatorConfigured(true);
    const application = await request.profileRuntime.enableBanking.verify();
    response.json({ status, application });
  } catch (error) {
    next(error);
  }
});

app.get("/api/finance/banking/institutions", async (request, response, next) => {
  try {
    response.json({ institutions: await request.profileRuntime.enableBanking.institutions() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/finance/banking/connect", async (request, response, next) => {
  try {
    response.json(await request.profileRuntime.enableBanking.begin(request.body));
  } catch (error) {
    next(error);
  }
});

app.post("/api/finance/banking/sync", async (request, response, next) => {
  try {
    const result = await request.profileRuntime.enableBanking.sync(request.body?.bankId || null);
    const month = request.body?.month || currentMonthParis();
    let categorization;
    try {
      categorization = await request.profileRuntime.financeService.categorizeTransactions({ month });
    } catch (error) {
      categorization = { error: error.message };
    }
    response.json({ result, categorization, finance: financePayload(request.profile.id, month), banking: request.profileRuntime.enableBanking.status() });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/finance/banking/connections/:bankId", async (request, response, next) => {
  try {
    await request.profileRuntime.enableBanking.disconnect(request.params.bankId);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post("/api/quotas/refresh", async (request, response, next) => {
  try {
    const entries = [["claude", claudeQuota.refresh()], ["antigravity", antigravityQuota.refresh()], ["codex", codexQuota.refresh()]];
    if (request.profile.id === primaryProfileId) entries.push(["claudeAccounts", claudeAccountQuotas.refresh()]);
    const settled = await Promise.allSettled(entries.map(([, promise]) => promise));
    const refreshed = Object.fromEntries(settled.map((result, index) => {
      const provider = entries[index][0];
      if (result.status === "fulfilled") return [provider, { ok: true, source: result.value?.source || "live" }];
      console.error(`Quota ${provider}: ${result.reason?.message || "échec"}`);
      return [provider, { ok: false, error: result.reason?.message || "Relevé impossible." }];
    }));
    void quotaNotifier.check().catch(() => {});
    const codex = providerState.get("codex");
    response.json({
      quotas: {
        codex: codex?.windows?.length
          ? refreshExpiredQuota({ remainingPercent: codex.windows[0].remainingPercent, resetsAt: codex.windows[0].resetsAt, windowMinutes: codex.windows[0].windowMinutes, windows: codex.windows, plan: codex.plan || null, updatedAt: codex.updatedAt, source: codex.source })
          : null,
        claude: refreshExpiredQuota(providerState.get("claude")) || null,
        claudeAccounts: request.profile.id === primaryProfileId ? claudeAccountQuotas.view() : [],
        antigravity: withHostManualPlan("antigravity", refreshExpiredQuota(providerState.get("antigravity")) || null),
      },
      refreshed,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/finance/insights", (request, response) => {
  const month = request.query.month || currentMonthParis();
  const cached = providerState.get(request.profile.primary ? "finance-insights" : `finance-insights:${request.profile.id}`);
  response.json(cached?.month === month ? cached : { month, insights: [], headline: "", generatedAt: null, provider: null });
});

app.post("/api/finance/insights", async (request, response, next) => {
  try {
    const month = request.body?.month || currentMonthParis();
    const result = await financeAdvisor.insights({ month, payload: financePayload(request.profile.id, month) });
    const payload = { ...result, month, provider: financeAdvisor.lastProvider, generatedAt: new Date().toISOString() };
    await providerState.set(request.profile.primary ? "finance-insights" : `finance-insights:${request.profile.id}`, payload);
    response.json(payload);
  } catch (error) {
    next(error);
  }
});

app.post("/api/finance/agent/message", async (request, response, next) => {
  try {
    const month = request.body?.month || currentMonthParis();
    const result = await request.profileRuntime.financeService.financeAgent(request.body?.message, month);
    response.json(result);
    void push.send({ title: "Agent finances · Réponse prête", body: result.reply.slice(0, 180), tag: `finance-agent-${request.profile.id}`, url: `/?view=finance-agent&profile=${encodeURIComponent(request.profile.id)}` }, request.profile.id).catch((error) => console.error(`Notification finances: ${error.message}`));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/finance/recurring/:id", async (request, response, next) => {
  try {
    await request.profileRuntime.financeService.removeRecurring(request.params.id);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post("/api/hooks/claude-statusline", async (request, response, next) => {
  try {
    // La taille réelle de la fenêtre change selon le modèle : seul Claude Code la connaît.
    const contextWindow = Number(request.body?.context_window?.context_window_size);
    const statusSession = request.body?.session_id;
    const managedId = request.get("x-noyau-session-id");
    const managed = managedId && validSessionId(managedId) ? store.get(managedId) : null;
    if (managedId && (!managed || !statusSession || managed.agentSessionId !== statusSession)) return response.status(204).end();
    const bound = statusSession ? Object.entries(store.all()).find(([, entry]) => entry?.agentSessionId === statusSession) : null;
    if (contextWindow > 0 && statusSession) {
      if (bound && bound[1].claudeContextWindow !== contextWindow) await store.set(bound[0], { ...store.get(bound[0]), claudeContextWindow: contextWindow });
    }
    const quota = request.agentSessionId ? null : parseClaudeRateLimits(request.body?.rate_limits);
    if (quota) {
      const key = claudeStatusQuotaKey(managed, bound?.[1]);
      if (!key) return response.status(204).end();
      // The status line carries no plan: keep the one read with the last usage poll.
      const plan = providerState.get(key)?.plan;
      await providerState.set(key, { ...quota, source: "statusline-live", ...(plan ? { plan } : {}) });
      if (key === "claude") void quotaNotifier.check().catch(() => {});
    }
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get("/api/projects", (request, response) => {
  const entries = Object.entries(scopedProjects(request.profile.id));
  const list = sortProjects(entries, projectOrderStore.get(request.profile.id)?.ids).map(([id, project]) => projectPayload(id, project, request.profile.id));
  response.json({ projects: list });
});

app.patch("/api/projects/order", async (request, response, next) => {
  try {
    const entries = Object.entries(scopedProjects(request.profile.id));
    const ids = normalizeProjectOrder(entries.map(([id]) => id), request.body?.ids);
    if (ids.length > 200 || ids.some((id) => !PROJECT_PATTERN.test(id))) throw new Error("Ordre projets invalide.");
    await projectOrderStore.set(request.profile.id, { ids, updatedAt: new Date().toISOString() });
    response.json({ projects: sortProjects(entries, ids).map(([id, project]) => projectPayload(id, project, request.profile.id)) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects", async (request, response, next) => {
  try {
    const id = `project-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
    const project = await projectInput(request.body, { profileId: request.profile.id, createdAt: new Date().toISOString() });
    await projects.set(id, project);
    response.status(201).json({ project: projectPayload(id, project, request.profile.id) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/voice", async (request, response, next) => {
  try {
    if (voiceOwner && voiceOwner !== request.profile.id && voiceBusy()) return response.json({ enabled: false, listening: false, busy: true, installed: await voiceService.installed() });
    response.json({ ...voiceService.state(), installed: await voiceService.installed() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/voice/start", async (request, response, next) => {
  try {
    claimVoice(request.profile.id);
    response.json({ ...(await voiceService.start()), installed: await voiceService.installed() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/voice/stop", async (request, response, next) => {
  try {
    claimVoice(request.profile.id);
    response.json(voiceService.stop());
  } catch (error) {
    next(error);
  }
});

// Utile sans parler: rejoue une phrase comme si le micro l'avait entendue.
app.post("/api/voice/dictation", async (request, response, next) => {
  try {
    const sessionId = String(request.body?.sessionId || "");
    const enabled = request.body?.enabled !== false;
    if (enabled) assertSessionWritable(request.profile.id, sessionId);
    claimVoice(request.profile.id);
    const language = typeof request.body?.language === "string" ? request.body.language : undefined;
    const state = enabled ? await voiceService.startDictation(sessionId, { language }) : voiceService.stopDictation();
    broadcastVoice({ type: "state", state });
    response.json({ ...state, installed: await voiceService.installed() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/voice/simulate", async (request, response, next) => {
  try {
    claimVoice(request.profile.id);
    const command = await voiceService.handle(String(request.body?.text || ""));
    response.json({ command, state: voiceService.state() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/voice/alias", async (request, response, next) => {
  try {
    claimVoice(request.profile.id);
    await voiceService.loadAliases();
    const aliases = await voiceService.addAlias(request.body?.name, request.body?.heard, request.profile.id);
    response.json({ aliases });
  } catch (error) {
    next(error);
  }
});

app.post("/api/voice/say", async (request, response, next) => {
  try {
    claimVoice(request.profile.id);
    response.json({ spoken: await voiceService.say(request.body?.text) });
  } catch (error) {
    next(error);
  }
});

// Flux d'evenements vocaux: l'interface suit la voix sans interroger le serveur en boucle.
app.get("/api/voice/events", (request, response) => {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const mine = !voiceOwner || voiceOwner === request.profile.id;
  response.write(`data: ${JSON.stringify({ type: "hello", state: mine ? voiceService.state() : { enabled: false, listening: false, busy: true } })}\n\n`);
  voiceClients.set(response, request.profile.id);
  const beat = setInterval(() => { try { response.write(": ping\n\n"); } catch { /* client parti */ } }, 25_000);
  request.on("close", () => { clearInterval(beat); voiceClients.delete(response); });
});

app.get("/api/todos", async (request, response, next) => {
  try {
    const view = await todosView(request.profile);
    response.json({ ...view, storage: request.profile.todoMountUri ? "Markdown · partage réseau" : "Markdown · fichier local" });
  } catch (error) {
    next(new Error(`Vault Obsidian indisponible: ${error.message}`));
  }
});

app.get("/api/todos/unread", async (request, response, next) => {
  try {
    response.json({ unread: await todoUnreadCount(request.profile) });
  } catch (error) {
    next(new Error(`Vault Obsidian indisponible: ${error.message}`));
  }
});

app.get("/api/todos/raw", async (request, response, next) => {
  try {
    const runtime = await ensureProfileRuntime(request.profile.id);
    const raw = await runtime.todoService.readRaw();
    response.json({ raw, storage: request.profile.todoMountUri ? "Markdown · partage réseau" : "Markdown · fichier local" });
  } catch (error) {
    next(new Error(`Vault Obsidian indisponible: ${error.message}`));
  }
});

app.put("/api/todos/raw", async (request, response, next) => {
  try {
    if (typeof request.body?.raw !== "string") throw new Error("Contenu markdown requis.");
    const raw = request.body.raw;
    const runtime = await ensureProfileRuntime(request.profile.id);
    await runtime.todoService.saveRaw(raw);
    const view = await todosView(request.profile);
    response.json({ raw, ...view, storage: request.profile.todoMountUri ? "Markdown · partage réseau" : "Markdown · fichier local" });
  } catch (error) {
    next(error);
  }
});

// Who a task or comment is credited to. A person is always its own profile; an agent token is its session's name;
// only the machine key (local agent CLIs) may name an agent itself.
function todoAuthor(request) {
  const agent = request.body?.authorKind === "agent" || request.body?.kind === "agent";
  const person = { author: request.profile?.name || null, authorId: request.profile?.id || null, kind: "user" };
  if (!agent) return person;
  if (request.agentSessionId) return { author: String(store.get(request.agentSessionId)?.name || "Agent").slice(0, 50), kind: "agent" };
  if (request.apiTokenId) return { author: `MCP · ${request.apiTokenName || "API"}`.slice(0, 50), kind: "agent" };
  if (request.masterAuthenticated) return { author: String(request.body?.author || "Agent").slice(0, 50), kind: "agent" };
  return person;
}

// A rewritten comment list may drop or reword comments, never change who wrote them or when; new entries go to the caller.
function keepCommentAuthors(existing, incoming, caller) {
  const byId = new Map(existing.map((comment) => [comment.id, comment]));
  return incoming.filter((comment) => comment && typeof comment.text === "string").map((comment) => {
    const known = typeof comment.id === "string" ? byId.get(comment.id) : null;
    if (known) return { ...known, text: comment.text };
    return { text: comment.text, ...(caller.author ? { author: caller.author } : {}), ...(caller.kind === "user" && caller.authorId ? { authorId: caller.authorId } : {}), kind: caller.kind };
  });
}

app.post("/api/todos", async (request, response, next) => {
  try {
    const projectId = request.body?.projectId || null;
    assertProjectWritable(request.profile.id, projectId);
    const folderId = request.body?.folderId || null;
    const rawText = String(request.body?.text || "");
    const { correction } = await boardService.settings(request.profile.id);
    const { author, kind } = todoAuthor(request);
    const byAgent = kind === "agent";
    const runtime = await todoRuntime(request.profile, { folderId, projectId });
    let status = request.body?.status || "todo";
    if (status === "review") {
      const { columns } = await boardService.settings(request.profile.id);
      const reviewCol = columns?.find((c) => c.id === "review" || c.kind === "review");
      if (reviewCol && reviewCol.enabled === false) {
        status = "done";
      }
    }
    const sessionId = request.agentSessionId || null;
    // An agent re-filing an open task of the project: the request lands on that task, no duplicate.
    if ((byAgent || sessionId) && rawText.trim() && request.body?.force !== true) {
      const { todos } = await runtime.todoService.list();
      const same = findDuplicate(rawText, todos, { projectId });
      if (same) {
        if (same.text.trim() !== rawText.trim()) await runtime.todoService.addComment(same.id, { text: `Demande proche : ${rawText.trim().slice(0, 300)}`, author, kind });
        const linked = request.body?.start === true && sessionId ? (await taskLifecycle.take(runtime.todoService, runtime.profileId, same, sessionId)).todo : same;
        return response.status(200).json({ todo: linked, linked: true, similarity: same.similarity, ...(await todosView(request.profile)) });
      }
    }
    const start = Boolean(sessionId && (request.body?.start === true || status === "doing"));
    if (start) status = taskStatuses(await boardService.settings(runtime.profileId)).doing || status;
    const projectObj = projectId ? projects.get(projectId) : null;
    const defaultShared = Boolean(projectObj?.shared);
    const assignee = request.body?.assignee || null;
    const isBoth = assignee === "all" || assignee === "both";
    const shared = request.body?.shared !== undefined ? Boolean(request.body.shared) : (isBoth || defaultShared);
    const { todo } = await runtime.todoService.add({
      text: rawText,
      dueDate: request.body?.dueDate || null,
      priority: request.body?.priority !== undefined ? request.body.priority : "medium",
      status,
      projectId,
      folderId,
      kind: byAgent ? "agent" : "user",
      author,
      shared,
      assignee,
      links: { ...(start ? { sessionId } : {}), ...(["bug", "feature", "chore"].includes(request.body?.type) ? { type: request.body.type } : {}) },
    });
    if (!byAgent) {
      await todoSeenService.mark(request.profile.id, todo.id);
    }
    const createdView = await todosView(request.profile);
    // Tickets mode keys the task while building the view: answer with the keyed copy.
    response.status(201).json({ todo: createdView.todos?.find((item) => item.id === todo.id) || todo, ...createdView });

    // Correction LLM en tâche de fond pour un ajout immédiat sans attente
    if (correction && !byAgent && rawText.trim()) {
      (async () => {
        try {
          const corrected = await textCorrector.correct(rawText, { context: "todo" });
          if (corrected && corrected.trim() && corrected.trim() !== rawText.trim()) {
            await runtime.todoService.update(todo.id, { text: corrected.trim() });
          }
        } catch {}
      })();
    }
  } catch (error) {
    next(error);
  }
});

// Tri d'une demande utilisateur par le modele local: cree la tache, ou commente
// celle qui existe deja. Le travail se fait en fond, l'agent n'a rien a porter.
// Une meme demande peut arriver par le hook de l'agent et par le composeur de Noyau.
const triagedPrompts = new Map();
const TRIAGE_MEMORY = 5 * 60_000;

function alreadyTriaged(sessionId, text) {
  const key = `${sessionId || ""}:${text.replace(/\s+/g, " ").trim().slice(0, 400)}`;
  const now = Date.now();
  for (const [entry, at] of triagedPrompts) if (now - at > TRIAGE_MEMORY) triagedPrompts.delete(entry);
  if (triagedPrompts.has(key)) return true;
  triagedPrompts.set(key, now);
  return false;
}

// Ce qui part du composeur de Noyau vaut demande, quel que soit l'agent:
// Codex et Antigravity n'ont pas de hook de prompt, leurs demandes se perdaient.
// /clear, /new ou /compact partis de Noyau : séparateur daté dans le fil de l'agent.
function recordContextMarker(sessionId, text) {
  const latest = store.get(sessionId);
  const marker = latest && contextMarker(latest.assistant, text);
  if (!marker) return;
  Promise.resolve(store.set(sessionId, { ...latest, contextEvents: appendContextEvent(latest.contextEvents, marker) })).catch(() => {});
}

function trackComposerPrompt(sessionId, profileId, text) {
  const session = store.get(sessionId);
  if (!session || session.assistant === "shell" || session.todoTracking === false) return;
  const projectId = session.projectId || null;
  if (projectId && projects.get(projectId)?.todoTracking === false) return;
  const clean = String(text || "").trim();
  if (!clean || clean.startsWith("/") || clean.length > 12000) return;
  if (alreadyTriaged(projectId || sessionId, clean)) return;
  queuePromptTriage(profileService.resolve(profileId), clean, projectId, sessionId);
}

// End of a turn: the session's in-progress tasks follow its git changes; a reply that declares delivered work
// moves a linked task to review and only proposes closing an unlinked one (never closes it).
async function settleTurnTodos(sessionId, metadata, reply) {
  if (metadata?.todoTracking === false || (metadata?.projectId && projects.get(metadata.projectId)?.todoTracking === false)) return;
  const moved = new Set((await taskLifecycle.onTurnEnd(sessionId, metadata)).map((item) => item.id));
  if (!metadata?.projectId || !reply) return;
  const profile = profileService.resolve(metadata.profileId || primaryProfileId);
  const view = await todosView(profile);
  const candidates = autoCloseCandidates(view.todos.filter((todo) => !moved.has(todo.id) && (!todo.sessionId || todo.sessionId === sessionId)), metadata.projectId);
  const finished = await finishedTodos({ todos: candidates, reply }).catch(() => []);
  for (const { id, evidence } of finished) {
    const todo = candidates.find((item) => item.id === id);
    const runtime = await todoRuntime(profile, { todoId: id });
    if (todo?.sessionId === sessionId) {
      const { review } = taskStatuses(await boardService.settings(runtime.profileId));
      await runtime.todoService.addComment(id, { text: `Livré selon la fin du tour : ${evidence}`, author: metadata.name || "Agent", kind: "agent" });
      if (review) await runtime.todoService.update(id, { status: review });
    } else {
      await runtime.todoService.update(id, { proposal: { kind: "done", evidence, by: metadata.name || "Agent" } });
    }
  }
}

const todoTitleKey = (value) => String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const sameTodoTitle = (left, right) => { const a = todoTitleKey(left); const b = todoTitleKey(right); return Boolean(a) && a === b; };

// Tri d'une demande: le modele local decide, Noyau ecrit la tache. Vaut pour tout agent.
function queuePromptTriage(profile, text, projectId, sessionId = null) {
    return todoTriage.enqueue(async () => {
      // The local model timing out on every prompt: skipped while it backs off, instead of one failure per prompt.
      if (!projectId || !backgroundTasks.ready("todo-triage")) { if (projectId) backgroundTasks.state("todo-triage").skipped += 1; return; }
      try {
        const view = await todosView(profile);
        const rootFolder = projectId ? view.folders.find((item) => item.projectId === projectId && !item.parentId) : null;
        if (projectId && !rootFolder) throw new Error("Dossier projet introuvable.");

        // Sous-dossiers pertinents du projet ou tous les dossiers utilisateur
        const candidateFolders = projectId
          ? view.folders.filter((f) => f.parentId === rootFolder.id || (f.projectId === projectId && f.id !== rootFolder.id))
          : view.folders.filter((f) => f.id !== "root");

        const scoped = view.todos.filter((todo) => todo.projectId === projectId || todo.folderId === rootFolder.id || candidateFolders.some((cf) => cf.id === todo.folderId));

        let verdict;
        try { verdict = await todoTriage.triage(text, scoped, candidateFolders); }
        catch (error) { backgroundTasks.fail("todo-triage", error); return; }
        backgroundTasks.succeed("todo-triage");
        if (!verdict.follow) return;
        // Meme titre qu'une tache ouverte du projet: on commente celle-ci, jamais de doublon a chaque passage.
        if (!verdict.duplicate && verdict.title) {
          const inProject = scoped.map((todo) => ({ ...todo, projectId }));
          const same = scoped.find((todo) => todo.status !== "done" && !todo.completed && sameTodoTitle(todo.text, verdict.title))
            || findDuplicate(verdict.title, inProject, { projectId })
            || findDuplicate(text.slice(0, 300), inProject, { projectId });
          if (same) verdict.duplicate = { id: same.id, text: same.text };
        }
        const session = sessionId ? store.get(sessionId) : null;
        const agentSession = session && session.assistant !== "shell" && !session.archived ? sessionId : null;

        // Résolution du dossier cible: sous-dossier identifié par le modèle, ou dossier racine
        let targetFolderId = rootFolder?.id || null;
        if (verdict.folderTarget && candidateFolders.length > 0) {
          const needle = verdict.folderTarget.toLowerCase();
          const matched = candidateFolders.find((f) =>
            f.id === verdict.folderTarget ||
            f.name.toLowerCase() === needle ||
            f.name.toLowerCase().includes(needle) ||
            needle.includes(f.name.toLowerCase())
          );
          if (matched) {
            targetFolderId = matched.id;
          }
        }

        const runtime = verdict.duplicate
          ? await todoRuntime(profile, { todoId: verdict.duplicate.id })
          : await todoRuntime(profile, { folderId: targetFolderId, projectId });

        if (verdict.duplicate) {
          const userPrompt = text.slice(0, 220);
          await runtime.todoService.addComment(verdict.duplicate.id, {
            text: userPrompt,
            author: profile?.name || "Utilisateur",
            kind: "user",
          });
          const existing = (await runtime.todoService.list()).todos.find((todo) => todo.id === verdict.duplicate.id);
          // The founder asked this agent again: it works on that task now, unless another live agent already holds it.
          const holder = existing?.sessionId && existing.sessionId !== agentSession ? store.get(existing.sessionId) : null;
          if (agentSession && existing && todoOpen(existing) && !(holder && !holder.archived)) await taskLifecycle.take(runtime.todoService, runtime.profileId, existing, agentSession);
          return;
        }
        const added = await runtime.todoService.add({
          text: verdict.title,
          folderId: targetFolderId,
          projectId,
          status: "todo",
          kind: "user",
          author: profile?.name || "Utilisateur",
          priority: verdict.priority || "medium",
          links: { ...(agentSession ? { sessionId: agentSession } : {}), ...(projectId && projectTaskSettings(projectId).mode === "tickets" ? { type: ticketType(verdict.type) } : {}) },
        });
        if (agentSession && added?.todo) await taskLifecycle.take(runtime.todoService, runtime.profileId, added.todo, agentSession);
        if (added?.todo?.id && text.trim().toLowerCase() !== verdict.title.trim().toLowerCase()) {
          await runtime.todoService.addComment(added.todo.id, {
            text: text.slice(0, 300),
            author: profile?.name || "Utilisateur",
            kind: "user",
          });
        }
      } catch (error) {
        console.warn(`Tri to-do impossible: ${error.message}`);
      }
    }).catch((error) => console.warn(`Tri to-do impossible: ${error.message}`));
}

app.post("/api/todos/triage", async (request, response, next) => {
  try {
    const rawText = String(request.body?.text || "").trim();
    const projectId = request.body?.projectId || null;
    if (!rawText) throw new Error("Texte requis.");
    const text = rawText.slice(0, 12000);
    if (projectId && !projectVisible(request.profile.id, projectId)) throw new Error("Projet introuvable.");
    if (projectId && projects.get(projectId)?.todoTracking === false) return response.json({ accepted: false });
    if (alreadyTriaged(projectId || request.body?.sessionId || "", text)) return response.json({ accepted: false });
    response.status(202).json({ accepted: true });

    const claimed = typeof request.body?.sessionId === "string" ? store.get(request.body.sessionId) : null;
    const sessionId = request.agentSessionId || (claimed && claimed.profileId === request.profile.id ? request.body.sessionId : null);
    queuePromptTriage(request.profile, text, projectId, sessionId);
  } catch (error) {
    next(error);
  }
});

app.post("/api/todos/seen", async (request, response, next) => {
  try {
    const view = await todosView(request.profile);
    const ids = Array.isArray(request.body?.ids) && request.body.ids.length ? new Set(request.body.ids) : null;
    await todoSeenService.markTodos(request.profile.id, ids ? view.todos.filter((todo) => ids.has(todo.id)) : view.todos);
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/todos/settings", async (request, response, next) => {
  try {
    if (request.body?.correction !== undefined) await boardService.setCorrection(request.profile.id, request.body.correction);
    const options = Object.fromEntries(["defaultTaskMode", "staleDays", "autoClose"].filter((key) => request.body?.[key] !== undefined).map((key) => [key, request.body[key]]));
    if (Object.keys(options).length) await boardService.setOptions(request.profile.id, options).catch((error) => { throw Object.assign(error, { statusCode: 400 }); });
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/todos/:id", async (request, response, next) => {
  try {
    const changes = {};
    if (request.body?.text !== undefined) changes.text = request.body.text;
    if (request.body?.status !== undefined) {
      let nextStatus = request.body.status;
      if (nextStatus === "review") {
        const { columns } = await boardService.settings(request.profile.id);
        const reviewCol = columns?.find((c) => c.id === "review" || c.kind === "review");
        if (reviewCol && reviewCol.enabled === false) {
          nextStatus = "done";
        }
      }
      changes.status = nextStatus;
    }
    if (request.body?.priority !== undefined) changes.priority = request.body.priority;
    if (request.body?.completed !== undefined) changes.completed = request.body.completed === true;
    if (request.body?.dueDate !== undefined) changes.dueDate = request.body.dueDate || null;
    if (request.body?.shared !== undefined) changes.shared = Boolean(request.body.shared);
    if (request.body?.assignee !== undefined) {
      changes.assignee = request.body.assignee;
      if (changes.assignee === "all" || changes.assignee === "both") {
        changes.shared = true;
      }
    }
    if (request.body?.takenBy === null) changes.takenBy = null;
    // Lifecycle links: an agent reports its branch, PR or commit; anyone may clear a link or dismiss a proposal.
    for (const field of ["branch", "pr", "commit", "type", "key"]) if (request.body?.[field] !== undefined) changes[field] = request.body[field];
    if (request.body?.sessionId === null) changes.sessionId = null;
    if (request.body?.proposal === null) changes.proposal = null;
    if (changes.key !== undefined && (request.agentSessionId || todoAuthor(request).kind === "agent")) delete changes.key;
    if (request.body?.projectId !== undefined) {
      changes.projectId = request.body.projectId || null;
      assertProjectWritable(request.profile.id, changes.projectId);
    }
    if (request.body?.folderId !== undefined) changes.folderId = request.body.folderId || ROOT_FOLDER;
    const source = await todoRuntime(request.profile, { todoId: request.params.id });
    if (Array.isArray(request.body?.comments)) {
      const current = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
      changes.comments = keepCommentAuthors(current?.comments || [], request.body.comments, todoAuthor(request));
    }
    // Prise de ticket par un agent: refusée si un autre agent l'a déjà, vérifiée ici pour éviter deux preneurs.
    if (typeof request.body?.claim === "string" && request.body.claim.trim()) {
      const claimant = request.body.claim.trim().slice(0, 50);
      const current = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
      if (!current) return response.status(404).json({ error: "Tâche introuvable." });
      if (current.takenBy && current.takenBy !== claimant) return response.status(409).json({ error: `Déjà prise par « ${current.takenBy} ».` });
      changes.takenBy = claimant;
      // Taking a task ties it to the caller's session and puts it in progress.
      if (request.agentSessionId) {
        changes.sessionId = request.agentSessionId;
        const { doing } = taskStatuses(await boardService.settings(source.profileId));
        if (doing && changes.status === undefined && ["todo", "review"].includes(current.status)) changes.status = doing;
      }
    }
    if (source.profileId !== request.profile.id && (changes.shared !== undefined || changes.assignee !== undefined)) {
      await assertSharingChange(source, request.params.id, changes);
    }
    const target = changes.folderId === undefined ? source : await todoRuntime(request.profile, { folderId: changes.folderId });
    if (target === source) {
      const { todo } = await source.todoService.update(request.params.id, changes);
      return response.json({ todo, ...(await todosView(request.profile)) });
    }
    // Changement de profil proprietaire: la tache est recreee dans le dossier cible puis retiree de l'ancien.
    const current = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
    if (!current) throw new Error("Tâche introuvable.");
    const { todo } = await target.todoService.add({
      text: changes.text ?? current.text,
      dueDate: changes.dueDate === undefined ? current.dueDate : changes.dueDate,
      priority: changes.priority === undefined ? current.priority : changes.priority,
      folderId: changes.folderId,
      status: changes.status ?? current.status,
      shared: changes.shared !== undefined ? Boolean(changes.shared) : (current.shared || false),
      assignee: changes.assignee !== undefined ? changes.assignee : (current.assignee || null),
      links: { ...current, ...changes },
    });
    if (current.comments?.length) {
      await target.todoService.update(todo.id, { comments: current.comments });
    }
    await source.todoService.remove(request.params.id);
    response.json({ todo, ...(await todosView(request.profile)) });
  } catch (error) {
    next(error);
  }
});

// Someone else's task: a writer may hand it to a profile that already reaches it, never open it to everyone.
async function assertSharingChange(source, todoId, changes) {
  const { todos, folders } = await source.todoService.list();
  const current = todos.find((item) => item.id === todoId);
  if (!current) throw Object.assign(new Error("Tâche introuvable."), { statusCode: 404 });
  const wide = (todo) => todo.shared === true || todo.assignee === "all" || todo.assignee === "both";
  const next = { ...current, ...changes };
  if (wide(next) && !wide(current)) throw Object.assign(new Error("Seul le propriétaire de la tâche la partage avec tout le monde."), { statusCode: 403 });
  const assignee = changes.assignee;
  if (!assignee || assignee === current.assignee || assignee === "all" || assignee === "both" || assignee === source.profileId) return;
  const reach = todoAccessLevel({ ...current, assignee: null, shared: false }, todoAccessContext(source.profileId, assignee, folders));
  if (!reach) throw Object.assign(new Error("Cette personne n'a pas accès à la tâche : seul son propriétaire peut la lui confier."), { statusCode: 403 });
}

app.post("/api/todos/:id/comments", async (request, response, next) => {
  try {
    const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
    const { author, kind } = todoAuthor(request);
    const byAgent = kind === "agent";
    const rawText = String(request.body?.text || "");
    const { correction } = await boardService.settings(request.profile.id);
    const text = correction && !byAgent && rawText.trim() ? await textCorrector.correct(rawText, { context: "comment" }).catch(() => rawText) : rawText;
    const result = await runtime.todoService.addComment(request.params.id, { text, author, authorId: byAgent ? null : request.profile.id, kind: byAgent ? "agent" : "user" });
    if (!byAgent) {
      await todoSeenService.mark(request.profile.id, request.params.id);
    }
    response.status(201).json({ ...result, ...(await todosView(request.profile)) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/todos/:id/comments/:commentId", async (request, response, next) => {
  try {
    const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
    const result = await runtime.todoService.removeComment(request.params.id, request.params.commentId);
    response.json({ ...result, ...(await todosView(request.profile)) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/todos/:id/move", async (request, response, next) => {
  try {
    const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
    if (request.body?.beforeId === undefined) await runtime.todoService.move(request.params.id, request.body?.direction);
    else await runtime.todoService.placeBefore(request.params.id, request.body.beforeId || null);
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

app.get("/api/todos/suggest-emoji", async (request, response, next) => {
  try {
    const name = String(request.query?.name || "").trim();
    if (!name) return response.json({ emoji: "📁" });
    const emoji = await suggestEmojiForFolder(name, localLlm);
    response.json({ emoji });
  } catch (error) {
    next(error);
  }
});

app.post("/api/todos/folders", async (request, response, next) => {
  try {
    const parentId = request.body?.parentId || null;
    const projectId = request.body?.projectId || null;
    let name = String(request.body?.name || "").trim();
    if (parentId && name && !/^\p{Extended_Pictographic}/u.test(name)) {
      const em = request.body?.emoji || await suggestEmojiForFolder(name, localLlm);
      if (em) name = `${em} ${name}`;
    }
    assertProjectWritable(request.profile.id, projectId);
    const runtime = await todoRuntime(request.profile, { folderId: parentId, projectId });
    await runtime.todoService.addFolder({
      name,
      parentId,
      projectId,
    });
    response.status(201).json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/todos/folders/:id", async (request, response, next) => {
  try {
    const runtime = await todoRuntime(request.profile, { folderId: request.params.id });
    await runtime.todoService.renameFolder(request.params.id, request.body?.name);
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

// Partage d'un dossier Todo (et de ses sous-dossiers) : reserve a son proprietaire.
app.put("/api/todos/folders/:id/sharing", async (request, response, next) => {
  try {
    const runtime = await ensureProfileRuntime(request.profile.id);
    const folder = request.params.id !== ROOT_FOLDER ? await runtime.todoService.folder(request.params.id) : null;
    if (!folder) throw Object.assign(new Error("Dossier introuvable."), { statusCode: 404 });
    const sharing = normalizeSharing(request.body?.sharing, { ownerId: request.profile.id, knownProfile: (id) => Boolean(profileService.get(id)) });
    const key = `todo:${request.profile.id}/${folder.id}`;
    const before = await adminShareList();
    if (sharing.mode === "private") await folderSharing.remove(key);
    else await folderSharing.set(key, sharing);
    response.json(await todosView(request.profile));
    announceShares(before);
  } catch (error) {
    next(error);
  }
});

app.delete("/api/todos/folders/:id", async (request, response, next) => {
  try {
    const runtime = await todoRuntime(request.profile, { folderId: request.params.id });
    // Chez un autre profil, seul un sous-dossier se supprime : le dossier partage lui-meme reste a son proprietaire.
    if (runtime.profileId !== request.profile.id) {
      const folder = await runtime.todoService.folder(request.params.id);
      const parentOk = folder?.parentId && await todoRuntime(request.profile, { folderId: folder.parentId }).then(() => true, () => false);
      if (!parentOk) return response.status(403).json({ error: "Seul le propriétaire peut supprimer ce dossier." });
    }
    await runtime.todoService.removeFolder(request.params.id);
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/todos/:id", async (request, response, next) => {
  try {
    const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
    await runtime.todoService.remove(request.params.id);
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

// Columns are one person's board layout: hiding one moves that person's own tasks, never a shared owner's.
async function moveOwnTodos(profileId, status, nextStatus) {
  const runtime = await ensureProfileRuntime(profileId);
  for (const todo of (await runtime.todoService.list()).todos.filter((item) => item.status === status)) {
    await runtime.todoService.update(todo.id, { status: nextStatus }).catch(() => {});
  }
}

app.post("/api/todos/columns", async (request, response, next) => {
  try {
    const { column } = await boardService.add(request.profile.id, request.body?.name);
    response.status(201).json({ column, ...(await todosView(request.profile)) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/todos/columns/order", async (request, response, next) => {
  try {
    await boardService.reorder(request.profile.id, request.body?.ids);
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/todos/columns/:id", async (request, response, next) => {
  try {
    await boardService.update(request.profile.id, request.params.id, request.body);
    if (request.body?.enabled === false) {
      await moveOwnTodos(request.profile.id, request.params.id, request.params.id === "review" ? "done" : "todo");
    }
    response.json(await todosView(request.profile));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/todos/columns/:id", async (request, response, next) => {
  try {
    const columns = await boardService.remove(request.profile.id, request.params.id);
    // Aucune tache ne reste orpheline: la zone supprimee renvoie ses taches en « A faire ».
    await moveOwnTodos(request.profile.id, request.params.id, "todo");
    response.json({ columns, ...(await todosView(request.profile)) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/mobile/noyau.apk", async (_request, response, next) => {
  try {
    const candidates = [
      path.join(root, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk"),
      path.join(root, "android", "app", "build", "outputs", "apk", "release", "app-release.apk"),
      path.join(dataDir, "noyau.apk"),
      path.join(root, "dist", "noyau.apk"),
      path.join(root, "public", "noyau.apk"),
    ];
    for (const candidate of candidates) {
      try {
        await fs.access(candidate);
        response.setHeader("Content-Type", "application/vnd.android.package-archive");
        response.setHeader("Content-Disposition", 'attachment; filename="noyau.apk"');
        return response.sendFile(candidate);
      } catch {}
    }
    response.status(404).json({
      error: "APK non encore générée sur ce serveur.",
      hint: "Exécutez 'node scripts/build-mobile.mjs' pour assembler l'APK, ou installez directement l'application via le bouton 'Ajouter à l'écran d'accueil' (PWA) qui active le mode hors-ligne et WireGuard.",
    });
  } catch (error) {
    next(error);
  }
});


function moduleKnowledgePayload(payload) {
  if (!payload.knowledge) return payload;
  const status = knowledgeService.status(moduleService.get(payload.id));
  const setup = payload.knowledge.provider === "notion"
    ? { status: status.scoped ? "ready" : "required", label: status.label, description: status.scoped ? "Contenu Notion disponible dans Noyau et pour agents." : "Dans Notion: page racine > ••• > Ajouter des connexions > choisir intégration." }
    : payload.setup;
  return { ...payload, setup, enabled: status.configured, state: status.scoped ? "ready" : "setup-required", knowledge: { ...payload.knowledge, status } };
}

function mapRequest(request, project = request.query.project, { write = false } = {}) {
  const visibleProjects = scopedProjects(request.profile.id);
  const projectId = String(project || "");
  if (!visibleProjects[projectId]) throw Object.assign(new Error("Projet introuvable."), { statusCode: 404 });
  if (write && !projectWritable(request.profile.id, projectId)) throw Object.assign(new Error("Accès en lecture seule."), { statusCode: 403 });
  return { projectId, window: request.query.window === "7d" ? "7d" : "24h", visibleProjects, sessionVisible: (id) => sessionVisible(request.profile.id, id) };
}

app.get("/api/map", async (request, response, next) => {
  try {
    const { chats, ...snapshot } = await agentMap.snapshot(mapRequest(request));
    response.json(snapshot);
  } catch (error) {
    next(error);
  }
});

app.get("/api/map/exchanges", async (request, response, next) => {
  try {
    const visibleProjects = scopedProjects(request.profile.id);
    const raw = String(request.query.project || "all");
    if (raw !== "all" && !visibleProjects[raw]) throw Object.assign(new Error("Projet introuvable."), { statusCode: 404 });
    const exchanges = await agentMap.exchanges({
      projectId: raw === "all" ? null : raw,
      window: request.query.window === "7d" ? "7d" : "24h",
      agentId: request.query.agent ? String(request.query.agent) : null,
      visibleProjects,
      sessionVisible: (id) => sessionVisible(request.profile.id, id),
    });
    response.json({ exchanges, generatedAt: new Date().toISOString() });
  } catch (error) {
    next(error);
  }
});

app.get("/api/map/node", async (request, response, next) => {
  try {
    const snapshot = await agentMap.snapshot(mapRequest(request));
    const node = snapshot.nodes.find((item) => item.id === String(request.query.node || ""));
    if (!node) throw Object.assign(new Error("Nœud introuvable."), { statusCode: 404 });
    const details = await agentMap.nodeDetails(node, snapshot.window);
    response.json({ node, chat: snapshot.chats.get(node.id) || [], ...details });
  } catch (error) {
    next(error);
  }
});

app.get("/api/map/scan", async (request, response, next) => {
  try {
    const { projectId } = mapRequest(request);
    response.json(agentMap.scanStatus(projectId));
  } catch (error) {
    next(error);
  }
});

app.post("/api/map/scan", async (request, response, next) => {
  try {
    const context = mapRequest(request, request.body?.project, { write: true });
    agentMap.startScan(context.projectId, context);
    response.json(agentMap.scanStatus(context.projectId));
  } catch (error) {
    next(error);
  }
});

app.post("/api/map/scan/apply", async (request, response, next) => {
  try {
    const { projectId } = mapRequest(request, request.body?.project, { write: true });
    response.json(await agentMap.applyScan(projectId));
  } catch (error) {
    next(error);
  }
});

app.post("/api/map/override", async (request, response, next) => {
  try {
    const { projectId } = mapRequest(request, request.body?.project, { write: true });
    const node = String(request.body?.node || "");
    if (!node || node.length > 300) throw Object.assign(new Error("Nœud requis."), { statusCode: 400 });
    response.json({ override: await agentMap.setOverride(projectId, node, request.body?.fields || {}) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/map/agents/:id/message", async (request, response, next) => {
  try {
    const id = String(request.params.id);
    const text = String(request.body?.message || "").trim().slice(0, 20_000);
    if (!text) throw Object.assign(new Error("Message requis."), { statusCode: 400 });
    if (!sessionVisible(request.profile.id, id)) throw Object.assign(new Error("Agent introuvable."), { statusCode: 404 });
    if (!sessionWritable(request.profile.id, id)) throw Object.assign(new Error("Accès en lecture seule."), { statusCode: 403 });
    if (!(await tmux.list()).some((session) => session.id === id)) throw Object.assign(new Error("Agent arrêté."), { statusCode: 409 });
    const held = Boolean(tmux.inputGate?.busy(id));
    const delivery = tmux.submit(id, text);
    if (held) delivery.catch((error) => console.warn(`[map] message différé vers ${id} perdu: ${error.message}`));
    else await delivery;
    agentMap.invalidate();
    response.json({ success: true, held });
  } catch (error) {
    next(error);
  }
});

app.get("/api/modules", async (request, response, next) => {
  try {
    response.json(await heavyReads.get(`modules|${request.profile.id}`, async () => { const result = await moduleService.list(scopedProjects(request.profile.id)); return { ...result, modules: result.modules.map(moduleKnowledgePayload) }; }, { fresh: 10_000, maxStale: 120_000 }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/modules/:id/install", async (request, response, next) => {
  try {
    const module = await moduleService.install(request.params.id, writableProjects(request.profile.id));
    response.status(201).json({ module: moduleKnowledgePayload(await moduleService.payload(module)) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/modules/:id/environment", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    response.json({ module: moduleKnowledgePayload(await moduleService.setEnvironment(request.params.id, request.body?.environment ?? null)) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/modules/:id", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    await moduleService.remove(request.params.id);
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// 404 sans accès au projet, 403 en lecture seule quand il faut écrire.
function requireProject(request, need = "read") {
  const level = PROJECT_PATTERN.test(request.params.id) ? projectAccessLevel(request.profile.id, request.params.id) : null;
  const denied = accessError(level, need, "Projet introuvable.");
  if (denied) throw denied;
  return request.params.id;
}

app.get("/api/projects/:id/chat", async (request, response, next) => {
  try {
    if (!projectVisible(request.profile.id, request.params.id)) return response.status(404).json({ error: "Projet introuvable." });
    response.json(await projectChat.view(request.params.id));
  } catch (error) { next(error); }
});
app.post("/api/projects/:id/chat", async (request, response, next) => {
  try {
    requireProject(request, "write");
    const { messages, pending } = await projectChat.send(request.params.id, request.body?.text, { author: request.profile.name || request.profile.id, backend: request.body?.backend || "auto" });
    response.status(202).json({ messages, pending });
  } catch (error) {
    if (error.status) return response.status(error.status).json({ error: error.message });
    next(error);
  }
});
app.delete("/api/projects/:id/chat", async (request, response, next) => {
  try {
    requireProject(request, "write");
    await projectChat.clear(request.params.id);
    response.json({ messages: [], pending: false });
  } catch (error) {
    if (error.status) return response.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.get("/api/projects/:id/planning", async (request, response, next) => {
  try {
    if (!scopedProjects(request.profile.id)[request.params.id]) throw new Error("Projet introuvable.");
    const days = Math.min(Math.max(Number(request.query.days) || 3, 1), 14);
    response.json(await moduleService.planning(request.params.id, { days }));
  } catch (error) {
    next(error);
  }
});

// Pages de suivi par agent: les agents ecrivent via scripts/noyau-board.mjs, le fondateur lit et tranche les decisions.
function trackingProject(request) {
  return requireProject(request, request.method === "GET" ? "read" : "write");
}

app.get("/api/projects/:id/tracking", async (request, response, next) => {
  try {
    response.json(await trackingService.list(trackingProject(request)));
  } catch (error) {
    next(error);
  }
});

app.get("/api/projects/:id/tracking/:board", async (request, response, next) => {
  try {
    response.json(await trackingService.get(trackingProject(request), request.params.board));
  } catch (error) {
    next(error);
  }
});

app.put("/api/projects/:id/tracking/:board", async (request, response, next) => {
  try {
    const { title, objective, kpis, agentId, agentName } = request.body || {};
    response.json(await trackingService.set(trackingProject(request), request.params.board, { title, objective, kpis, agentId, agentName }));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id/tracking/:board", async (request, response, next) => {
  try {
    await trackingService.remove(trackingProject(request), request.params.board);
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.put("/api/projects/:id/tracking/:board/kpis", async (request, response, next) => {
  try {
    response.json(await trackingService.setKpi(trackingProject(request), request.params.board, request.body || {}));
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/tracking/:board/items", async (request, response, next) => {
  try {
    const { agentId, agentName, ...item } = request.body || {};
    response.status(201).json(await trackingService.addItem(trackingProject(request), request.params.board, item, { agentId, agentName }));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/projects/:id/tracking/:board/items/:item", async (request, response, next) => {
  try {
    response.json(await trackingService.updateItem(trackingProject(request), request.params.board, request.params.item, request.body || {}));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id/tracking/:board/items/:item", async (request, response, next) => {
  try {
    response.json(await trackingService.removeItem(trackingProject(request), request.params.board, request.params.item));
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/tracking/:board/items/:item/decision", async (request, response, next) => {
  try {
    const projectId = trackingProject(request);
    const decision = String(request.body?.decision || "");
    const note = String(request.body?.note || "");
    const { item, board } = await trackingService.decide(projectId, request.params.board, request.params.item, { decision, note, by: request.profile.name });
    let notified = false;
    if (board.agentId) {
      const verdict = decision === "go" ? "GO" : "NON";
      const message = [
        `Décision du fondateur sur ton suivi « ${board.title} » : ${verdict} pour « ${item.title} » (#${item.id}).`,
        note.trim() ? `Note : ${note.trim()}` : null,
        decision === "go" ? `L'élément est passé « En cours » : lance-le, puis \`node ${path.join(root, "scripts/noyau-board.mjs")} done ${board.id} ${item.id}\` une fois fait.` : "L'élément est classé « Fait » (refusé) : ne le lance pas.",
      ].filter(Boolean).join("\n");
      const callerName = `Suivi · ${request.profile.name || "fondateur"}`;
      // Agent de mission: la décision attend qu'il soit libre et sous son plafond, jamais un réveil hors budget.
      const target = await agentCommunication.resolve(board.agentId, { profileId: request.profile.id }).catch(() => null);
      // A queued decision skips send(): it must carry the same write check.
      const held = target && sessionWritable(request.profile.id, target.sessionId) ? await autonomousAgents.queueDecision(target.sessionId, `[Message inter-agent de « ${callerName} »]:\n${message}`) : false;
      notified = held || await agentCommunication.send(board.agentId, { message, callerName, profileId: request.profile.id }).then(() => true, () => false);
    }
    response.json({ item, notified });
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/tracking/:board/reports", async (request, response, next) => {
  try {
    const { title, url, date, fileName, content } = request.body || {};
    response.status(201).json(await trackingService.addReport(trackingProject(request), request.params.board, { title, url, date, fileName, content }));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id/tracking/:board/reports/:report", async (request, response, next) => {
  try {
    response.json(await trackingService.removeReport(trackingProject(request), request.params.board, request.params.report));
  } catch (error) {
    next(error);
  }
});

// Rapport local en lecture seule: le HTML tourne en sandbox stricte (pas de script, pas d'acces a l'origine Noyau).
app.get("/api/projects/:id/tracking/:board/files/:name", async (request, response, next) => {
  try {
    const report = await trackingService.reportFile(trackingProject(request), request.params.board, request.params.name);
    // Le lecteur PDF de Chrome refuse les documents sous CSP sandbox: seul le HTML en a besoin.
    const csp = report.type.startsWith("text/html")
      ? "sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline' https:; font-src data: https:; media-src data: https:; frame-ancestors 'self'"
      : "default-src 'self' blob: data:; script-src 'none'; frame-ancestors 'self'";
    response.set({ "Content-Security-Policy": csp, "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=60" });
    await sendConfined(request, response, report.file, [path.dirname(report.file)], { type: report.type });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/projects/:id/planning/boost", async (request, response, next) => {
  try {
    if (!scopedProjects(request.profile.id)[request.params.id] || !moduleOwned(request.profile.id, String(request.body?.moduleId || ""))) throw new Error("Projet introuvable.");
    if (!projectWritable(request.profile.id, request.params.id)) throw Object.assign(new Error("Accès en lecture seule."), { statusCode: 403 });
    await moduleService.setBoost(request.params.id, String(request.body.moduleId), String(request.body?.entryId || ""), request.body?.enabled === true, request.body?.date ? String(request.body.date) : null);
    response.json(await moduleService.planning(request.params.id, { days: 3 }));
  } catch (error) {
    next(error);
  }
});

app.get("/api/modules/:id/chat", async (request, response, next) => {
  try {
    if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
    response.json(await moduleService.chatDay(request.params.id, request.query.day));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/modules/:id/toggle", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    response.json({ module: await moduleService.setEnabled(request.params.id, request.body?.enabled === true) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/modules/:id/schedules/:scheduleId", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    response.json({ module: await moduleService.setSchedule(request.params.id, request.params.scheduleId, request.body?.time) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/modules/:id/actions/:actionId", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    const options = { input: request.body?.input, resume: request.body?.resume === true };
    response.status(202).json({ run: await moduleService.runAction(request.params.id, request.params.actionId, options) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/modules/:id/actions/:actionId/stop", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    response.json({ run: await moduleService.stopAction(request.params.id, request.params.actionId) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/modules/:id/builds", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    response.status(202).json({
      run: await moduleService.requestBuild(request.params.id, {
        platform: request.body?.platform || "android",
        force: request.body?.force === true,
      }),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/modules/:id/builds/refresh", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    response.json(await moduleService.refreshBuilds(request.params.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/modules/:id/builds/:buildId/access", async (request, response, next) => {
  try {
    if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
    const artifact = await moduleService.buildFile(request.params.id, request.params.buildId);
    const module = moduleService.get(request.params.id);
    if (artifact.platform === "ios" && !module.deviceBuild?.ios) throw new Error("Installation OTA iOS non configurée.");
    const origin = httpsOrigin(request);
    const expiresAt = Date.now() + 10 * 60_000;
    const grant = createBuildGrant(buildGrantSecret, {
      moduleId: request.params.id,
      buildId: artifact.id,
      profileId: request.profile.id,
      expiresAt,
    });
    const downloadUrl = `${origin}/install/build/${encodeURIComponent(grant)}/${encodeURIComponent(artifact.name)}`;
    const manifestUrl = `${origin}/install/build/${encodeURIComponent(grant)}/manifest.plist`;
    response.json({
      downloadUrl,
      installUrl: artifact.platform === "ios" ? `itms-services://?action=download-manifest&url=${encodeURIComponent(manifestUrl)}` : null,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/modules/:id/builds/:buildId", async (request, response, next) => {
  try {
    if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
    const artifact = await moduleService.buildFile(request.params.id, request.params.buildId);
    response.download(artifact.file, artifact.name, { dotfiles: "allow" });
  } catch (error) {
    next(error);
  }
});

const moduleTrackers = new ModuleTrackerStore(path.join(dataDir, "module-trackers"));
function trackerModule(request, { write = true } = {}) {
  if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
  if (write && !moduleWritable(request.profile.id, request.params.id)) throw Object.assign(new Error("Accès en lecture seule."), { statusCode: 403 });
  const module = moduleService.get(request.params.id);
  if (!module?.tracker) throw new Error("Ce module n'a pas de suivi.");
  return module;
}
app.get("/api/modules/:id/tracker", async (request, response, next) => {
  try { const module = trackerModule(request, { write: false }); response.set("Cache-Control", "no-store").json({ tracker: module.tracker, items: await moduleTrackers.list(module.id), tags: await moduleTrackers.tags(module.id) }); }
  catch (error) { next(error); }
});
app.post("/api/modules/:id/tracker/items", async (request, response, next) => {
  try { const module = trackerModule(request); response.json({ item: await moduleTrackers.create(module.id, module.tracker, request.body) }); }
  catch (error) { next(error); }
});
app.patch("/api/modules/:id/tracker/items/:item", async (request, response, next) => {
  try { const module = trackerModule(request); response.json({ item: await moduleTrackers.edit(module.id, module.tracker, request.params.item, request.body) }); }
  catch (error) { next(error); }
});
app.put("/api/modules/:id/tracker/order", async (request, response, next) => {
  try { const module = trackerModule(request); response.json({ ordered: await moduleTrackers.reorder(module.id, request.body?.ids) }); }
  catch (error) { next(error); }
});
app.put("/api/modules/:id/tracker/tags/:field", async (request, response, next) => {
  try { const module = trackerModule(request); response.json({ tags: await moduleTrackers.setTags(module.id, module.tracker, request.params.field, request.body?.tags) }); }
  catch (error) { next(error); }
});
app.get("/api/modules/:id/tracker/items/:item/image/:field", async (request, response, next) => {
  try {
    const module = trackerModule(request, { write: false });
    const image = await moduleTrackers.image(module, request.params.item, request.params.field);
    response.set("Cache-Control", "private, max-age=300");
    await sendConfined(request, response, image.file, [image.root], { type: image.type });
  } catch (error) { next(error); }
});
const trackerImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: TRACKER_IMAGE_MAX, files: 1 } });
app.post("/api/modules/:id/tracker/items/:item/image/:field", trackerImageUpload.single("image"), async (request, response, next) => {
  try {
    const module = trackerModule(request);
    if (!request.file?.buffer) throw new Error("Aucune image reçue.");
    response.json({ item: await moduleTrackers.saveImage(module.id, module.tracker, request.params.item, request.params.field, request.file.buffer) });
  } catch (error) { next(error); }
});
app.delete("/api/modules/:id/tracker/items/:item", async (request, response, next) => {
  try { const module = trackerModule(request); response.json(await moduleTrackers.remove(module.id, request.params.item)); }
  catch (error) { next(error); }
});

app.get("/api/modules/:id/board/media/:name", async (request, response, next) => {
  try {
    if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
    const media = await moduleService.boardMedia(request.params.id, request.params.name);
    response.set("Cache-Control", "private, max-age=60");
    await sendConfined(request, response, media.file, [path.dirname(media.file)], { type: media.type });
  } catch (error) {
    next(error);
  }
});

app.get("/api/modules/:id/knowledge", async (request, response, next) => {
  try {
    if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
    response.json(await knowledgeService.list(moduleService.get(request.params.id), { folderId: request.query.folderId, query: request.query.q }));
  } catch (error) {
    next(error);
  }
});

app.get("/api/modules/:id/knowledge/content", async (request, response, next) => {
  try {
    if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
    response.json(await knowledgeService.content(moduleService.get(request.params.id), { itemId: request.query.itemId, kind: request.query.kind }));
  } catch (error) {
    next(error);
  }
});

app.get("/api/modules/:id/knowledge/search", async (request, response, next) => {
  try {
    if (!moduleOwned(request.profile.id, request.params.id)) throw new Error("Module introuvable.");
    response.json({ items: await knowledgeService.search(moduleService.get(request.params.id), String(request.query.q || "")) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/modules/:id/knowledge/pages", async (request, response, next) => {
  try {
    // Lists every page the owner's Notion integration reaches: part of configuring, not of reading.
    assertModuleWritable(request.profile.id, request.params.id);
    const module = moduleService.get(request.params.id);
    if (module.knowledge?.provider !== "notion") throw new Error("Configuration indisponible.");
    response.json({ pages: await knowledgeService.availablePages(module.id, { token: request.query.token }) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/modules/:id/knowledge/config", async (request, response, next) => {
  try {
    assertModuleWritable(request.profile.id, request.params.id);
    const module = moduleService.get(request.params.id);
    if (module.knowledge?.provider !== "notion") throw new Error("Configuration indisponible.");
    response.json({ status: await knowledgeService.configureNotion(module.id, { token: request.body?.token, rootPageId: request.body?.rootPageId, pageUrl: request.body?.pageUrl }) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/projects/:id", async (request, response, next) => {
  try {
    assertProjectOwned(request.profile.id, request.params.id);
    const previous = projects.get(request.params.id);
    const project = await projectInput(request.body, previous, { projectId: request.params.id });
    const before = request.body?.sharing !== undefined || request.body?.shared !== undefined ? await adminShareList() : null;
    await projects.set(request.params.id, project);
    if (before) announceShares(before);
    // Partager un projet partage tout ce qu'il contient: ses agents suivent l'etat du projet.
    if (Boolean(previous.shared) !== Boolean(project.shared)) {
      const agents = Object.entries(store.all()).filter(([, session]) => session.projectId === request.params.id && (session.profileId || primaryProfileId) === request.profile.id);
      if (agents.length) await store.setMany(agents.map(([id, session]) => [id, { ...session, shared: Boolean(project.shared) }]));
    }
    response.json({ project: projectPayload(request.params.id, project, request.profile.id) });
  } catch (error) {
    next(error);
  }
});

// Disposition personnelle: chaque profil qui voit le projet range ses fenêtres sans toucher à celle des autres.
app.put("/api/projects/:id/layout", async (request, response, next) => {
  try {
    if (!PROJECT_PATTERN.test(request.params.id) || !projectVisible(request.profile.id, request.params.id)) throw new Error("Projet introuvable.");
    const current = projects.get(request.params.id);
    const layout = normalizeProjectLayout(request.body);
    await projects.set(request.params.id, { ...current, layouts: { ...(current.layouts || {}), [request.profile.id]: layout } });
    response.json({ layout });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id", async (request, response, next) => {
  try {
    assertProjectOwned(request.profile.id, request.params.id);
    for (const [sessionId, session] of Object.entries(store.all())) {
      if (session.projectId === request.params.id) await store.set(sessionId, { ...session, projectId: null });
    }
    const removed = projects.get(request.params.id);
    await projects.remove(request.params.id);
    if (removed?.gitRemote) await gitRemote.remove(request.params.id).catch(() => {});
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

// Budget : modifiable par quiconque a l'écriture sur le projet ; en lecture seule, un 403 qui le dit (plus « introuvable »).
function budgetWritable(request) {
  if (!PROJECT_PATTERN.test(request.params.id) || !projectVisible(request.profile.id, request.params.id)) throw new Error("Projet introuvable.");
  if (!projectWritable(request.profile.id, request.params.id)) throw Object.assign(new Error("Projet partagé en lecture : le budget n'est pas modifiable."), { statusCode: 403 });
}

app.get("/api/projects/:id/budget", async (request, response, next) => {
  try {
    if (!PROJECT_PATTERN.test(request.params.id) || !projectVisible(request.profile.id, request.params.id)) throw new Error("Projet introuvable.");
    const project = projects.get(request.params.id);
    response.json({ budget: project.budget || { items: [] } });
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/budget/items", async (request, response, next) => {
  try {
    budgetWritable(request);
    const project = projects.get(request.params.id);
    const item = normalizeBudgetItem(request.body);
    if (!item) throw new Error("Informations de dépense invalides.");
    const items = [...(project.budget?.items || []), item];
    const updatedProject = { ...project, budget: { items }, updatedAt: new Date().toISOString() };
    await projects.set(request.params.id, updatedProject);
    response.status(201).json({ budget: updatedProject.budget, item });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/projects/:id/budget/items/:itemId", async (request, response, next) => {
  try {
    budgetWritable(request);
    const project = projects.get(request.params.id);
    const currentItems = project.budget?.items || [];
    const index = currentItems.findIndex((i) => i.id === request.params.itemId);
    if (index === -1) throw new Error("Ligne de budget introuvable.");
    const merged = normalizeBudgetItem({ ...currentItems[index], ...request.body, id: request.params.itemId });
    if (!merged) throw new Error("Informations de dépense invalides.");
    const items = [...currentItems];
    items[index] = merged;
    const updatedProject = { ...project, budget: { items }, updatedAt: new Date().toISOString() };
    await projects.set(request.params.id, updatedProject);
    response.json({ budget: updatedProject.budget, item: merged });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id/budget/items/:itemId", async (request, response, next) => {
  try {
    budgetWritable(request);
    const project = projects.get(request.params.id);
    const currentItems = project.budget?.items || [];
    const items = currentItems.filter((i) => i.id !== request.params.itemId);
    const updatedProject = { ...project, budget: { items }, updatedAt: new Date().toISOString() };
    await projects.set(request.params.id, updatedProject);
    response.json({ budget: updatedProject.budget });
  } catch (error) {
    next(error);
  }
});


function projectRoots(projectId) {
  const project = projects.get(projectId);
  if (!project) return [];
  // An agent started in a broad folder (home, workspace, /) would expose every image under it to the project's readers.
  const broad = (dir) => [os.homedir(), workspaceRoot, dataDir].some((base) => insideDir(base, dir));
  const roots = [
    project.rootPath,
    ...Object.values(store.all()).filter((session) => session.projectId === projectId && session.cwd && !broad(path.resolve(session.cwd))).map((session) => session.cwd),
  ].filter(Boolean);
  return [...new Set(roots.map((r) => path.resolve(r)))];
}

// Les projets n'ont pas toujours de dossier propre: on prend le premier logo trouve
// dans le dossier du projet ou dans ceux de ses agents, pour que toute l'equipe partage l'icone.
// Si un logo explicite a ete configure, il est prioritaire.
// Un SVG servi seul peut porter du script : aucune ressource, origine opaque.
const SVG_SANDBOX = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

// Sert un logo : image confinée aux racines données (realpath, contre les liens posés par un agent), SVG en bac à sable.
async function sendLogo(response, file, roots, { svg = true } = {}) {
  const real = file ? await fs.realpath(file).catch(() => null) : null;
  const realRoots = roots ? await Promise.all(roots.filter(Boolean).map((dir) => fs.realpath(dir).catch(() => path.resolve(dir)))) : null;
  const confined = real && IMAGE_EXTENSIONS.has(path.extname(real).toLowerCase()) && (!realRoots || realRoots.some((dir) => insideDir(real, dir) && real !== dir));
  if (!confined) return false;
  // The check above can race a link swapped in by an agent: the bytes are read only from a descriptor confined to the same roots.
  const allowed = realRoots || [path.dirname(real)];
  if (path.extname(real).toLowerCase() === ".svg") {
    if (!svg) return false;
    response.setHeader("Content-Security-Policy", SVG_SANDBOX);
    await sendConfined(response.req, response, real, allowed, { type: "image/svg+xml" });
    return true;
  }
  const thumbnail = await logoThumbnail(real, path.join(dataDir, "logo-thumbs"), { roots: allowed });
  if (!thumbnail) return false;
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.sendFile(thumbnail, { dotfiles: "allow" });
  return true;
}

// Racines où un logo peut vivre : celles du projet, plus le logo choisi par un admin propriétaire.
function logoRoots(projectId, file) {
  const project = projects.get(projectId);
  if (project?.logoPath && file === project.logoPath && profileService.isAdmin(project.profileId)) return null;
  return projectRoots(projectId);
}

async function projectLogoFile(projectId) {
  const project = projects.get(projectId);
  if (!project) return null;
  if (project.logoPath && IMAGE_EXTENSIONS.has(path.extname(project.logoPath).toLowerCase())) {
    try {
      const stat = await fs.stat(project.logoPath);
      if (stat.isFile()) return project.logoPath;
    } catch {
      // logo introuvable sur disque: retombe sur la detection
    }
  }
  const roots = projectRoots(projectId);
  for (const root of roots) {
    const file = await projectLogos.find(root).catch(() => null);
    if (file) return file;
  }
  return null;
}

app.get("/api/projects/:id/logo", async (request, response, next) => {
  try {
    const project = projects.get(request.params.id);
    if (!project || !projectVisible(request.profile.id, request.params.id)) return response.status(404).end();
    const file = await projectLogoFile(request.params.id);
    // Pas de logo n'est pas une erreur : 204, sans bruit dans la console du navigateur.
    if (!file) return response.status(204).end();
    // Revalidated each time (304 when unchanged): a logo found in the repository changes without the project changing.
    response.setHeader("Cache-Control", "private, no-cache");
    response.vary("Cookie"); response.vary("Authorization");
    if (!await sendLogo(response, file, logoRoots(request.params.id, file))) response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get("/api/projects/:id/images", async (request, response, next) => {
  try {
    if (!PROJECT_PATTERN.test(request.params.id)) throw new Error("Projet introuvable.");
    const project = projects.get(request.params.id);
    if (!project || !projectVisible(request.profile.id, request.params.id)) throw new Error("Projet introuvable.");
    const roots = projectRoots(request.params.id);
    const offset = Number(request.query.offset) || 0;
    const limit = Number(request.query.limit) || 30;
    const search = String(request.query.search || "");
    const result = await projectLogos.list(roots, { offset, limit, search });
    response.json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/projects/:id/image-file", async (request, response, next) => {
  try {
    if (!PROJECT_PATTERN.test(request.params.id)) return response.status(404).end();
    const project = projects.get(request.params.id);
    if (!project || !projectVisible(request.profile.id, request.params.id)) return response.status(404).end();
    const requestedPath = String(request.query.path || "");
    if (!requestedPath) return response.status(400).end();
    // realpath des deux côtés : un lien symbolique du dépôt ne sort pas du projet.
    const filePath = await fs.realpath(path.resolve(requestedPath)).catch(() => null);
    if (!filePath) return response.status(404).end();
    const roots = await Promise.all(projectRoots(request.params.id).map((root) => fs.realpath(root).catch(() => root)));
    const isAllowed = roots.some((root) => {
      const rel = path.relative(root, filePath);
      return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
    });
    if (!isAllowed) return response.status(403).end();
    const ext = path.extname(filePath).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) return response.status(403).end();
    // Revalidated each time (304 when unchanged): a logo found in the repository changes without the project changing.
    response.setHeader("Cache-Control", "private, no-cache");
    if (ext === ".svg") response.setHeader("Content-Security-Policy", SVG_SANDBOX);
    await sendConfined(request, response, filePath, roots, { type: ext });
  } catch (error) {
    next(error);
  }
});

const FILE_SORT_AGENT_NAME = "Tri fichiers partagés";

function fileSortPrompt(project, dir) {
  const cli = `node ${path.join(root, "scripts/noyau-file-sort.mjs")} --project ${project.id}`;
  return [
    `Mission : trier les fichiers partagés du projet « ${project.name} » (dossier ${dir}) et mettre à la corbeille ceux qui ne servent à rien.`,
    "",
    "Outil (seule façon autorisée de supprimer, jamais rm/mv) :",
    `- ${cli} scan : liste nom, taille, âge, sha256, doublons exacts, founder (uploadé par le fondateur), protected (< ${PROTECTED_HOURS} h)`,
    `- ${cli} trash <nom> --reason "raison courte" [--duplicate-of <nom gardé>]`,
    `- ${cli} keep <nom> --reason "doute : …"  (fichiers gardés en cas de doute, visibles dans le rapport)`,
    `- ${cli} finish --summary "bilan en une phrase"  (termine le tri ; tu seras arrêté automatiquement)`,
    "",
    "À supprimer : doublons exacts (même sha256 : garder le plus récent ou le mieux nommé, passer --duplicate-of), versions intermédiaires remplacées (v1/v2/draft/test/old quand une version finale existe), essais et rendus ratés, captures de debug, fichiers vides ou corrompus, exports temporaires.",
    `À garder : livrables finaux, dernière version de chaque série, fichiers founder (sauf doublon exact), fichiers protected (< ${PROTECTED_HOURS} h).`,
    "Ouvre les images/PDF si besoin pour juger (Read). En cas de doute : keep avec la raison, ne supprime pas.",
    `Tout passe par la corbeille (restaurable ${TRASH_DAYS} jours). Ne crée, ne renomme et ne modifie aucun fichier. Termine toujours par finish, même si rien n'est supprimé.`,
  ].join("\n");
}

function fileSortProject(request) {
  return projects.get(requireProject(request, request.method === "GET" ? "read" : "write"));
}

app.get("/api/projects/:id/files/sort", async (request, response, next) => {
  try {
    fileSortProject(request);
    // Règles affichées dans la fenêtre Fichiers : corbeille et rangement automatique des vieux fichiers d'agents.
    const retention = { trashDays: TRASH_DAYS, expireDays: process.env.NOYAU_FILES_AUTO_EXPIRE !== "0" ? EXPIRE_DAYS : null };
    response.json({ ...(await fileSortService.status(request.params.id)), retention });
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/files/sort", async (request, response, next) => {
  try {
    const project = fileSortProject(request);
    const dir = await projectFilesService.ensureProjectDir(request.params.id);
    await fileSortService.start(request.params.id);
    try {
      const result = await agentCommunication.create({
        name: FILE_SORT_AGENT_NAME,
        assistant: "claude",
        projectId: request.params.id,
        cwd: dir,
        prompt: fileSortPrompt({ ...project, id: request.params.id }, dir),
        description: "Trie les fichiers partagés du projet et met l'inutile à la corbeille (30 j).",
        callerName: "Fichiers partagés",
        profileId: request.profile.id,
      });
      await fileSortService.setAgent(request.params.id, result.agent.id);
      response.status(201).json({ agentId: result.agent.id });
    } catch (error) {
      await fileSortService.finish(request.params.id, { summary: `Échec du lancement : ${error.message}` }).catch(() => {});
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

app.get("/api/projects/:id/files/sort/scan", async (request, response, next) => {
  try {
    fileSortProject(request);
    response.json({ files: await fileSortService.scan(request.params.id) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/files/sort/trash", async (request, response, next) => {
  try {
    fileSortProject(request);
    response.json(await fileSortService.trash(request.params.id, request.body?.name, { reason: request.body?.reason, duplicateOf: request.body?.duplicateOf || null }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/files/sort/keep", async (request, response, next) => {
  try {
    fileSortProject(request);
    await fileSortService.keep(request.params.id, request.body?.name, { reason: request.body?.reason });
    response.json({ kept: request.body?.name });
  } catch (error) {
    next(error);
  }
});

// L'agent appelle finish depuis son propre terminal: on repond avant de l'arreter.
app.post("/api/projects/:id/files/sort/finish", async (request, response, next) => {
  try {
    fileSortProject(request);
    const { agentId, deleted } = await fileSortService.finish(request.params.id, { summary: request.body?.summary });
    response.json({ finished: true, deleted });
    const session = agentId ? store.get(agentId) : null;
    if (session && !session.core && session.name === FILE_SORT_AGENT_NAME) {
      setTimeout(async () => {
        await agentArchiveService.archive(agentId, store.get(agentId) || session, { reason: "closed" }).catch(() => {});
        await tmux.kill(agentId).catch(() => {});
      }, 3000);
    }
  } catch (error) {
    next(error);
  }
});

// Corbeille pour un ou plusieurs fichiers choisis à la main ; chaque nom exige le droit d'écriture.
app.post("/api/projects/:id/files/trash", async (request, response, next) => {
  try {
    const names = Array.isArray(request.body?.names) ? request.body.names.map(String) : [];
    if (!names.length) return response.status(400).json({ error: "Aucun fichier à supprimer." });
    const context = projectFilesContext(request);
    for (const name of names) await requireFileAccess(context, name, "write");
    const result = await fileSortService.trashByUser(request.params.id, names);
    response.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/files/trash/:trashId/restore", async (request, response, next) => {
  try {
    fileSortProject(request);
    response.json(await fileSortService.restore(request.params.id, request.params.trashId));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id/files/trash/:trashId", async (request, response, next) => {
  try {
    fileSortProject(request);
    response.json(await fileSortService.deleteForever(request.params.id, request.params.trashId));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id/files/trash", async (request, response, next) => {
  try {
    fileSortProject(request);
    response.json(await fileSortService.emptyTrash(request.params.id));
  } catch (error) {
    next(error);
  }
});

// Fichiers partagés d'un projet : l'accès au projet couvre tout, un dossier peut aussi être partagé seul.
function projectFilesContext(request) {
  const projectId = request.params.id;
  const project = PROJECT_PATTERN.test(projectId) ? projects.get(projectId) : null;
  if (!project) throw Object.assign(new Error("Projet introuvable."), { statusCode: 404 });
  const viewerId = request.profile.id;
  const active = profileService.isActive(viewerId);
  return {
    projectId,
    ownerId: project.profileId || primaryProfileId,
    viewerId,
    projectLevel: projectAccessLevel(viewerId, projectId),
    sharingOf: (folder) => (active ? folderSharing.get(filesSharingKey(projectId, folder)) : null),
  };
}
function requireFilesAccess(ctx, folder, need) {
  const denied = accessError(fileFolderAccess(ctx, folder), need, "Projet introuvable.");
  if (denied) throw denied;
}
// The grant's holder must still be an active account that may read the file now, not only when the grant was signed.
async function fileGrantStillReadable(grant) {
  if (!profileService.isActive(grant.profileId)) return false;
  try { await requireFileAccess(projectFilesContext({ params: { id: grant.projectId }, profile: { id: grant.profileId } }), grant.filename, "read"); return true; } catch { return false; }
}
async function requireFileAccess(ctx, filename, need) {
  requireFilesAccess(ctx, await projectFilesService.folderOf(ctx.projectId, filename), need);
}

app.get("/api/files/shared-folders", (request, response) => {
  const viewerId = request.profile.id;
  const folders = [];
  if (profileService.isActive(viewerId)) {
    for (const [key, sharing] of Object.entries(folderSharing.all())) {
      const match = /^files:(project-[a-z0-9]+-[a-f0-9]{6})\/(.+)$/.exec(key);
      const project = match && projects.get(match[1]);
      if (!project || projectVisible(viewerId, match[1])) continue;
      const ownerId = project.profileId || primaryProfileId;
      const access = fileFolderAccess({ ownerId, viewerId, projectLevel: null, sharingOf: () => sharing }, match[2]);
      if (access) folders.push({ projectId: match[1], projectName: project.name, folder: match[2], access, ownerProfileId: ownerId, ownerName: profileService.get(ownerId)?.name || null });
    }
  }
  response.json({ folders });
});

app.get("/api/projects/:id/files", async (request, response, next) => {
  try {
    const ctx = projectFilesContext(request);
    const listing = scopedFilesListing(await projectFilesService.listWithFolders(request.params.id), ctx);
    if (!listing) throw Object.assign(new Error("Projet introuvable."), { statusCode: 404 });
    response.json(listing);
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/files", fileUpload.single("file"), async (request, response, next) => {
  try {
    const ctx = projectFilesContext(request);
    const folder = request.body?.folder ? String(request.body.folder) : null;
    requireFilesAccess(ctx, folder, "write");
    if (!request.file) throw new Error("Fichier manquant.");
    // Qui n'a qu'un dossier ne dépose que dedans : un dossier disparu ne renvoie pas le fichier à la racine.
    if (folder && !ctx.projectLevel && !(await projectFilesService.readFolders(request.params.id)).folders.includes(folder)) throw Object.assign(new Error("Dossier introuvable."), { statusCode: 404 });
    const file = await projectFilesService.saveFile(request.params.id, {
      originalname: request.file.originalname,
      buffer: request.file.buffer,
    });
    await fileSortService.markFounder(request.params.id, file.name).catch(() => {});
    if (folder) await projectFilesService.moveFile(request.params.id, file.name, folder).catch(() => {});
    // A sandboxed agent uploads through here: its reply shows the file as an attachment.
    if (request.agentSessionId) await recordFileDelivery(dataDir, store.get(request.agentSessionId)?.agentId || request.agentSessionId, { projectId: request.params.id, name: file.name, size: request.file.size, extension: path.extname(file.name).toLowerCase(), at: new Date().toISOString() }).catch(() => {});
    response.status(201).json({ file });
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/files/folders", async (request, response, next) => {
  try {
    requireFilesAccess(projectFilesContext(request), null, "write");
    const folder = await projectFilesService.createFolder(request.params.id, request.body?.name);
    response.status(201).json({ folder });
  } catch (error) { next(error); }
});
app.delete("/api/projects/:id/files/folders/:folder", async (request, response, next) => {
  try {
    requireFilesAccess(projectFilesContext(request), null, "write");
    await projectFilesService.deleteFolder(request.params.id, request.params.folder);
    await folderSharing.remove(filesSharingKey(request.params.id, request.params.folder));
    response.json({ ok: true });
  } catch (error) { next(error); }
});
// Partage d'un dossier de fichiers à des utilisateurs précis : réservé au propriétaire du projet.
app.put("/api/projects/:id/files/folders/:folder/sharing", async (request, response, next) => {
  try {
    const ctx = projectFilesContext(request);
    if (ctx.projectLevel !== "owner") throw Object.assign(new Error(ctx.projectLevel ? "Seul le propriétaire du projet partage ses dossiers." : "Projet introuvable."), { statusCode: ctx.projectLevel ? 403 : 404 });
    const { folders } = await projectFilesService.readFolders(request.params.id);
    if (!folders.includes(request.params.folder)) throw Object.assign(new Error("Dossier introuvable."), { statusCode: 404 });
    const sharing = normalizeSharing(request.body?.sharing, { ownerId: ctx.ownerId, knownProfile: (id) => Boolean(profileService.get(id)) });
    const key = filesSharingKey(request.params.id, request.params.folder);
    const before = await adminShareList();
    if (sharing.mode === "private") await folderSharing.remove(key);
    else await folderSharing.set(key, sharing);
    response.json({ folder: request.params.folder, sharing });
    announceShares(before);
  } catch (error) { next(error); }
});
app.post("/api/projects/:id/files/move", async (request, response, next) => {
  try {
    const ctx = projectFilesContext(request);
    await requireFileAccess(ctx, String(request.body?.filename || ""), "write");
    requireFilesAccess(ctx, request.body?.folder ? String(request.body.folder) : null, "write");
    await projectFilesService.moveFile(request.params.id, String(request.body?.filename || ""), request.body?.folder ? String(request.body.folder) : null);
    response.json({ ok: true });
  } catch (error) { next(error); }
});
// Shared by project files and files a user attached to a message: inline preview headers, type, then a confined send.
async function sendStoredFile(request, response, filePath, filename) {
    const isInline = request.query.inline === "1" || request.query.inline === "true" || request.query.preview === "1";
    const disposition = isInline ? "inline" : "attachment";
    response.setHeader("Content-Disposition", `${disposition}; filename="${encodeURIComponent(filename)}"`);
    if (isInline) {
      response.setHeader("X-Frame-Options", "SAMEORIGIN");
      // La visionneuse PDF du navigateur a besoin de ses propres scripts.
      if (path.extname(filename).toLowerCase() !== ".pdf") response.setHeader("Content-Security-Policy", "default-src 'self' blob: data:; script-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; sandbox");
    }
    const ext = path.extname(filename).toLowerCase();
    if ([".md", ".markdown"].includes(ext)) {
      response.setHeader("Content-Type", "text/markdown; charset=utf-8");
    } else if ([".csv", ".tsv"].includes(ext)) {
      response.setHeader("Content-Type", "text/csv; charset=utf-8");
    } else if ([".txt", ".log", ".env", ".sh", ".bash", ".zsh", ".conf", ".ini", ".toml", ".yml", ".yaml"].includes(ext)) {
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
    } else if ([".json"].includes(ext)) {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
    } else {
      response.type(ext || "application/octet-stream");
    }
    // sendFile: ETag/Last-Modified (304) et Range (video, audio, PDF lus sans tout telecharger).
    response.setHeader("Cache-Control", "private, max-age=60, must-revalidate");
    await sendConfined(request, response, filePath, [path.dirname(filePath)]);
}

app.get("/api/projects/:id/files/:filename", serveProjectFile);
async function serveProjectFile(request, response, next) {
  try {
    if (!PROJECT_PATTERN.test(request.params.id)) return response.status(404).end();
    if (request.fileGrant) {
      if (request.fileGrant.projectId !== request.params.id || request.fileGrant.filename !== request.params.filename) {
        return response.status(403).json({ error: "Grant invalide pour ce fichier." });
      }
      // A grant lives an hour: a share revoked in the meantime closes it too.
      if (!(await fileGrantStillReadable(request.fileGrant))) return response.status(404).end();
    } else if (!(request.masterAuthenticated && projectVisible(primaryProfileId, request.params.id))) {
      try { await requireFileAccess(projectFilesContext(request), request.params.filename, "read"); } catch { return response.status(404).end(); }
    }
    const filePath = await projectFilesService.getFilePath(request.params.id, request.params.filename);
    const stat = await fs.lstat(filePath);
    // Vignette: image reduite une fois, gardee sur disque; les cartes de fichiers ne telechargent plus l'original.
    if (request.query.thumb === "1" && /^\.(png|jpe?g|webp|gif|avif|heic|bmp|tiff?)$/i.test(path.extname(request.params.filename)) && stat.size > 0) {
      const thumbDir = path.join(dataDir, "thumb-cache", request.params.id);
      const thumbPath = path.join(thumbDir, `${crypto.createHash("sha1").update(`${request.params.filename}:${stat.size}:${stat.mtimeMs}`).digest("hex")}.webp`);
      if (!(await fs.stat(thumbPath).catch(() => null))) {
        await fs.mkdir(thumbDir, { recursive: true, mode: 0o700 });
        const source = await readConfined(filePath, [path.dirname(filePath)]);
        const buffer = source && await sharp(source, { animated: false, limitInputPixels: 80_000_000 }).rotate().resize(480, 480, { fit: "inside", withoutEnlargement: true }).webp({ quality: 72 }).toBuffer().catch(() => null);
        if (buffer) await fs.writeFile(thumbPath, buffer, { mode: 0o600 });
      }
      if (await fs.stat(thumbPath).catch(() => null)) {
        response.setHeader("Cache-Control", "private, max-age=86400");
        return response.sendFile(thumbPath, { headers: { "Content-Type": "image/webp" }, dotfiles: "allow", cacheControl: false });
      }
    }
    await sendStoredFile(request, response, filePath, request.params.filename);
  } catch (error) {
    next(error);
  }
}

app.get("/api/projects/:id/files/:filename/grant", async (request, response, next) => {
  try {
    try { await requireFileAccess(projectFilesContext(request), request.params.filename, "read"); } catch { return response.status(404).end(); }
    const grant = createProjectFileGrant(buildGrantSecret, {
      projectId: request.params.id,
      filename: request.params.filename,
      profileId: request.profile.id,
    });
    response.json({
      grant,
      downloadUrl: `/download/project-file/${encodeURIComponent(grant)}/${encodeURIComponent(request.params.filename)}`,
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/projects/:id/files/:filename", async (request, response, next) => {
  try {
    await requireFileAccess(projectFilesContext(request), request.params.filename, "write");
    await projectFilesService.deleteFile(request.params.id, request.params.filename);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post("/api/projects/:id/files/tell-agent", async (request, response, next) => {
  try {
    requireProject(request, "write");
    const targetAgent = String(request.body?.agentId || request.body?.agentName || "").trim();
    const action = String(request.body?.action || "share"); // 'share' ou 'request_upload'
    const filename = String(request.body?.filename || "").trim();
    const userPrompt = String(request.body?.prompt || "").trim();
    const project = projects.get(request.params.id);
    const projectName = project?.name || "ce projet";
    const dir = await projectFilesService.ensureProjectDir(request.params.id);

    let message = "";
    if (action === "request_upload") {
      message = `[Demande de fichier partagé]: L'utilisateur te demande de générer ou déposer un fichier dans l'espace partagé du projet « ${projectName} ».\n` +
        `Chemin du dossier partagé du projet : ${dir}\n` +
        (userPrompt ? `Consigne : ${userPrompt}\n` : "") +
        `Dépose directement ton/tes fichiers dans ce dossier pour qu'ils soient immédiatement téléchargeables par l'utilisateur et partagés avec le reste du noyau.`;
    } else {
      message = `[Fichier partagé]: Un fichier est disponible dans l'espace partagé du projet « ${projectName} ».\n` +
        `Chemin du dossier : ${dir}\n` +
        (filename ? `Fichier : ${filename} (chemin complet : ${path.join(dir, filename)})\n` : "") +
        (userPrompt ? `Consigne utilisateur : ${userPrompt}\n` : "Tu peux consulter ce fichier ou l'utiliser comme référence pour tes tâches.");
    }

    const result = await agentCommunication.send(targetAgent, {
      message,
      callerName: "Espace Fichiers Noyau",
      profileId: request.profile.id,
    });
    response.json({ ok: true, result });
  } catch (error) {
    next(error);
  }
});

const sessionOwnerProfile = (id) => store.get(id)?.profileId || primaryProfileId;
async function saveUpload(request, response, next) {
  try {
    if (!request.file) throw new Error("Fichier manquant.");
    if (!validSessionId(request.body?.sessionId) || !sessionWritable(request.profile.id, request.body.sessionId) || !(await tmux.exists(request.body.sessionId))) throw new Error("Session invalide.");
    const base = `${request.body.sessionId}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
    const originalExtension = path.extname(request.file.originalname).toLowerCase();
    // SVG = code vectoriel: le rasteriser en PNG le ferait passer pour une capture ([Image #1] dans le CLI).
    const image = /^image\//.test(request.file.mimetype) && request.file.mimetype !== "image/svg+xml" && originalExtension !== ".svg";
    const extension = image ? ".png" : (/^\.[a-z0-9]{1,10}$/.test(originalExtension) ? originalExtension : ".bin");
    const filename = `${base}${extension}`;
    // The agent's owner folder: a sandboxed agent only sees its owner's uploads, not those of a co-editor who sends the file.
    const dir = profileUploadDir(sessionOwnerProfile(request.body.sessionId));
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, filename);
    if (image) {
      try {
        await sharp(request.file.buffer, { limitInputPixels: 40_000_000 })
          .rotate()
          .resize({ width: 4096, height: 4096, fit: "inside", withoutEnlargement: true })
          .png({ compressionLevel: 8 })
          .toFile(target);
      } catch {
        throw new Error("Image invalide ou format non pris en charge.");
      }
    } else {
      await fs.writeFile(target, request.file.buffer, { mode: 0o600 });
    }
    response.status(201).json({ path: target, name: request.file.originalname.slice(0, 120), image });
  } catch (error) {
    next(error);
  }
}

app.post("/api/uploads/file", fileUpload.single("file"), saveUpload);
app.post("/api/uploads/image", fileUpload.single("image"), saveUpload);
// Preview of a file the signed-in profile attached to a message (own uploads only).
app.get("/api/uploads/files/:filename", async (request, response, next) => {
  try {
    const { filename } = request.params;
    if (!/^\w[\w.-]{0,200}$/.test(filename) || filename.includes("..")) return response.status(404).end();
    let filePath = path.join(profileUploadDir(request.profile.id), filename);
    if (!(await fs.stat(filePath).catch(() => null))?.isFile()) {
      // A file sent to someone else's agent lives in that owner's folder: readable by whoever can see the agent.
      const parts = filename.split("-");
      const sessionId = parts.map((_, index) => parts.slice(0, parts.length - 1 - index).join("-")).find((candidate) => validSessionId(candidate) && store.get(candidate));
      if (!sessionId || !sessionVisible(request.profile.id, sessionId)) return response.status(404).end();
      filePath = path.join(profileUploadDir(sessionOwnerProfile(sessionId)), filename);
      if (!(await fs.stat(filePath).catch(() => null))?.isFile()) return response.status(404).end();
    }
    await sendStoredFile(request, response, filePath, filename);
  } catch (error) { next(error); }
});

app.post("/api/uploads/raw-files", async (request, response, next) => {
  try {
    const { sessionId, files } = request.body || {};
    if (!validSessionId(sessionId) || !sessionWritable(request.profile.id, sessionId) || !(await tmux.exists(sessionId))) {
      throw new Error("Session invalide.");
    }
    if (!Array.isArray(files) || !files.length) {
      throw new Error("Aucun fichier fourni.");
    }
    const created = [];
    for (let i = 0; i < files.length; i++) {
      const item = files[i];
      const rawName = String(item.name || "").trim();
      const content = String(item.content ?? "");
      const safeName = rawName.replace(/[/\\?%*:|"<>]/g, "_") || `fichier-${i + 1}.txt`;
      const originalExtension = path.extname(safeName).toLowerCase();
      const extension = /^\.[a-z0-9_-]{1,15}$/.test(originalExtension) ? originalExtension : ".txt";
      const stem = (path.basename(safeName, originalExtension) || `document-${i + 1}`).slice(0, 80);
      const filename = `${sessionId}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}-${stem}${extension}`;
      const dir = profileUploadDir(sessionOwnerProfile(sessionId));
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const target = path.join(dir, filename);
      await fs.writeFile(target, content, { encoding: "utf-8", mode: 0o600 });
      created.push({ path: target, name: safeName, size: Buffer.byteLength(content, "utf-8") });
    }
    response.status(201).json({ files: created });
  } catch (error) {
    next(error);
  }
});

app.get("/api/notifications", (_request, response) => {
  response.json({ publicKey: push.publicKey() });
});

app.post("/api/notifications/subscribe", async (request, response, next) => {
  try {
    await push.subscribe(request.body?.subscription, request.profile.id, String(request.body?.deviceId || "").slice(0, 64) || null);
    response.status(201).json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/notifications/subscribe", async (request, response, next) => {
  try {
    await push.unsubscribe(request.body?.endpoint, request.profile.id);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post("/api/notifications/test", async (request, response, next) => {
  try {
    // Test grandeur nature: on emprunte l'agent le plus recent pour verifier l'icone et l'ouverture.
    const visible = (await tmux.list()).filter((session) => session.managed && sessionVisible(request.profile.id, session.id));
    // Chaque test prend l'agent suivant: on voit tourner les icones (logo projet, Codex, Claude, terminal).
    const cursor = (notificationTestCursor.get(request.profile.id) || 0) % Math.max(1, visible.length);
    notificationTestCursor.set(request.profile.id, cursor + 1);
    const sample = visible[cursor] || null;
    const devices = await push.send({
      title: sample ? agentNotificationTitle(sample.projectId ? projects.get(sample.projectId)?.name : sample.name, "Test notification") : "Noyau connecté",
      body: sample ? `Icône et ouverture de ${sample.name} vérifiées.` : "Notifications prêtes sur cet appareil.",
      tag: "noyau-test",
      icon: sample ? await notificationIcon(sample.id) : null,
      sessionId: sample?.id || null,
      url: sample ? `/?session=${encodeURIComponent(sample.id)}&profile=${encodeURIComponent(request.profile.id)}` : "/",
    }, request.profile.id);
    if (!devices) throw new Error("Aucun appareil push actif. Réactive alertes depuis app HTTPS installée.");
    response.json({ ok: true, devices, agent: sample?.name || null, icon: sample ? await notificationIcon(sample.id) : null });
  } catch (error) {
    next(error);
  }
});

app.post("/api/hooks/notify", async (request, response, next) => {
  try {
    const { source, sessionId } = request.body || {};
    let event = request.body?.event || {};
    // Un agent ne désigne pas un fichier quelconque du serveur comme sa conversation : seulement sous le dossier de son compte Claude.
    if (!request.masterAuthenticated && event.transcript_path) {
      const own = store.get(sessionId);
      const accountDir = own?.claudeAccountId ? (() => { try { return claudeAccounts.configFor(own.claudeAccountId); } catch { return null; } })() : null;
      const file = path.resolve(String(event.transcript_path));
      if (!accountDir || !file.startsWith(`${path.resolve(accountDir)}${path.sep}projects${path.sep}`) || !file.endsWith(".jsonl")) event = { ...event, transcript_path: undefined };
      // A member's agent writes into its private copy of the account: read it there, never through a link it planted.
      else if (own.profileId && tmux.sandbox?.applies(own.profileId)) {
        const copy = accountOverlay(sandboxAccounts(own.profileId), accountDir);
        const mapped = path.join(copy, path.relative(path.resolve(accountDir), file));
        event = { ...event, transcript_path: realInside(mapped, copy) ? mapped : undefined, reportedTranscript: file };
      }
    }
    const completion = (source === "codex" && event.type === "agent-turn-complete") || (source === "claude" && event.hook_event_name === "Stop");
    const attention = source === "claude" && claudeNeedsAttention(event);
    const idleNotice = source === "claude" && event.hook_event_name === "Notification" && event.notification_type === "idle_prompt";
    const existing = sessionId && validSessionId(sessionId) ? store.get(sessionId) : null;
    if (!existing) return response.status(202).json({ sent: false, reason: "unmanaged-session" });
    if (source !== existing.assistant && !(source === "claude" && existing.assistant === "claude-design")) return response.status(202).json({ sent: false, reason: "previous-provider" });
    if (source === "claude" && existing.accountSessionGuard && event.session_id !== existing.agentSessionId) return response.status(202).json({ sent: false, reason: "previous-session" });
    // Pendant une bascule, l'ancien Claude qui s'arrête signale encore le fil de son compte: le garder figeait
    // la conversation sur l'ancien fichier et faisait croire l'agent toujours limité.
    const staleAccount = source === "claude" && event.transcript_path && existing.claudeAccountId !== undefined && claudeAccountOfPath(event.reportedTranscript || event.transcript_path) !== (existing.claudeAccountId || null);
    if (staleAccount) return response.status(202).json({ sent: false, reason: "previous-account" });
    let metadata = existing;
    if (existing) {
      metadata = {
        ...existing,
        threadId: source === "codex" ? event["thread-id"] || existing.threadId : existing.threadId,
        transcriptPath: source === "claude" ? event.transcript_path || existing.transcriptPath : existing.transcriptPath,
        agentSessionId: source === "claude" ? event.session_id || existing.agentSessionId : existing.agentSessionId,
        agentState: completion || idleNotice ? "available" : attention ? "waiting" : existing.agentState,
        agentStateUpdatedAt: completion || attention || idleNotice ? new Date().toISOString() : existing.agentStateUpdatedAt,
        ...(source === "claude" && completion && event.session_id && (!existing.agentSessionId || event.session_id === existing.agentSessionId) ? { lastClaudeTurnCompletedAt: new Date().toISOString() } : {}),
      };
      await store.set(sessionId, metadata);
    }
    const migrationWasPending = Boolean(completion && sessionId && migrations.has(sessionId));
    const permissionRestart = completion && metadata?.permissionRestartPending && !migrationWasPending
      ? { id: sessionId, assistant: metadata.assistant, cwd: metadata.cwd, threadId: source === "codex" ? metadata.threadId : metadata.agentSessionId }
      : null;
    const lastMessage = source === "claude"
      ? event.last_assistant_message || await lastClaudeMessage(event.transcript_path)
      : event["last-assistant-message"] || "";
    if (completion && lastMessage) await agentMemory.checkpoint(sessionId, { assistant: source, text: lastMessage }).catch((error) => console.warn(`Mémoire agent ${sessionId}: ${error.message}`));
    if (completion && sessionId) void settleTurnTodos(sessionId, store.get(sessionId) || metadata, lastMessage).catch((error) => console.warn(`Fin de tour todos ${sessionId}: ${error.message}`));
    if (completion && sessionId) void projectSetup.onSettle(sessionId, store.get(sessionId) || metadata).catch((error) => console.warn(`Scripts de fin de tour ${sessionId}: ${error.message}`));
    const notificationLabel = agentAlertTitle(metadata?.projectId ? projects.get(metadata.projectId)?.name : null, metadata?.name);
    let payload = null;
    if (completion) {
      payload = {
        title: notificationLabel,
        body: agentAlertBody("done", metadata?.name),
        kind: "done",
        tag: `${source}-${event["thread-id"] || event.session_id || "complete"}`,
      };
    }
    if (attention) {
      payload = {
        title: notificationLabel,
        body: agentAlertBody("waiting", metadata?.name),
        kind: "waiting",
        tag: `claude-${event.session_id || "attention"}-${event.notification_type || "notification"}`,
      };
    }
    if (!payload) return response.status(202).json({ sent: false });
    if (completion && sessionId && migrations.has(sessionId)) {
      const migration = migrations.get(sessionId);
      clearTimeout(migration.timer);
      const sourceSession = store.get(sessionId);
      if (sourceSession) {
        try {
          // Quota epuise en cours de route: on repart de l'historique de la conversation
          // plutot que d'annuler la bascule.
          const recap = usableRecap(lastMessage);
          const prompt = recap
            ? `Tu reprends travail d'un autre agent. Utilise ce récapitulatif comme contexte fiable, vérifie état réel du dépôt avant modification, puis attends prochaine demande utilisateur.\n\nRÉCAPITULATIF DE PASSATION:\n${recap}`
            : (await handoverPrompt({ session: sourceSession, metadata: sourceSession, target: migration.target })).prompt;
          // L'agent change de fournisseur sur place: meme nom, meme projet, l'ancien s'efface.
          const target = await spawnHandoverSession({
            sessionId,
            session: sourceSession,
            metadata: sourceSession,
            target: migration.target,
            claudeAccountId: migration.claudeAccountId,
            prompt,
            replace: true,
          });
          migrations.delete(sessionId);
          payload = {
            title: `Contexte passé à ${assistantLabel(migration.target)}`,
            body: `${sourceSession.name} continue avec ${assistantLabel(migration.target)}${usableRecap(lastMessage) ? "" : " · repris depuis l'historique"}.`,
            tag: `migration-${target.id}`,
            url: `/?session=${encodeURIComponent(target.id)}&profile=${encodeURIComponent(sourceSession.profileId || primaryProfileId)}`,
            replyUrl: `/?session=${encodeURIComponent(target.id)}&reply=1&profile=${encodeURIComponent(sourceSession.profileId || primaryProfileId)}`,
          };
        } catch (error) {
          migrations.delete(sessionId);
          await store.set(sessionId, { ...store.get(sessionId), migrationState: "failed", migrationError: error.message });
          throw error;
        }
      }
    }
    payload.body = String(payload.body).replace(/\s+/g, " ").trim().slice(0, 220);
    payload.icon ||= await notificationIcon(sessionId);
    payload.sessionId = sessionId && validSessionId(sessionId) ? sessionId : null;
    const notificationProfileId = metadata?.profileId || primaryProfileId;
    payload.url ||= sessionId && validSessionId(sessionId) ? `/?session=${encodeURIComponent(sessionId)}&profile=${encodeURIComponent(notificationProfileId)}` : "/";
    payload.replyUrl ||= sessionId && validSessionId(sessionId) ? `/?session=${encodeURIComponent(sessionId)}&reply=1&profile=${encodeURIComponent(notificationProfileId)}` : payload.url;
    payload.actions = [{ action: "reply", title: "Répondre" }];
    // Ecran ouvert sur cet agent: rien a annoncer. Sinon, seul l'appareil aux commandes sonne.
    const devices = watchingSession(notificationProfileId, sessionId)
      ? 0
      : await push.send(payload, notificationProfileId, activeDevice(notificationProfileId));
    response.json({ sent: true, devices });
    if (permissionRestart?.threadId) schedulePermissionRestart(sessionId, permissionRestart);
  } catch (error) {
    next(error);
  }
});

// L'écran est relu ici: si la question a changé depuis l'affichage, rien n'est envoyé.
const promptChoiceKey = (label) => String(label || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
app.post("/api/sessions/:id/prompt-answer", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "Cet agent est partagé avec toi en lecture seule." : "Agent introuvable." }); }
    // Même capture que la carte affichée: l'écran visible seul coupe les menus hauts.
    // Capture fraiche (sans cache) et ecran visible en secours: un redimensionnement ou un relevé en retard
    // ne doit pas faire rater la reponse. Meme menu = memes choix, meme si la question s'est re-coupee.
    tmux.invalidateReads(["capture-pane", "-t", id]);
    const prompt = parsePanePrompt(await tmux.capture(id, 200)) || parsePanePrompt(await tmux.captureVisible(id));
    const sameChoices = (candidate) => Array.isArray(request.body?.labels) && candidate.options.length === request.body.labels.length
      && candidate.options.every((option, index) => promptChoiceKey(option.label) === promptChoiceKey(request.body.labels[index]));
    if (!prompt) return response.status(409).json({ error: "Plus de question ouverte dans le terminal : l'agent a peut-être déjà continué." });
    if (prompt.fingerprint !== request.body?.fingerprint && !sameChoices(prompt)) return response.status(409).json({ error: "La question a changé dans le terminal. Vérifie-la puis réponds de nouveau." });
    const keys = answerKeys(prompt, Number(request.body?.option), request.body?.text);
    if (!keys) return response.status(400).json({ error: "Réponse invalide." });
    await tmux.sendKeys(id, keys);
    response.json({ ok: true });
  } catch (error) { next(error); }
});

// Connexion Claude depuis le fil : seul le propriétaire de l'agent y tape, jamais une personne à qui il est partagé.
app.post("/api/sessions/:id/claude-sign-in", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionOwned(request.profile.id, id)) return response.status(404).json({ error: "Agent introuvable." });
    tmux.invalidateReads(["capture-pane", "-t", id]);
    const setup = engineSetupPending(await tmux.captureVisible(id), store.get(id)?.assistant);
    const keys = claudeSignInKeys(setup, request.body?.action, request.body?.code);
    if (!keys) return response.status(409).json({ error: setup?.engine === "claude" && request.body?.action === "code" ? "Code de connexion invalide : colle le code affiché par Claude après la connexion." : "La connexion Claude a changé d'étape dans le terminal. Vérifie-la puis réessaie." });
    await tmux.sendKeys(id, keys);
    response.json({ ok: true });
  } catch (error) { next(error); }
});

app.post("/api/sessions/:id/dismiss-waiting", async (request, response, next) => {
  try { const id = request.params.id; if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "Cet agent est partagé avec toi en lecture seule." : "Agent introuvable." }); } const current = store.get(id); if (!current) return response.status(404).json({ error: "Agent introuvable." }); promptWatcher.dismiss(id); if (current.agentState === "waiting") await store.set(id, { ...current, agentState: "available", agentStateUpdatedAt: new Date().toISOString() }); response.json({ ok: true }); } catch (error) { next(error); }
});

app.get("/api/sessions/:id/autonomy", (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) return response.status(404).json({ error: "Agent introuvable." });
    response.set("Cache-Control", "no-store").json({ autonomy: autonomousAgents.view(id), settings: autonomousAgents.settings(id) });
  } catch (error) { next(error); }
});

app.post("/api/sessions/:id/autonomy/cycle", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionOwned(request.profile.id, id)) return response.status(404).json({ error: "Agent introuvable." });
    response.json({ autonomy: await autonomousAgents.requestCycle(id) });
  } catch (error) { next(error); }
});

app.put("/api/sessions/:id/restrictions", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionOwned(request.profile.id, id)) return response.status(404).json({ error: "Agent introuvable." });
    response.json({ restrictions: await autonomousAgents.setRestrictions(id, request.body?.restrictions ?? null), settings: autonomousAgents.settings(id) });
  } catch (error) { next(error); }
});

// Lit uniquement l'agrégat du thread de stats: aucun scan ne part d'une requête navigateur.
app.get("/api/quota-stats", async (request, response, next) => {
  try {
    const period = parseQuotaPeriod(request.query);
    if (!period) return response.status(400).json({ error: "Période invalide." });
    const raw = await quotaStats.query(period);
    const profileId = request.profile.id;
    const visible = filterQuotaStats(raw, {
      canSeeFolders: profileId === primaryProfileId,
      // Agent disparu : même règle que sessionVisible, le projet prime sur l'ancien drapeau shared.
      isAgentVisible: (row) => (row.sessionId && store.get(row.sessionId) ? sessionVisible(profileId, row.sessionId) : row.profileId === profileId || (!row.profileId && profileId === primaryProfileId) || (row.projectId && projects.get(row.projectId) ? projectVisible(profileId, row.projectId) : row.shared === true)),
    });
    if (visible.status === "ok") {
      for (const provider of Object.values(visible.providers)) for (const row of provider.rows) row.projectName = row.projectId ? projects.get(row.projectId)?.name || null : null;
    }
    const yields = visible.status === "ok" ? await quotaStats.yields({ quota: (provider) => providerState.get(provider), savedFile: path.join(dataDir, "autonomy-yields.json") }) : {};
    response.set("Cache-Control", "no-store").json({ ...addQuotaEstimates(visible, yields), period: period.period, canSeeFolders: profileId === primaryProfileId });
  } catch (error) { next(error); }
});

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

// Vue globale : chaque utilisateur ne reçoit ensuite que ses propres partages.
async function adminAllShares() {
  return [...await adminShareList(), ...listNoteShares({ notes: Object.values(notes.notes.all()), notebooks: Object.values(notes.notebooks.all()) })];
}

async function adminRevokeShare({ kind, key, userId }) {
  if (kind === "note" || kind === "notebook") {
    const store = kind === "note" ? notes.notes : notes.notebooks;
    const item = store.get(key);
    const sharing = item && withoutUser(item.sharing, userId);
    if (!sharing) return false;
    await store.set(key, { ...item, sharing });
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

// Droit retiré = effet immédiat : agents du compte arrêtés (conversation gardée), accès complet ramené à supervisé.
async function applyGrantChange(profileId, before, after) {
  const owned = Object.entries(store.all()).filter(([, entry]) => entry?.profileId === profileId && !entry.archived);
  for (const [id, entry] of owned) {
    if (before.agents && !after.agents) { await tmux.suspend(id).catch((error) => console.warn(`[droits] arrêt ${id}: ${error.message}`)); continue; }
    if (!before.agents && after.agents && entry.suspendedAt) {
      await store.set(id, { ...store.get(id), suspendedAt: null });
      await tmux.restartAgent({ id, assistant: entry.assistant, model: entry.model, cwd: entry.cwd, threadId: entry.agentSessionId || entry.threadId || null, yolo: Boolean(entry.yolo) && after.fullAccess }).catch((error) => console.warn(`[droits] reprise ${id}: ${error.message}`));
      continue;
    }
    if (before.fullAccess && !after.fullAccess && (entry.yolo || entry.permissionMode === "full")) {
      await store.set(id, { ...store.get(id), yolo: false, permissionMode: "supervised" });
      if (await tmux.exists(id).catch(() => false)) await tmux.restartAgent({ id, assistant: entry.assistant, model: entry.model, cwd: entry.cwd, threadId: entry.agentSessionId || entry.threadId || null, yolo: false }).catch((error) => console.warn(`[droits] relance ${id}: ${error.message}`));
      await store.set(id, { ...store.get(id), runningYolo: false, runningPermissionMode: "supervised" });
    }
  }
}

// Nouvelles versions : vérifiées au démarrage puis toutes les 6 h, montrées à l'admin seul.
const updateChecker = new UpdateChecker({ file: path.join(dataDir, "update", "check.json"), currentVersion: appVersion, log: (line) => console.warn(line) });
if (!process.env.NOYAU_UPDATE_RUNNER) updateChecker.start();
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
  adminOnly: (req, res, next) => (isAdminRequest(req) ? next() : res.status(403).json({ error: "Accès réservé à l'administrateur." })),
  projects, projectInput, gateway, notes, log: console,
}));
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
  sessions: loginSessions,
  signOut: signOutEverywhere,
  loginAttempts,
  system: () => ({ dataDir, startedAt: serverStartedAt, node: process.version, platform: `${os.type()} ${os.release()}`, hostname: os.hostname() }),
  settings: {
    // sandbox : agents des membres isolés par bwrap (lot U3), affiché à côté du droit « Agents ».
    get: () => ({ ...authSettings(), sandbox: Boolean(tmux.sandbox) }),
    set: async (input) => {
      if (typeof input.picker === "boolean") await authSettingsStore.set("picker", input.picker);
      if (SIGNUP_MODES.has(input.signup)) await authSettingsStore.set("signup", input.signup);
      if (typeof input.shareSubscriptions === "boolean") await authSettingsStore.set("shareSubscriptions", input.shareSubscriptions);
      return { ...authSettings(), sandbox: Boolean(tmux.sandbox) };
    },
  },
  onCreated: (profile) => ensureProfileRuntime(profile.id),
  onDisabled: (id) => gateway.keys.revokeProfile(id),
  onRemoved: async (id) => {
    await apiTokens.revokeProfile(id);
    await gateway.keys.revokeProfile(id);
    await gateway.policy.forgetProfile(id);
    await automations.removeProfile(id);
    await notes.removeProfile(id);
    for (const key of Object.keys(folderSharing.all())) if (key.startsWith(`todo:${id}/`)) await folderSharing.remove(key);
  },
}));

// Partagés avec moi / par moi : chacun ne voit que ce qui le concerne ; seul le propriétaire retire une personne de son partage.
const mySharesOptions = { isActive: (id) => profileService.isActive(id), nameOf: (id) => profileService.get(id)?.name || id };
app.get("/api/shareable", async (request, response, next) => {
  try {
    const owner = request.profile.id;
    const mine = ownedProjects(owner);
    const items = mine.map(([id, project]) => ({ kind: "project", key: id, projectId: id, label: project.name || id, sharing: project.sharing }));
    for (const [id, project] of mine) {
      const { folders } = await projectFilesService.readFolders(id);
      for (const folder of folders) items.push({ kind: "files-folder", key: `files:${id}/${folder}`, projectId: id, folder, label: `${project.name} / ${folder}`, sharing: folderSharing.get(`files:${id}/${folder}`) });
    }
    const view = await todosView(request.profile);
    for (const folder of view.folders) if (folder.id !== ROOT_FOLDER && !folder.ownerProfileId) items.push({ kind: "todo-folder", key: `todo:${owner}/${folder.id}`, folder: folder.id, label: folder.name, sharing: folder.sharing });
    for (const note of Object.values(notes.notes.all())) if (note.ownerId === owner && !note.trashedAt) items.push({ kind: "note", key: note.id, label: note.title || note.id, sharing: note.sharing });
    for (const notebook of Object.values(notes.notebooks.all())) if (notebook.ownerId === owner && !notebook.personal && !notebook.projectId) items.push({ kind: "notebook", key: notebook.id, label: notebook.name, sharing: notebook.sharing });
    response.json({ items });
  } catch (error) { next(error); }
});
app.get("/api/shares", async (request, response, next) => {
  try { response.json(sharesFor(await adminAllShares(), request.profile.id, mySharesOptions)); } catch (error) { next(error); }
});
app.delete("/api/shares", async (request, response, next) => {
  try {
    const { kind, key, userId } = request.body || {};
    const share = sharesFor(await adminAllShares(), request.profile.id, mySharesOptions).byMe.find((item) => item.kind === kind && item.key === key);
    if (!share || !share.users.some((user) => user.id === userId)) throw Object.assign(new Error("Partage introuvable."), { statusCode: 404 });
    await adminRevokeShare({ kind, key, userId });
    response.json(sharesFor(await adminAllShares(), request.profile.id, mySharesOptions));
  } catch (error) { next(error); }
});

// Le destinataire quitte un partage : il n'y a plus accès et il disparaît de sa vue Partages.
app.post("/api/shares/leave", async (request, response, next) => {
  try {
    const { kind, key } = request.body || {};
    const share = sharesFor(await adminAllShares(), request.profile.id, mySharesOptions).withMe.find((item) => item.kind === kind && item.key === key);
    if (!share) throw Object.assign(new Error("Partage introuvable."), { statusCode: 404 });
    if (kind === "project") {
      const project = projects.get(key);
      const sharing = leaveSharing(project?.sharing, request.profile.id);
      if (sharing) await projects.set(key, { ...project, sharing, shared: sharing.mode !== "private", updatedAt: new Date().toISOString() });
    } else if (kind === "note" || kind === "notebook") {
      const noteStore = kind === "note" ? notes.notes : notes.notebooks;
      const item = noteStore.get(key);
      const sharing = leaveSharing(item?.sharing, request.profile.id);
      if (sharing) await noteStore.set(key, { ...item, sharing });
    } else {
      const sharing = leaveSharing(folderSharing.get(key), request.profile.id);
      if (sharing?.mode === "private") await folderSharing.remove(key);
      else if (sharing) await folderSharing.set(key, sharing);
    }
    response.json(sharesFor(await adminAllShares(), request.profile.id, mySharesOptions));
  } catch (error) { next(error); }
});

// « X a partagé Y avec vous » dans le fil et en push, pour chaque accès nouveau ; jamais bloquant pour la réponse.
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
  notifyGrants(grants).catch(() => {});
}

app.use("/api/usage", usageRoutes({ quotaStats, usagePrices, primaryProfileId, isAdmin: (id) => profileService.isAdmin(id) }));

// Formulaire: lit seulement le cache de l'estimateur. Un scan éventuel part en tâche de fond, la réponse n'attend pas.
app.get("/api/autonomy/estimate", (request, response, next) => {
  try {
    const id = request.query.sessionId ? String(request.query.sessionId) : null;
    const entry = id && validSessionId(id) && sessionVisible(request.profile.id, id) ? store.get(id) : null;
    const assistant = AUTONOMY_ASSISTANTS.includes(request.query.assistant) ? request.query.assistant : entry?.assistant;
    if (!AUTONOMY_ASSISTANTS.includes(assistant)) return response.json({ estimate: { status: "unavailable" } });
    if (Date.now() - autonomyEstimator.lastPassAt > 5 * 60_000) void autonomyEstimator.refresh({ agents: autonomousAgents.entries().map(([, item]) => item.autonomy) }).catch((error) => console.warn(`[autonomie] estimation: ${error.message}`));
    const cadenceHours = validCadence(request.query.cadenceHours);
    response.set("Cache-Control", "no-store").json({ estimate: autonomyEstimator.missionEstimate({
      assistant,
      levelKey: levelTurnKey(assistant, request.query.level),
      cadenceHours,
      cycles: entry?.assistant === assistant ? entry.autonomy?.mission?.cycles || [] : [],
      cap: validBudget(request.query.budget ? { [assistant]: request.query.budget } : entry?.autonomy?.mission?.budget)[assistant],
    }) });
  } catch (error) { next(error); }
});

// Catalogue du formulaire de restriction. Modèles Codex: ceux que la CLI a réellement listés sur cette machine.
let codexModelsCache = { at: 0, models: [] };
async function codexModels() {
  if (Date.now() - codexModelsCache.at < 5 * 60_000) return codexModelsCache.models;
  const models = await fs.readFile(path.join(os.homedir(), ".codex", "models_cache.json"), "utf8")
    .then((text) => (JSON.parse(text).models || []).map((item) => item.slug || item.id).filter(Boolean), () => []);
  codexModelsCache = { at: Date.now(), models };
  return models;
}

app.get("/api/autonomy/catalog", async (request, response, next) => {
  try {
    response.json({ engines: [
      { id: "claude", label: "Claude", models: ["haiku", "sonnet", "opus"] },
      { id: "codex", label: "Codex", models: await codexModels() },
      { id: "antigravity", label: "Antigravity", models: [] },
    ].filter((engine) => installedAssistants[engine.id] !== false && engineEnabled(engine.id)), defaults: MISSION_DEFAULTS });
  } catch (error) { next(error); }
});

app.patch("/api/sessions/:id/autonomy", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionOwned(request.profile.id, id)) return response.status(404).json({ error: "Agent introuvable." });
    response.json({ autonomy: await autonomousAgents.update(id, request.body || {}, { projectAllowed: (projectId) => projectVisible(request.profile.id, projectId) }) });
  } catch (error) { next(error); }
});

// Read only the transcript explicitly bound to this agent; never guess by cwd.
// Plusieurs écrans qui suivent le même agent partagent un seul calcul (en cours ou vieux de moins de 1,5 s).
const conversationResponses = new Map();
app.get("/api/sessions/:id/conversation", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) return response.status(404).json({ error: "Agent introuvable." });
    const memoKey = `${request.profile.id}|${id}|${request.query.limit || ""}`;
    const memo = conversationResponses.get(memoKey);
    // Un relevé bloqué ne doit pas figer la conversation pour tous les clients: passé 10 s, on relance.
    const send = async (promise, waited) => {
      const { timing, ...body } = await promise;
      response.set("Cache-Control", "no-store").set("Server-Timing", waited ? `memo;dur=${(performance.now() - waited).toFixed(1)}` : timing);
      return response.json(body);
    };
    // Les phases bornées gardent un relevé sous 10 s ; un relevé plus vieux est relancé plutôt qu'attendu.
    if (memo && ((memo.pending && Date.now() - memo.at < 10_000) || (!memo.pending && Date.now() - memo.at < 1500))) return send(memo.promise, performance.now());
    const promise = buildConversationResponse(request, id);
    conversationResponses.set(memoKey, { promise, pending: true, at: Date.now() });
    promise.then(() => { const item = conversationResponses.get(memoKey); if (item?.promise === promise) Object.assign(item, { pending: false, at: Date.now() }); }, () => conversationResponses.delete(memoKey));
    if (conversationResponses.size > 200) conversationResponses.delete(conversationResponses.keys().next().value);
    await send(promise);
  } catch (error) { next(error); }
});

const antigravityConvMemo = new Map();
const SLOW_CONVERSATION_MS = 3000;
function engineSetupView(setup, metadata) {
  return setup?.engine === "claude" ? { ...setup, personal: personalClaude(metadata?.profileId, metadata) } : setup;
}

async function buildConversationResponse(request, id) {
  {
    const timer = phaseTimer();
    let metadata = store.get(id);
    const session = (await timer.step("tmux-list", tmux.list())).find((item) => item.id === id);
    if (session?.assistant === "antigravity" && session.panePid) {
      // Le balayage des processus agy est couteux: une fois par 20 s et par panneau suffit.
      const seen = antigravityConvMemo.get(session.panePid);
      const activeConv = seen && Date.now() - seen.at < 20_000 ? seen.id : await timer.bounded("antigravity", usage.discoverAntigravityConversation(session.panePid, session.cwd), 3000, seen?.id || metadata?.conversationId || null);
      if (!seen || Date.now() - seen.at >= 20_000) antigravityConvMemo.set(session.panePid, { id: activeConv, at: Date.now() });
      if (activeConv && activeConv !== metadata?.conversationId) {
        metadata = { ...metadata, conversationId: activeConv };
        await store.set(id, metadata);
      }
    }
    // Lectures independantes en parallele: le releve ne coute plus la somme de leurs durees.
    // Capture du terminal et sous-agents sont accessoires : bornés, ils ne retiennent jamais la fin du fil.
    const [pane, visiblePane, subagentList] = await Promise.all([
      timer.bounded("pane", tmux.capture(id).catch(() => ""), 2500, ""),
      session?.assistant === "codex" ? timer.bounded("pane-visible", tmux.captureVisible(id).catch(() => ""), 2500, "") : "",
      metadata?.transcriptPath ? timer.bounded("subagents", subagentReader.list(metadata.transcriptPath).catch(() => []), 2500, []) : [],
    ]);
    const state = agentStatus(metadata, metadata, promptWatcher.isWaiting(id), Date.now(), pane).state;
    const { calls, ...result } = await timer.step("transcript", readAgentConversation(metadata, { handover, agentMap, working: state === "working", tools: true, depth: Number.parseInt(request.query.limit, 10) || undefined }));
    if (timer.total() > SLOW_CONVERSATION_MS) console.warn(`[conversation lente] ${id} ${slowSummary(timer.phases(), timer.total())}`);
    const paneQuotaExhausted = paneAgentState(visiblePane) !== "working" && codexPaneQuotaExhausted(visiblePane);
    const paneError = state !== "working" ? paneEngineError(visiblePane || pane.split("\n").slice(-20).join("\n")) : null;
    const quotaProvider = session?.assistant === "claude-design" ? "claude" : session?.assistant;
    const quota = metadata?.claudeAccountId ? providerState.get(`claude-account:${metadata.claudeAccountId}`) || null : ["codex", "claude", "antigravity"].includes(quotaProvider) ? providerState.get(quotaProvider) || null : null;
    const subagents = subagentList;
    const limit = Number.parseInt(request.query.limit, 10);
    const total = result.messages.length;
    const messages = limit > 0 ? result.messages.slice(-limit) : result.messages;
    return ({ ...result, messages, total, tools: calls ? toolsForWindow(calls, messages) : [], quota, paneQuotaExhausted, paneError, subagents: subagents.map(({ prompt, ...item }) => ({ ...item, lastText: String(item.lastText || "").slice(0, 300) })), autonomy: autonomousAgents.view(id), panePrompt: parsePanePrompt(pane), mcpSignIn: mcpSignInPending(pane), engineSetup: engineSetupView(engineSetupPending(pane, session?.assistant || metadata?.assistant), metadata), addedSkills: Array.isArray(metadata?.addedSkills) ? metadata.addedSkills : [], fileDeliveries: await readFileDeliveries(dataDir, metadata?.agentId || id, { allowProject: (projectId) => projectVisible(request.profile.id, projectId), extra: deliveriesFromCalls(calls, { projects: projects.all(), defaultProjectId: session?.projectId || metadata?.projectId || null }) }), contextEvents: metadata.contextEvents || [], contextTransition: Date.now() - Date.parse(metadata.contextTransition?.startedAt || 0) < CONTEXT_TRANSITION_MAX_MS ? metadata.contextTransition : null, activity: state === "working" ? liveActivity(pane) : "" , timing: timer.header() });
  }
}

async function buildSessionsResponse(request) {
  {
    const sessions = (await tmux.list()).filter((session) => sessionVisible(request.profile.id, session.id));
    const enriched = await Promise.all(sessions.map(async (session) => {
      let metadata = store.get(session.id) || {};
      let updatedMetadata = false;
      if (session.assistant === "codex" && !metadata.threadId) {
        const threadId = await usage.discoverCodexThread(session.panePid);
        if (threadId) {
          metadata = { ...metadata, threadId };
          updatedMetadata = true;
        }
      }
      if (["claude", "claude-design"].includes(session.assistant) && !metadata.transcriptPath) {
        const transcriptPath = await usage.discoverClaudeTranscript(session.cwd, metadata.agentSessionId, metadata.claudeAccountId);
        if (transcriptPath) {
          metadata = { ...metadata, transcriptPath };
          updatedMetadata = true;
        }
      }
      if (session.assistant === "antigravity") {
        const conversationId = await usage.discoverAntigravityConversation(session.panePid, session.cwd);
        if (conversationId && conversationId !== metadata.conversationId) {
          metadata = { ...metadata, conversationId };
          updatedMetadata = true;
        }
      }
      if (updatedMetadata) {
        await store.set(session.id, metadata);
      }
      const project = session.projectId ? projects.get(session.projectId) : null;
      const owner = profileService.resolve(session.profileId);
      const pane = await tmux.capture(session.id);
      const enrichedSession = { ...session, ...threadPins.view(request.profile.id, session.id, metadata), team: metadata?.team || null, canEdit: session.profileId === request.profile.id, canDrive: sessionWritable(request.profile.id, session.id), owner: { id: owner.id, name: owner.name }, project: project ? { id: session.projectId, name: project.name } : null, logoUrl: logoUrl(session, request.profile.id), agentStatus: withSubagents(agentStatus(session, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane), metadata.transcriptPath ? await subagentReader.list(metadata.transcriptPath) : []), usage: await usage.get({ ...session, ...metadata }, pane) };
      const updateEngine = engineOf(session.assistant);
      const updateState = updateEngine ? engineUpdates.view(updateEngine) : null;
      const engineUpdate = updateState ? { engine: updateEngine, label: updateState.label, latest: updateState.latest, available: updateState.available, updating: updateState.updating, canInstall: request.profile.id === primaryProfileId, outdated: await engineUpdates.outdated(updateEngine, session.panePid) } : null;
      return { ...enrichedSession, ...(session.assistant === "claude" && request.profile.id === primaryProfileId && session.profileId === request.profile.id ? { claudeAccountId: metadata.claudeAccountId || null } : {}), engineUpdate, agentStatus: metadata.hibernatedAt && enrichedSession.agentStatus?.state !== "working" ? { ...enrichedSession.agentStatus, state: "available", label: "En veille", detail: "Se réveille au prochain message.", hibernated: true } : missionStatus(enrichedSession.agentStatus, metadata.autonomy), autonomous: metadata.autonomy?.enabled ? { mission: missionActive(metadata.autonomy), paused: Boolean(metadata.autonomy.paused) } : null, restrictions: metadata.restrictions || null, autoFresh: metadata.autoFresh !== false, contextAdvice: contextAdvice(enrichedSession) };
    }));
    // Les quotas sont ceux du compte: on préserve le relevé direct (live) s'il existe.
    let codexState = providerState.get("codex");
    if (!codexState?.windows?.length || codexState.source === "session") {
      const codexWindows = new Map();
      for (const session of enriched) {
        if (session.assistant !== "codex") continue;
        for (const window of session.usage?.rateWindows || []) {
          const current = codexWindows.get(window.windowMinutes);
          const fresher = !current || String(window.resetsAt) > String(current.resetsAt);
          if (fresher) codexWindows.set(window.windowMinutes, window);
        }
      }
      for (const window of codexState?.windows || []) {
        const current = codexWindows.get(window.windowMinutes);
        const fresher = !current || String(window.resetsAt) > String(current.resetsAt);
        if (fresher) codexWindows.set(window.windowMinutes, window);
      }
      const codexQuota = [...codexWindows.values()].sort((left, right) => (left.windowMinutes || 0) - (right.windowMinutes || 0));
      if (codexQuota.length && JSON.stringify(codexQuota) !== JSON.stringify(codexState?.windows || [])) {
        await providerState.set("codex", { windows: codexQuota, source: "session", ...(codexState?.plan ? { plan: codexState.plan } : {}), updatedAt: new Date().toISOString() });
        codexState = providerState.get("codex");
      }
    }
    return ({
      assistants: installedAssistants,
      disabledEngines: adminDisabledEngines(),
      disabledSubscriptions: subscriptions.disabledKeys(),
      sessions: enriched,
      quotas: {
        codex: codexState?.windows?.length
          ? refreshExpiredQuota({ remainingPercent: codexState.windows[0].remainingPercent, resetsAt: codexState.windows[0].resetsAt, windowMinutes: codexState.windows[0].windowMinutes, windows: codexState.windows, plan: codexState.plan || null, updatedAt: codexState.updatedAt, source: codexState.source })
          : null,
        claude: refreshExpiredQuota(providerState.get("claude")) || null,
        claudeAccounts: request.profile.id === primaryProfileId ? claudeAccountQuotas.view() : [],
        antigravity: withHostManualPlan("antigravity", refreshExpiredQuota(providerState.get("antigravity")) || null),
      },
    });
  }
}
app.get("/api/sessions", async (request, response, next) => {
  try { response.json(await heavyReads.get(`sessions|${request.profile.id}`, () => buildSessionsResponse(request), { fresh: 1500, maxStale: 30_000 })); }
  catch (error) { next(error); }
});

app.get("/api/sessions/suggest-description", async (request, response, next) => {
  try {
    const name = String(request.query?.name || "").trim();
    const assistant = String(request.query?.assistant || "").trim();
    const cwd = String(request.query?.cwd || "").trim();
    const projectId = String(request.query?.projectId || "").trim();
    const project = projectId && projectVisible(request.profile?.id, projectId) ? projects.get(projectId) : null;
    const description = await suggestAgentDescription({
      name,
      assistant,
      cwd,
      projectName: project?.name || null,
      localLlm,
    });
    response.json({ description });
  } catch (error) {
    next(error);
  }
});

// Champs qu'une personne peut fixer à la création ; le reste (fil repris, transcript, compte moteur, alias…) est interne.
const SESSION_CREATE_FIELDS = ["assistant", "name", "description", "model", "cwd", "prompt", "permissionMode", "yolo", "customCommand", "projectLogo", "projectId", "scratch", "favorite", "shared", "autonomy", "restrictions", "worktree", "replaceId", "todoId"];
app.post("/api/sessions", async (request, response, next) => {
  try {
    request.body = Object.fromEntries(SESSION_CREATE_FIELDS.filter((key) => request.body?.[key] !== undefined).map((key) => [key, request.body[key]]));
    // Remplacer un agent = le reprendre (id, mémoire, conversation) : seulement le sien.
    if (request.body.replaceId !== undefined && !(typeof request.body.replaceId === "string" && validSessionId(request.body.replaceId) && sessionOwned(request.profile.id, request.body.replaceId))) { const seen = typeof request.body.replaceId === "string" && validSessionId(request.body.replaceId) && sessionVisible(request.profile.id, request.body.replaceId); return response.status(seen ? 403 : 404).json({ error: seen ? "Seul le propriétaire de l'agent peut le remplacer." : "Agent introuvable." }); }
    // Agent started on a ticket: it works on the ticket's branch and the task is tied to it from the first turn.
    const ticket = request.body?.todoId ? await ticketToStart(request, request.body.todoId) : null;
    if (ticket && !request.body.projectId) request.body.projectId = ticket.todo.projectId;
    if (ticket && !String(request.body.prompt || "").trim()) request.body.prompt = ticket.prompt;
    if (request.body?.projectId && !projectVisible(request.profile.id, request.body.projectId)) throw new Error("Projet introuvable.");
    const replacedProject = request.body?.replaceId ? store.get(request.body.replaceId)?.projectId || null : undefined;
    if (request.body?.projectId && request.body.projectId !== replacedProject && !projectWritable(request.profile.id, request.body.projectId)) throw refusal(projectVisible(request.profile.id, request.body.projectId), "Ce projet est partagé avec toi en lecture seule.", "Projet introuvable.");
    assertProfileLimits(request.profile.id, request.body?.assistant, request.body?.replaceId);
    if ((request.body?.permissionMode === "full" || request.body?.yolo === true) && !profileService.can(request.profile.id, "fullAccess")) throw Object.assign(new Error(FULL_ACCESS_REFUSAL), { statusCode: 403 });
    if (request.body?.cwd) assertDirectoryAllowed(request.profile.id, path.resolve(workspaceRoot, String(request.body.cwd).trim().replace(/^~(?=$|\/)/, os.homedir())));
    if (installedAssistants[request.body?.assistant] === false) throw new Error(`${assistantLabel(request.body?.assistant)} n'est pas installé sur ce PC.`);
    const project = request.body?.projectId ? projects.get(request.body.projectId) : null;
    const shared = request.body?.shared === undefined ? Boolean(project?.shared) : Boolean(request.body.shared);
    // Description instantanée (heuristiques) : le LLM local, jusqu'à 3 s, l'affine après la réponse au lieu de retarder la création.
    const typedDescription = request.body?.description?.trim();
    const describe = (llm) => suggestAgentDescription({
      name: request.body?.name,
      assistant: request.body?.assistant,
      model: request.body?.model,
      cwd: request.body?.cwd,
      projectName: project?.name || null,
      localLlm: llm,
    });
    const description = typedDescription || await describe(null);
    const projectLogo = request.body?.projectLogo !== undefined
      ? Boolean(request.body.projectLogo)
      : Boolean(request.body?.projectId);
    // Fil sans projet : dossier brouillon à part, transformable en projet ensuite.
    // Sans projet ni dossier, un membre part d'un brouillon : le dossier homonyme du workspace peut être à quelqu'un d'autre.
    const memberScratch = !project && !request.body?.cwd && !profileService.isAdmin(request.profile.id);
    const cwd = (request.body?.scratch || memberScratch) && !project && !request.body?.cwd ? await scratchDirectory(dataDir, request.body?.name, undefined, undefined, profileService.isAdmin(request.profile.id) ? null : request.profile.id) : await resolveAgentDirectory({ cwd: request.body?.cwd, name: request.body?.name, project, workspaceRoot });
    // Le dossier calculé (projet, nom) compte aussi, pas seulement celui qu'on tape.
    assertDirectoryAllowed(request.profile.id, cwd);
    const wantsAutonomy = request.body?.autonomy?.enabled === true;
    if (wantsAutonomy && !AUTONOMY_ASSISTANTS.includes(request.body?.assistant)) throw new Error("Autonomie réservée aux agents Claude et Codex.");
    if (wantsAutonomy && request.body.autonomy.watch?.projectIds?.some((id) => !projectVisible(request.profile.id, id))) throw new Error("Projet introuvable.");
    const restrictions = normalizeRestrictions(request.body?.restrictions);
    assertEngineAllowed(restrictions, request.body?.assistant);
    if (wantsAutonomy && request.body.autonomy.level !== undefined && !allowedLevels(restrictions, request.body.assistant).includes(request.body.autonomy.level)) throw new Error(`Niveau interdit pour cet agent : ${request.body.autonomy.level}.`);
    if (wantsAutonomy && request.body.autonomy.mission?.text?.trim() && !request.body.projectId) throw new Error("Une mission doit être rattachée à un projet : ses décisions et son suivi y vivent.");
    // Niveau absent: le cran permis le plus proche de « normal ». Mission: premier cycle dès le prochain tour de boucle.
    const autonomy = wantsAutonomy ? newAutonomy({ ...request.body.autonomy, level: closestLevel(restrictions, request.body.assistant, request.body.autonomy.level) }, Date.now(), { firstCycleAt: Date.now() }) : null;
    const resolvedMode = resolvePermissionMode({ permissionMode: request.body?.permissionMode, yolo: typeof request.body?.yolo === "boolean" ? request.body.yolo : undefined, projectDefault: project?.defaultPermissionMode || "supervised" });
    // Défaut « accès complet » d'un projet partagé : un membre sans ce droit démarre supervisé.
    const permissionMode = resolvedMode === "full" && !profileService.can(request.profile.id, "fullAccess") ? "supervised" : resolvedMode;
    // Dossier séparé : demandé, ou réglage du projet (defaultWorktree de noyau.json) quand rien n'est précisé.
    const wantWorktree = typeof request.body?.worktree === "boolean" ? request.body.worktree : await projectSetup.defaultWorktree({ projectId: request.body?.projectId || null, cwd });
    const isolated = wantWorktree && !request.body?.replaceId ? await projectSetup.createWorktree({ projectId: request.body?.projectId || null, cwd, name: request.body?.name || request.body?.assistant || "agent", prompt: request.body?.prompt || "", branch: ticket?.branch || null }) : null;
    const ticketNote = ticket && !isolated ? `Travaille sur la branche \`${ticket.branch}\` : \`git switch ${ticket.branch} 2>/dev/null || git switch -c ${ticket.branch}\` avant de modifier quoi que ce soit.` : null;
    const prompt = isolated ? [request.body?.prompt, worktreePrompt(isolated)].filter(Boolean).join("\n\n") : [request.body?.prompt, ticketNote].filter(Boolean).join("\n\n") || request.body?.prompt;
    const session = await tmux.create({ ...(request.body || {}), prompt, permissionMode, yolo: permissionMode === "full", claudeAccountId: null, newClaudeSessionId: null, cwd: isolated?.cwd || cwd, projectLogo, description, profileId: request.profile.id, shared, autonomy, restrictions });
    if (isolated) {
      projectSetup.adopt(isolated.scope, session.id);
      const record = store.get(session.id);
      if (record) await store.set(session.id, { ...record, worktree: { path: isolated.path, branch: isolated.branch, base: isolated.base, repositories: isolated.repositories } });
    }
    if (request.body?.scratch && !project && store.get(session.id)) await store.set(session.id, { ...store.get(session.id), scratch: true });
    if (ticket) await taskLifecycle.take(ticket.runtime.todoService, ticket.runtime.profileId, ticket.todo, session.id, { branch: isolated?.branch || ticket.branch }).catch((error) => console.warn(`Ticket ${ticket.todo.id}: ${error.message}`));
    response.status(201).json({ session: { ...session, scratch: Boolean(store.get(session.id)?.scratch) }, ...(isolated ? { worktree: { path: isolated.path, branch: isolated.branch, scripts: isolated.scripts, warnings: isolated.warnings } } : {}) });
    if (!typedDescription && localLlm) describe(localLlm).then(async (better) => {
      const record = store.get(session.id);
      if (better && better !== description && record?.description === description) await store.set(session.id, { ...record, description: better });
    }).catch(() => {});
  } catch (error) {
    next(error);
  }
});

// Sandboxed agents cannot read .data: their identity and project come from here, with their own token only.
app.get("/api/agent/self", (request, response) => {
  const id = request.agentSessionId;
  const entry = id ? store.get(id) : null;
  if (!entry) return response.status(404).json({ error: "Réservé à un agent Noyau, avec son propre jeton." });
  const project = entry.projectId && projectVisible(request.profile.id, entry.projectId) ? projects.get(entry.projectId) : null;
  response.set("Cache-Control", "no-store").json({
    sessionId: id,
    agentId: entry.agentId || id,
    name: entry.name || null,
    assistant: entry.assistant || null,
    cwd: entry.cwd || null,
    todoTracking: entry.todoTracking !== false,
    project: project ? { id: entry.projectId, name: project.name, todoTracking: project.todoTracking !== false, access: projectAccessLevel(request.profile.id, entry.projectId) } : null,
    profile: { id: request.profile.id, name: request.profile.name || null },
  });
});

// One person's "not a question" choices: the primary keeps the legacy file, others their profile folder.
const notQuestionStores = new Map();
const notQuestionsFor = (profileId) => {
  const dir = profileId === primaryProfileId ? dataDir : path.join(dataDir, "profiles", profileId);
  if (!notQuestionStores.has(dir)) notQuestionStores.set(dir, new NotQuestionsStore({ dataDir: dir }));
  return notQuestionStores.get(dir);
};
app.post("/api/agent/question-status", async (request, response, next) => { try { const examples = notQuestionsFor(request.profile.id).examples(); response.json(await aiJobs.run(AiJobs.key("questions", [request.body?.questions, examples]), async () => ({ answered: await answeredQuestions(request.body?.questions, { examples }) }))); } catch (error) { next(error); } });
app.get("/api/agent/not-questions", (request, response) => { response.json({ items: notQuestionsFor(request.profile.id).list().map((item) => item.text) }); });
app.post("/api/agent/not-questions", (request, response, next) => { try { response.json({ text: notQuestionsFor(request.profile.id).add(request.body?.question) }); } catch (error) { next(error); } });
app.delete("/api/agent/not-questions", (request, response) => { notQuestionsFor(request.profile.id).remove(request.body?.question); response.json({ ok: true }); });

// Answered at once while the LLM works (see AiJobs): the modal polls this same call.
app.post("/api/agent/mission-suggestions", async (request, response, next) => {
  try {
    const { sessionId = null, name = "", description = "", projectId = null, nonce = 0 } = request.body || {};
    if (sessionId) assertSessionOwned(request.profile.id, sessionId);
    if (projectId && !projectVisible(request.profile.id, projectId)) return response.status(404).json({ error: "Projet introuvable." });
    if (!sessionId && !projectId && !String(name).trim()) return response.status(400).json({ error: "Donne un nom ou un projet à l’agent pour obtenir des suggestions." });
    response.json(await aiJobs.run(AiJobs.key("mission-suggestions", request.profile.id, sessionId, name, description, projectId, nonce), async () => {
      const metadata = sessionId ? store.get(sessionId) : null;
      const [boards, conversation] = await Promise.all([
        projectId ? trackingService.list(projectId).catch(() => []) : [],
        metadata ? readAgentConversation(metadata, { handover, agentMap, working: false }).catch(() => ({ messages: [] })) : { messages: [] },
      ]);
      const messages = (conversation.messages || []).map((message) => ({ direction: message.direction, text: redact(message.text) }));
      const projectName = projectId ? scopedProjects(request.profile.id)[projectId]?.name : "";
      return { suggestions: await suggestMissions({ name, description, projectName, boards: Array.isArray(boards) ? boards : boards?.boards || [], messages }, { url: LLM_PROXY_URL }) };
    }));
  } catch (error) { next(error); }
});

app.post("/api/agent/recap-prompt", async (request, response, next) => {
  try {
    const text = request.body?.text ? String(request.body.text) : "";
    response.json(await aiJobs.run(AiJobs.key("recap", request.body?.kind, text), () => summarizeRequestPrompt({ text, kind: request.body?.kind, cacheFile: path.join(dataDir, "prompt-recaps.json") })));
  } catch (error) {
    next(error);
  }
});

app.post("/api/agent-tools/claude-design", async (request, response, next) => {
  try {
    const callerSessionId = request.body?.callerSessionId ? String(request.body.callerSessionId) : null;
    if (callerSessionId && (!validSessionId(callerSessionId) || !sessionOwned(request.profile.id, callerSessionId))) {
      throw new Error("Agent appelant introuvable.");
    }
    // Claude Design consomme le quota Claude: même interdit que les autres chemins.
    if (callerSessionId) assertDesignAllowed(store.get(callerSessionId)?.restrictions);
    // It runs claude with every permission, outside bwrap: never for a sandboxed account, nor without full access.
    if (!profileService.can(request.profile.id, "fullAccess") || tmux.sandbox?.applies(request.profile.id)) throw Object.assign(new Error("Claude Design demande le droit d'accès complet, hors bac à sable."), { statusCode: 403 });
    if (request.agentSessionId && callerSessionId !== request.agentSessionId) throw Object.assign(new Error("Un agent appelle Claude Design pour lui-même."), { statusCode: 403 });
    if (!callerSessionId && request.profile.id !== primaryProfileId) throw Object.assign(new Error("Agent appelant requis."), { statusCode: 403 });
    // Only a sub-folder of the caller's own folder: the body may not point it at another account's project.
    const base = callerSessionId ? store.get(callerSessionId)?.cwd || null : workspaceRoot;
    const requested = request.body?.cwd ? path.resolve(String(request.body.cwd)) : null;
    if (requested && (!base || !realInside(requested, base))) throw Object.assign(new Error("Dossier hors de celui de l'agent appelant."), { statusCode: 403 });
    const fullAccess = profileService.can(request.profile.id, "fullAccess") && !tmux.sandbox?.applies(request.profile.id);
    response.json(await claudeDesignTool.run({ callerSessionId, cwd: requested, prompt: request.body?.prompt, fullAccess, allowedRoot: callerSessionId || requested ? base : null }));
  } catch (error) {
    next(error);
  }
});

// Outil des agents Claude: ouvre le profil Chrome de leur compte et vérifie que la session tourne avec --chrome.
app.post("/api/agent-tools/chrome", async (request, response, next) => {
  try {
    const caller = String(request.body?.callerSessionId || "");
    if (!validSessionId(caller) || !sessionOwned(request.profile.id, caller)) throw new Error("Agent appelant inconnu : lance la commande depuis un agent Noyau.");
    const session = store.get(caller);
    if (session?.assistant !== "claude") throw new Error("Claude in Chrome concerne seulement les agents Claude.");
    const action = String(request.body?.action || "acquire");
    if (action === "release") {
      const { released } = chromeLock.release(caller);
      return response.json({ ok: true, released, next: [released ? "Chrome rendu : l'agent suivant de la file peut l'utiliser." : "Tu ne tenais pas Chrome."] });
    }
    if (action === "status") return response.json({ ok: true, ...chromeLock.status(caller) });
    const lease = await chromeLock.acquire(caller);
    if (!lease.granted) {
      const holder = chromeLock.status(caller).holder;
      return response.json({ ok: false, waiting: true, position: lease.position, holder: holder ? (store.get(holder)?.name || holder) : null, reason: lease.reason, next: [`ATTENDS, position ${lease.position} : ${lease.reason}`, "N'utilise aucun outil Chrome. Relance la commande avec --wait pour attendre ton tour."] });
    }
    const socketsBefore = await bridgeSockets();
    const result = await ensureChromeForAccount(session.claudeAccountId || null, { force: true, reconnect: true });
    const panePid = Number((await tmux.run(["display-message", "-p", "-t", caller, "#{pane_pid}"]).catch(() => ({ stdout: "" }))).stdout.trim());
    let chromeFlag = null;
    if (panePid) {
      chromeFlag = false;
      for (const pid of await usage.processTree(panePid).catch(() => [])) {
        const args = await platform.processArgs(pid).catch(() => []);
        if (args.some((arg) => /(^|\/)claude$/.test(arg)) && args.includes("--chrome")) { chromeFlag = true; break; }
      }
    }
    const restart = request.body?.restart === true && chromeFlag === false;
    if (restart) setTimeout(() => relaunchAgent(caller).catch((error) => console.warn(`[chrome] relance ${caller} impossible: ${error.message}`)), 1500);
    const profile = result.profile ? `${result.profile.name} (${result.profile.directory})` : null;
    // Rendre la main seulement quand l'extension est connectée: l'agent n'a plus de geste manuel à demander.
    const link = result.ok && chromeFlag !== false ? await chromeProfiles.waitConnected(result.email, { before: socketsBefore }) : null;
    const steps = !result.ok ? [result.reason, result.email ? `Ouvre Chrome avec un profil connecté à ${result.email}, puis relance la commande.` : null]
      : chromeFlag === false ? [restart ? "Session lancée sans --chrome : relance automatique dans 2 s avec --chrome, la conversation reprend." : "Session lancée sans --chrome : relance la commande avec --restart."]
      : link?.connected ? [`Chrome t'est réservé (libéré seul après 20 min sans nouvel appel de cette commande). Profil ${profile} ouvert, extension Claude connectée : utilise les outils Chrome directement.`, "Si list_connected_browsers est encore vide, rappelle-la après 10 s (annonce claude.ai en cours) ; ne demande aucun geste au fondateur avant 1 min.", "À la fin : ferme tes onglets (tabs_close_mcp) puis rends Chrome avec --release."]
      : [`Profil ${profile} ouvert mais extension Claude non connectée après ${Math.round((link?.waitedMs || 0) / 1000)} s.`, `Elle n'est sans doute pas connectée à claude.ai avec ${result.email} : demande au fondateur de s'y connecter ; ne saisis jamais de mot de passe.`, "Rends Chrome avec --release si tu abandonnes."];
    response.json({ ok: Boolean(result.ok && chromeFlag !== false && link?.connected), connected: Boolean(link?.connected), account: result.email || null, profile, chromeFlag, restarting: restart, next: steps.filter(Boolean) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/agent-tools/agents", async (request, response, next) => {
  try {
    const agents = await agentCommunication.list({ profileId: request.profile.id });
    response.json({ agents });
  } catch (error) {
    next(error);
  }
});

app.get("/api/agent-tools/agents/:target/context", async (request, response, next) => {
  try {
    const data = await agentCommunication.context(request.params.target, { profileId: request.profile.id });
    response.json(data);
  } catch (error) {
    next(error);
  }
});

// The calling agent signs messages and lends its project: an agent token speaks for itself, a person names one of their own agents.
function agentToolCaller(request) {
  // An agent token always speaks for its own agent: leaving callerSessionId out must not shed that agent's mode or restrictions.
  const id = request.body?.callerSessionId ? String(request.body.callerSessionId) : request.agentSessionId || null;
  const refused = () => Object.assign(new Error("Agent appelant inconnu : lance la commande depuis un agent Noyau."), { statusCode: 403 });
  if (id && request.agentSessionId && id !== request.agentSessionId) throw refused();
  if (id && (!validSessionId(id) || !sessionOwned(request.profile.id, id))) throw refused();
  return id;
}

app.post("/api/agent-tools/agents/:target/send", async (request, response, next) => {
  try {
    const callerSessionId = agentToolCaller(request);
    const callerName = request.body?.callerName ? String(request.body.callerName) : null;
    const result = await agentCommunication.send(request.params.target, {
      message: request.body?.message,
      callerSessionId,
      callerName,
      profileId: request.profile.id,
    });
    response.json(result);
  } catch (error) {
    next(error);
  }
});

// « Basculer en agent Noyau » : a Claude subagent becomes an agent of its own (human route, agent tokens are refused).
registerSubagentPromoteRoutes(app, { store, subagentReader, agentCommunication, sessionVisible, sessionWritable, sessionOwned, projectWritable, permissionModeOf, claudeConfigForAccount: (id) => claudeAccounts.configFor(id) });

app.post("/api/agent-tools/agents/create", async (request, response, next) => {
  try {
    const callerSessionId = agentToolCaller(request);
    const callerName = request.body?.callerName ? String(request.body.callerName) : null;
    const result = await agentCommunication.create({
      name: request.body?.name,
      assistant: request.body?.assistant,
      model: request.body?.model,
      projectId: request.body?.projectId,
      projectName: request.body?.projectName,
      cwd: request.body?.cwd,
      prompt: request.body?.prompt,
      yolo: request.body?.yolo,
      permissionMode: request.body?.permissionMode,
      description: request.body?.description,
      fork: request.body?.fork ? String(request.body.fork) : null,
      // Absent : le réglage du projet décide (noyau.json defaultWorktree).
      worktree: typeof request.body?.worktree === "boolean" ? request.body.worktree : null,
      repositories: Array.isArray(request.body?.repositories) ? request.body.repositories.map(String).slice(0, 128) : null,
      planFirst: request.body?.planFirst === true,
      callerSessionId,
      callerName,
      profileId: request.profile.id,
    });
    response.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/agent-tools/team", async (request, response, next) => {
  try {
    const body = request.body || {};
    const result = await agentCommunication.createTeam({
      topic: body.topic,
      members: body.members,
      assistant: body.assistant || null,
      model: body.model || null,
      projectId: body.projectId || body.projectName || null,
      cwd: body.cwd || null,
      worktree: typeof body.worktree === "boolean" ? body.worktree : null,
      planFirst: body.planFirst === true,
      callerSessionId: agentToolCaller(request),
      callerName: body.callerName ? String(body.callerName) : null,
      reportCommand: `node ${JSON.stringify(path.join(root, "scripts", "noyau-agent.mjs"))}`,
      capPercent: body.capPercent ?? null,
      profileId: request.profile.id,
    });
    response.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/teams", (request, response) => {
  response.json({ teams: teamBudget.list({ profileId: request.profile.id, projectId: request.query.projectId ? String(request.query.projectId) : null }) });
});
app.patch("/api/teams/:id", async (request, response, next) => {
  try {
    const team = await teamBudget.update(request.params.id, { capPercent: request.body?.capPercent, state: request.body?.state }, request.profile.id);
    response.json({ team });
  } catch (error) {
    if (error.status) return response.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.post("/api/agent-tools/agents/:target/assign-project", async (request, response, next) => {
  try {
    const projectTarget = request.body?.project || request.body?.projectId || request.body?.projectName;
    const result = await agentCommunication.assignProject(request.params.target, projectTarget, { profileId: request.profile.id });
    response.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/agent-tools/agents/:target/stop", async (request, response, next) => {
  try {
    const result = await agentCommunication.stop(request.params.target, { profileId: request.profile.id });
    response.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/agent-tools/agents/:target/aliases", async (request, response, next) => {
  try {
    response.json(await agentCommunication.addAlias(request.params.target, request.body?.alias, { profileId: request.profile.id }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/agent-tools/agents/:target/name", async (request, response, next) => {
  try {
    response.json(await agentCommunication.rename(request.params.target, request.body?.name, { profileId: request.profile.id }));
  } catch (error) {
    next(error);
  }
});

function memoryDeclaredAuthor(request) {
  const caller = request.get("x-noyau-caller");
  return caller && validSessionId(caller) && sessionOwned(request.profile.id, caller) ? (store.get(caller)?.name || null) : null;
}

app.get("/api/agent-tools/agents/:target/memory/notes", async (request, response, next) => {
  try { response.set("Cache-Control", "no-store").json(await agentCommunication.memoryNotes(request.params.target, { profileId: request.profile.id })); }
  catch (error) { next(error); }
});

app.post("/api/agent-tools/agents/:target/memory/notes/:note", async (request, response, next) => {
  try { response.json(await agentCommunication.mutateMemoryNote(request.params.target, request.params.note, { ...(request.body || {}), author: memoryDeclaredAuthor(request) }, { profileId: request.profile.id })); }
  catch (error) { next(error); }
});

app.get("/api/agent-tools/agents/:target/memory/history", async (request, response, next) => {
  try { response.set("Cache-Control", "no-store").json(await agentCommunication.memoryHistory(request.params.target, { profileId: request.profile.id })); }
  catch (error) { next(error); }
});

app.get("/api/agent-tools/agents/:target/memory/history/:version", async (request, response, next) => {
  try { response.set("Cache-Control", "no-store").json(await agentCommunication.memoryVersion(request.params.target, request.params.version, { profileId: request.profile.id })); }
  catch (error) { next(error); }
});

app.delete("/api/agent-tools/agents/:target/memory/history/:version", async (request, response, next) => {
  try { response.json(await agentCommunication.deleteMemoryVersion(request.params.target, request.params.version, { profileId: request.profile.id })); }
  catch (error) { next(error); }
});

app.post("/api/agent-tools/agents/:target/memory/history/:version/restore", async (request, response, next) => {
  try { response.json(await agentCommunication.restoreMemory(request.params.target, request.params.version, { profileId: request.profile.id, revision: request.body?.revision })); }
  catch (error) { next(error); }
});

app.post("/api/agent-tools/agents/:target/memory/compact", async (request, response, next) => {
  try { response.json(await agentCommunication.compactMemory(request.params.target, { profileId: request.profile.id })); }
  catch (error) { next(error); }
});

app.get("/api/agent-tools/agents/:target/memory/usage", async (request, response, next) => {
  try {
    response.json(await agentCommunication.memoryUsage(request.params.target, { profileId: request.profile.id }));
  } catch (error) { next(error); }
});

app.get("/api/agent-tools/agents/:target/memory", async (request, response, next) => {
  try {
    response.json(await agentCommunication.readMemory(request.params.target, { profileId: request.profile.id }));
  } catch (error) { next(error); }
});

app.put("/api/agent-tools/agents/:target/memory", async (request, response, next) => {
  try {
    response.json(await agentCommunication.writeMemory(request.params.target, { ...(request.body || {}), author: memoryDeclaredAuthor(request) }, { profileId: request.profile.id }));
  } catch (error) { next(error); }
});



app.get("/api/sessions/:id/logo", async (request, response, next) => {
  try {
    const session = store.get(request.params.id);
    if (!session?.projectLogo || !sessionVisible(request.profile.id, request.params.id)) return response.status(404).end();
    const file = (session.projectId ? await projectLogoFile(session.projectId) : null) || await projectLogos.find(session.cwd).catch(() => null);
    if (!file) return response.status(204).end();
    // Revalidated each time (304 when unchanged): a logo found in the repository changes without the project changing.
    response.setHeader("Cache-Control", "private, no-cache");
    response.vary("Cookie"); response.vary("Authorization");
    if (!await sendLogo(response, file, session.projectId ? logoRoots(session.projectId, file) : [session.cwd])) response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.patch("/api/sessions/:id", async (request, response, next) => {
  try {
    assertSessionOwned(request.profile.id, request.params.id);
    const session = (await tmux.list()).find((item) => item.id === request.params.id);
    const current = store.get(request.params.id);
    if (!session?.managed || !current) throw new Error("Session Noyau introuvable.");
    const name = request.body?.name === undefined ? current.name : String(request.body.name).trim().slice(0, 60);
    if (!name) throw new Error("Nom requis.");
    const yoloCapable = ["codex", "claude", "claude-design", "antigravity"].includes(session.assistant) || Boolean(engineEntry(session.assistant)?.capabilities?.yolo);
    const requestedMode = validPermissionMode(request.body?.permissionMode)
      || (request.body?.yolo === undefined ? permissionModeOf(current) : (request.body.yolo ? "full" : (permissionModeOf(current) === "full" ? "supervised" : permissionModeOf(current))));
    const explicitFull = request.body?.permissionMode === "full" || request.body?.yolo === true;
    if (explicitFull && !profileService.can(request.profile.id, "fullAccess")) throw Object.assign(new Error(FULL_ACCESS_REFUSAL), { statusCode: 403 });
    const allowedMode = requestedMode === "full" && !profileService.can(request.profile.id, "fullAccess") ? "supervised" : requestedMode;
    const permissionMode = session.assistant === "shell" ? "supervised" : effectivePermissionMode(session.assistant, allowedMode, { yolo: yoloCapable });
    const yolo = permissionMode === "full";
    const projectLogo = request.body?.projectLogo === undefined ? Boolean(current.projectLogo) : Boolean(request.body.projectLogo);
    const projectId = request.body?.projectId === undefined ? current.projectId || null : request.body.projectId || null;
    const favorite = request.body?.favorite === undefined ? Boolean(current.favorite) : Boolean(request.body.favorite);
    // Agents outside a project carry their own sharing (people and access level); `shared` mirrors it for older clients.
    const sharing = request.body?.sharing !== undefined
      ? normalizeSharing(request.body.sharing, { ownerId: current.profileId, knownProfile: (id) => Boolean(profileService.get(id)) })
      : request.body?.shared !== undefined ? (request.body.shared ? { mode: "everyone", access: "write", users: [] } : { mode: "private", users: [] }) : current.sharing;
    const shared = sharing ? isShared(sharing) : Boolean(current.shared);
    const todoTracking = request.body?.todoTracking === undefined ? current.todoTracking !== false : Boolean(request.body.todoTracking);
    const description = request.body?.description === undefined
      ? (current.description || null)
      : (String(request.body.description).trim().slice(0, 1000) || null);
    if (projectId && !projectVisible(request.profile.id, projectId)) throw new Error("Projet introuvable.");
    if (projectId && projectId !== (current.projectId || null) && !projectWritable(request.profile.id, projectId)) throw refusal(projectVisible(request.profile.id, projectId), "Ce projet est partagé avec toi en lecture seule.", "Projet introuvable.");
    if (current.core && projectId !== (current.projectId || null)) throw new Error("Agent de base du Noyau : il reste sur son projet. Désactivez-le dans Réglages pour le déplacer.");
    if (!projectId && missionActive(current.autonomy)) throw new Error("Une mission doit rester rattachée à un projet : ses décisions et son suivi y vivent.");
    const assistant = request.body?.assistant;
    if (assistant && assistant !== session.assistant) {
      if (!["codex", "claude", "antigravity"].includes(assistant) || !["codex", "claude", "antigravity"].includes(session.assistant)) throw new Error("Bascule réservée aux agents conversationnels.");
      if (installedAssistants[assistant] === false) throw new Error(`${assistantLabel(assistant)} n'est pas installé sur ce PC.`);
      assertEngineAllowed(current.restrictions, assistant);
      const metadata = { ...current, name, description, yolo, permissionMode, projectLogo, projectId, favorite, shared, todoTracking };
      const { prompt, history } = await handoverPrompt({ session, metadata, target: assistant });
      const created = await spawnHandoverSession({ sessionId: session.id, session, metadata, target: assistant, prompt, replace: true });
      return response.json({ session: { ...created, logoUrl: logoUrl(created) }, switched: true, history, restarted: true, pending: false });
    }
    const autoFresh = request.body?.autoFresh === undefined ? current.autoFresh !== false : Boolean(request.body.autoFresh);
    const autoCompactTokens = request.body?.autoCompactTokens === undefined ? current.autoCompactTokens : Number(request.body.autoCompactTokens) > 0 ? Number(request.body.autoCompactTokens) : undefined;
    let next = { ...current, name, description, yolo, permissionMode, projectLogo, projectId, favorite, shared, ...(sharing ? { sharing } : {}), todoTracking, autoFresh, autoCompactTokens, scratch: projectId ? false : Boolean(current.scratch) };
    const runningMode = validPermissionMode(current.runningPermissionMode) || (current.runningYolo ? "full" : "supervised");
    const permissionChanged = ["codex", "claude", "claude-design", "antigravity"].includes(session.assistant) && permissionMode !== runningMode;
    let restarted = false;
    if (permissionChanged) {
      let threadId = session.assistant === "codex" ? current.threadId : current.agentSessionId;
      if (session.assistant === "codex" && !threadId) threadId = await usage.discoverCodexThread(session.panePid);
      next.permissionRestartPending = true;
      if (threadId && session.assistant === "codex") next.threadId = threadId;
      await store.set(session.id, next);
      await tmux.restartAgent({ id: session.id, assistant: session.assistant, cwd: session.cwd, threadId, yolo });
      next = { ...store.get(session.id), runningYolo: yolo, runningPermissionMode: permissionMode, permissionRestartPending: false, permissionRestartError: null };
      restarted = true;
    } else {
      next.permissionRestartPending = false;
    }
    await store.set(session.id, next);
    response.json({ session: { ...session, ...next, logoUrl: logoUrl({ ...session, ...next }) }, restarted, pending: Boolean(next.permissionRestartPending) });
  } catch (error) {
    next(error);
  }
});

// Logo de l'agent pour la notification: le navigateur le charge en same-origin avec le cookie.
// Icone de notification: logo du projet si on en trouve un, sinon l'icone de l'agent lui-meme.
const ASSISTANT_LABELS = { codex: "Codex", claude: "Claude", "claude-design": "Claude Design", antigravity: "Antigravity", shell: "Terminal", ...Object.fromEntries(GENERIC_ENGINES.map((id) => [id, engineEntry(id).label])) };
// Un agent a bout de quota repond son message de limite au lieu du recapitulatif demande.
const QUOTA_REPLY = /usage limit|limite d'utilisation|rate limit|individual quota reached|resource_exhausted|quota (atteint|reached|exceeded|depasse|dépassé)|try again (at|in)|upgrade (to pro|your subscription)|plan limit|out of credits/i;

function usableRecap(message) {
  const text = String(message || "").trim();
  if (text.length < 40 || QUOTA_REPLY.test(text)) return null;
  return text;
}

function assistantLabel(assistant) {
  return ASSISTANT_LABELS[assistant] || assistant;
}

function assistantIcon(assistant) {
  if (assistant === "claude-design") return "/agents/claude.png";
  return ["codex", "claude", "shell", "antigravity"].includes(assistant) ? `/agents/${assistant}.png` : null;
}

async function notificationIcon(sessionId) {
  if (!sessionId || !validSessionId(sessionId)) return null;
  const entry = store.get(sessionId);
  if (!entry) return null;
  if (!entry.projectLogo) return assistantIcon(entry.assistant);
  const file = (entry.projectId ? await projectLogoFile(entry.projectId) : null) || await projectLogos.find(entry.cwd).catch(() => null);
  return file ? `/notification-icon/${encodeURIComponent(sessionId)}.png` : assistantIcon(entry.assistant);
}

async function sourceQuotaRemaining(session, metadata) {
  if (session.assistant === "claude" && metadata.claudeAccountId) return null;
  if (session.assistant === "codex") {
    const info = await usage.get({ ...session, ...metadata }, await tmux.capture(session.id));
    return Number.isFinite(info?.rateRemainingPercent) ? info.rateRemainingPercent : null;
  }
  const provider = providerState.get(session.assistant === "claude-design" ? "claude" : session.assistant);
  const values = session.assistant === "antigravity"
    ? (provider?.windows || []).map((window) => window.remainingPercent).filter((value) => Number.isFinite(value))
    : [provider?.fiveHour?.remainingPercent, provider?.sevenDay?.remainingPercent].filter((value) => Number.isFinite(value));
  return values.length ? Math.min(...values) : null;
}

async function handoverPrompt({ session, metadata, target }) {
  const transcript = await handover.prompt({
    assistant: session.assistant,
    target,
    threadId: metadata.threadId,
    agentSessionId: metadata.agentSessionId,
    claudeAccountId: metadata.claudeAccountId,
    conversationId: metadata.conversationId,
    cwd: session.cwd,
    strict: true,
  });
  if (transcript) return { prompt: transcript, history: true };
  return {
    prompt: `Tu reprends le travail d'un agent ${assistantLabel(session.assistant)} dans ${session.cwd}. Aucun historique lisible n'a été retrouvé: inspecte le dépôt, le git log et les fichiers modifiés pour comprendre l'état, puis attends la prochaine demande de l'utilisateur.`,
    history: false,
  };
}

async function spawnHandoverSession({ sessionId, session, metadata, target, prompt, replace = false, claudeAccountId = undefined, preSpawn = null }) {
  let conversationHistory = [];
  if (replace) {
    await agentMemory.capture(sessionId, metadata);
    conversationHistory = (await readAgentConversation(metadata, { handover, agentMap }).catch(async () => ({ messages: await storedHistory(metadata) }))).messages;
  }
  const created = await tmux.create({
    name: replace ? metadata.name || session.name : `${metadata.name || session.name} · ${assistantLabel(target)}`,
    assistant: target,
    ...(claudeAccountId !== undefined ? { claudeAccountId, model: session.assistant === target ? metadata.model || null : null, newClaudeSessionId: crypto.randomUUID() } : {}),
    cwd: session.cwd,
    replaceId: replace ? sessionId : null,
    migratedFrom: replace ? metadata.migratedFrom : sessionId,
    description: metadata.description,
    yolo: Boolean(metadata.yolo),
    permissionMode: permissionModeOf(metadata),
    projectLogo: Boolean(metadata.projectLogo),
    projectId: metadata.projectId || null,
    profileId: metadata.profileId || primaryProfileId,
    shared: Boolean(metadata.shared),
    favorite: Boolean(metadata.favorite),
    prompt,
    preSpawn,
  });
  const switchedAt = new Date().toISOString();
  await store.set(created.id, { ...store.get(created.id), ...(replace ? { conversationHistory, contextEvents: [...(metadata.contextEvents || []), { kind: "switch", from: session.assistant, to: target, at: switchedAt }].slice(-30) } : {}), ...(claudeAccountId !== undefined ? { accountHandoverSource: { accountId: metadata.claudeAccountId || null, agentSessionId: metadata.agentSessionId || null, transcriptPath: metadata.transcriptPath || null } } : {}), contextTransition: null, switchedFrom: session.assistant, switchedAt });
  if (!replace) await store.set(sessionId, { ...store.get(sessionId), migrationState: "complete", migrationTarget: target, migratedTo: created.id });
  return { ...store.get(created.id), id: created.id, managed: true };
}

app.post("/api/sessions/:id/migrate", async (request, response, next) => {
  try {
    assertSessionWritable(request.profile.id, request.params.id);
    const session = (await tmux.list()).find((item) => item.id === request.params.id);
    if (!session || !["codex", "claude", "antigravity"].includes(session.assistant)) throw new Error("Bascule réservée aux agents conversationnels.");
    const target = request.body?.target || (session.assistant === "codex" ? "claude" : "codex");
    if (!["codex", "claude", "antigravity"].includes(target) || target === session.assistant) throw new Error("Fournisseur cible invalide.");
    if (installedAssistants[target] === false) throw new Error(`${assistantLabel(target)} n'est pas installé sur ce PC.`);
    const metadata = store.get(session.id) || {};
    assertEngineAllowed(metadata.restrictions, target);
    const accountId = request.body?.claudeAccountId || null;
    if (accountId) {
      if (target !== "claude" || request.profile.id !== primaryProfileId || !claudeAccountsStore.get(accountId)) throw new Error("Compte Claude invalide.");
      if (!subscriptions.enabled("claude", accountId)) throw new Error("Ce compte Claude est désactivé dans Réglages > Comptes et moteurs.");
      if (!await claudeAccounts.connected(accountId)) throw new Error("Reconnecte d'abord ce compte Claude.");
      await claudeAccounts.assertCompatible(accountId, session.cwd);
      await claudeAccounts.prepare(accountId);
    }
    const targetAccount = target === "claude" ? accountId : undefined;
    const mode = ["auto", "agent", "transcript"].includes(request.body?.mode) ? request.body.mode : "auto";
    await store.set(session.id, { ...store.get(session.id), contextTransition: { kind: "switch", from: session.assistant, to: target, startedAt: new Date().toISOString() } });
    const pending = migrations.get(session.id);
    // Bascule directe depuis l'historique des fichiers locaux par défaut (auto / transcript)
    // sans consommer de tokens sur un récapitulatif superflu.
    if (mode !== "agent" || pending) {
      if (pending) {
        clearTimeout(pending.timer);
        migrations.delete(session.id);
      }
      const { prompt, history } = await handoverPrompt({ session, metadata, target });
      const created = await spawnHandoverSession({ sessionId: session.id, session, metadata, target, prompt, replace: true, claudeAccountId: targetAccount });
      return response.status(201).json({ ok: true, state: "complete", mode: "transcript", history, target, session: { ...created, logoUrl: logoUrl(created) } });
    }
    const remaining = await sourceQuotaRemaining(session, metadata);
    const paneQuotaExhausted = QUOTA_REPLY.test(await tmux.capture(session.id).catch(() => ""));
    if (session.assistant === "antigravity" || paneQuotaExhausted || (Number.isFinite(remaining) && remaining <= QUOTA_EXHAUSTED_PERCENT)) {
      const { prompt, history } = await handoverPrompt({ session, metadata, target });
      const created = await spawnHandoverSession({ sessionId: session.id, session, metadata, target, prompt, replace: true, claudeAccountId: targetAccount });
      return response.status(201).json({ ok: true, state: "complete", mode: "transcript", history, target, session: { ...created, logoUrl: logoUrl(created) } });
    }
    // Si l'agent source ne rend jamais son recap (quota atteint en cours de route, agent bloque),
    // on bascule automatiquement sur l'historique de sa derniere conversation.
    const fallbackTimer = setTimeout(async () => {
      if (!migrations.has(session.id)) return;
      migrations.delete(session.id);
      try {
        const { prompt } = await handoverPrompt({ session, metadata, target });
        const created = await spawnHandoverSession({ sessionId: session.id, session, metadata, target, prompt, replace: true, claudeAccountId: targetAccount });
        await push.send({
          title: agentNotificationTitle(metadata.projectId ? projects.get(metadata.projectId)?.name : metadata.name, `Contexte repris par ${assistantLabel(target)}`),
          body: "Passation faite depuis la dernière conversation.",
          tag: `migration-${created.id}`,
          url: `/?session=${encodeURIComponent(created.id)}&profile=${encodeURIComponent(metadata.profileId || primaryProfileId)}`,
        }, metadata.profileId || primaryProfileId);
      } catch (error) {
        await store.set(session.id, { ...store.get(session.id), migrationState: "failed", migrationError: error.message });
      }
    }, MIGRATION_FALLBACK_MS);
    fallbackTimer.unref?.();
    migrations.set(session.id, { target, claudeAccountId: targetAccount, startedAt: new Date().toISOString(), timer: fallbackTimer });
    await store.set(session.id, { ...store.get(session.id), migrationState: "summarizing", migrationTarget: target, migratedTo: null, agentState: "working", agentStateUpdatedAt: new Date().toISOString() });
    await tmux.submit(session.id, `Prépare passation vers ${assistantLabel(target)}. Réponds uniquement avec récapitulatif autonome et compact: objectif, décisions, fichiers modifiés, état actuel, tests, commandes utiles, blocages, prochaines étapes. N'effectue aucune autre action.`);
    response.status(202).json({ ok: true, state: "summarizing", target });
  } catch (error) {
    migrations.delete(request.params.id);
    const current = store.get(request.params.id);
    if (current?.contextTransition) await store.set(request.params.id, { ...store.get(request.params.id), contextTransition: null });
    if (current?.migrationState === "summarizing") await store.set(request.params.id, { ...store.get(request.params.id), migrationState: "failed", migrationError: error.message });
    next(error);
  }
});

// Coupure d'une tache en cours depuis n'importe quel ecran: la touche d'echappement suffit aux agents.
async function interruptSession(id) {
  const current = store.get(id);
  if (!current) throw new Error("Session Noyau introuvable.");
  await tmux.run(["send-keys", "-t", id, current.assistant === "shell" ? "C-c" : "Escape"]);
  return true;
}

app.post("/api/sessions/:id/interrupt", async (request, response, next) => {
  try {
    assertSessionWritable(request.profile.id, request.params.id);
    await interruptSession(request.params.id);
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Redemarrage manuel: l'agent repart dans le meme pane et reprend la conversation en cours.
async function relaunchAgent(id) {
  const current = store.get(id);
  const threadId = current.assistant === "codex" ? current.threadId : current.agentSessionId;
  await tmux.restartAgent({ id, assistant: current.assistant, model: current.model, cwd: current.cwd, threadId, yolo: Boolean(current.yolo) });
  await store.set(id, {
    ...store.get(id),
    runningYolo: Boolean(current.yolo), runningPermissionMode: permissionModeOf(current),
    permissionRestartPending: false,
    permissionRestartError: null,
    agentState: "available",
    agentStateUpdatedAt: new Date().toISOString(),
  });
  return { resumed: Boolean(threadId || current.conversationId) };
}

// Le texte est-il déjà dans la saisie ou la file du CLI ? Comparaison sans espaces : le CLI replie les longues lignes.
// Dernier message tapé par session : une reprise automatique ne doit pas doubler un envoi encore en vol (SendLedger).
const sendLedger = new SendLedger();

// CLI stuck on a sign-in or folder-trust screen: typed text would answer it. No capture for engines that never show one.
async function signInScreen(id) {
  const assistant = store.get(id)?.assistant;
  if (OWN_LAUNCH_HANDLING.has(assistant)) return false;
  return blockedScreen(await tmux.captureVisible(id).catch(() => ""), assistant);
}

async function textOnScreen(id, text) {
  const squash = (value) => String(value || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").replace(/\s+/g, "");
  const needle = squash(text).slice(0, 40);
  if (!needle) return false;
  return squash(await tmux.captureVisible(id).catch(() => "")).includes(needle);
}

// Une relance en plein tour ou devant un menu ouvert ferait perdre ce travail ou cette question.
async function relaunchBlocker(id) {
  const metadata = store.get(id);
  const pane = await tmux.capture(id).catch(() => "");
  if (parsePanePrompt(pane)) return "L'agent attend une réponse à sa question : réponds d'abord.";
  if (agentStatus(metadata, metadata, promptWatcher.isWaiting(id), Date.now(), pane).state === "working") return "L'agent travaille : réessaie dès qu'il aura fini.";
  return null;
}

const claudeAccountHandover = new ClaudeAccountHandover({
  connected: (id) => claudeAccounts.connected(id),
  blocker: async (id) => {
    if (migrations.has(id) || inputGate.busy(id)) return "Une saisie ou une passation est en cours.";
    const metadata = store.get(id);
    if (!metadata) return "Agent introuvable.";
    if (metadata.transcriptPath && (await subagentReader.list(metadata.transcriptPath)).some((item) => item.running)) return "Un sous-agent travaille encore.";
    return relaunchBlocker(id);
  },
  prepare: ({ session, metadata }) => handoverPrompt({ session, metadata, target: "claude" }),
  spawn: async ({ id, session, metadata, targetAccountId, prompt, extraBlocker }) => {
    if (targetAccountId) { await claudeAccounts.assertCompatible(targetAccountId, session.cwd); await claudeAccounts.prepare(targetAccountId); }
    const blocker = await claudeAccountHandover.blocker(id) || await extraBlocker?.(id);
    if (blocker) throw new Error(blocker);
    const created = await spawnHandoverSession({ sessionId: id, session, metadata, target: "claude", prompt, replace: true, claudeAccountId: targetAccountId, preSpawn: extraBlocker });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (!await tmux.exists(id)) {
      await store.set(id, metadata);
      try { await tmux.restoreOne(id, metadata); }
      catch { throw new Error("Le nouveau compte n'a pas démarré et la reprise automatique a échoué ; l'historique d'origine reste conservé."); }
      throw new Error("Le nouveau compte n'a pas démarré : l'agent d'origine a été relancé.");
    }
    return created;
  },
});

// Bascule de compte = redémarrage sur l'autre compte avec le même fil recopié: contexte complet, autonomie comprise.
async function switchClaudeAccountInPlace(id, targetAccountId) {
  const entry = store.get(id);
  if (!entry || entry.assistant !== "claude") throw new Error("Changement réservé aux agents Claude.");
  if (targetAccountId) { await claudeAccounts.assertCompatible(targetAccountId, entry.cwd); await claudeAccounts.prepare(targetAccountId); }
  claudeAccountSwitching.set(id, Date.now());
  try {
    await tmux.moveClaudeAccount(id, entry, targetAccountId);
    return await relaunchAgent(id);
  } finally { claudeAccountSwitching.set(id, Date.now()); }
}

// Compte d'un fil Claude d'après son dossier: accounts/<id>/projects/... ou ~/.claude (profil principal).
function claudeAccountOfPath(file) {
  const match = String(file || "").match(/\/claude-accounts\/(claude-[a-f0-9]{24})\//);
  return match ? match[1] : null;
}
const claudeAccountSwitching = new Map();
// Compte réellement utilisé par le Claude du terminal, lu dans son environnement (CLAUDE_CONFIG_DIR).
async function liveClaudeAccount(id) {
  const panePid = Number((await tmux.run(["display-message", "-p", "-t", `=${id}:0.0`, "#{pane_pid}"]).catch(() => ({ stdout: "" }))).stdout.trim());
  if (!panePid) return undefined;
  for (const pid of await usage.processTree(panePid).catch(() => [])) {
    const args = await platform.processArgs(pid).catch(() => []);
    if (!args.some((arg) => /(^|\/)claude$/.test(arg)) || args.includes("--chrome-native-host")) continue;
    const env = await platform.processEnv(pid).catch(() => null);
    if (!env) continue;
    const dir = env.find((line) => line.startsWith("CLAUDE_CONFIG_DIR="))?.slice("CLAUDE_CONFIG_DIR=".length);
    return dir ? claudeAccountOfPath(`${dir}/`) : null;
  }
  return undefined;
}
// Le sélecteur et la bascule automatique se fient au compte enregistré: on le recale sur le processus réel.
async function reconcileClaudeAccounts() {
  for (const [id, entry] of Object.entries(store.all())) {
    if (entry?.assistant !== "claude" || Date.now() - (claudeAccountSwitching.get(id) || 0) < 90_000) continue;
    const live = await liveClaudeAccount(id);
    if (live === undefined || live === (entry.claudeAccountId || null)) continue;
    const root = live ? claudeAccounts.directory(live) : path.join(os.homedir(), ".claude");
    const marker = `${path.sep}projects${path.sep}`, at = String(entry.transcriptPath || "").lastIndexOf(marker);
    const candidate = at >= 0 ? path.join(root, entry.transcriptPath.slice(at + 1)) : null;
    const transcriptPath = candidate && await fs.stat(candidate).then(() => true, () => false) ? candidate : entry.transcriptPath;
    if (entry.claudeAccountId !== live) console.log(`[comptes Claude] ${entry.name || id} tourne sur ${live || "le profil principal"} : fiche recalée`);
    await store.set(id, { ...store.get(id), claudeAccountId: live, transcriptPath });
  }
  // Agents restés sur le profil caché (lancés avant les comptes des réglages): passés sur un compte configuré,
  // deux par minute au plus et seulement au repos, sans saisie ni envoi en cours.
  let moved = 0;
  for (const [id, entry] of Object.entries(store.all())) {
    if (moved >= 2 || entry?.assistant !== "claude" || entry.claudeAccountId || Date.now() - (claudeAccountSwitching.get(id) || 0) < 90_000) continue;
    if (await liveClaudeAccount(id) !== null) continue;
    if (inputGate.busy(id) || tmux.submitQueues?.has(id) || entry.agentState === "working") continue;
    const pane = await tmux.captureVisible(id);
    if (paneAgentState(pane) === "working" || parsePanePrompt(pane)) continue;
    const accounts = claudeAccountQuotas.snapshot();
    const primary = accounts.find((account) => account.id === "primary");
    const target = (primary?.identity && accounts.find((account) => account.id !== "primary" && account.connected && account.identity === primary.identity)?.id) || bestClaudeAccount();
    if (!target) return;
    moved += 1;
    console.log(`[comptes Claude] ${entry.name || id} passe du profil principal à ${target}`);
    await switchClaudeAccountInPlace(id, target).catch((error) => console.warn(`[comptes Claude] ${entry.name || id}: ${error.message}`));
  }
}
setInterval(() => { reconcileClaudeAccounts().catch((error) => console.warn(`[comptes Claude] recalage: ${error.message}`)); }, 60_000).unref();
setTimeout(() => { reconcileClaudeAccounts().catch(() => {}); }, 20_000).unref();
// Plafond des équipes: chaque compte Claude a sa propre limite hebdo, donc son propre rendement jetons/%.
const teamEstimators = new Map();
function teamEstimator(provider, accountId) {
  if (provider !== "claude" || !accountId) return autonomyEstimator;
  if (!teamEstimators.has(accountId)) teamEstimators.set(accountId, new AutonomyEstimator({
    claudeRoot: path.join(claudeAccounts.directory(accountId), "projects"),
    codexRoot: path.join(dataDir, "no-codex"),
    quota: (name) => name === "claude" ? providerState.get(`claude-account:${accountId}`) : null,
    yieldFile: path.join(dataDir, `team-yields-${accountId}.json`),
  }));
  return teamEstimators.get(accountId);
}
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
    const estimator = teamEstimator(group.provider, group.account);
    await estimator.refresh({ agents: [{ sources: group.sources }] });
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
  notify: (team, title, body) => push.send({ title, body, tag: `team-${team.id}`, url: team.projectId ? `/?project=${encodeURIComponent(team.projectId)}` : "/" }, team.profileId),
});
await teamBudget.load();
teamBudget.start();
agentCommunication.teams = teamBudget;

const inPlaceClaudeSwitch = {
  switch: async ({ id, targetAccountId, extraBlocker, resume = false }) => {
    const blocked = await extraBlocker?.(id);
    if (blocked) throw new Error(blocked);
    const from = store.get(id)?.claudeAccountId || null;
    const result = await switchClaudeAccountInPlace(id, targetAccountId);
    await noteQuotaSwitch(id, { kind: "account", engine: "claude", from, to: targetAccountId, toName: claudeAccountsStore.get(targetAccountId)?.name || null });
    // Coupé par la limite au milieu d'une tâche: sans relance, l'agent attendait un « go » sur le nouveau compte.
    if (resume) setTimeout(() => { tmux.submit(id, "Noyau : la limite de quota a été atteinte, tu es passé automatiquement sur un autre compte Claude. Reprends la tâche interrompue là où tu t'étais arrêté.").catch((error) => console.warn(`[bascule Claude] relance ${id}: ${error.message}`)); }, 12_000).unref?.();
    return result;
  },
};

const claudeAutoSwitch = new ClaudeAutoSwitch({
  registry: claudeAccountQuotas,
  listSessions: () => tmux.list(),
  metadata: (id) => store.get(id),
  primaryProfileId,
  hasClients: (id) => Boolean(terminalClients.get(id)?.size),
  hasPending: (id, { locked = false } = {}) => Boolean(inputGate.busy(id) || (!locked && tmux.submitQueues?.has(id))),
  paneLimited: async (id) => paneAgentState(await tmux.captureVisible(id)) === "limited",
  blocker: async (id, { limited = false } = {}) => {
    const pane = await tmux.captureVisible(id);
    if (!pane.trim() || paneAgentState(pane) !== (limited ? "limited" : "available")) return "Repos de l'agent non confirmé.";
    const transcript = store.get(id)?.transcriptPath;
    if (!transcript) return "Sous-agents non vérifiables.";
    try {
      await fs.access(transcript);
      const directory = path.join(transcript.replace(/\.jsonl$/, ""), "subagents");
      const entries = await fs.readdir(directory).catch((error) => { if (error.code === "ENOENT") return []; throw error; });
      for (const name of entries.filter((item) => item.endsWith(".jsonl"))) await fs.access(path.join(directory, name));
    } catch { return "Sous-agents non vérifiables."; }
    return claudeAccountHandover.blocker(id);
  },
  withLock: (id, operation) => {
    let ownTail;
    const result = tmux.withSubmitLock(id, () => operation(() => tmux.submitQueues?.get(id) !== ownTail));
    ownTail = tmux.submitQueues?.get(id);
    return result;
  },
  handover: inPlaceClaudeSwitch,
  enabled: () => subscriptions.mode(primaryProfileId) !== "off",
});
claudeAutoSwitch.start();

app.patch("/api/sessions/:id/claude-auto-switch", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (request.profile.id !== primaryProfileId || !sessionOwned(request.profile.id, id)) return response.status(403).json({ error: "Réservé au propriétaire principal de l'agent." });
    const metadata = store.get(id);
    if (!metadata || metadata.assistant !== "claude" || typeof request.body?.enabled !== "boolean") return response.status(400).json({ error: "Réglage de compte Claude invalide." });
    await store.set(id, { ...metadata, autoClaudeSwitch: request.body.enabled });
    response.json({ enabled: request.body.enabled });
  } catch (error) { next(error); }
});

app.get("/api/sessions/:id/claude-account-fallback", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (request.profile?.id !== primaryProfileId || !sessionOwned(request.profile.id, id)) return response.status(403).json({ error: "Réservé au propriétaire principal de l'agent." });
    const metadata = store.get(id);
    if (!metadata || metadata.assistant !== "claude") return response.status(404).json({ error: "Agent Claude introuvable." });
    const pick = () => selectClaudeFallback(claudeAccountQuotas.snapshot(), { currentId: metadata.claudeAccountId || "primary" });
    let target = pick();
    // Stale readings make a funded account look unavailable: read them again before answering "none".
    if (!target) { await Promise.race([claudeAccountQuotas.refresh().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 8_000).unref?.())]); target = pick(); }
    response.set("Cache-Control", "no-store").json({ available: Boolean(target), autoSwitch: metadata.autoClaudeSwitch !== false && subscriptions.mode(primaryProfileId) !== "off" });
  } catch (error) { next(error); }
});

app.post("/api/sessions/:id/claude-account", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (request.profile?.id !== primaryProfileId || !sessionOwned(request.profile.id, id)) return response.status(403).json({ error: "Réservé au propriétaire principal de l'agent." });
    const session = (await tmux.list()).find((item) => item.id === id);
    const metadata = store.get(id);
    if (!session || !metadata) return response.status(404).json({ error: "Agent introuvable." });
    // "auto": le compte des réglages le plus disponible, autre que l'actuel (bouton du bandeau de limite).
    const targetAccountId = request.body?.accountId === "auto" ? selectClaudeFallback(claudeAccountQuotas.snapshot(), { currentId: metadata.claudeAccountId || "primary" })?.id : request.body?.accountId || null;
    if (request.body?.accountId === "auto" && !targetAccountId) return response.status(409).json({ error: "Aucun autre compte Claude disponible." });
    if (targetAccountId && (typeof targetAccountId !== "string" || !claudeAccountsStore.get(targetAccountId))) return response.status(404).json({ error: "Compte Claude introuvable." });
    if (targetAccountId && !subscriptions.enabled("claude", targetAccountId)) return response.status(409).json({ error: "Ce compte Claude est désactivé dans Réglages > Comptes et moteurs." });
    if (!targetAccountId && !await claudeAccounts.connected()) return response.status(409).json({ error: "Reconnecte d'abord le compte Claude principal." });
    if ((metadata.claudeAccountId || null) === targetAccountId) return response.json({ ok: true, unchanged: true });
    if (targetAccountId && !await claudeAccounts.connected(targetAccountId)) return response.status(409).json({ error: "Connecte d'abord ce compte Claude dans les réglages." });
    try {
      const wasLimited = paneAgentState(await tmux.captureVisible(id)) === "limited";
      const result = await switchClaudeAccountInPlace(id, targetAccountId);
      if (wasLimited) setTimeout(() => { tmux.submit(id, "Noyau : tu es passé sur un autre compte Claude après la limite de quota. Reprends la tâche interrompue là où tu t'étais arrêté.").catch(() => {}); }, 12_000).unref?.();
      return response.json({ ok: true, ...result, session: { ...session, ...store.get(id) } });
    } catch (error) { return response.status(409).json({ error: error.message }); }
  } catch (error) { next(error); }
});

// Boîte de réception et recherche: une seule lecture des conversations récentes de chaque agent.
const inbox = new InboxService({ read: async (metadata, state) => (await readAgentConversation(metadata, { handover, agentMap, working: state === "working" })).messages || [] });
async function inboxEntries(profileId) {
  const sessions = (await tmux.list()).filter((session) => session.assistant !== "shell" && sessionVisible(profileId, session.id));
  inbox.forget(new Set(sessions.map((session) => session.id)));
  return Promise.all(sessions.map(async (session) => {
    const metadata = store.get(session.id) || {};
    const pane = await tmux.capture(session.id).catch(() => "");
    const status = missionStatus(agentStatus(session, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane), metadata.autonomy);
    const messages = await inbox.messages(session, metadata, status.state);
    return { session, metadata, status, pane, messages };
  }));
}
app.get("/api/inbox", async (request, response, next) => {
  try {
    const items = await heavyReads.get(`inbox|${request.profile.id}`, () => inboxView(request), { fresh: 2500, maxStale: 30_000 });
    response.set("Cache-Control", "no-store").json({ items });
  } catch (error) { next(error); }
});
async function inboxView(request) {
  {
    const items = (await inboxEntries(request.profile.id)).map(({ session, status, pane, messages }) => {
      const item = inboxItem({ state: status.state, panePrompt: status.state === "waiting" ? parsePanePrompt(pane) : null, messages, ignored: notQuestionsFor(request.profile.id).ignored(), judged: judgedNotQuestion, classify: (questions) => classifyInBackground(questions, { examples: notQuestionsFor(request.profile.id).examples() }) });
      return item && { ...item, sessionId: session.id, name: session.name || session.assistant, assistant: session.assistant, projectId: session.projectId || null, canEdit: session.profileId === request.profile.id };
    }).filter(Boolean);
    const rank = { prompt: 0, plan: 1, question: 2, limit: 3, reply: 4 };
    items.sort((a, b) => rank[a.kind] - rank[b.kind] || String(b.at || "").localeCompare(String(a.at || "")));
    return items;
  }
}
app.get("/api/search/conversations", async (request, response, next) => {
  try {
    const query = String(request.query.q || "").slice(0, 200);
    response.set("Cache-Control", "no-store").json({ hits: InboxService.search(await inboxEntries(request.profile.id), query) });
  } catch (error) { next(error); }
});

// Relecture du travail d'un agent: diff, fusion dans la branche d'origine, PR.
function changesSession(request) {
  const id = request.params.id;
  if (!validSessionId(id)) throw Object.assign(new Error("Agent introuvable."), { statusCode: 404 });
  assertSessionWritable(request.profile.id, id);
  const current = store.get(id);
  if (!current?.cwd) throw Object.assign(new Error("Agent introuvable."), { statusCode: 404 });
  return current;
}
// Folders a session's agent can write: its git dirs and merge target must stay there, never in a host repository.
const sessionGitRoots = (current) => [current?.projectId ? projects.get(current.projectId)?.rootPath : null, current?.cwd].filter(Boolean);
const memberGitRoots = (current) => (current && tmux.sandbox?.applies(current.profileId) ? sessionGitRoots(current) : null);
const gitScoped = (request, response, next) => withGitScope(validSessionId(request.params.id) ? memberGitRoots(store.get(request.params.id)) : null, () => next());
app.use("/api/sessions/:id/changes", gitScoped);
app.use("/api/sessions/:id/git", gitScoped);
const changesCache = new ChangesCache();
app.get("/api/sessions/:id/changes", async (request, response, next) => {
  try {
    const { cwd } = changesSession(request);
    if (request.query.summary === "1") {
      const info = await changesCache.get(cwd, "summary", () => inspectChanges(cwd, { summary: true }));
      return response.set("Cache-Control", "no-store").json(info.repo ? { repo: true, files: info.files.length, dirty: info.dirty, commits: info.commits.length, onBranch: info.onBranch } : { repo: false });
    }
    const full = await changesCache.get(cwd, "full", async () => { const [info, undo] = await Promise.all([inspectChanges(cwd), undoState(cwd).catch(() => ({}))]); return { ...info, undo }; });
    response.set("Cache-Control", "no-store").json(full);
  } catch (error) { next(error); }
});
// The machine's gh login and git credentials act as its owner on GitHub: an admin's call only (not a member on a shared thread).
const hostGitHub = (request) => isAdminRequest(request) && !request.agentSessionId && !request.apiTokenId;
const refuseHostGitHub = (response) => response.status(403).json({ error: HOST_GITHUB_REFUSAL, code: "host-github" });

// "Work on it": editor, SSH and clone for a session or project. Shell details only for this machine's admins.
const machineShell = (request) => isAdminRequest(request) && !request.agentSessionId && !request.apiTokenId;
app.get("/api/sessions/:id/remote-access", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) return response.status(404).json({ error: "Agent introuvable." });
    const current = store.get(id);
    if (!current?.cwd) return response.status(404).json({ error: "Agent introuvable." });
    const view = await withGitScope(memberGitRoots(current), () => describeRemoteAccess({ kind: "session", name: current.name || id, cwd: current.cwd, tmuxSession: id, shell: machineShell(request), canShip: sessionWritable(request.profile.id, id), repoState }));
    response.set("Cache-Control", "no-store").json(view);
  } catch (error) { next(error); }
});
app.get("/api/projects/:id/remote-access", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!PROJECT_PATTERN.test(id) || !projectVisible(request.profile.id, id)) return response.status(404).json({ error: "Projet introuvable." });
    const project = projects.get(id);
    const root = projectRootOf(project);
    const sandboxed = Boolean(tmux.sandbox?.applies(project.profileId));
    const view = await withGitScope(sandboxed && root ? [root] : null, () => describeRemoteAccess({ kind: "project", name: project.name, cwd: root, shell: machineShell(request), repoState }));
    response.set("Cache-Control", "no-store").json(view);
  } catch (error) { next(error); }
});
app.post("/api/sessions/:id/changes/merge", async (request, response, next) => {
  const push = request.body?.push !== false;
  if (push && !hostGitHub(request)) return refuseHostGitHub(response);
  try { const current = changesSession(request); response.json(await mergeChanges(current.cwd, { push, roots: memberGitRoots(current) })); } catch (error) { if (error.conflict) return response.status(409).json({ error: error.message, conflict: true }); next(error); }
});
app.post("/api/sessions/:id/changes/pr", async (request, response, next) => {
  if (!hostGitHub(request)) return refuseHostGitHub(response);
  try { response.json(await openPullRequest(changesSession(request).cwd)); } catch (error) { next(error); }
});

// Retour arrière sur le travail d'un agent, toujours réversible.
const undoAction = (action) => async (request, response, next) => {
  try { response.json(await action(changesSession(request).cwd, request.body || {})); } catch (error) { if (error.conflict) return response.status(409).json({ error: error.message, conflict: true }); next(error); }
};
app.post("/api/sessions/:id/changes/discard", undoAction((cwd) => discardChanges(cwd)));
app.post("/api/sessions/:id/changes/discard/restore", undoAction((cwd) => restoreDiscard(cwd)));
app.post("/api/sessions/:id/changes/rewind", undoAction((cwd, body) => rewindTo(cwd, body.commit)));
app.post("/api/sessions/:id/changes/rewind/restore", undoAction((cwd) => restoreRewind(cwd)));

// Lot Git et PR: sources de diff, visionneuse, commit + push + PR, revue et surveillance de PR.
const prLinks = new PrLinks({ file: path.join(dataDir, "git-links.json") });
// Shorter polling only for the integration tests.
const prWatchInterval = process.env.NODE_ENV === "test" && Number(process.env.NOYAU_PR_WATCH_INTERVAL_MS) > 0 ? Number(process.env.NOYAU_PR_WATCH_INTERVAL_MS) : undefined;
const prWatcher = new PrWatcher({
  links: prLinks, cwdOf: (id) => store.get(id)?.cwd || null, notify: (id, text) => tmux.submit(id, text), intervalMs: prWatchInterval,
  providerOf: providerWatchResolver({ accounts: gitAccounts, projectOf: (id) => projects.get(id), sessionOf: (id) => store.get(id) }),
});
prWatcher.start();

// Task lifecycle (server/task-lifecycle.js): git evidence of the session, PR state and reported commits drive task status.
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
    return withGitScope(roots, async () => {
      const base = (await projectGit(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true, discover: true }))?.trim() || "origin/main";
      return (await projectGit(cwd, ["merge-base", "--is-ancestor", where.commit, base], { allowFail: true, discover: true })) !== null;
    });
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
  log: (message) => console.warn(message),
});
// A PR opened or linked on a session carries its tasks; the watcher's MERGED/CLOSED reaches them right away.
const linkPr = prLinks.link.bind(prLinks);
prLinks.link = async (sessionId, pr) => {
  const entry = await linkPr(sessionId, pr);
  const provider = (await taskPrRemote(store.get(sessionId)?.projectId))?.kind || "github";
  void taskLifecycle.onPrLinked(sessionId, { ...entry, provider }).catch((error) => console.warn(`Tâches PR ${sessionId}: ${error.message}`));
  return entry;
};
const updatePr = prLinks.update.bind(prLinks);
prLinks.update = async (sessionId, prNumber, patch) => {
  const entry = await updatePr(sessionId, prNumber, patch);
  if (["MERGED", "CLOSED"].includes(patch?.state)) void taskLifecycle.onPrState(sessionId, prNumber, patch.state).catch((error) => console.warn(`Tâches PR ${sessionId}: ${error.message}`));
  return entry;
};
const taskReconcileMs = process.env.NODE_ENV === "test" && Number(process.env.NOYAU_TASK_RECONCILE_MS) > 0 ? Number(process.env.NOYAU_TASK_RECONCILE_MS) : 10 * 60_000;
setInterval(() => {
  void taskLifecycle.reconcile().catch((error) => console.warn(`Cycle de vie des tâches: ${error.message}`)).then(syncAllJira);
}, taskReconcileMs).unref?.();
const turnSnapshots = new Map();
// Instantané du dossier à chaque envoi: base du diff « par tour »; en file par dossier, jamais bloquant.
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
  if (insideDir(top, project.rootPath)) return true;
  const common = async (dir) => { const out = (await projectGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { allowFail: true, discover: true }))?.trim(); return out ? path.resolve(out) : null; };
  const [mine, theirs] = await Promise.all([common(top), common(project.rootPath)]);
  return Boolean(mine && theirs && mine === theirs);
}
const gitProvider = providerContextResolver({ accounts: gitAccounts, remote: gitRemote, projectOf: (id) => projects.get(id), sameRepo: sameProjectRepo });
app.use("/api/sessions", gitRoutes({ session: changesSession, llm: localLlm, links: prLinks, watcher: prWatcher, snapshot: snapshotSessionTurn, hostGitHub, provider: gitProvider }));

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
    await gitRemote.clone({ projectId: id, provider: account.provider, cloneUrl: info.cloneUrl, token, branch, target: project.rootPath });
  } catch (error) {
    await fs.rm(project.rootPath, { recursive: true, force: true }).catch(() => {});
    throw error;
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

// Aperçu en direct: serveur de dev du projet lancé dans le dossier de l'agent.
const previews = new PreviewService(devServerGate);
setInterval(async () => { if (previews.items.size) previews.forget(new Set((await tmux.list().catch(() => [])).map((session) => session.id))); }, 60_000).unref();
setInterval(async () => {
  if (!projectScripts.runs.size) return;
  const live = new Set((await tmux.list().catch(() => [])).map((session) => session.id));
  projectScripts.forget((scope) => live.has(scope) || scope.startsWith("project:") || scope.startsWith("wt:"));
}, 60_000).unref();
registerProjectSetupRoutes(app, {
  setup: projectSetup,
  canView: (request, id) => PROJECT_PATTERN.test(id) && projectVisible(request.profile.id, id),
  canEdit: (request, id) => PROJECT_PATTERN.test(id) && (projects.get(id)?.profileId || primaryProfileId) === request.profile.id,
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  session: (request, id) => changesSession({ ...request, params: { id } }),
  visibleProjects: (request) => Object.keys(projects.all() || {}).filter((id) => projectVisible(request.profile.id, id)),
});
app.get("/api/sessions/:id/preview", (request, response, next) => {
  try { changesSession(request); response.set("Cache-Control", "no-store").json(previews.status(request.params.id)); } catch (error) { next(error); }
});
app.post("/api/sessions/:id/preview", async (request, response, next) => {
  try { response.json(await previews.start(request.params.id, changesSession(request).cwd)); } catch (error) { next(error); }
});
app.delete("/api/sessions/:id/preview", (request, response, next) => {
  try { changesSession(request); response.json(previews.stop(request.params.id)); } catch (error) { next(error); }
});
registerBrowserPreviewRoutes(app, {
  previews,
  // Loopback services belong to the PC owner: another admin would read other accounts' dev servers through it.
  canProxy: (request) => request.profile?.id === primaryProfileId && !request.agentSessionId && !request.apiTokenId,
  sessionVisible: (request, id) => validSessionId(id) && sessionVisible(request.profile.id, id),
  blockedPorts: [port, httpsPort].filter(Boolean),
  listProjectServers: () => projectServers(root),
});

app.post("/api/sessions/:id/restart", async (request, response, next) => {
  try {
    assertSessionWritable(request.profile.id, request.params.id);
    if (!store.get(request.params.id)) throw new Error("Session Noyau introuvable.");
    response.json({ ok: true, ...await relaunchAgent(request.params.id) });
  } catch (error) {
    next(error);
  }
});

let lastClaudeDefault = null;
async function engineChoices(session, engine) {
  const { models, defaults } = await engineCatalog.options(engine);
  if (engine === "claude" && session.claudeAccountId && !session.model) {
    const used = await transcriptModel(session.transcriptPath).catch(() => null);
    const family = used && models.find((model) => used.includes(model.id));
    return { models, defaults: { label: family?.label || null, effort: null } };
  }
  if (engine !== "claude" || session.model || defaults.label) return { models, defaults };
  const used = await transcriptModel(session.transcriptPath).catch(() => null);
  const family = used && models.find((model) => used.includes(model.id));
  if (family) lastClaudeDefault = family.label;
  return { models, defaults: { ...defaults, label: family?.label || lastClaudeDefault } };
}

app.get("/api/sessions/:id/engine-options", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "Cet agent est partagé avec toi en lecture seule." : "Agent introuvable." }); }
    const current = store.get(id);
    const engine = engineOf(current?.assistant);
    if (!engine || current.assistant === "claude-design") return response.json({ models: [] });
    const { models, defaults } = await engineChoices(current, engine);
    const allowed = models.filter((model) => modelAllowed(current.restrictions, engine, composeModel(model, model.efforts[0])));
    response.json({ models: allowed, defaults: { ...defaults, modelId: defaultModelEntry(models, defaults)?.id || null }, current: { ...currentSelection(models, current, engine, defaults), ...(engine === "claude" ? { accountId: current.claudeAccountId || null, autoClaudeSwitch: current.autoClaudeSwitch !== false } : {}) } });
  } catch (error) { next(error); }
});

app.post("/api/sessions/:id/engine-options", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "Cet agent est partagé avec toi en lecture seule." : "Agent introuvable." }); }
    const current = store.get(id);
    const engine = engineOf(current?.assistant);
    if (!engine || current.assistant === "claude-design") return response.status(400).json({ error: "Ce terminal n'a pas de modèle à choisir." });
    if (current.autonomy?.enabled) return response.status(409).json({ error: "Le niveau d'autonomie décide du modèle de cet agent." });
    const { models, defaults } = await engineChoices(current, engine);
    const wanted = request.body?.model ? models.find((model) => model.id === String(request.body.model)) : null;
    if (request.body?.model && !wanted) return response.status(400).json({ error: "Modèle inconnu pour ce moteur." });
    const level = request.body?.effort ? String(request.body.effort) : null;
    const base = wanted || defaultModelEntry(models, defaults);
    if (level && base && !base.efforts.includes(level)) return response.status(400).json({ error: "Effort indisponible pour ce modèle." });
    // Antigravity n'a d'effort que dans l'identifiant: le modèle par défaut devient explicite.
    const model = wanted ? composeModel(wanted, level) : base?.composed && level ? composeModel(base, level) : null;
    if (model && !modelAllowed(current.restrictions, engine, model)) return response.status(403).json({ error: "Modèle interdit pour cet agent." });
    if (engine === "claude") {
      if (!model && current.restrictions?.models?.claude?.length) return response.status(403).json({ error: "Choisis explicitement un modèle autorisé pour cet agent." });
      if (inputGate.busy(id) || tmux.submitQueues?.has(id)) return response.status(409).json({ error: "Une saisie ou un envoi est en cours : réessaie après." });
      try {
        await tmux.withSubmitLock(id, async () => {
          const blocker = await relaunchBlocker(id);
          if (blocker) throw new Error(blocker);
          if (inputGate.busy(id)) throw new Error("Une saisie est en cours : réessaie après.");
          await applyClaudeLiveModel({ tmux, id, model, effort: level });
          await store.set(id, { ...store.get(id), model, engineEffort: level ? { engine, level } : null });
        });
      } catch (error) { return response.status(409).json({ error: error.message }); }
      return response.json({ ok: true, restarted: false });
    }
    // Un agent Antigravity en veille prendra le modèle à son réveil : pas de relance juste pour ça.
    if (engine === "antigravity" && current.hibernatedAt) {
      await store.set(id, { ...current, model, engineEffort: level ? { engine, level } : null });
      return response.json({ ok: true, restarted: false });
    }
    // Antigravity running: same live switch as typing /model, the conversation and its context stay.
    if (engine === "antigravity" && model && (await tmux.list()).some((session) => session.id === id)) {
      if (inputGate.busy(id) || tmux.submitQueues?.has(id)) return response.status(409).json({ error: "Une saisie ou un envoi est en cours : réessaie après." });
      try {
        await tmux.withSubmitLock(id, async () => {
          const blocker = await relaunchBlocker(id);
          if (blocker) throw new Error(blocker);
          await applyAntigravityLiveModel({ tmux, id, model, label: (wanted || base)?.label });
          await store.set(id, { ...store.get(id), model, engineEffort: level ? { engine, level } : null });
        });
      } catch (error) { return response.status(409).json({ error: error.message }); }
      return response.json({ ok: true, restarted: false });
    }
    const blocker = await relaunchBlocker(id);
    if (blocker) return response.status(409).json({ error: blocker });
    await store.set(id, { ...current, model, engineEffort: level ? { engine, level } : null });
    response.json({ ok: true, ...await relaunchAgent(id) });
  } catch (error) { next(error); }
});

app.post("/api/sessions/:id/engine-refresh", async (request, response, next) => {
  try {
    const id = request.params.id;
    if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "Cet agent est partagé avec toi en lecture seule." : "Agent introuvable." }); }
    const engine = engineOf(store.get(id)?.assistant);
    if (!engine || !engineUpdates.view(engine)) return response.status(400).json({ error: "Moteur sans mise à jour." });
    const installed = request.profile.id === primaryProfileId && engineUpdates.view(engine).available ? await engineUpdates.install(engine) : null;
    const blocker = await relaunchBlocker(id);
    if (blocker) return response.json({ ok: true, installed, restarted: false, reason: blocker });
    response.json({ ok: true, installed, restarted: true, ...await relaunchAgent(id) });
  } catch (error) { next(error); }
});

async function outdatedAgents(engine) {
  const sessions = (await tmux.list()).filter((session) => engineOf(session.assistant) === engine && store.get(session.id));
  const flags = await Promise.all(sessions.map((session) => engineUpdates.outdated(engine, session.panePid)));
  return sessions.filter((_, index) => flags[index]);
}

// Compte Claude d'un membre : celui de son espace isolé, connecté depuis le fil d'un de ses agents Claude.
app.get("/api/claude-accounts/mine", async (request, response, next) => {
  try {
    const profileId = request.profile.id;
    const sandboxed = Boolean(tmux.sandbox?.applies(profileId));
    const agents = sandboxed ? Object.entries(store.all()).filter(([, item]) => item?.profileId === profileId && ["claude", "claude-design"].includes(item.assistant) && personalClaude(profileId, item)).map(([id, item]) => ({ id, name: item.name || id })) : [];
    response.set("Cache-Control", "no-store").json({ sandboxed, connected: sandboxed ? await personalClaudeConnected(profileId) : null, agents: agents.slice(0, 5) });
  } catch (error) { next(error); }
});

app.get("/api/claude-accounts", async (request, response, next) => {
  try {
    if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Réservé au profil principal." });
    const views = new Map((await claudeAccountQuotas.refreshIdentities()).map((account) => [account.id, account]));
    const accounts = claudeAccounts.list().map((account) => ({ ...account, ...views.get(account.id), loginCommand: claudeAccounts.loginCommand(account.id) }));
    response.set("Cache-Control", "no-store").json({ accounts });
  } catch (error) { next(error); }
});

app.post("/api/claude-accounts", async (request, response, next) => {
  try {
    if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Réservé au profil principal." });
    if (request.body?.router) {
      const account = await claudeAccounts.addRouter({ name: request.body.name, ...request.body.router });
      await claudeAccountQuotas.refreshIdentities().catch(() => {});
      return response.status(201).json({ account: { id: account.id, name: account.name, router: account.router, connected: true, loginCommand: null } });
    }
    const account = await claudeAccounts.add(request.body?.name);
    response.status(201).json({ account: { ...account, connected: false, loginCommand: claudeAccounts.loginCommand(account.id) } });
  } catch (error) { next(error); }
});

app.patch("/api/claude-accounts/:accountId", async (request, response, next) => {
  try {
    if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Réservé au profil principal." });
    if (request.body?.router) await claudeAccounts.updateRouter(request.params.accountId, request.body.router);
    const account = request.body?.name ? await claudeAccounts.rename(request.params.accountId, request.body.name) : { id: request.params.accountId, name: claudeAccountsStore.get(request.params.accountId)?.name };
    if (request.body?.router) await claudeAccountQuotas.refreshIdentities().catch(() => {});
    response.json({ account });
  } catch (error) { next(error); }
});

app.delete("/api/claude-accounts/:accountId", async (request, response, next) => {
  try {
    if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Réservé au profil principal." });
    if ([...migrations.values()].some((migration) => migration.claudeAccountId === request.params.accountId)) throw new Error("Bascule vers ce compte en cours.");
    await claudeAccounts.remove(request.params.accountId, store.all());
    await providerState.remove(`claude-account:${request.params.accountId}`);
    response.json({ ok: true });
  } catch (error) { next(error); }
});

registerEngineProviderRoutes(app, { providers: engineProviders, installedAssistants, adminDisabled: adminDisabledEngines, builtinVersions: () => engineUpdates.list(), isPrimary: (request) => request.profile?.id === primaryProfileId, acpStateRoot, engineUpdates });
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
const agentSkillAccess = (profileId, agentId, { write = false } = {}) => {
  for (const [id, entry] of Object.entries(store.all())) {
    if ((entry?.agentId || id) !== agentId) continue;
    if (write ? sessionOwned(profileId, id) : sessionVisible(profileId, id)) return true;
  }
  return false;
};
registerSkillsRoutes(app, {
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  canAccess: (request) => request.profile?.id === primaryProfileId || profileService.can(request.profile?.id, "agents"),
  projectVisible,
  projectWritable,
  agentVisible: (profileId, agentId) => agentSkillAccess(profileId, agentId),
  agentWritable: (profileId, agentId) => agentSkillAccess(profileId, agentId, { write: true }),
  manager: skillsManager,
});
registerNativeSessionRoutes(app, {
  nativeSessions: new NativeSessions({ claudeRoots: () => claudeAccounts.list().map((account) => claudeAccounts.directory(account.id)) }),
  store, tmux, projectVisible,
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  engineInstalled: (assistant) => installedAssistants[assistant] ?? engineProviders.installed(assistant),
});
const codexAccountRoutes = registerCodexAccountRoutes(app, {
  codexAccounts, store, tmux, sessionOwned, relaunchAgent,
  isPrimary: (request) => request.profile?.id === primaryProfileId,
  agentWorking: async (id) => paneAgentState(await tmux.captureVisible(id)) === "working",
  codexBinary: () => (installedAssistants.codex ? codexBinary : null),
});

const engineAccountBinary = (engine) => {
  const bin = engine === "antigravity" ? (installedAssistants.antigravity ? antigravityBinary : null) : engineProviders.binary(engine);
  return bin && path.isAbsolute(bin) ? bin : null;
};
const engineAccountRoutes = registerEngineAccountRoutes(app, {
  accounts: engineAccounts, logins: setupLogins, store, tmux, primaryProfileId, sessionOwned, relaunchAgent,
  binary: engineAccountBinary,
  labels: (engine) => ASSISTANT_LABELS[engine] || engine,
  // Same sign-in as the machine's own account (engine registry), Antigravity's being its TUI.
  loginArgs: (engine) => (engine === "antigravity" ? [] : String(engineEntry(engine)?.login?.command || "").trim().split(/\s+/).slice(1).filter((arg) => arg && !arg.startsWith("#"))),
  agentWorking: async (id) => paneAgentState(await tmux.captureVisible(id)) === "working",
  readQuota: async (engine, env) => {
    if (engine !== "antigravity" || !engineAccountBinary("antigravity")) throw new Error("Quota non relevable.");
    const { stdout } = await execFileAsync(engineAccountBinary("antigravity"), ["-p", "/usage"], { cwd: workspaceRoot, env: { ...process.env, ...env }, timeout: 60_000, maxBuffer: 256 * 1024 });
    const quota = parseAntigravityUsage(stdout);
    if (!quota) throw new Error("Relevé Antigravity illisible.");
    return quota;
  },
  // No detectPlan: Code Assist's loadCodeAssist gives no currentTier/paidTier for an Antigravity sign-in
  // (checked on 2026-11-30, docs/audits/comptes-multi-moteurs.md), so the owner picks the plan by hand.
  onChanged: () => {},
});

// Bascule automatique à la limite : comptes du même moteur d'abord, autre moteur si le profil l'autorise.
// Seuls les quotas relevés en direct comptent : un relevé déduit des sessions mêle plusieurs comptes.
const liveCodexQuota = () => { const quota = providerState.get("codex"); return quota?.source === "live" ? quota : null; };
async function codexAccountCandidates() {
  const quota = liveCodexQuota();
  return [{ id: "primary", name: null, connected: Boolean(quota), enabled: subscriptions.enabled("codex"), quota }, ...await codexAccountRoutes.snapshot()];
}
const claudeQuotaTrusted = (account) => ["usage-live", "statusline-live"].includes(account.quota?.source);
function claudeEngineAccount() {
  return selectClaudeAccount(claudeAccountQuotas.snapshot().filter((account) => account.id !== "primary" && !account.router && account.enabled !== false && claudeQuotaTrusted(account)), { currentId: null });
}
const engineAllowedFor = (metadata, id) => installedAssistants[id] !== false && !adminDisabledEngines().includes(id) && (!metadata.restrictions || metadata.restrictions.engines?.includes(id));
async function quotaEngineTarget(session, metadata) {
  const assistants = { ...installedAssistants, adminDisabled: adminDisabledEngines(), disabledSubscriptions: subscriptions.disabledKeys() };
  const [target] = quotaFallbacks({ assistant: session.assistant, assistants, restrictions: metadata.restrictions, quotas: { codex: liveCodexQuota(), antigravity: providerState.get("antigravity") } });
  if (target) return { target };
  // Vers Claude : un compte des réglages activé, au quota relevé en direct (comptes réservés au profil principal).
  if (session.assistant !== "claude" && (metadata.profileId || primaryProfileId) === primaryProfileId && engineAllowedFor(metadata, "claude")) {
    const account = claudeEngineAccount();
    if (account) return { target: "claude", claudeAccountId: account.id };
  }
  return null;
}
async function sameEngineReady(session, metadata) {
  if (metadata.profileId !== primaryProfileId || subscriptions.mode(primaryProfileId) === "off") return false;
  if (session.assistant === "claude") return Boolean(selectClaudeFallback(claudeAccountQuotas.snapshot(), { currentId: metadata.claudeAccountId || "primary" }));
  if (session.assistant === "codex") return Boolean(pickAccount(await codexAccountCandidates(), { currentId: metadata.codexAccountId }));
  return false;
}
// Other engines: the owner's own accounts; the machine's sign-in counts for the primary profile only.
async function engineAccountCandidates(metadata) {
  const own = await engineAccountRoutes.candidates(metadata);
  if ((metadata.profileId || primaryProfileId) !== primaryProfileId || metadata.assistant !== "antigravity") return own;
  const quota = providerState.get("antigravity");
  return [{ id: "primary", name: null, connected: Boolean(quota), enabled: subscriptions.enabled("antigravity"), quota }, ...own];
}
async function otherEngineAccountReady(session, metadata) {
  if (!accountEngines().includes(session.assistant) || subscriptions.mode(metadata.profileId || primaryProfileId) === "off") return false;
  return Boolean(pickAccount(await engineAccountCandidates(metadata), { currentId: metadata.engineAccountId }));
}
// Repère dans le fil : « Quota atteint : passage sur… ». Une notification prévient aussi le propriétaire.
async function noteQuotaSwitch(id, event) {
  const latest = store.get(id);
  if (!latest) return;
  await store.set(id, { ...latest, contextEvents: [...(latest.contextEvents || []), { ...event, reason: "quota", at: new Date().toISOString() }].slice(-30) });
  await notifyQuotaSwitch(id, event.toName || (event.engine !== "claude" ? "le compte habituel" : "le compte principal"));
}
async function notifyQuotaSwitch(id, target) {
  const latest = store.get(id);
  if (!latest) return;
  await push.send({
    title: agentNotificationTitle(latest.projectId ? projects.get(latest.projectId)?.name : latest.name, "Bascule automatique"),
    body: `Quota atteint : l'agent continue sur ${target}.`,
    tag: `quota-switch-${id}`,
    url: `/?session=${encodeURIComponent(id)}&profile=${encodeURIComponent(latest.profileId || primaryProfileId)}`,
  }, latest.profileId || primaryProfileId).catch(() => {});
}
const resumeAfterSwitch = (id, text) => setTimeout(() => { tmux.submit(id, text).catch((error) => console.warn(`[bascule] relance ${id}: ${error.message}`)); }, 12_000).unref?.();
const quotaSwitchCommon = {
  listSessions: () => tmux.list(),
  metadata: (id) => store.get(id),
  primaryProfileId,
  mode: (profileId) => subscriptions.mode(profileId || primaryProfileId),
  paneLimited: async (id) => paneAgentState(await tmux.captureVisible(id)) === "limited",
  hasPending: (id) => Boolean(inputGate.busy(id) || tmux.submitQueues?.has(id)),
  busy: (id) => migrations.has(id) || Boolean(store.get(id)?.contextTransition) || Date.now() - (claudeAccountSwitching.get(id) || 0) < 90_000,
};
const codexAutoSwitch = new CodexAutoSwitch({
  ...quotaSwitchCommon,
  accounts: codexAccountCandidates,
  switchAccount: async ({ id, metadata, target }) => {
    const previous = metadata.codexAccountId || null, next = target.id === "primary" ? null : target.id;
    await store.set(id, { ...store.get(id), codexAccountId: next });
    try { await relaunchAgent(id); } catch (error) { await store.set(id, { ...store.get(id), codexAccountId: previous }); throw error; }
    await noteQuotaSwitch(id, { kind: "account", engine: "codex", from: previous, to: next, toName: target.name || null });
    resumeAfterSwitch(id, "Noyau : la limite de quota a été atteinte, tu es passé automatiquement sur un autre compte Codex. Reprends la tâche interrompue là où tu t'étais arrêté.");
  },
});
const engineAccountAutoSwitch = new AccountAutoSwitch({
  ...quotaSwitchCommon,
  label: "bascule de compte moteur",
  engines: accountEngines(),
  accountKey: "engineAccountId",
  accounts: (metadata) => engineAccountCandidates(metadata),
  switchAccount: async ({ id, metadata, target }) => {
    const previous = metadata.engineAccountId || null, next = target.id === "primary" ? null : target.id;
    await store.set(id, { ...store.get(id), engineAccountId: next });
    try { await relaunchAgent(id); } catch (error) { await store.set(id, { ...store.get(id), engineAccountId: previous }); throw error; }
    await noteQuotaSwitch(id, { kind: "account", engine: metadata.assistant, from: previous, to: next, toName: target.name || null });
    resumeAfterSwitch(id, "Noyau : la limite de quota a été atteinte, tu es passé automatiquement sur un autre compte. Reprends la tâche interrompue là où tu t'étais arrêté.");
  },
});
const engineAutoSwitch = new EngineAutoSwitch({
  ...quotaSwitchCommon,
  sameEngineReady: async (session, metadata) => await sameEngineReady(session, metadata) || await otherEngineAccountReady(session, metadata),
  target: quotaEngineTarget,
  migrate: async ({ session, metadata, target, claudeAccountId = null }) => {
    assertEngineAllowed(metadata.restrictions, target);
    if (claudeAccountId) { await claudeAccounts.assertCompatible(claudeAccountId, session.cwd); await claudeAccounts.prepare(claudeAccountId); }
    await store.set(session.id, { ...store.get(session.id), contextTransition: { kind: "switch", from: session.assistant, to: target, startedAt: new Date().toISOString() } });
    try {
      const { prompt } = await handoverPrompt({ session, metadata, target });
      const created = await spawnHandoverSession({ sessionId: session.id, session, metadata, target, prompt, replace: true, claudeAccountId: target === "claude" ? claudeAccountId : undefined });
      const latest = store.get(created.id) || {};
      const events = [...(latest.contextEvents || [])], last = events.at(-1);
      if (last?.kind === "switch") events[events.length - 1] = { ...last, reason: "quota" };
      await store.set(created.id, { ...latest, contextEvents: events });
      await notifyQuotaSwitch(created.id, assistantLabel(target)).catch(() => {});
      return created;
    } catch (error) {
      if (store.get(session.id)?.contextTransition) await store.set(session.id, { ...store.get(session.id), contextTransition: null });
      throw error;
    }
  },
});
codexAutoSwitch.start();
engineAccountAutoSwitch.start();
engineAutoSwitch.start();

// Réglages > Comptes et moteurs : mode de bascule du profil, abonnements activés.
// The primary profile sees the machine's accounts; every profile sees the engine accounts it added.
// A plan the engine does not tell can be picked by hand: shown as such, a detected plan always wins.
// Quota of the machine's own login: the hand-picked plan fills the badge when the engine does not tell it.
function withHostManualPlan(engine, quota) {
  if (!quota || quota.plan) return quota;
  const plan = manualPlanBadge(engine, subscriptions.manualPlan(subscriptionKey(engine)));
  return plan ? { ...quota, plan } : quota;
}
function withManualPlan(item) {
  const manual = item.manual !== undefined ? item.manual : subscriptions.manualPlan(item.key);
  const detected = item.plan && !item.plan.manual ? item.plan : null;
  const { manual: _drop, ...rest } = item;
  return { ...rest, plan: effectivePlan(detected, item.engine, manual), planDetected: Boolean(detected), manualPlan: manual || null, plans: planChoices(item.engine) };
}
function subscriptionItems(profileId = primaryProfileId) {
  const items = [];
  const disabledEngines = adminDisabledEngines();
  const offered = (id) => installedAssistants[id] !== false && !disabledEngines.includes(id);
  if (profileId === primaryProfileId) {
    const claudePlans = new Map(claudeAccountQuotas.snapshot().map((entry) => [entry.id, entry.connected ? entry.plan || null : null]));
    if (offered("claude")) for (const account of claudeAccounts.list()) items.push({ key: subscriptionKey("claude", account.id), engine: "claude", accountId: account.id, name: account.name, plan: account.router ? planBadge(account.router.preset || "api", account.router.label) : claudePlans.get(account.id) || null, enabled: account.enabled !== false, ...(account.router ? { manual: null } : {}) });
    if (offered("codex")) {
      items.push({ key: subscriptionKey("codex"), engine: "codex", accountId: null, name: null, plan: providerState.get("codex")?.plan || null, enabled: subscriptions.enabled("codex") });
      for (const account of codexAccounts.list()) items.push({ key: subscriptionKey("codex", account.id), engine: "codex", accountId: account.id, name: account.name, plan: codexAccountRoutes.plan(account.id), enabled: account.enabled !== false });
    }
    // Engines signed in on the machine itself (Gemini CLI…): only a hand-picked plan can show their badge.
    for (const engine of engineProviders.list()) {
      if (!engine || ["claude", "codex", "antigravity"].includes(engine.id) || !offered(engine.id) || engine.auth?.state !== "connected") continue;
      items.push({ key: subscriptionKey(engine.id), engine: engine.id, accountId: null, name: null, plan: engine.auth.plan?.manual ? null : engine.auth.plan || null, enabled: subscriptions.enabled(engine.id) });
    }
    if (offered("antigravity")) items.push({ key: subscriptionKey("antigravity"), engine: "antigravity", accountId: null, name: null, plan: providerState.get("antigravity")?.plan || null, enabled: subscriptions.enabled("antigravity") });
  }
  for (const account of engineAccountRoutes.items(profileId)) {
    if (account.engine === "antigravity" ? !offered("antigravity") : disabledEngines.includes(account.engine)) continue;
    items.push({ key: subscriptionKey(account.engine, account.accountId), ...account, plan: account.detectedPlan, manual: account.manualPlan });
  }
  return items.map(withManualPlan);
}
app.get("/api/subscriptions", (request, response) => {
  const primary = request.profile?.id === primaryProfileId;
  const items = subscriptionItems(request.profile.id);
  response.set("Cache-Control", "no-store").json({ autoSwitch: subscriptions.mode(request.profile.id), modes: AUTO_SWITCH_MODES, accountsAvailable: primary || items.length > 0, items });
});
app.put("/api/subscriptions/:key", async (request, response) => {
  const item = subscriptionItems(request.profile.id).find((entry) => entry.key === request.params.key);
  if (!item) return response.status(request.profile?.id === primaryProfileId ? 404 : 403).json({ error: request.profile?.id === primaryProfileId ? "Abonnement introuvable." : "Réservé au propriétaire de l'abonnement." });
  const { enabled, plan } = request.body || {};
  if (enabled === undefined && plan === undefined) return response.status(400).json({ error: "Valeur attendue : enabled vrai ou faux, ou plan." });
  if (enabled !== undefined && typeof enabled !== "boolean") return response.status(400).json({ error: "Valeur attendue : enabled vrai ou faux." });
  if (plan !== undefined && (!validManualPlan(item.engine, plan) || (plan && item.planDetected) || item.engine === "claude" && claudeAccounts.list().find((account) => account.id === item.accountId)?.router)) return response.status(400).json({ error: "Offre inconnue ou déjà détectée pour cet abonnement." });
  if (enabled !== undefined) await subscriptions.setEnabled(item.key, enabled);
  if (plan !== undefined) {
    if (engineAccounts.get(item.accountId)) await engineAccounts.update(item.accountId, { manualPlan: plan || null });
    else await subscriptions.setManualPlan(item.key, plan || null);
  }
  response.json({ ok: true, item: subscriptionItems(request.profile.id).find((entry) => entry.key === item.key) || item });
});
app.put("/api/auto-switch", async (request, response) => {
  try { await subscriptions.setMode(request.profile.id, request.body?.mode); response.json({ ok: true, autoSwitch: subscriptions.mode(request.profile.id) }); }
  catch (error) { response.status(400).json({ error: error.message }); }
});
registerMcpOAuthRoutes(app, { store, tmux, sessionOwned, panePids: listPanePids, processTree: (pid) => usage.processTree(pid) });
const threadSettings = new ThreadSettingsStore(path.join(dataDir, "thread-settings.json"));
await threadSettings.load().catch((error) => console.warn(`[fils] réglages illisibles: ${error.message}`));
const threads = registerThreadRoutes(app, { store, tmux, owned: sessionWritable, visible: sessionVisible, settings: threadSettings, pins: threadPins, canConfigure: (request) => profileService.isAdmin(request.profile.id), statusOf: async (session) => agentToolsStatus.status(session.id, await tmux.capture(session.id), session, store.get(session.id) || {}) });
setInterval(() => { threads.sweep().catch((error) => console.warn(`[fils] balayage: ${error.message}`)); }, 5 * 60_000).unref();

app.get("/api/engines", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    const engines = await Promise.all(engineUpdates.list().map(async (engine) => ({ ...engine, outdatedAgents: (await outdatedAgents(engine.engine)).length })));
    response.json({ engines });
  } catch (error) { next(error); }
});

app.post("/api/engines/:engine/update", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    if (!engineUpdates.view(request.params.engine)) return response.status(404).json({ error: "Moteur inconnu." });
    response.json(await engineUpdates.install(request.params.engine));
  } catch (error) { next(error); }
});

app.post("/api/engines/:engine/relaunch-idle", async (request, response, next) => {
  try {
    if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    if (!engineUpdates.view(request.params.engine)) return response.status(404).json({ error: "Moteur inconnu." });
    let restarted = 0; let busy = 0;
    for (const session of await outdatedAgents(request.params.engine)) {
      if (await relaunchBlocker(session.id)) { busy += 1; continue; }
      await relaunchAgent(session.id);
      restarted += 1;
    }
    response.json({ restarted, busy });
  } catch (error) { next(error); }
});

// Mises a jour moteur automatiques: installe quand aucun agent du moteur ne travaille, puis relance
// un agent perime a la fois, seulement s'il est libre depuis 2 min (meme garde que la bascule de compte).
const engineAutoRestarts = new Map();
const engineIdleSince = new Map();
async function liveAgentState(id) {
  const metadata = store.get(id);
  const pane = await tmux.capture(id).catch(() => "");
  if (parsePanePrompt(pane) || promptWatcher.isWaiting(id)) return "waiting";
  return agentStatus(metadata, metadata, false, Date.now(), pane).state;
}
function engineIdleFor(id, state, now, ms) {
  if (state === "working" || state === "waiting") { engineIdleSince.delete(id); return false; }
  if (!engineIdleSince.has(id)) engineIdleSince.set(id, now);
  return now - engineIdleSince.get(id) >= ms;
}
const engineInstallFailures = new Map();
async function autoEngineUpdates() {
  if (process.env.NOYAU_AUTO_ENGINE_UPDATE === "0") return;
  const now = Date.now();
  for (const view of engineUpdates.list()) {
    const engine = view.engine;
    const sessions = (await tmux.list()).filter((session) => engineOf(session.assistant) === engine && store.get(session.id));
    if (view.available && !view.updating && now - (engineInstallFailures.get(engine) || 0) > 3_600_000) {
      const working = (await Promise.all(sessions.map((session) => liveAgentState(session.id)))).some((state) => state === "working");
      if (!working) {
        const result = await engineUpdates.install(engine).catch((error) => ({ error: error.message }));
        if (result?.error) engineInstallFailures.set(engine, now);
        else console.log(`[moteurs] ${engine} mis a jour automatiquement`);
      }
    }
    for (const session of await outdatedAgents(engine)) {
      const metadata = store.get(session.id);
      if (!metadata || metadata.hibernatedAt || now - (engineAutoRestarts.get(session.id) || 0) < 600_000) continue;
      // The stored hook state is missing or stale for engines without completion hooks (Codex): use the live pane state.
      if (!engineIdleFor(session.id, await liveAgentState(session.id), now, 120_000)) continue;
      if (metadata.autonomy?.enabled && missionActive(metadata.autonomy) && !metadata.autonomy.paused) continue;
      if (tmux.submitQueues?.has(session.id)) continue;
      if (await claudeAccountHandover.blocker(session.id).catch(() => "erreur")) continue;
      engineAutoRestarts.set(session.id, now);
      await relaunchAgent(session.id);
      console.log(`[moteurs] ${metadata.name || session.id} relance sur la nouvelle version`);
      break;
    }
  }
}
setInterval(() => { autoEngineUpdates().catch((error) => console.warn(`[moteurs] auto: ${error.message}`)); }, 60_000).unref();
const agentsMdRefresher = new AgentsMdRefresher({
  list: () => tmux.list(),
  send: (session, message) => agentCommunication.send(session.id, { message, callerName: "Noyau (entretien AGENTS.md)" }),
  state: { get: () => featureStore.get("agentsMdRefresh"), set: (value) => featureStore.set("agentsMdRefresh", value) },
});
const refreshAgentsMd = () => agentsMdRefresher.run().catch((error) => console.warn(`[agents-md] ${error.message}`));
setTimeout(refreshAgentsMd, 15 * 60_000).unref();
setInterval(refreshAgentsMd, 6 * 3_600_000).unref();

// Same agent, empty context: requests, last answer and displayed history all survive.
// Partagé par le bouton et la relance automatique: même prompt, même chargement, même bandeau.
async function startFresh(id, { profile, auto = false }) {
  const current = store.get(id);
  if (!current) throw new Error("Session Noyau introuvable.");
  if (current.assistant === "shell") throw new Error("Un terminal n'a pas de contexte à renouveler.");
  const pane = await tmux.capture(id).catch(() => "");
  const wasWorking = paneAgentState(pane) === "working" || current.agentState === "working";
  const subagents = await subagentReader.list(current.transcriptPath).catch(() => []);
  // Stop the running turn first, so its last messages reach the transcript before the process is replaced.
  if (wasWorking) {
    await interruptSession(id).catch(() => {});
    for (let attempt = 0; attempt < 8 && paneAgentState(await tmux.capture(id).catch(() => "")) === "working"; attempt += 1) await new Promise((resolve) => { setTimeout(resolve, 500); });
  }
  const { messages } = await readAgentConversation(current, { handover, agentMap, working: false });
  const git = (args) => projectExecFile("git", ["-C", current.cwd, ...args], { timeout: 5000 }).then(({ stdout }) => stdout, () => "");
  const [gitStatus, gitLog, todoView] = await Promise.all([git(["status", "--short"]), git(["log", "--oneline", "-5"]), current.projectId ? todosView(profile).catch(() => null) : null]);
  const todos = (todoView?.todos || []).filter((todo) => todo.projectId === current.projectId && !["done", "archived"].includes(todo.status));
  const { delivered } = await replaceContext({ id, tmux, store, messages, paneState: paneAgentState, auto, buildPrompt: () => freshStartPrompt({ messages, name: current.name, transcriptPath: current.transcriptPath || null, wasWorking, gitStatus, gitLog, todos, subagents }) });
  delivered.catch((error) => console.warn(`Reprise à neuf ${id}: ${error.message}`));
}

// Same agent, empty context: requests, last answer and displayed history all survive.
app.post("/api/sessions/:id/fresh", async (request, response, next) => {
  try {
    const id = request.params.id;
    assertSessionWritable(request.profile.id, id);
    await startFresh(id, { profile: request.profile });
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Prochain prompt suggéré : heuristique tout de suite, version du modèle local dès qu'elle est prête.
const nextPrompts = new NextPromptService({ url: LLM_PROXY_URL });
app.get("/api/sessions/:id/next-prompt", async (request, response, next) => {
  try {
    const id = request.params.id;
    assertSessionWritable(request.profile.id, id);
    const current = store.get(id);
    if (!current || current.assistant === "shell" || current.agentState === "working") return response.json({ suggestion: null });
    const { messages = [] } = await readAgentConversation(current, { handover, agentMap, working: false }).catch(() => ({ messages: [] }));
    const answer = lastFinalAnswer(messages);
    if (!answer) return response.json({ suggestion: null });
    const heuristic = heuristicNextPrompt(answer.text);
    const key = AiJobs.key("next-prompt", id, answer.at, answer.text);
    const base = { answerAt: answer.at ?? null };
    const known = nextPrompts.cached(key);
    if (known !== undefined) return response.json({ ...base, suggestion: known || heuristic, source: known ? "ai" : "heuristic" });
    const context = { name: current.name, messages: messages.slice(-8).map((message) => ({ direction: message.direction, text: redact(message.text) })) };
    const result = await aiJobs.run(key, () => nextPrompts.generate(key, context)).catch(() => { nextPrompts.remember(key, null); return null; });
    if (result?.pending) return response.json({ ...base, suggestion: heuristic, source: "heuristic", pending: true });
    response.json({ ...base, suggestion: result || heuristic, source: result ? "ai" : "heuristic" });
  } catch (error) {
    next(error);
  }
});

// « Modifier à partir d'ici » : contexte neuf, historique affiché coupé avant la demande, texte réécrit envoyé.
app.post("/api/sessions/:id/rewind", async (request, response, next) => {
  try {
    const id = request.params.id;
    assertSessionWritable(request.profile.id, id);
    const current = store.get(id);
    if (!current) throw new Error("Session Noyau introuvable.");
    if (current.assistant === "shell") throw new Error("Un terminal n'a pas de conversation à reprendre.");
    const text = String(request.body?.text || "").trim();
    if (!text || text.length > 60000) return response.status(400).json({ error: "Demande vide ou trop longue." });
    if (paneAgentState(await tmux.capture(id).catch(() => "")) === "working" || current.agentState === "working") {
      await interruptSession(id).catch(() => {});
      for (let attempt = 0; attempt < 8 && paneAgentState(await tmux.capture(id).catch(() => "")) === "working"; attempt += 1) await new Promise((resolve) => { setTimeout(resolve, 500); });
    }
    const { messages = [] } = await readAgentConversation(current, { handover, agentMap, working: false }).catch(async () => ({ messages: await storedHistory(current) }));
    const cut = cutBefore(messages, { at: request.body?.at, text: request.body?.original });
    if (!cut) return response.status(409).json({ error: "Ce message n'est plus dans l'historique de l'agent." });
    const gitStatus = current.cwd ? await projectExecFile("git", ["-C", current.cwd, "status", "--short"], { timeout: 5000 }).then(({ stdout }) => stdout, () => "") : "";
    const now = Date.now();
    const history = [...cut.before, { direction: "in", kind: "founder", text, at: new Date(now).toISOString() }];
    const marker = { kind: "rewind", manual: true, dropped: cut.dropped, at: new Date(now - 1).toISOString() };
    const { delivered } = await replaceContext({ id, tmux, store, messages: history, paneState: paneAgentState, marker, buildPrompt: () => rewindPrompt({ before: cut.before, original: cut.original.text, text, name: current.name, transcriptPath: current.transcriptPath || null, gitStatus }) });
    delivered.catch((error) => console.warn(`Retour en arrière ${id}: ${error.message}`));
    response.json({ ok: true, dropped: cut.dropped });
  } catch (error) {
    next(error);
  }
});

async function clearAgentConversation(id, { profile }) {
  const current = store.get(id);
  if (!current) throw new Error("Session Noyau introuvable.");
  if (current.assistant === "shell") throw new Error("Un terminal n'a pas de conversation à vider.");

  const session = (await tmux.list()).find((item) => item.id === id);

  const pane = await tmux.capture(id).catch(() => "");
  const wasWorking = paneAgentState(pane) === "working" || current.agentState === "working";
  if (wasWorking) {
    await interruptSession(id).catch(() => {});
    for (let attempt = 0; attempt < 8 && paneAgentState(await tmux.capture(id).catch(() => "")) === "working"; attempt += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 300); });
    }
  }

  if (current.cwd) {
    await agentMemory.clearContext(id, current).catch(() => {});
  }

  const transcriptPath = current.transcriptPath || await usage.discoverClaudeTranscript(current.cwd, current.agentSessionId, current.claudeAccountId);
  if (transcriptPath) {
    try { await fs.truncate(transcriptPath, 0); } catch {}
  }

  const threadId = current.threadId || (session?.panePid ? await usage.discoverCodexThread(session.panePid) : null);
  if (threadId) {
    const file = await usage.codexFile(threadId);
    if (file) {
      try { await fs.truncate(file, 0); } catch {}
    }
  }

  const conversationId = current.conversationId || (session?.panePid ? await usage.discoverAntigravityConversation(session.panePid, current.cwd) : null);
  if (conversationId) {
    const transcriptFile = path.join(usage.antigravityRoot, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
    const fullTranscriptFile = path.join(usage.antigravityRoot, "brain", conversationId, ".system_generated", "logs", "transcript_full.jsonl");
    try { await fs.truncate(transcriptFile, 0); } catch {}
    try { await fs.truncate(fullTranscriptFile, 0); } catch {}
  }

  const updatedMetadata = { ...(store.get(id) || current) };
  delete updatedMetadata.threadId;
  delete updatedMetadata.agentSessionId;
  delete updatedMetadata.transcriptPath;
  delete updatedMetadata.conversationId;
  updatedMetadata.conversationHistory = null;
  delete updatedMetadata.contextEvents;
  delete updatedMetadata.contextTransition;
  updatedMetadata.agentState = "available";
  updatedMetadata.agentStateUpdatedAt = new Date().toISOString();
  await store.set(id, updatedMetadata);

  clearConversationCache();
  for (const key of conversationResponses.keys()) {
    if (key.includes(`|${id}|`)) conversationResponses.delete(key);
  }

  await tmux.restartAgent({
    id,
    assistant: current.assistant,
    model: current.model,
    cwd: current.cwd,
    threadId: null,
    yolo: Boolean(current.yolo),
    resume: false,
  }).catch(() => {});

  await tmux.clearHistory(id).catch(() => {});
}

app.post("/api/sessions/:id/clear-conversation", async (request, response, next) => {
  try {
    const id = request.params.id;
    assertSessionWritable(request.profile.id, id);
    await clearAgentConversation(id, { profile: request.profile });
    response.json({ ok: true, message: "Conversation effacée." });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/sessions/:id/conversation", async (request, response, next) => {
  try {
    const id = request.params.id;
    assertSessionWritable(request.profile.id, id);
    await clearAgentConversation(id, { profile: request.profile });
    response.json({ ok: true, message: "Conversation effacée." });
  } catch (error) {
    next(error);
  }
});

async function purgeProviderHistories() {
  const home = os.homedir();
  let count = 0;

  // 1. Claude
  try {
    const pDir = path.join(home, ".claude", "projects");
    const entries = await fs.readdir(pDir, { recursive: true }).catch(() => []);
    for (const e of entries) {
      if (e.endsWith(".jsonl")) {
        await fs.unlink(path.join(pDir, e)).catch(() => {});
        count += 1;
      }
    }
    await fs.writeFile(path.join(home, ".claude", "history.jsonl"), "").catch(() => {});
    const sDir = path.join(home, ".claude", "sessions");
    for (const e of await fs.readdir(sDir).catch(() => [])) {
      await fs.rm(path.join(sDir, e), { recursive: true, force: true }).catch(() => {});
      count += 1;
    }
  } catch {}

  // 2. Codex
  try {
    const cDir = path.join(home, ".codex", "sessions");
    const entries = await fs.readdir(cDir, { recursive: true }).catch(() => []);
    for (const e of entries) {
      if (e.endsWith(".jsonl")) {
        await fs.unlink(path.join(cDir, e)).catch(() => {});
        count += 1;
      }
    }
    await fs.writeFile(path.join(home, ".codex", "history.jsonl"), "").catch(() => {});
    await fs.writeFile(path.join(home, ".codex", "session_index.jsonl"), "").catch(() => {});
    const codexRoot = path.join(home, ".codex");
    for (const f of await fs.readdir(codexRoot).catch(() => [])) {
      if (f.startsWith("thread_history_") || f.startsWith("logs_") || f.startsWith("memories_")) {
        await fs.rm(path.join(codexRoot, f), { force: true }).catch(() => {});
        count += 1;
      }
    }
  } catch {}

  // 3. Antigravity
  try {
    const agyRoot = path.join(home, ".gemini", "antigravity-cli");
    const convDir = path.join(agyRoot, "conversations");
    for (const f of await fs.readdir(convDir).catch(() => [])) {
      await fs.rm(path.join(convDir, f), { force: true }).catch(() => {});
      count += 1;
    }
    const brainDir = path.join(agyRoot, "brain");
    for (const b of await fs.readdir(brainDir).catch(() => [])) {
      await fs.rm(path.join(brainDir, b), { recursive: true, force: true }).catch(() => {});
      count += 1;
    }
    await fs.writeFile(path.join(agyRoot, "history.jsonl"), "").catch(() => {});
    for (const f of ["conversation_summaries.db", "conversation_summaries.db-shm", "conversation_summaries.db-wal"]) {
      await fs.rm(path.join(agyRoot, f), { force: true }).catch(() => {});
    }
  } catch {}

  return count;
}

app.post("/api/sessions/clear-history", async (request, response, next) => {
  try {
    const password = String(request.body?.password || "");
    if (!password) {
      return response.status(400).json({ error: "Mot de passe requis pour confirmer la suppression." });
    }
    const authenticated = profileService.authenticate(password, request.profile.id, accessToken);
    if (!authenticated) {
      return response.status(401).json({ error: "Mot de passe incorrect pour ce profil." });
    }

    // Ses propres agents seulement : un agent partagé appartient toujours à son propriétaire.
    const sessions = (await tmux.list()).filter((session) => sessionOwned(request.profile.id, session.id));
    let clearedCount = 0;
    await agentMemory.clearProfileContext(request.profile.id);

    for (const session of sessions) {
      const metadata = store.get(session.id) || {};
      if (metadata.cwd) await agentMemory.clearContext(session.id, metadata);

      const transcriptPath = metadata.transcriptPath || await usage.discoverClaudeTranscript(session.cwd, metadata.agentSessionId, metadata.claudeAccountId);
      if (transcriptPath) {
        try { await fs.truncate(transcriptPath, 0); } catch {}
      }

      const threadId = metadata.threadId || (session.panePid ? await usage.discoverCodexThread(session.panePid) : null);
      if (threadId) {
        const file = await usage.codexFile(threadId);
        if (file) {
          try { await fs.truncate(file, 0); } catch {}
        }
      }

      const conversationId = metadata.conversationId || (session.panePid ? await usage.discoverAntigravityConversation(session.panePid, session.cwd) : null);
      if (conversationId) {
        const transcriptFile = path.join(usage.antigravityRoot, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
        const fullTranscriptFile = path.join(usage.antigravityRoot, "brain", conversationId, ".system_generated", "logs", "transcript_full.jsonl");
        try { await fs.truncate(transcriptFile, 0); } catch {}
        try { await fs.truncate(fullTranscriptFile, 0); } catch {}
      }

      const updatedMetadata = { ...metadata };
      delete updatedMetadata.threadId;
      delete updatedMetadata.agentSessionId;
      delete updatedMetadata.transcriptPath;
      delete updatedMetadata.conversationId;
      updatedMetadata.conversationHistory = null;
      updatedMetadata.agentState = "available";
      updatedMetadata.agentStateUpdatedAt = new Date().toISOString();
      await store.set(session.id, updatedMetadata);

      await tmux.restartAgent({
        id: session.id,
        assistant: session.assistant,
        cwd: session.cwd,
        threadId: null,
        yolo: Boolean(metadata.yolo),
        resume: false,
      }).catch(() => {});

      await tmux.clearHistory(session.id);

      clearedCount += 1;
    }

    const allArchives = await agentArchiveService.read();
    const remainingArchives = [];
    let purgedArchivesCount = 0;
    for (const item of allArchives) {
      const isTarget = item.profileId === request.profile.id;
      if (isTarget) {
        if (item.cwd) await agentMemory.clearContext(item.id, item);
        purgedArchivesCount += 1;
        if (item.transcriptPath) {
          try { await fs.truncate(item.transcriptPath, 0); } catch {}
        }
        if (item.threadId) {
          const file = await usage.codexFile(item.threadId);
          if (file) {
            try { await fs.truncate(file, 0); } catch {}
          }
        }
      } else {
        remainingArchives.push(item);
      }
    }
    if (purgedArchivesCount > 0) {
      await agentArchiveService.write(remainingArchives);
    }
    // Les dossiers d'historique des moteurs sont communs à la machine : on ne les vide que s'il n'y a qu'un compte.
    const purgedProviderFiles = activeProfileIds().length === 1 && profileService.isAdmin(request.profile.id) ? await purgeProviderHistories() : 0;

    response.json({
      ok: true,
      clearedSessions: clearedCount,
      purgedArchives: purgedArchivesCount,
      purgedProviderFiles,
      message: `Historiques effacés : ${[[clearedCount, "session"], [purgedArchivesCount, "archive"], [purgedProviderFiles, "fichier de conversation", "fichiers de conversation"]].map(([n, one, many = `${one}s`]) => `${n} ${n < 2 ? one : many}`).join(", ")}.`,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/agents/archives", async (request, response, next) => {
  try {
    response.json({ archives: await agentArchiveService.list({ profileId: request.profile.id }) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/agents/archives/:id/restore", async (request, response, next) => {
  try {
    const session = await agentArchiveService.restore(request.params.id, { tmux, profileId: request.profile.id, authorize: (archived) => assertLaunchAllowed(request.profile.id, { cwd: archived.cwd, projectId: archived.projectId }) });
    response.status(201).json({ session, archives: await agentArchiveService.list({ profileId: request.profile.id }) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/agents/archives/:id", async (request, response, next) => {
  try {
    const archived = await agentArchiveService.get(request.params.id);
    if (archived && archived.profileId !== request.profile.id) throw new Error("Agent archivé introuvable.");
    await agentArchiveService.remove(request.params.id);
    response.json({ archives: await agentArchiveService.list({ profileId: request.profile.id }) });
  } catch (error) {
    next(error);
  }
});

// Optimisation du contexte: on tape la commande dans le pane, l'agent garde la main sur le resultat.
app.post("/api/sessions/:id/optimize", async (request, response, next) => {
  try {
    assertSessionWritable(request.profile.id, request.params.id);
    const current = store.get(request.params.id);
    if (!current) throw new Error("Session Noyau introuvable.");
    const mode = request.body?.mode === "clear" ? "clear" : "compact";
    const command = optimizeCommand(current.assistant, mode);
    if (mode === "clear") {
      await clearAgentConversation(request.params.id, { profile: request.profile });
      return response.json({ ok: true, mode, command, cleared: true });
    }
    await tmux.submit(request.params.id, command, { force: true });
    recordContextMarker(request.params.id, command);
    response.json({ ok: true, mode, command });
  } catch (error) {
    next(error);
  }
});

// Un agent relit ses reglages au demarrage: la conversation, elle, reprend ou elle en etait.
async function restartWithSettings(id, current) {
  try {
    await tmux.restartAgent({ id, assistant: current.assistant, cwd: current.cwd, threadId: current.agentSessionId, model: current.model, yolo: Boolean(current.yolo) });
    return true;
  } catch {
    return false;
  }
}

// Analyse du poids d'un agent: plugins, skills et serveurs MCP jamais utilises dans ce projet.
app.post("/api/sessions/:id/context-audit", async (request, response, next) => {
  try {
    assertSessionWritable(request.profile.id, request.params.id);
    const current = store.get(request.params.id);
    if (!current) throw new Error("Session Noyau introuvable.");
    if (!["claude", "claude-design", "codex", "antigravity"].includes(current.assistant)) throw new Error("Analyse disponible pour les agents Claude, Codex et Antigravity.");
    const result = await contextAudit.audit(current.cwd, agentSettingsFile(request.params.id), current.assistant);
    auditCatalog.set(request.params.id, result.proposals);
    response.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/sessions/:id/context-audit/apply", async (request, response, next) => {
  try {
    assertSessionWritable(request.profile.id, request.params.id);
    const current = store.get(request.params.id);
    if (!current) throw new Error("Session Noyau introuvable.");
    const catalog = auditCatalog.get(request.params.id);
    if (!catalog) throw new Error("Relance l'analyse avant d'appliquer.");
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(String) : [];
    const applied = await contextAudit.apply(current.cwd, ids, catalog, agentSettingsFile(request.params.id));
    // Les reglages ne sont lus qu'au demarrage: sans relance, l'allegement resterait theorique.
    const restarted = await restartWithSettings(request.params.id, current);
    response.json({ ...applied, restarted });
  } catch (error) {
    next(error);
  }
});

app.post("/api/sessions/:id/context-audit/revert", async (request, response, next) => {
  try {
    assertSessionWritable(request.profile.id, request.params.id);
    const current = store.get(request.params.id);
    if (!current) throw new Error("Session Noyau introuvable.");
    const reverted = await contextAudit.revert(current.cwd, agentSettingsFile(request.params.id));
    const restarted = await restartWithSettings(request.params.id, current);
    response.json({ ...reverted, restarted });
  } catch (error) {
    next(error);
  }
});

async function archiveSession(id, current) {
  if (current.core) throw new Error("Agent de base du Noyau: non archivable.");
  await agentMemory.capture(id, current);
  // On garde le fil de discussion avant de fermer, sinon la restauration repartirait de zero.
  let threadId = current.threadId || null;
  if (!threadId && current.assistant === "codex") {
    const live = (await tmux.list()).find((item) => item.id === id);
    threadId = live ? await usage.discoverCodexThread(live.panePid).catch(() => null) : null;
  }
  const archived = await agentArchiveService.archive(id, { ...current, threadId }, { reason: "closed" });
  await tmux.kill(id);
  return archived;
}

app.post("/api/sessions/:id/archive", async (request, response, next) => {
  try {
    assertSessionOwned(request.profile.id, request.params.id);
    const current = store.get(request.params.id);
    if (!current) throw new Error("Session Noyau introuvable.");
    const archived = await archiveSession(request.params.id, current);
    response.json({ archived, archives: await agentArchiveService.list({ profileId: request.profile.id }) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/sessions/:id", async (request, response, next) => {
  try {
    assertSessionOwned(request.profile.id, request.params.id);
    if (store.get(request.params.id)?.core) throw new Error("Agent de base du Noyau: non supprimable.");
    // « Quitter totalement »: pas d'archive, et tout ce que l'agent a lance (hors applis graphiques) s'arrete aussi.
    if (request.query.archive === "0") {
      const { kill } = await sessionProcesses(await processTable(), request.params.id, await listPanePids(request.params.id));
      await tmux.kill(request.params.id);
      await terminateProcesses(kill);
      return response.status(204).end();
    }
    // La fermeture manuelle passe aussi par l'archive: on peut toujours revenir sur le fil de discussion.
    await agentArchiveService.archive(request.params.id, store.get(request.params.id) || {}, { reason: "closed" }).catch(() => {});
    await tmux.kill(request.params.id);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

// Route /api inconnue (client plus récent que le serveur) : un 404 en JSON qui le dit, plutôt que la page HTML d'Express.
app.use("/api", (_request, response) => {
  response.status(404).json({ error: "Cette fonction n'existe pas sur ce serveur : mettez Noyau à jour.", code: "unknown-route" });
});

app.use((error, request, response, _next) => {
  logHttpError(error, request);
  if (error.code === "LIMIT_FILE_SIZE") {
    return response.status(413).json({ error: `Fichier trop volumineux (taille maximale autorisée : ${MAX_UPLOAD_MB} Mo).` });
  }
  const status = httpErrorStatus(error);
  if (error.retryAfter) response.setHeader("Retry-After", String(error.retryAfter));
  response.status(status).json({ error: publicErrorMessage(error, { secrets: [accessToken] }), ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}), ...(typeof error.publicCode === "string" ? { code: error.publicCode } : {}) });
});

if (process.env.NODE_ENV === "production") {
  app.use(precompressedStatic(path.join(root, "dist")));
  app.use(express.static(path.join(root, "dist"), { index: false, setHeaders: staticCacheHeaders }));
  app.use((request, response, next) => {
    if (!["GET", "HEAD"].includes(request.method) || request.path.startsWith("/api/")) return next();
    // Asset hashe absent (rebuild) => 404, sinon le navigateur recoit du HTML comme module JS et l'app reste blanche.
    if (request.path.startsWith("/assets/") || path.extname(request.path)) return response.status(404).type("text/plain").send("Not found");
    // Option root : un chemin absolu sous un dossier caché (.noyau-worktrees) serait refusé en 404 par send.
    response.sendFile("index.html", { root: path.join(root, "dist") });
  });
} else if (process.env.NODE_ENV !== "test") {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({ root, server: { middlewareMode: true }, appType: "spa" });
  app.use(vite.middlewares);
}

const server = http.createServer(app);
const secureServer = !serverConfig.behindProxy && process.env.NOYAU_TLS_CERT && process.env.NOYAU_TLS_KEY
  ? https.createServer({
      cert: await fs.readFile(process.env.NOYAU_TLS_CERT),
      key: await fs.readFile(process.env.NOYAU_TLS_KEY),
      minVersion: "TLSv1.2",
    }, app)
  : null;
if (process.env.NOYAU_TLS_CERT) runnerPinValue = certificatePin(await fs.readFile(process.env.NOYAU_TLS_CERT, "utf8").catch(() => ""));
// A VPN or network joined after startup gets an address the local certificate must name, or phones refuse wss:// on it.
if (secureServer) setInterval(() => {
  void refreshLocalTls(dataDir).then(async (reissued) => {
    if (!reissued) return;
    secureServer.setSecureContext({ cert: await fs.readFile(process.env.NOYAU_TLS_CERT), key: await fs.readFile(process.env.NOYAU_TLS_KEY), minVersion: "TLSv1.2" });
    console.log("Certificat HTTPS local réémis pour les nouvelles adresses de la machine.");
  }).catch((error) => console.warn(`Certificat HTTPS local non réémis : ${error.message}`));
}, 5 * 60_000).unref();
// ws defaults to 100 MiB per message: a terminal prompt or an audio frame never comes near these.
const sockets = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });

const voiceSockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
const probeSockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
startHeartbeat(sockets);
startHeartbeat(voiceSockets);

// Micro du navigateur: le poste qui pilote envoie son son, la machine de Noyau transcrit.
voiceSockets.on("connection", (websocket, request) => {
  guardSocket(websocket, "voix");
  websocket.noyauProfileId = request.profileId;
  try { claimVoice(request.profileId); } catch { websocket.close(4409, "voice-busy"); return; }
  // Recognition follows the speaker's interface language (?lang=en), French when that model is missing.
  const language = new URL(request.url || "/", "http://noyau").searchParams.get("lang") || undefined;
  voiceService.streamOpened();
  void voiceService.startStream(language).then((state) => {
    broadcastVoice({ type: "state", state });
    if (!state.listening) websocket.close();
  });
  websocket.on("message", (raw, isBinary) => { if (isBinary) voiceService.pushAudio(raw); });
  // A dropped phone socket while dictating gets a grace period to reconnect before the mic is cut.
  websocket.on("close", () => {
    voiceService.streamClosed((state) => broadcastVoice({ type: "state", state }));
  });
});

// An exception before the handshake answers must not become an unhandled rejection: close that one socket.
async function upgradeTerminal(request, socket, head) {
  try {
    await handleUpgrade(request, socket, head);
  } catch (error) {
    console.error(`[ws] upgrade ${String(request.url || "").split("?")[0]}: ${error.message}`);
    socket.destroy();
  }
}

async function handleUpgrade(request, socket, head) {
  const relayed = noyauHome.isRelayed(request);
  if (!relayed) delete request.headers["x-noyau-home-relay"];
  if (!relayed && !hostAllowed(request.headers.host)) { noteRefusedHost(request.headers.host); refuseUpgrade(socket); return; }
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const trusted = serverConfig.behindProxy && app.get("trust proxy fn")?.(request.socket.remoteAddress || "", 0);
  const secure = relayed || Boolean(request.socket.encrypted) || Boolean(trusted && String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https");
  // Sonde publique de la vérification d'accès : traverse-t-on le proxy jusqu'à Noyau en WebSocket ?
  if (url.pathname === "/ws/exposure-probe") { probeSocket(probeSockets, request, socket, head, instanceId); return; }
  // Tunnel des runners : jeton propre au runner, en TLS (ou en boucle locale derrière un proxy qui termine le TLS).
  if (url.pathname === "/ws/runner") {
    if (!secure && !/^(?:127\.|::1$|::ffff:127\.)/.test(request.socket.remoteAddress || "")) {
      socket.write("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    runnerHub.handleUpgrade(request, socket, head);
    return;
  }
  const nativeTicket = secure && NATIVE_ORIGINS.has(request.headers.origin) ? nativeWebSocketTickets.take(url.searchParams.get("ticket"), url.pathname) : null;
  const verified = nativeTicket || authenticated(request);
  const requestedProfileId = url.searchParams.get("profile");
  const resolved = verified ? profileService.resolve(nativeTicket?.profileId || request.sessionProfileId) : null;
  // Compte désactivé ou en attente : aucun canal temps réel, même avec un jeton encore signé.
  const profile = resolved && profileService.isActive(resolved.id) ? resolved : null;
  const profileMatches = Boolean(profile) && (!requestedProfileId || requestedProfileId === profile.id);
  if (url.pathname === "/ws/voice") {
    const allowed = secure && (nativeTicket || sameWebSocketOrigin({ origin: request.headers.origin, host: request.headers.host, secure })) && verified && profileMatches;
    if (!allowed) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    request.profileId = profile.id;
    voiceSockets.handleUpgrade(request, socket, head, (websocket) => voiceSockets.emit("connection", websocket, request));
    return;
  }
  const match = url.pathname.match(/^\/ws\/terminal\/([a-zA-Z0-9_-]+)$/);
  const validOrigin = nativeTicket || sameWebSocketOrigin({ origin: request.headers.origin, host: request.headers.host, secure });
  // Agent tokens are deny-by-default (agent-route-policy.js); a terminal socket would give an agent raw keystrokes into any visible session.
  if (!match || !secure || !validOrigin || !verified || request.agentSessionId || !profileMatches || !sessionVisible(profile.id, match[1]) || !(await tmux.exists(match[1]))) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  request.sessionId = match[1];
  request.profileId = profile.id;
  request.readOnly = !sessionWritable(profile.id, match[1]);
  sockets.handleUpgrade(request, socket, head, (websocket) => sockets.emit("connection", websocket, request));
}

// Agent : son jeton doit rester valable (droit « agents », agent non archivé) ; personne : compte actif et agent visible.
function terminalStillVisible(request) {
  if (!profileService.isActive(request.profileId) || !sessionVisible(request.profileId, request.sessionId)) return false;
  if (request.agentSessionId) { const entry = store.get(request.agentSessionId); return Boolean(entry && !entry.archived && entry.profileId === request.profileId && profileService.can(request.profileId, "agents")); }
  return true;
}
// La sortie continue sans message du client : on ferme aussi, sans attendre, les sockets qui ont perdu l'accès.
setInterval(() => {
  for (const websocket of sockets.clients) if (websocket.noyauRequest && !terminalStillVisible(websocket.noyauRequest)) websocket.close(4403, "access revoked");
}, 2000).unref();

server.on("upgrade", upgradeTerminal);
secureServer?.on("upgrade", upgradeTerminal);
// Last resort: one failed request must not take the whole server down (Node exits on an unhandled rejection by default).
process.on("unhandledRejection", (reason) => console.error(`[noyau] unhandled rejection: ${reason?.stack || reason}`));

// Dernier numero de frappe traite par client terminal, pour dedoublonner les renvois apres coupure.
const terminalInputSeq = new Map();
setInterval(() => {
  const limit = Date.now() - 6 * 60 * 60 * 1000;
  for (const [client, entry] of terminalInputSeq) if (entry.at < limit) terminalInputSeq.delete(client);
}, 30 * 60 * 1000).unref();

sockets.on("connection", (websocket, request) => {
  guardSocket(websocket, "terminal");
  websocket.noyauProfileId = request.profileId;
  websocket.noyauRequest = request;
  const terminalUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const initialCols = Math.max(20, Math.min(300, Math.trunc(Number(terminalUrl.searchParams.get("cols"))) || 100));
  const initialRows = Math.max(5, Math.min(120, Math.trunc(Number(terminalUrl.searchParams.get("rows"))) || 30));
  const specialKeys = {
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
  const scroller = new TerminalScroller({ run: (args) => tmux.run(args), target: request.sessionId, onState: (state) => reply({ type: "scroll-state", ...state }) });
  let keyQueue = tmux.run(["send-keys", "-X", "-t", request.sessionId, "cancel"]).catch(() => {});
  const terminal = terminalPtys.track(pty.spawn(tmux.binary, ["-u", ...tmux.socketArgs(), "attach-session", "-t", `=${request.sessionId}`], {
    name: "xterm-256color",
    cols: initialCols,
    rows: initialRows,
    cwd: workspaceRoot,
    // The attach client hands update-environment variables to the session: the allowlist, never Noyau's environment.
    env: { ...tmux.clientEnv(), TERM: "xterm-256color", COLORTERM: "truecolor" },
  }));
  terminal.onData(pumpTerminalOutput(websocket, terminal));
  terminal.onExit(({ exitCode }) => {
    if (websocket.readyState === websocket.OPEN) websocket.send(JSON.stringify({ type: "exit", exitCode }));
    websocket.close();
  });
  let socketClosed = false;
  if (!terminalClients.has(request.sessionId)) terminalClients.set(request.sessionId, new Set());
  terminalClients.get(request.sessionId).add(websocket);
  if (inputGate.pending(request.sessionId)) websocket.send(JSON.stringify({ type: "held", pending: inputGate.pending(request.sessionId) }));
  // Toute la saisie passe par tmux send-keys, dans un seul canal: avant, le texte allait au pty
  // et Entree/Retour par send-keys, et sous charge Entree doublait les dernieres lettres.
  const pendingTyping = [];
  const reply = (payload) => websocket.readyState === websocket.OPEN && websocket.send(JSON.stringify(payload));
  const drainTyping = async (leaveMobileCopyMode) => {
    const batch = pendingTyping.splice(0);
    if (socketClosed || !batch.length) return;
    // Agent en veille : sans réveil, la frappe partait dans l'écran de veille et rien n'était envoyé.
    if (store.get(request.sessionId)?.hibernatedAt && batch.some((message) => message.type === "submit" || message.type === "force-submit" || message.type === "unstick-auto" || message.type === "input" || (message.type === "key" && message.key === "Enter"))) {
      reply({ type: "waking" });
      try { await tmux.wakeIfAsleep(request.sessionId); }
      catch (error) { const failed = batch.find((message) => message.type === "submit")?.data || ""; throw Object.assign(new Error(`Réveil impossible : ${error.message}`), { failedPrompt: failed }); }
    }
    let commands = [];
    let acks = [];
    let working = false;
    let lastSubmitText = "";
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
    for (const message of batch) {
      // Saisie numerotee: apres une coupure le client renvoie tout ce qui n'a pas ete accuse,
      // on saute ce qui est deja passe pour ne jamais taper deux fois.
      const tracked = typeof message.client === "string" && message.client.length <= 80 && Number.isSafeInteger(message.seq);
      const seen = tracked ? terminalInputSeq.get(message.client) : null;
      if (seen && message.seq <= seen.seq) {
        acks.push({ type: "ack", client: message.client, seq: seen.seq });
        continue;
      }
      // Marque avant d'ecrire: une vieille socket encore vivante ne retapera pas la meme frappe.
      if (tracked) terminalInputSeq.set(message.client, { seq: message.seq, at: Date.now() });
      const ack = tracked ? { type: "ack", client: message.client, seq: message.seq } : null;
      if (message.type === "input" && typeof message.data === "string") {
        let data = message.data.slice(0, 16384);
        const sessionMeta = store.get(request.sessionId);
        if (sessionMeta?.assistant && sessionMeta.assistant !== "shell" && data.includes("\x03")) {
          data = data.replaceAll("\x03", "");
          if (!data) continue;
        }
        commands.push(...literalKeyCommands(request.sessionId, data));
        if (/[\r\n]/.test(data)) working = true;
        const draft = draftAfterInput(data);
        if (draft !== null) inputGate.typed(request.sessionId, draft);
      } else if (message.type === "key" && specialKeys[message.key]) {
        commands.push(["send-keys", "-t", request.sessionId, specialKeys[message.key]]);
        if (message.key === "Enter") working = true;
        // The pane still decides if the agent keeps working; this only drops the remembered state.
        if (message.key === "Escape") void setAgentState(request.sessionId, "available");
        if (message.key === "Enter") inputGate.typed(request.sessionId, false);
        else if (message.key === "Backspace") inputGate.typed(request.sessionId, true);
        acks.push({ type: "key-ack", key: message.key });
      } else if (message.type === "force-submit" && await signInScreen(request.sessionId)) {
        // Escape or Enter would answer the CLI's sign-in or trust question (Copilot: Escape = "No", the CLI exits).
        reply({ type: "submit-unconfirmed", text: String(message.data || "").slice(0, 300), blocked: true });
        acks.push({ type: "key-ack", key: "force-submit", blocked: true });
      } else if (message.type === "force-submit" && store.get(request.sessionId)?.assistant === "antigravity" && /send immediately|alt\+m/i.test(await tmux.captureVisible(request.sessionId).catch(() => ""))) {
        // Antigravity already holds the message in its CLI queue and prompts for Alt+M to send immediately.
        commands.push(["send-keys", "-t", request.sessionId, "M-m"]);
        working = true;
        inputGate.typed(request.sessionId, false);
        acks.push({ type: "key-ack", key: "force-submit" });
      } else if (message.type === "force-submit" && typeof message.data === "string" && message.data.trim() && stillInInput(await tmux.captureVisible(request.sessionId), message.data)) {
        // Débloquer : le message est tapé mais Entrée a été avalée ; Entrée suffit, sans interrompre l'agent.
        lastSubmitText = message.data.slice(0, 16384);
        commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
        working = true;
        inputGate.typed(request.sessionId, false);
        acks.push({ type: "key-ack", key: "force-submit" });
      } else if (message.type === "force-submit" && typeof message.data === "string" && message.data.trim() && !await textOnScreen(request.sessionId, message.data)) {
        // "Envoyer maintenant" d'un message absent du CLI (perdu, par exemple tapé pendant la veille) : on le renvoie vraiment.
        const data = message.data.slice(0, 16384);
        lastSubmitText = data;
        sendLedger.start(request.sessionId, data);
        commands.push(...submitTextCommands(request.sessionId, store.get(request.sessionId)?.assistant, data));
        working = true;
        inputGate.typed(request.sessionId, false);
        await flush();
        await new Promise((resolve) => { setTimeout(resolve, data.length > 200 ? 600 : 350); });
        commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
        const pushNowKeys = store.get(request.sessionId)?.assistant === "claude"
          ? ["C-x", "C-s"]
          : store.get(request.sessionId)?.assistant === "antigravity"
            ? ["M-m"]
            : null;
        if (pushNowKeys) {
          await flush();
          await new Promise((resolve) => { setTimeout(resolve, 400); });
          commands.push(["send-keys", "-t", request.sessionId, ...pushNowKeys]);
        }
        acks.push({ type: "key-ack", key: "force-submit" });
      } else if (message.type === "force-submit" && ["claude", "antigravity"].includes(store.get(request.sessionId)?.assistant)) {
        // Claude (Ctrl+X Ctrl+S) et Antigravity (Alt+M) ont chacun leur raccourci « envoyer maintenant » pour pousser la file sans Escape.
        const pushKeys = store.get(request.sessionId)?.assistant === "claude" ? ["C-x", "C-s"] : ["M-m"];
        commands.push(["send-keys", "-t", request.sessionId, ...pushKeys]);
        working = true;
        inputGate.typed(request.sessionId, false);
        acks.push({ type: "key-ack", key: "force-submit" });
      } else if (message.type === "force-submit") {
        // "Envoyer maintenant": le message est deja dans la file du CLI. Echap interrompt le tour en cours;
        // Codex et agy remettent alors la file dans la saisie, qu'Entree envoie aussitot.
        // Un CLI qui jette sa file sur Échap (ou un message jamais arrivé) : on le retape au lieu d'envoyer une saisie vide.
        commands.push(["send-keys", "-t", request.sessionId, "Escape"]);
        await flush();
        await new Promise((resolve) => { setTimeout(resolve, 900); });
        const data = typeof message.data === "string" ? message.data.slice(0, 16384) : "";
        if (data.trim() && sendNowPlan({ screen: await tmux.captureVisible(request.sessionId).catch(() => null), text: data }) === "retype") {
          lastSubmitText = data;
          sendLedger.start(request.sessionId, data);
          commands.push(...submitTextCommands(request.sessionId, store.get(request.sessionId)?.assistant, data));
          await flush();
          await new Promise((resolve) => { setTimeout(resolve, data.length > 200 ? 600 : 350); });
        }
        commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
        working = true;
        inputGate.typed(request.sessionId, false);
        acks.push({ type: "key-ack", key: "force-submit" });
      } else if (message.type === "unstick-auto" && typeof message.data === "string" && message.data.trim()) {
        // Reprise automatique demandée par le fil : l'action est choisie ici, sur l'écran réel du CLI (unstickPlan).
        await flush();
        const data = message.data.slice(0, 16384);
        const meta = store.get(request.sessionId);
        const pane = await tmux.capture(request.sessionId).catch(() => null);
        const screen = await tmux.captureVisible(request.sessionId).catch(() => null);
        const busy = typeof pane === "string" && agentStatus(meta, meta, promptWatcher.isWaiting(request.sessionId), Date.now(), pane).state === "working";
        const outcome = unstickPlan({ screen, history: typeof pane === "string" ? pane : "", text: data, working: busy, menu: Boolean(pane && parsePanePrompt(pane)), typedRecently: sendLedger.inFlight(request.sessionId, data), assistant: meta?.assistant });
        if (outcome === "enter") {
          lastSubmitText = data;
          commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
          working = true;
          inputGate.typed(request.sessionId, false);
        } else if (outcome === "resend") {
          lastSubmitText = data;
          sendLedger.start(request.sessionId, data);
          commands.push(...submitTextCommands(request.sessionId, meta?.assistant, data));
          working = true;
          inputGate.typed(request.sessionId, false);
          await flush();
          await new Promise((resolve) => { setTimeout(resolve, data.length > 200 ? 600 : 350); });
          commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
        }
        console.log(`[unstick] ${request.sessionId} ${outcome}`);
        acks.push({ type: "unstick-result", submitId: typeof message.submitId === "string" ? message.submitId.slice(0, 80) : "", outcome });
      } else if (message.type === "submit" && typeof message.data === "string" && message.data.length && await signInScreen(request.sessionId)) {
        // Sign-in or folder-trust screen: the text would pick a menu entry or become an auth code. Nothing is typed.
        reply({ type: "submit-unconfirmed", text: message.data.slice(0, 300), blocked: true });
        acks.push({ type: "key-ack", key: "Enter", blocked: true });
      } else if (message.type === "submit" && typeof message.data === "string" && message.data.length) {
        const data = message.data.slice(0, 16384);
        lastSubmitText = data;
        sendLedger.start(request.sessionId, data);
        try { commands.push(...submitTextCommands(request.sessionId, store.get(request.sessionId)?.assistant, data)); }
        catch (error) { error.failedPrompt = data; throw error; }
        working = true;
        inputGate.typed(request.sessionId, false);
        try { await flush(); } catch (error) { error.failedPrompt = data; throw error; }
        // Meme pause que pour une passation: l'agent doit avoir fini d'absorber le texte colle.
        await new Promise((resolve) => { setTimeout(resolve, data.length > 200 ? 600 : 350); });
        commands.push(["send-keys", "-t", request.sessionId, "C-m"]);
        acks.push({ type: "key-ack", key: "Enter" });
      }
      if (ack) acks.push(ack);
    }
    try { await flush(); } catch (error) { if (lastSubmitText) error.failedPrompt = lastSubmitText; throw error; }
    if (lastSubmitText && !socketClosed) {
      const check = await tmux.confirmSubmit(request.sessionId, lastSubmitText);
      if (!check.confirmed && (check.retries || check.blocked)) reply({ type: "submit-unconfirmed", text: lastSubmitText.slice(0, 300) });
    }
  };
  websocket.on("message", (raw) => {
    try {
      const message = JSON.parse(raw.toString());
      // Droits revérifiés à chaque message : un partage ou un droit retiré vaut tout de suite, socket déjà ouvert compris.
      if (!terminalStillVisible(request)) return websocket.close(4403, "access revoked");
      request.readOnly = !sessionWritable(request.profileId, request.sessionId);
      if (request.readOnly && (TERMINAL_WRITE_TYPES.includes(message.type) || message.type === "resize")) return reply({ type: "read-only" });
      const leaveMobileCopyMode = () => scroller.typed();
      // « force-submit » manquait ici : « Envoyer maintenant » était ignoré, jamais accusé, et le client
      // se reconnectait toutes les 6 s pour le renvoyer, retenant derrière lui les messages suivants.
      if (TERMINAL_WRITE_TYPES.includes(message.type)) {
        pendingTyping.push(message);
        if (pendingTyping.length === 1) keyQueue = keyQueue.then(() => drainTyping(leaveMobileCopyMode).finally(() => sendLedger.settle(request.sessionId))).catch((error) => { reply({ type: "input-error", message: "Envoi au terminal échoué. Vérifiez le terminal avant de renvoyer.", text: error.failedPrompt || "" }); });
        if (message.type === "submit" && typeof message.data === "string" && message.data.length) {
          const meta = store.get(request.sessionId);
          if (meta?.cwd && meta.assistant !== "shell") void snapshotSessionTurn(request.sessionId, meta.cwd, message.data.slice(0, 400));
          trackComposerPrompt(request.sessionId, request.profileId, message.data.slice(0, 16384));
          recordContextMarker(request.sessionId, message.data.slice(0, 300));
          if (meta && meta.assistant !== "shell") void importChatSkill({ text: message.data, session: { id: request.sessionId, ...meta }, skillsManager, uploadsDir: request.profileId === primaryProfileId ? uploadsDir : profileUploadDir(request.profileId), agentOnly: request.profileId !== primaryProfileId, store, clearSkillsCache, author: request.profile ? { addedBy: request.profile.id, addedByName: request.profile.name || request.profile.id } : null }).then((skill) => { if (skill) reply({ type: "skill-added", skill }); }).catch(() => {});
        }
      }
      if (message.type === "scroll" && ["up", "down", "bottom"].includes(message.direction)) {
        const count = Math.max(1, Math.min(80, Math.trunc(Number(message.count)) || 1));
        keyQueue = keyQueue.then(() => message.direction === "bottom" ? scroller.bottom() : scroller.scroll(message.direction, count)).catch(() => {});
      }
      if (message.type === "resize") terminal.resize(Math.max(20, Math.min(300, Number(message.cols))), Math.max(5, Math.min(120, Number(message.rows))));
    } catch {
      websocket.send(JSON.stringify({ type: "error", message: "Message invalide." }));
    }
  });
  websocket.on("close", () => {
    socketClosed = true;
    terminalClients.get(request.sessionId)?.delete(websocket);
    if (!terminalClients.get(request.sessionId)?.size) terminalClients.delete(request.sessionId);
    void scroller.leaveCopyMode();
    terminal.kill();
  });
});

let todoReminderRunning = false;
const todoReminderErrors = new Map();
async function checkTodoReminders() {
  if (todoReminderRunning) return;
  todoReminderRunning = true;
  try {
    for (const profile of profileService.list()) {
      try {
        const runtime = await ensureProfileRuntime(profile.id);
        const reminders = await runtime.todoService.reminders();
        for (const reminder of reminders) {
          const project = reminder.projectId && projectVisible(profile.id, reminder.projectId) ? projects.get(reminder.projectId) : null;
          const title = reminder.kind === "tomorrow" ? "Tâche prévue demain" : reminder.kind === "today" ? "Tâche à faire aujourd’hui" : "Tâche en retard";
          // Le fil garde l'alerte même sans appareil abonné ; le tag évite le doublon à chaque passage.
          await reminders.notify(profile.id, { kind: "todo", title, body: `${reminder.text}${project?.name ? ` · ${project.name}` : ""}`, url: `/?view=todos&todo=${encodeURIComponent(reminder.id)}`, target: { kind: "todo", id: reminder.id }, tag: `todo-${reminder.id}-${reminder.reminderKey}` }, { push: false });
          const devices = await push.send({
            title: `${profile.name} · ${title}`,
            body: `${reminder.text}${project?.name ? ` · ${project.name}` : ""}`,
            tag: `todo-${profile.id}-${reminder.id}-${reminder.reminderKey}`,
            url: `/?view=todos&profile=${encodeURIComponent(profile.id)}`,
            actions: [{ action: "open", title: "Ouvrir" }],
          }, profile.id);
          if (devices > 0) await runtime.todoService.markReminded(reminder.id, reminder.reminderKey);
        }
        todoReminderErrors.delete(profile.id);
      } catch (error) {
        if (error.message !== todoReminderErrors.get(profile.id)) console.error(`Rappels tâches ${profile.name}: ${error.message}`);
        todoReminderErrors.set(profile.id, error.message);
      }
    }
  } finally {
    todoReminderRunning = false;
  }
}

// Un seul port pour les deux protocoles: le premier octet 0x16 signale une poignee de main TLS,
// tout le reste part sur le serveur HTTP. Plus besoin de retenir quel port porte quel schema.
const frontDoor = secureServer
  ? net.createServer((socket) => {
      socket.setTimeout(15_000);
      socket.once("timeout", () => socket.destroy());
      socket.once("error", () => socket.destroy());
      // Lecture d'un seul octet sans passer le socket en mode flux: TLS doit recevoir tout le reste intact.
      socket.once("readable", () => {
        const first = socket.read(1);
        if (!first) return socket.destroy();
        socket.setTimeout(0);
        socket.unshift(first);
        (first[0] === 0x16 ? secureServer : server).emit("connection", socket);
      });
    })
  : server;

// Démarrage depuis un autre processus (future app de bureau) : server/start.js attend cette promesse.
export const ready = new Promise((resolve, reject) => {
  frontDoor.once("error", reject);
  frontDoor.once("listening", () => resolve({ port: frontDoor.address()?.port ?? port, host, secure: Boolean(secureServer) }));
});

frontDoor.listen(port, host, () => {
  noyauHome.localPort = frontDoor.address()?.port ?? port;
  void noyauHome.load().catch((error) => console.warn(`Noyau Connect non démarré : ${error.message}`));
  const addresses = reachableLanAddresses(host);
  console.log(`Noyau actif: ${secureServer ? "https" : "http"}://localhost:${port}`);
  for (const address of addresses) console.log(`Réseau/VPN: ${secureServer ? "https" : "http"}://${address}:${port}`);
  syncWifiDiscovery();
  // Former modules that left the core come back from the signed catalogue, in the background; a failure shows the admin banner.
  setTimeout(() => { void plugins.reinstallPending().catch((error) => console.warn(`Réinstallation des plugins : ${error.message}`)); }, 5000).unref();
});

if (secureServer) {
  const securePort = httpsPort;
  const secureHost = process.env.NOYAU_HTTPS_HOST || host;
  secureServer.listen(securePort, secureHost, () => console.log(`Noyau HTTPS VPN: https://${secureHost}:${securePort}`));
}

promptWatcher.start();
claudeQuota.start();
claudeAccountQuotas.start();
void claudeAccounts.applyAutoCompactAll(nativeCompactTokens()).catch(() => {});
// Le recalage sur le processus réel (reconcileClaudeAccounts) remplace l'ancien rattachement sans relance.
void claudeAccountQuotas.refresh().catch(() => {});
antigravityQuota.start();
codexQuota.start();
quotaNotifier.start();
codexCapacityRetry.start();
autonomousAgents.start();
quotaStats.start();
contextAutoFresh.start();
contextAutoCompact.start();
// Synchro bancaire du matin: une seule passe par profil et par jour, des 6h heure de Paris.
let morningSyncRunning = false;
async function morningBankSync() {
  if (morningSyncRunning) return;
  morningSyncRunning = true;
  try {
    const { date, hour } = parisNow();
    if (hour < 6) return;
    for (const profile of profileService.list()) {
      const runtime = await ensureProfileRuntime(profile.id);
      const state = runtime.enableBanking.store.get(AUTO_SYNC_KEY);
      if (state?.date === date) continue;
      if (!runtime.enableBanking.status().connections.length) continue;
      try {
        const result = await runtime.enableBanking.sync(null);
        const categorization = await runtime.financeService.categorizeTransactions({ month: currentMonthParis() }).catch(() => null);
        await runtime.enableBanking.store.set(AUTO_SYNC_KEY, {
          date,
          at: new Date().toISOString(),
          imported: result.imported || 0,
          updated: result.updated || 0,
          categorized: categorization?.categorized || 0,
          error: null,
        });
      } catch (error) {
        await runtime.enableBanking.store.set(AUTO_SYNC_KEY, { date, at: new Date().toISOString(), imported: 0, updated: 0, error: error.message });
        console.error(`Synchro bancaire ${profile.name}: ${error.message}`);
      }
    }
  } finally {
    morningSyncRunning = false;
  }
}

const morningSyncTimer = setInterval(() => { morningBankSync().catch(() => {}); }, 5 * 60_000);
morningSyncTimer.unref();
setTimeout(() => { morningBankSync().catch(() => {}); }, 20_000).unref();

// Scan de nuit de la carte (03:xx): le diff attend dans la carte (pastille Explorer), rien n'est appliqué seul.
let mapNightlyDay = null;
async function mapNightlyScan() {
  const now = new Date();
  const day = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }));
  if (hour !== 3 || mapNightlyDay === day) return;
  mapNightlyDay = day;
  const all = projects.all();
  for (const projectId of Object.keys(all)) {
    const job = agentMap.startScan(projectId, { projectId, window: "24h", visibleProjects: all, sessionVisible: () => true });
    await job.promise.catch(() => {});
  }
}
const mapNightlyTimer = setInterval(() => { mapNightlyScan().catch((error) => console.warn(`[map] scan de nuit: ${error.message}`)); }, 10 * 60_000);
mapNightlyTimer.unref();

const todoReminderTimer = setInterval(checkTodoReminders, 5 * 60_000);
todoReminderTimer.unref();
setTimeout(checkTodoReminders, 5_000).unref();
