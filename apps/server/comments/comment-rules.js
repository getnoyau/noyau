// SPDX-License-Identifier: AGPL-3.0-only
// What a comment must respect before it reaches a person or a network. Pure: the service holds the state, `now` is given.
import { COMMENT_NETWORKS, COMMENT_SPACING_MS, MOST_BY_SPACING, OWN_ANSWER_ADVICE, OWN_ANSWER_DEFAULT, adviceDailyMax, defaultDailyMax } from "../../../packages/shared/comment-networks.js";

const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const CARD_LIFE_MS = 48 * HOUR_MS;
export const SENDING_LIFE_MS = 15 * 60_000;
export const REFUSAL_PAUSE_MS = 48 * HOUR_MS;
export const RULES_LIFE_MS = 90 * DAY_MS;
const WEEK_MS = 7 * DAY_MS;
export const MIN_SCORE = 70;
const MIN_TEXT_LENGTH = 20;
const SAME_TEXT_RATIO = 0.8;
const LINK = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|org|net|io|dev|ai|app|co|gg|sh|xyz|me|fr|de|es|eu|uk)\b/i;

// A sending slot is used from the moment the post is opened, prepared or claimed: Noyau cannot see what happens on the site after that.
const USES_SLOT = new Set(["opened", "prepared", "sending", "sent", "unknown", "rejected"]);
const ON_NETWORK = new Set(["ready", ...USES_SLOT]);

export const refusal = (code, message, extra = {}) => ({ code, message, ...extra });
export const normalName = (value) => String(value || "").trim().replace(/^@/, "").toLowerCase();
// Reddit writes names as u/name or /u/name: the same person as "name". Elsewhere "u/name" is another name, and stays one.
export function bareName(network, value) {
  const name = String(value || "").trim().replace(/^@/, "");
  return network === "reddit" ? name.replace(/^\/?u\//i, "") : name;
}
export const isSameName = (network, a, b) => normalName(bareName(network, a)) === normalName(bareName(network, b));

const wordsOf = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) || [];

export function isSameText(first, second) {
  const a = new Set(wordsOf(first));
  const b = new Set(wordsOf(second));
  const shared = [...a].filter((word) => b.has(word)).length;
  const all = a.size + b.size - shared;
  return all > 0 ? shared / all >= SAME_TEXT_RATIO : String(first).trim() === String(second).trim();
}

const phrase = (text) => ` ${wordsOf(text).join(" ")} `;
const mentions = (text, name) => wordsOf(name).length > 0 && phrase(text).includes(phrase(name));

// A comment naming the product says who writes it; on Reddit, every comment does. The agent quotes that sentence.
export const needsDisclosure = (network, text, productName) => network === "reddit" || mentions(text, productName);

export function checkText({ network, text, cards, productName, disclosure = "", exceptId = null }) {
  const { label, maxTextLength } = COMMENT_NETWORKS[network];
  if (text.length < MIN_TEXT_LENGTH) return refusal("tooShort", "The comment is too short to be useful.");
  if ([...text].length > maxTextLength) return refusal("tooLong", `The comment is over ${maxTextLength} characters, the limit for ${label}.`);
  if (LINK.test(text)) return refusal("link", "A comment never contains a link.");
  if (needsDisclosure(network, text, productName) && !(disclosure.length >= 8 && text.includes(disclosure))) return refusal("disclosure", "The comment must say who writes it, for example \"I work on …\", and keep that sentence.");
  if (cards.some((card) => card.id !== exceptId && card.status !== "refused" && isSameText(card.text, text))) return refusal("sameText", "This text, or almost the same one, was already used.");
  return null;
}

export const LIMITS_VERSION = 2;
const OLD_TRUST_MS = 30 * DAY_MS;
// Settings saved while Noyau still had ceilings (no limitsVersion) may hold a number that was never applied. The one applied that day
// becomes the saved one, for good: an update, or time passing, never sends more than before. Only a person raises it.
export function freezeOldLimits(network, settings, now) {
  if (settings.limitsVersion === LIMITS_VERSION) return false;
  const isTrusted = settings.since && now - settings.since >= OLD_TRUST_MS && !(settings.refusals || []).some((at) => now - at < OLD_TRUST_MS);
  const ceiling = network === "reddit" ? 1 : isTrusted ? 10 : 3;
  Object.assign(settings, { dailyMax: Math.min(dailyMaxOf(network, settings), ceiling), ownDailyMax: Math.min(ownDailyMaxOf(settings), 50), limitsVersion: LIMITS_VERSION });
  return true;
}
export const dailyMaxOf = (network, settings) => settings?.dailyMax || defaultDailyMax(network);
export const ownDailyMaxOf = (settings) => settings?.ownDailyMax || OWN_ANSWER_DEFAULT;
// Room for new proposals: the spacing never lets more than this leave in a day.
export const proposalRoomOf = (network, settings) => Math.min(dailyMaxOf(network, settings), MOST_BY_SPACING);

