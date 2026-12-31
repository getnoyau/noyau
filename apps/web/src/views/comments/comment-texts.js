// SPDX-License-Identifier: AGPL-3.0-only
import { LANGUAGE, tr } from "../../i18n.js";
import { COMPUTER_SETUP_URL } from "../../screen-control/setup-url.js";

const DAY_MS = 86_400_000;

export const STATUS_LABEL = {
  sent: tr("common.sent"), skipped: tr("comments.skipped"), refused: tr("comments.droppedByNoyau"), rejected: tr("comments.refusedBySite"), expired: tr("comments.expired"), unknown: tr("comments.unknown"),
};
export const STATUS_TONE = { sent: "success", rejected: "error", unknown: "warning" };

export const MODE_LABEL = {
  copy: tr("comments.modeCopy"),
  tap: tr("comments.wayApiTap"),
  auto: tr("comments.wayApiAuto"),
  browser: tr("comments.wayPrepared"),
  browserAuto: tr("comments.wayComputer"),
};

// The computer first, by hand, then the official API: an advanced choice, never what "Automatic" means.
const MODE_ORDER = ["browserAuto", "browser", "copy", "auto", "tap"];
export const modeOptions = (modes) => MODE_ORDER.filter((mode) => modes.includes(mode)).map((mode) => ({ value: mode, label: MODE_LABEL[mode] }));
const MODE_HELP = { browserAuto: "comments.wayComputerHelp", browser: "comments.wayPreparedHelp", copy: "comments.wayCopyHelp", auto: "comments.wayApiAutoHelp", tap: "comments.wayApiTapHelp" };
export const modeHelp = (mode, network) => tr(MODE_HELP[mode], network);
export const STATE_LABEL = { ready: tr("comments.stateReady"), manual: tr("comments.stateManual"), todo: tr("comments.stateTodo"), paused: tr("comments.statePaused"), off: "" };
export const ACTION_LABEL = { check: tr("comments.actionCheck"), signIn: tr("comments.actionSignIn"), useComputer: tr("comments.actionUseComputer"), byHand: tr("comments.actionByHand"), computer: tr("comments.actionComputer"), chrome: tr("comments.actionChrome") };
// The settings a step leads to, when it is not a window of its own.
export const ACTION_PLACE = { automations: "/?view=settings&section=automations", agents: "/?view=settings&section=agents", computer: COMPUTER_SETUP_URL, chrome: "/?view=settings&section=chrome" };
export const goToPlace = (action) => window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: ACTION_PLACE[action] } }));

// Plain-English risk shown before a person turns on "Prepared in the browser" (agent types, person clicks Send).
export const BROWSER_PREPARED_RISK = {
  instagram: tr("comments.browserRiskMeta"),
  facebook: tr("comments.browserRiskMeta"),
  threads: tr("comments.browserRiskMeta"),
  tiktok: tr("comments.browserRiskTiktok"),
  x: tr("comments.browserRiskX"),
  youtube: tr("comments.browserRiskYoutubeApi"),
};

// Plain-English risk shown before a person opts into 100% automatic browser publishing on a network.
export const BROWSER_AUTO_RISK = {
  instagram: tr("comments.riskMeta"),
  facebook: tr("comments.riskMeta"),
  threads: tr("comments.riskMeta"),
  tiktok: tr("comments.riskTiktok"),
  reddit: tr("comments.riskReddit"),
  x: tr("comments.riskX"),
  linkedin: tr("comments.riskLinkedin"),
  youtube: tr("comments.riskYoutube"),
};

// Answers under our own posts, sent from the computer: they have a daily number and no spacing, so the text above would promise too much.
export const OWN_COMPUTER_RISK = { youtube: tr("comments.ownRiskYoutube"), instagram: tr("comments.ownRiskMeta"), tiktok: tr("comments.ownRiskTiktok"), threads: tr("comments.ownRiskMeta") };

// Why Noyau kept a comment out of the queue (apps/server/comments/comment-rules.js).
export const REFUSAL_LABEL = {
  off: tr("comments.whyOff"), paused: tr("comments.whyPaused"), refusedPause: tr("comments.whyResting"), refusedTwice: tr("comments.whyResting"), lowScore: tr("comments.whyLowScore"), tooOld: tr("comments.whyTooOld"), ownPost: tr("comments.whyOwnPost"),
  rulesMissing: tr("comments.whyRulesMissing"), rulesOld: tr("comments.whyRulesOld"), notAllowed: tr("comments.whyNotAllowed"), samePost: tr("comments.whySamePost"), sameAuthor: tr("comments.whySameAuthor"), sameCommunity: tr("comments.whySameCommunity"),
  queueFull: tr("comments.whyQueueFull"), tooShort: tr("comments.whyTooShort"), tooLong: tr("comments.whyTooLong"), link: tr("comments.whyLink"), disclosure: tr("comments.whyDisclosure"), sameText: tr("comments.whySameText"),
  senderMissing: tr("comments.whySenderMissing"), promptInjection: tr("comments.whyPromptInjection"), unsafeSubject: tr("comments.whyUnsafeSubject"), promoSpam: tr("comments.whyPromoSpam"), checkUnsure: tr("comments.whyCheckUnsure"), checkFailed: tr("comments.whyCheckFailed"),
};

export function shortDate(time) {
  const isToday = new Date(time).toDateString() === new Date().toDateString();
  return new Date(time).toLocaleString(LANGUAGE, isToday ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function ageOf(time) {
  const days = Math.floor((Date.now() - time) / DAY_MS);
  return new Intl.RelativeTimeFormat(LANGUAGE, { numeric: "auto" }).format(-Math.max(0, days), "day");
}

// What a waiting comment waits for.
export function waitText({ code, until }) {
  if (code === "wait") return tr("comments.waitUntil", shortDate(until));
  if (code === "refusedPause") return tr("comments.restUntil", shortDate(until));
  return REFUSAL_LABEL[code] || tr("comments.whyResting");
}
