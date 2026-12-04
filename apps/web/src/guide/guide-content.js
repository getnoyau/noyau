// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

// Textes des bulles de visite ; phone remplace text quand l'ancre du téléphone diffère (menu •••, onglet Espace).
export function stepCopy(id, { phone = false, anchor = "" } = {}) {
  const copy = {
    "new-agent": [tr("common.launchAgent"), tr("guide.pickEngineClaudeCodexAntigravity")],
    conversation: [tr("guide.conversation"), tr("guide.writeAgentHereMentionsAnother")],
    terminal: [tr("guide.terminalView"), anchor === "thread-more"
      ? tr("guide.menuSwitchesAgentsRealTerminal")
      : tr("guide.switchBetweenReadableConversationAgents")],
    files: [tr("common.projectFiles"), anchor === "thread-more"
      ? tr("guide.projectsSharedFilesMenuUpload")
      : tr("guide.projectsSharedFilesUploadDocument")],
    quotas: [tr("guide.subscriptionQuotas"), tr("guide.whatHaveLeftEachSubscription")],
    projects: [tr("common.projects"), anchor === "more"
      ? tr("guide.projectsSpaceTabEachOne")
      : tr("guide.projectGroupsFolderAgentsFiles")],
    search: [tr("guide.searchCommands"), phone
      ? tr("guide.findAgentProjectConversationSetting")
      : tr("guide.ctrlKAnywhereAgentsProjects")],
    settings: [tr("common.settings"), anchor === "more"
      ? tr("guide.settingsSpaceTabGearTop")
      : tr("guide.themeNotificationsEnginesRemoteAccess")],
    help: [tr("guide.helpAlwaysHand"), anchor === "more"
      ? tr("guide.helpSpaceTabMenuTop")
      : tr("guide.reopenTourCardsChecklistHere")],
  };
  const [title, text] = copy[id] || [id, ""];
  return { title, text };
}

// Message quand l'étape vise un fil alors qu'aucun agent n'existe encore.
export const NO_THREAD_TEXT = () => tr("guide.screenAppearsOnceHaveStarted");

// Fiches du centre d'aide ; tour = mini-visite lancée par « Montre-moi ».
export function helpTopics() {
  return [
    { id: "agents", icon: "robot", tour: "agents", title: tr("common.launchAgent"), text: tr("guide.newAgentEngineFolderInstruction"), keywords: ["nouvel", "session", "claude", "codex", "antigravity"] },
    { id: "conversation", icon: "chat", tour: "conversation", title: tr("guide.talkAgent"), text: tr("guide.writeConversationMentionsAgentNote"), keywords: ["message", "prompt", "composer", "mention"] },
    { id: "terminal", icon: "terminal", tour: "terminal", title: tr("guide.terminalView"), text: tr("guide.sameSessionRawTerminalHandy"), keywords: ["console", "tmux", "shell"] },
    { id: "files", icon: "folder", tour: "files", title: tr("common.projectFiles"), text: tr("guide.dropDocumentsIntoProjectAgents"), keywords: ["document", "upload", "partage", "livrable"] },
    { id: "quotas", icon: "gauge", tour: "quotas", title: tr("guide.subscriptionQuotas"), text: tr("guide.whatLeftEachSubscriptionOver"), keywords: ["limite", "abonnement", "usage"] },
    { id: "projects", icon: "folder", tour: "projects", title: tr("common.projects"), text: tr("guide.codeFolderAgentsFilesTasks"), keywords: ["dossier", "équipe", "carte"] },
    { id: "search", icon: "robot", tour: "search", title: tr("guide.aiCopilotSearchCommands"), text: tr("guide.ctrlKCtrlJDirect"), keywords: ["palette", "ctrl", "ia", "copilote", "voix", "raccourci", "clavier"] },
    { id: "settings", icon: "settings", tour: "settings", title: tr("common.settings"), text: tr("guide.appearanceNotificationsEngineAccountsRemote"), keywords: ["thème", "notifications", "profil"] },
    { id: "phone", icon: "phone", title: tr("guide.phone"), text: tr("guide.installAppOpenNoyauPhones"), keywords: ["mobile", "android", "iphone", "application"], action: "phone" },
    { id: "team", icon: "people", title: tr("guide.agentTeams"), text: tr("guide.launchTeamStartsSeveralAgents"), keywords: ["plusieurs", "mission", "équipe"] },
  ];
}

export function checklistCopy(id) {
  return {
    engine: [tr("common.connectEngine"), tr("guide.claudeCodeCodexAntigravitySigned")],
    project: [tr("guide.createFirstProject"), tr("guide.codeFolderAgentsShare")],
    agent: [tr("guide.startFirstAgent"), tr("guide.oneTaskOneAgentProject")],
    tour: [tr("common.takeGuidedTour"), tr("guide.twoMinutesFindWayAround")],
    phone: [tr("guide.openNoyauPhone"), tr("guide.appBrowserReplyAnywhere")],
  }[id];
}