// The number a consent covers: a text of version 2 promises only "the number you choose", an older one the ceilings it quoted.
export const consentLimitOf = (network, settings) => (settings?.consentVersion === LIMITS_VERSION ? Infinity : adviceDailyMax(network));
export const ownConsentLimitOf = (settings) => (settings?.ownConsentVersion === LIMITS_VERSION ? Infinity : OWN_ANSWER_ADVICE);

export function ownAnswerBlock({ settings, runStatus, now }) {
  if (runStatus !== "active") return refusal("paused", runStatus === "paused" ? "The playbook is paused." : "The playbook is not running in this project.");
  if (!settings?.ownAnswersOn) return refusal("off", "Answers under own posts are off for this network.");
  if (settings.needsPerson) return refusal("refusedTwice", "The site refused two comments in 30 days: a person has to resume this network.");
  if (settings.pausedUntil > now) return refusal("refusedPause", "The site refused a comment: this network rests for 48 hours.", { until: settings.pausedUntil });
  return null;
}

export function nextOwnAnswerSlotAt({ network, settings, cards, card, now }) {
  const used = cards.filter((item) => item.id !== card?.id && item.kind === "ownAnswer" && item.network === network && USES_SLOT.has(item.status)).sort((a, b) => a.openedAt - b.openedAt);
  const recent = used.filter((item) => now - item.openedAt < DAY_MS);
  const max = ownDailyMaxOf(settings);
  return recent.length >= max ? recent[recent.length - max].openedAt + DAY_MS : 0;
}

// Text validation for an answer under our own post (no stranger-post disclosure requirement, so naming the product is allowed).
export function checkOwnAnswerText({ network, text }) {
  const { label, maxTextLength } = COMMENT_NETWORKS[network];
  if (text.length < MIN_TEXT_LENGTH) return refusal("tooShort", "The answer is too short to be useful.");
  if ([...text].length > maxTextLength) return refusal("tooLong", `The answer is over ${maxTextLength} characters, the limit for ${label}.`);
  if (LINK.test(text)) return refusal("link", "An automatic answer never contains a link.");
  return null;
}

// Rules for an answer under one of our own posts: 1 per comment, at most 2 to the same person under 1 post, the daily number of the person, no links.
export const WEB_ID = "web-";
// Read on a page, a comment has no id of its own: two copies of one comment can differ by the lines the agent took, or come from the API.
export function isSameIncoming(network, one, other) {
  if (one.parentCommentId === other.parentCommentId) return true;
  if (![one, other].some(({ parentCommentId }) => String(parentCommentId || "").startsWith(WEB_ID))) return false;
  if (one.postKey !== other.postKey || !isSameName(network, one.author, other.author)) return false;
  const [a, b] = [one, other].map(({ incomingText }) => String(incomingText || "").replace(/\s+/g, " ").trim().toLowerCase());
  return Boolean(a && b) && (a.includes(b) || b.includes(a));
}

export function checkOwnAnswerProposal({ proposal, settings, cards, runStatus, now }) {
  const { network, postKey, author, text } = proposal;
  const blocked = ownAnswerBlock({ settings, runStatus, now });
  if (blocked) return blocked;
  const textRefused = checkOwnAnswerText({ network, text });
  if (textRefused) return textRefused;
  const others = cards.filter((card) => card.kind === "ownAnswer" && card.network === network && card.status !== "refused");
  if (others.some((card) => isSameIncoming(network, card, proposal))) return refusal("sameComment", "This comment was already answered.");
  const toSamePerson = others.filter((card) => card.postKey === postKey && isSameName(network, card.author, author) && ON_NETWORK.has(card.status));
  if (toSamePerson.length >= 2) return refusal("maxRepliesToPerson", "At most two answers to the same person under one post.");
  if (others.filter((card) => card.status === "ready").length >= ownDailyMaxOf(settings)) return refusal("queueFull", "Enough answers already wait on this network.");
  return null;
}

