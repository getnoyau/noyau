// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

// Tour bubble texts; phone replaces text when the phone anchor differs (••• menu, Space tab).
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

// Message when the step targets a thread but no agent exists yet.
export const NO_THREAD_TEXT = () => tr("guide.screenAppearsOnceHaveStarted");
