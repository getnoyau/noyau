// SPDX-License-Identifier: AGPL-3.0-only
import { LANGUAGE, tr } from "../../i18n.js";

const DAY_MS = 86_400_000;

export const STATUS_LABEL = {
  sent: tr("common.sent"), skipped: tr("comments.skipped"), refused: tr("comments.droppedByNoyau"), rejected: tr("comments.refusedBySite"), expired: tr("comments.expired"), unknown: tr("comments.unknown"),
};
export const STATUS_TONE = { sent: "success", rejected: "error", unknown: "warning" };

export const MODE_LABEL = {
  copy: tr("comments.modeCopy"),
  tap: tr("comments.modeTap"),
  auto: tr("comments.modeAuto"),
  browser: tr("comments.modeBrowser"),
  browserAuto: tr("comments.modeBrowserAuto"),
};

// Plain-English risk shown before a person turns on "Prepared in the browser" (agent types, person clicks Send).
export const BROWSER_PREPARED_RISK = {
  instagram: tr("comments.browserRiskMeta"),
  facebook: tr("comments.browserRiskMeta"),
  threads: tr("comments.browserRiskMeta"),
  tiktok: tr("comments.browserRiskTiktok"),
  x: tr("comments.browserRiskX"),
  youtube: tr("comments.browserRiskYoutube"),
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