// Why nothing goes out on this network at all, or null.
export function networkBlock({ settings, runStatus, now }) {
  if (runStatus !== "active") return refusal("paused", runStatus === "paused" ? "The playbook is paused." : "The playbook is not running in this project.");
  if (!settings?.isOn) return refusal("off", "This network is off: only a person can turn it on.");
  if (settings.needsPerson) return refusal("refusedTwice", "The site refused two comments in 30 days: a person has to resume this network.");
  if (settings.pausedUntil > now) return refusal("refusedPause", "The site refused a comment: this network rests for 48 hours.", { until: settings.pausedUntil });
  return null;
}

// First moment a comment may leave on this network, for this author and community, and the rule that holds it the longest: spacing and rolling limits, so no time zone matters.
// `withoutSpacing`: a person who posts by hand may go before the spacing ends, never past the other limits.
export function nextSlot({ network, settings, cards, card, now, withoutSpacing = false }) {
  const used = cards.filter((item) => item.id !== card?.id && item.kind !== "ownAnswer" && item.network === network && USES_SLOT.has(item.status)).sort((a, b) => a.openedAt - b.openedAt);
  const freeAfter = (items, max, windowMs) => {
    const recent = items.filter((item) => now - item.openedAt < windowMs);
    return recent.length >= max ? recent[recent.length - max].openedAt + windowMs : 0;
  };
  const slots = [{ at: freeAfter(used, dailyMaxOf(network, settings), DAY_MS), reason: "daily" }];
  if (!withoutSpacing) slots.push({ at: freeAfter(used, 1, COMMENT_SPACING_MS), reason: "spacing" });
  if (card) slots.push({ at: freeAfter(used.filter((item) => isSameName(network, item.author, card.author)), 1, WEEK_MS), reason: "author" });
  if (card?.community) slots.push({ at: freeAfter(used.filter((item) => item.community === card.community), 1, WEEK_MS), reason: "community" });
  return slots.reduce((last, slot) => (slot.at > last.at ? slot : last));
}
export const nextSlotAt = (input) => nextSlot(input).at;

export function communityBlock(community, now) {
  if (!community?.rules) return refusal("rulesMissing", "The rules of this subreddit are not known: a person has to paste them.");
  if (now - community.rulesAt >= RULES_LIFE_MS) return refusal("rulesOld", "The rules of this subreddit are over 90 days old: a person has to paste them again.");
  if (community.verdict !== "allowed") return refusal("notAllowed", "This subreddit is not marked as allowed.");
  return null;
}

// Every reason to refuse a proposed comment, in the order a person would check them.
export function checkProposal({ proposal, settings, communities, cards, productName, runStatus, now }) {
  const { network, postKey, author, score, publishedAt, community, text, disclosure } = proposal;
  const blocked = networkBlock({ settings, runStatus, now });
  if (blocked) return blocked;
  if (score < MIN_SCORE) return refusal("lowScore", `The post scores ${score}: under ${MIN_SCORE}, it is dropped.`);
  if (publishedAt > now + HOUR_MS || now - publishedAt > WEEK_MS) return refusal("tooOld", "Only posts of the last 7 days are used.");
  if (isSameName(network, author, settings.handle)) return refusal("ownPost", "This is the project's own post.");
  if (community && communityBlock(communities[community], now)) return communityBlock(communities[community], now);
  const others = cards.filter((card) => card.kind !== "ownAnswer" && card.network === network && card.status !== "refused");
  if (others.some((card) => card.postKey === postKey)) return refusal("samePost", "This post was already used.");
  if (others.some((card) => ON_NETWORK.has(card.status) && isSameName(network, card.author, author) && now - (card.openedAt || card.createdAt) < WEEK_MS)) return refusal("sameAuthor", "One comment per author every 7 days.");
  if (community && others.some((card) => ON_NETWORK.has(card.status) && card.community === community && now - (card.openedAt || card.createdAt) < WEEK_MS)) return refusal("sameCommunity", "One comment per subreddit every 7 days.");
  if (others.filter((card) => card.status === "ready").length >= proposalRoomOf(network, settings)) return refusal("queueFull", "Enough comments already wait on this network.");
  return checkText({ network, text, cards, productName, disclosure });
}
