// SPDX-License-Identifier: AGPL-3.0-only
// Useful comments, per project: networks a person turned on, rounds run by an agent, the queue a person sends from, and the log.
// The agent only proposes. Every limit is checked here, whatever the agent or the page asks.
import crypto from "node:crypto";
import { COMMENT_NETWORKS, MOST_BY_SPACING, OWN_ANSWER_ADVICE, OWN_ANSWER_DEFAULT, OWN_ON_COMMENT_PAGE, OWN_ON_COMPUTER, READY_COMMENT_MODES, adviceDailyMax, defaultDailyMax, parsePostUrl } from "../../../packages/shared/comment-networks.js";
import { SessionStore } from "../session-store.js";
import {
  CARD_LIFE_MS, DAY_MS, LIMITS_VERSION, REFUSAL_PAUSE_MS, SENDING_LIFE_MS, bareName, checkOwnAnswerProposal, checkOwnAnswerText, checkProposal, checkText, communityBlock, consentLimitOf, dailyMaxOf, freezeOldLimits, isSameName, networkBlock, nextOwnAnswerSlotAt, nextSlot, nextSlotAt, ownAnswerBlock, ownConsentLimitOf, ownDailyMaxOf, proposalRoomOf, refusal,
} from "./comment-rules.js";
import { classifyOwnComment } from "./own-answer-check.js";
import { sanitizePreparedText } from "./send-guard.js";
import { roundState } from "./round-state.js";
import { isOnNetwork } from "./account-readers.js";
import { addressOfComment, readClaimed } from "./comment-page.js";
import { incomingId, mayBeOwnPage, profilePagesOf, readIncoming } from "./own-posts.js";
import { setupOf } from "./setup-state.js";

const LIMITS = { handle: 80, author: 120, title: 300, reason: 300, text: 2_000, disclosure: 200, topic: 80, rules: 20_000, by: 120, excerpt: 1_500 };
const MAX_TOPICS = 20;
const SEEN_LIFE_MS = 10 * 60_000;
const API_MODES = new Set(["tap", "auto"]);
const MAX_COMMUNITIES = 50;
const MAX_ROUNDS = 200;
const LOG_LIFE_MS = 365 * DAY_MS;
const OLDER_THAN_LOG = { code: "olderThanLog", detail: "This comment may be older than the log Noyau has here, so an earlier answer could be missing from it: waits for a person." };
const MAX_CARDS = 10_000;
// A check that ran out of time is final (dropped, or waiting for a person): proposing the same again gives back that card.
const cutCard = (state, { kind, network, postKey, parentCommentId }) => state.cards.find((card) => card.isCheckCut && card.network === network && card.kind === kind
  && (kind === "ownAnswer" ? card.parentCommentId === parentCommentId : card.postKey === postKey));
// A round still open after this was interrupted (agent stopped, quota): the next one may start.
const ROUND_LIFE_MS = 2 * 3_600_000;
const COMMUNITY = /^[a-z0-9_]{2,21}$/;
const OUTCOMES = { sent: "sent", notSent: "ready", refused: "rejected" };
const AGENT_OUTCOMES = new Set(["sent", "notSent", "refused", "captcha", "unknown"]);
const PREPARE_OUTCOMES = new Set(["ready", "confirm", "captcha", "notSent"]);
const RETRYABLE_SEND_CODES = new Set(["handleMismatch", "senderMissing", "authExpired", "busy", "quotaExceeded", "channelCheckFailed"]);
const STOP_AUTO_CODES = new Set(["handleMismatch", "authExpired"]);
const BACKOFF_BASE_MS = 15 * 60_000;
// YouTube Data API daily quotas reset at midnight Pacific (UTC-8 = 08:00 UTC).
function nextYouTubeQuotaReset(now) {
  const date = new Date(now);
  const reset = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 8, 0, 0, 0);
  return reset > now ? reset : reset + DAY_MS;
}
const safeHttpsUrl = (value) => {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "https:" ? url.toString().slice(0, 500) : "";
  } catch { return ""; }
};

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const clean = (value, max) => String(value ?? "").trim().slice(0, max);
const list = (value) => (Array.isArray(value) ? value : []);
const finite = (value) => (Number.isFinite(value) ? value : null);
const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
const communityName = (value) => {
  const name = clean(value, 40).replace(/^\/?r\//i, "").toLowerCase();
  if (!COMMUNITY.test(name)) throw fail("Enter a subreddit name, for example selfhosted.");
  return name;
};
// browser: "Your browser", or the project's own when it has one.
const accountRefusal = ({ network, account }, { outcome, seen }, browser = "Your browser") => {
  const { label } = COMMENT_NETWORKS[network];
  if (outcome === "signedOut") return `${browser} is signed out of ${label}: sign in to ${account} there. The comment stays in the list.`;
  if (outcome === "otherAccount") return `${browser} is signed in to ${label} as ${seen}: sign in to ${account} there. The comment stays in the list.`;
  return `${label} did not show which account is signed in: nothing is sent. The comment stays in the list.`;
};
const oneLine = (value, max) => clean(value, max).replace(/\s+/g, " ");
export const cleanTopics = (topics) => [...new Set(list(topics).map((topic) => oneLine(topic, LIMITS.topic)).filter(Boolean))].slice(0, MAX_TOPICS);

// Answers under our own posts that leave without a person: through the official API, or in Chrome.
const OWN_ALONE = new Set(["auto", "browserAuto"]);
// Why this card may not be sent by the agent in Chrome, or null.
function claimRefusal(card, settings) {
  const isOwn = card.kind === "ownAnswer";
  const isSet = isOwn ? settings?.ownAnswersOn && settings.ownMode === "browserAuto" && settings.ownConsentAt : settings?.isOn && settings.mode === "browserAuto";
  if (!isSet || card.fallbackCode || (card.account && !isSameName(card.network, card.account, settings.handle))) return refusal("modeNotBrowserAuto", "This network is not set to automatic browser publishing: only a person can send it.");
  if (card.needsPerson || (isOwn && card.checkVerdict !== "yes")) return refusal("needsPerson", "This one waits for a person.");
  return null;
}
// Nothing leaves without the person's own hand on the site.
const isByHand = (card) => card.mode === "copy";
const slotOf = (card, settings, cards, now) => (card.kind === "ownAnswer" ? nextOwnAnswerSlotAt : nextSlotAt)({ network: card.network, settings, cards, card, now });

// A way chosen before it was withdrawn: what waits is posted by the person, and the page says why.
function backToHand(state) {
  let isMoved = false;
  for (const [network, settings] of Object.entries(state?.networks || {})) {
    const offered = COMMENT_NETWORKS[network];
    if (network !== "reddit" || !settings.mode || offered.modes.includes(settings.mode)) continue;
    Object.assign(settings, { mode: "copy", browserAutoConfirmedAt: null, movedToHand: true });
    for (const card of state.cards || []) if (card.network === network && card.status === "ready") card.mode = "copy";
    isMoved = true;
  }
  return isMoved;
}

export class CommentService {
  // deps: roundTask(projectId) the automation of the daily round or null, runRound(projectId) runs it now -> { status, error },
  // checkAccount({ projectId, network, wanted }) reads the account signed in to Chrome (account-check.js), chromeWay(projectId) how the person's browser is reached: "screen", "extension" or null, computerMissing(projectId) what is missing when it is null (screen-control/missing-piece.js), refreshComputer(projectId) reads that again, runStatus(projectId) "active" | "paused" | "none", productName(projectId), projectDocs(projectId),
  // useAccount({ projectId, network, wanted, sessionId, remember }) puts an account already signed in in front, readAccount({ projectId, network, sessionId }) reads the one the agent acts with, canRestoreAlone(profileId): Chrome can be reached with no agent,
  // onRoundEnded({ projectId, round, waiting }), onProgress(projectId)
  // senders: { youtube?: YouTubeCommentSender }; checker: async (...) => { ok, verdict, code, reason }; sendGuard: CommentSendGuard; leases: AccountLeases
  constructor({ file, deps = {}, senders = {}, checker = null, ownAnswerChecker = null, sendGuard = null, leases = null, now = () => Date.now(), readyModes = READY_COMMENT_MODES, outgoingHeld = () => false }) {
    this.readKeys = new Map();
    this.store = new SessionStore(file);
    Object.assign(this, { outgoingHeld, deps, senders, checker, ownAnswerChecker, sendGuard, leases, now, readyModes });
    this.chains = new Map();
    // `${projectId}:${network}` -> the account a person just saw in Chrome, so that keeping it does not need a second look.
    this.seenAccounts = new Map();
    this.checking = new Set();
    this.verifiedAt = new Map();
    if (this.sendGuard?.setOnLock) {
      this.sendGuard.setOnLock((guard) => this.markPreparedLocked(guard.projectId, guard.cardId, guard.browserKind));
    }
    if (this.sendGuard?.setOnRelease) {
      this.sendGuard.setOnRelease((guard) => this.clearUnclosedFlag(guard.projectId, guard.cardId));
    }
  }

  async load() {
    await this.store.load();
    // Written down now: read again in a month, the old ceilings would let more through.
    for (const [projectId, state] of Object.entries(this.store.all())) {
      const frozen = Object.entries(state?.networks || {}).filter(([network, settings]) => freezeOldLimits(network, settings, this.now()));
      // Restored from a copy, or older than this line: what was answered before now may be missing.
      const isLogNew = !state.logSince || this.outgoingHeld();
      if (isLogNew) state.logSince = this.now();
      const moved = backToHand(state);
      if (frozen.length || isLogNew || moved) await this.store.set(projectId, state);
    }
    this.restoreGuards();
  }

  // Rebuilds active send guards from all persisted non-expired prepared cards and any settled cards whose tab could not be closed.
  restoreGuards() {
    if (!this.sendGuard?.restorePrepared) return;
    for (const projectId of Object.keys(this.store.all())) {
      const state = this.state(projectId);
      for (const card of state.cards) {
        if (card.status === "prepared") {
          this.sendGuard.restorePrepared({
            cardId: card.id,
            projectId,
            profileId: card.preparedProfileId || this.deps.projectProfileId?.(projectId) || "",
            sessionId: card.sendingBy || null,
            network: card.network,
            postUrl: card.url,
            text: card.preparedText || sanitizePreparedText(card.text),
            state: card.preparedLocked ? "locked" : "preparing",
            browserKind: card.preparedBrowserKind || "unknown",
            openedAt: card.openedAt || card.createdAt,
            typedAt: card.preparedLockedAt || null,
          });
        } else if (card.preparedTabUnclosed && card.preparedSendingBy) {
          this.sendGuard.restorePrepared({
            cardId: card.id,
            projectId,
            profileId: card.preparedProfileId || this.deps.projectProfileId?.(projectId) || "",
            sessionId: card.preparedSendingBy,
            network: card.network,
            postUrl: card.url,
            text: card.preparedText || sanitizePreparedText(card.text),
            state: "locked",
            browserKind: card.preparedBrowserKind || "unknown",
            settledUnclosed: true,
            openedAt: card.openedAt || card.createdAt,
            typedAt: card.preparedLockedAt || card.decidedAt || null,
          });
        }
      }
    }
  }

  async markPreparedLocked(projectId, cardId, browserKind = "unknown") {
    return this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card || card.status !== "prepared") return false;
      Object.assign(card, {
        preparedLocked: true,
        preparedLockedAt: card.preparedLockedAt || this.now(),
        preparedBrowserKind: String(browserKind || card.preparedBrowserKind || "unknown"),
      });
      return true;
    });
  }

  async clearUnclosedFlag(projectId, cardId) {
    return this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card || (!card.preparedTabUnclosed && !card.preparedLocked)) return false;
      Object.assign(card, { preparedTabUnclosed: false, preparedSendingBy: null, preparedLocked: false, preparedLockedAt: null, preparedBrowserKind: null });
      return true;
    });
  }

  // One change at a time per project, so two rounds or two taps cannot take the same slot.
  serial(projectId, work) {
    const run = (this.chains.get(projectId) || Promise.resolve()).then(work, work);
    const settled = run.catch(() => {});
    this.chains.set(projectId, settled);
    void settled.then(() => { if (this.chains.get(projectId) === settled) this.chains.delete(projectId); });
    return run;
  }

  // Works on a copy: a change that fails, or that cannot be written, leaves nothing behind.
  change(projectId, work) {
    return this.serial(projectId, async () => {
      const state = this.state(projectId);
      const result = await work(state);
      await this.store.set(projectId, state);
      return result;
    });
  }

  // The project got a browser of its own: nothing checked elsewhere holds there.
  async forgetAccountChecks(projectId) {
    for (const key of [...this.seenAccounts.keys()]) if (key.startsWith(`${projectId}:`)) this.seenAccounts.delete(key);
    await this.change(projectId, (state) => { for (const settings of Object.values(state.networks)) settings.accountCheck = null; });
  }

  state(projectId) {
    const state = structuredClone(this.store.get(projectId) || { networks: {}, topics: [], topicsByPerson: false, communities: {}, cards: [], rounds: [] });
    const now = this.now();
    state.logSince ||= now;
    for (const [network, settings] of Object.entries(state.networks)) freezeOldLimits(network, settings, now);
    for (const card of state.cards) {
      if (card.status === "ready" && now - card.createdAt >= CARD_LIFE_MS) Object.assign(card, { status: "expired", decidedAt: card.createdAt + CARD_LIFE_MS });
      if (card.status === "opened" && now - card.openedAt >= CARD_LIFE_MS) Object.assign(card, { status: "unknown", decidedAt: card.openedAt + CARD_LIFE_MS });
      if (card.status === "prepared" && now - card.openedAt >= CARD_LIFE_MS) {
        const guard = this.sendGuard?.forCard(card.id) || null;
        const wasLocked = Boolean(card.preparedLocked || guard?.state === "locked");
        const prevSession = card.sendingBy || guard?.sessionId || null;
        Object.assign(card, { status: "unknown", sendingBy: null, decidedAt: card.openedAt + CARD_LIFE_MS });
        if (wasLocked && prevSession) {
          // Never drop a locked guard on 48h expiry without closing the tab first.
          const browserKind = card.preparedBrowserKind || guard?.browserKind || "unknown";
          Object.assign(card, { preparedTabUnclosed: true, preparedSendingBy: prevSession, preparedBrowserKind: browserKind });
          this.sendGuard?.keepLockedUntilClosed?.(card.id);
          if (this.deps.closeAgentBrowser) {
            void Promise.resolve(this.deps.closeAgentBrowser(prevSession, { browserKind })).then((closed) => {
              if (closed === true || closed?.closed === true) {
                this.sendGuard?.release(card.id);
                void this.clearUnclosedFlag(projectId, card.id).catch(() => {});
              }
            }).catch(() => {});
          }
        } else {
          this.sendGuard?.release(card.id);
        }
      }
      if (card.status === "sending" && now - card.openedAt >= SENDING_LIFE_MS) Object.assign(card, { status: "unknown", sendingBy: null, decidedAt: card.openedAt + SENDING_LIFE_MS, detail: "Browser send did not finish in time; check the post before sending again." });
    }
    state.cards = state.cards.filter((card) => now - card.createdAt < LOG_LIFE_MS).slice(-MAX_CARDS);
    for (const round of state.rounds) if (!round.endedAt && now - round.startedAt >= ROUND_LIFE_MS) Object.assign(round, { endedAt: round.startedAt + ROUND_LIFE_MS, isInterrupted: true });
    state.rounds = state.rounds.slice(-MAX_ROUNDS);
    return state;
  }

  // Where the site does not say everything it already shows as answered, only a comment written since our log began is surely unanswered.
  // age: how old the comment can be at most, null when the page does not say.
  isOlderThanLog(state, age) {
    const oldest = state.cards.length >= MAX_CARDS ? state.cards[0].createdAt : 0;
    return age === null || this.now() - age < Math.max(state.logSince, oldest, this.now() - LOG_LIFE_MS);
  }

  runStatus(projectId) {
    return this.deps.runStatus?.(projectId) || "none";
  }

  // --- A person's settings ---

  network(network) {
    if (!Object.hasOwn(COMMENT_NETWORKS, network)) throw fail("Unknown network.", 404);
    return COMMENT_NETWORKS[network];
  }

  async setNetwork(projectId, network, input = {}, by = "", options = {}) {
    this.network(network);
    const isTurnedOn = await this.change(projectId, (state) => this.applyNetwork(state, projectId, network, input, by, options));
    if (isTurnedOn) await this.deps.onProgress?.(projectId);
    return this.view(projectId);
  }

  // Every rule about one network's settings, on a copy of the state: the window and the card of an agent's request
  // (comment-change.js) both pass here. True when it turns something on.
  applyNetwork(state, projectId, network, input = {}, by = "", { fromPlugin = false } = {}) {
    const offered = this.network(network);
    const safeInput = fromPlugin
      ? { ...input, confirmRisk: false, confirmConsent: false, confirmOwnConsent: false, confirmSwitch: false }
      : input;
    const now = this.now();
    const before = state.networks[network] || { isOn: false, handle: "", mode: "copy", dailyMax: defaultDailyMax(network), refusals: [], pausedUntil: null, needsPerson: false, browserAutoConfirmedAt: null, browserAutoConfirmedBy: "", browserConfirmedAt: null, browserConfirmedBy: "", autoConsentAt: null, autoConsentBy: "", ownAnswersOn: false, ownMode: "copy", ownDailyMax: OWN_ANSWER_DEFAULT, ownConsentAt: null, ownConsentBy: "" };
    const next = { ...before, dailyMax: dailyMaxOf(network, before), ownDailyMax: ownDailyMaxOf(before), limitsVersion: LIMITS_VERSION };
    if (safeInput.handle !== undefined) next.handle = bareName(network, oneLine(safeInput.handle, LIMITS.handle));
    if (safeInput.isOn !== undefined) next.isOn = Boolean(safeInput.isOn);
    if (safeInput.ownAnswersOn !== undefined) {
      if (safeInput.ownAnswersOn && !offered.ownModes?.length) throw fail(`${offered.label} only supports answering comments by hand.`, 403, "modeNotOffered");
      next.ownAnswersOn = Boolean(safeInput.ownAnswersOn);
    }
    if (safeInput.mode !== undefined) {
      if (!offered.modes.includes(safeInput.mode)) throw fail(`${offered.label} does not allow this way of sending.`, 403, "modeNotOffered");
      if (!this.readyModes.includes(safeInput.mode)) throw fail("This way of sending is not available yet.", 409, "modeNotReady");
      next.mode = safeInput.mode;
    }
    if (safeInput.ownMode !== undefined) {
      if (!offered.ownModes?.includes(safeInput.ownMode)) throw fail(`${offered.label} does not allow this mode for own-post answers.`, 403, "modeNotOffered");
      next.ownMode = safeInput.ownMode;
    }
    for (const [name, what] of [["dailyMax", "comments"], ["ownDailyMax", "own-post answers"]]) {
      if (safeInput[name] === undefined) continue;
      if (!Number.isSafeInteger(safeInput[name]) || safeInput[name] < 1) throw fail(`Choose a whole number of ${what} a day, 1 or more.`);
      next[name] = safeInput[name];
    }
    if ((next.isOn || next.ownAnswersOn) && !next.handle) throw fail("Enter the account these comments are sent from.");
    const handleChanged = !isSameName(network, before.handle, next.handle);
    // Any account change clears all prior risk/consent grants, even when the mode is currently off.
    if (handleChanged) {
      Object.assign(next, {
        browserAutoConfirmedAt: null, browserAutoConfirmedBy: "",
        browserConfirmedAt: null, browserConfirmedBy: "",
        autoConsentAt: null, autoConsentBy: "",
        ownConsentAt: null, ownConsentBy: "", switchConsentAt: null, switchConsentBy: "", accountCheck: null,
      });
      const seen = this.seenAccounts.get(`${projectId}:${network}`);
      if (seen && now - seen.at < SEEN_LIFE_MS && isSameName(network, seen.handle, next.handle)) next.accountCheck = { at: seen.at, handle: next.handle, outcome: "match", seen: seen.handle, inSwitcher: false };
    }
    // A consent covers the number its text promised. A plugin never takes an automatic number above the advice: the person confirms it in Noyau.
    const goesPast = (name, wasOn, limit) => next[name] > limit && (next[name] > (name === "dailyMax" ? dailyMaxOf(network, before) : ownDailyMaxOf(before)) || !wasOn);
    const pastConsent = goesPast("dailyMax", before.isOn, Math.min(consentLimitOf(network, before), fromPlugin ? adviceDailyMax(network) : Infinity));
    const pastOwnConsent = goesPast("ownDailyMax", before.ownAnswersOn, Math.min(ownConsentLimitOf(before), fromPlugin ? OWN_ANSWER_ADVICE : Infinity));
    if (next.mode === "browserAuto" && next.isOn) {
      const needsRisk = before.mode !== "browserAuto" || !next.browserAutoConfirmedAt || handleChanged || pastConsent;
      if (needsRisk && fromPlugin) throw fail("Open Useful comments in Noyau to confirm the risk warning before turning on automatic browser publishing.", 403, "consentInNoyau");
      if (needsRisk && safeInput.confirmRisk !== true) throw fail("Confirm the risk warning before turning on automatic browser publishing.", 400, "riskNotConfirmed");
      if (safeInput.confirmRisk === true) Object.assign(next, { browserAutoConfirmedAt: now, browserAutoConfirmedBy: clean(by, LIMITS.by), consentVersion: LIMITS_VERSION });
    } else if (next.mode !== "browserAuto") {
      Object.assign(next, { browserAutoConfirmedAt: null, browserAutoConfirmedBy: "" });
    }
    // A consent of its own: the earlier text did not say that Noyau changes the account in front.
    const isAloneInChrome = (next.mode === "browserAuto" && next.isOn) || (next.ownMode === "browserAuto" && next.ownAnswersOn);
    if (!isAloneInChrome && next.mode !== "browserAuto" && next.ownMode !== "browserAuto") Object.assign(next, { switchConsentAt: null, switchConsentBy: "" });
    else if (isAloneInChrome && safeInput.confirmSwitch === true) Object.assign(next, { switchConsentAt: now, switchConsentBy: clean(by, LIMITS.by) });
    if (next.mode === "browser" && next.isOn) {
      const needsRisk = before.mode !== "browser" || !next.browserConfirmedAt || handleChanged || pastConsent;
      if (needsRisk && fromPlugin) throw fail("Open Useful comments in Noyau to confirm the risk warning before turning on prepared browser mode.", 403, "consentInNoyau");
      if (needsRisk && safeInput.confirmRisk !== true) throw fail("Confirm the risk warning before turning on prepared browser mode.", 400, "riskNotConfirmed");
      if (safeInput.confirmRisk === true) Object.assign(next, { browserConfirmedAt: now, browserConfirmedBy: clean(by, LIMITS.by), consentVersion: LIMITS_VERSION });
    } else if (next.mode !== "browser") {
      Object.assign(next, { browserConfirmedAt: null, browserConfirmedBy: "" });
    }
    if (next.mode === "auto" && next.isOn) {
      const needsConsent = before.mode !== "auto" || !next.autoConsentAt || handleChanged || pastConsent;
      if (needsConsent && fromPlugin) throw fail("Open Useful comments in Noyau to confirm consent before turning on automatic comments.", 403, "consentInNoyau");
      if (needsConsent && safeInput.confirmConsent !== true) throw fail("Confirm consent before turning on automatic comments on this channel.", 400, "consentNotConfirmed");
      if (safeInput.confirmConsent === true) Object.assign(next, { autoConsentAt: now, autoConsentBy: clean(by, LIMITS.by), consentVersion: LIMITS_VERSION });
    } else if (next.mode !== "auto") {
      Object.assign(next, { autoConsentAt: null, autoConsentBy: "" });
    }
    if (OWN_ALONE.has(next.ownMode) && next.ownAnswersOn) {
      const needsOwnConsent = before.ownMode !== next.ownMode || !next.ownConsentAt || handleChanged || pastOwnConsent;
      if (needsOwnConsent && fromPlugin) throw fail("Open Useful comments in Noyau to confirm consent before turning on automatic own-post answers.", 403, "consentInNoyau");
      if (needsOwnConsent && safeInput.confirmOwnConsent !== true) {
        throw fail("Confirm consent before turning on automatic answers under your own posts.", 400, "consentNotConfirmed");
      }
      if (safeInput.confirmOwnConsent === true) Object.assign(next, { ownConsentAt: now, ownConsentBy: clean(by, LIMITS.by), ownConsentVersion: LIMITS_VERSION });
    } else if (!OWN_ALONE.has(next.ownMode)) {
      Object.assign(next, { ownConsentAt: null, ownConsentBy: "" });
    }
    if (handleChanged || next.mode !== before.mode || next.ownMode !== before.ownMode || (next.isOn && !before.isOn)) {
      Object.assign(next, { retryAfter: null, retryBackoffCount: 0, autoStoppedCode: null, autoStoppedDetail: "" });
    }
    if (handleChanged && before.handle) {
      for (const card of state.cards) {
        if (card.network === network && card.status === "ready") {
          Object.assign(card, {
            mode: "copy",
            fallbackCode: "accountChanged",
            fallbackDetail: `Account changed from ${before.handle} to ${next.handle || "another account"}: review before sending.`,
          });
        }
      }
    } else {
      if (next.mode !== before.mode) {
        for (const card of state.cards) {
          if (card.network === network && card.kind !== "ownAnswer" && card.status === "ready" && !card.fallbackCode) card.mode = next.mode;
        }
      }
      if (next.ownMode !== before.ownMode) {
        for (const card of state.cards) {
          if (card.network === network && card.kind === "ownAnswer" && card.status === "ready" && !card.fallbackCode) card.mode = next.ownMode;
        }
      }
    }
    state.networks[network] = { ...next, confirmedAt: now, confirmedBy: clean(by, LIMITS.by) };
    return (next.isOn && !before.isOn) || (next.ownAnswersOn && !before.ownAnswersOn);
  }

  async resumeNetwork(projectId, network) {
    this.network(network);
    await this.change(projectId, (state) => {
      if (state.networks[network]) Object.assign(state.networks[network], { pausedUntil: null, needsPerson: false, retryAfter: null, retryBackoffCount: 0, autoStoppedCode: null, autoStoppedDetail: "" });
    });
    return this.view(projectId);
  }

  // "Check setup": looks at the account, on the site or through the official connection. Sends nothing, types nothing.
  async checkNetwork(projectId, network, { through = "browser", signal = null } = {}) {
    this.network(network);
    const key = `${projectId}:${network}`;
    if (this.checking.has(key)) throw fail("This check is already running.", 409, "checking");
    this.checking.add(key);
    try {
      return through === "api" ? await this.checkSender(projectId, network) : await this.checkBrowser(projectId, network, key, signal);
    } finally { this.checking.delete(key); }
  }

  async checkSender(projectId, network) {
    const sender = this.senders[network];
    if (!sender?.status(projectId).connected) throw fail("This network has no official connection to check.", 409, "senderMissing");
    await sender.verify(projectId);
    this.verifiedAt.set(`${projectId}:${network}`, this.now());
    const { handle } = sender.status(projectId);
    return { check: { outcome: "match", seen: handle, inSwitcher: false }, view: this.view(projectId) };
  }

  // Before a person looks at the page: what a permission given meanwhile changes.
  async refreshComputer(projectId) {
    await this.deps.refreshComputer?.(projectId);
    // Networks whose key in the vault only reads: names only, never a value.
    this.readKeys.set(projectId, new Set(await this.deps.readOnlyKeys?.(projectId).catch(() => []) || []));
  }

  // What keeps Noyau from using this computer, null when it can.
  missingFor(projectId) {
    if (this.deps.checkAccount && this.deps.chromeWay?.(projectId)) return null;
    return this.deps.computerMissing?.(projectId) || { code: "screenUnavailable", action: null, alsoAction: "chrome", message: "Noyau cannot use this computer from here." };
  }

  async checkBrowser(projectId, network, key, signal) {
    const missing = this.missingFor(projectId);
    if (missing) throw fail(missing.message, 409, missing.code);
    if (this.leases?.active(this.profileOf(projectId), network)) throw fail("A comment is being sent on this site in the same browser: check again in a few minutes.", 409, "accountBusy");
    const wanted = this.state(projectId).networks[network]?.handle || "";
    const { outcome, seen, inSwitcher } = await this.deps.checkAccount({ projectId, network, wanted, signal });
    const check = { outcome, seen: oneLine(seen, LIMITS.handle), inSwitcher: Boolean(inSwitcher) };
    const at = this.now();
    if (check.seen) this.seenAccounts.set(key, { handle: check.seen, at }); else this.seenAccounts.delete(key);
    await this.change(projectId, (state) => {
      const settings = state.networks[network];
      // The account may have changed while Chrome was read: this check says nothing of the new one.
      if (wanted && settings && isSameName(network, settings.handle, wanted)) settings.accountCheck = { at, handle: settings.handle, ...check };
    });
    return { check, view: this.view(projectId) };
  }

  // Once a day each official connection in use is asked who it is, so that "Ready" stays true without anyone clicking.
  async verifySenders() {
    for (const projectId of Object.keys(this.store.all())) {
      const { networks } = this.state(projectId);
      for (const [network, settings] of Object.entries(networks)) {
        const sender = this.senders[network];
        const usesApi = (settings.isOn && API_MODES.has(settings.mode)) || (settings.ownAnswersOn && API_MODES.has(settings.ownMode));
        const status = usesApi && sender?.verify ? sender.status(projectId) : null;
        const key = `${projectId}:${network}`;
        const last = Math.max(status?.canWrite === null || status?.needsCheck ? 0 : status?.updatedAt || 0, this.verifiedAt.get(key) || 0);
        if (!status?.connected || this.now() - last < DAY_MS) continue;
        this.verifiedAt.set(key, this.now());
        await sender.verify(projectId).catch(() => {});
      }
    }
  }

  async setPaused(projectId, paused) {
    if (!this.deps.setPaused) throw fail("Playbook pause control is unavailable.", 503);
    await this.deps.setPaused(projectId, Boolean(paused));
    return this.view(projectId);
  }

  async connectSender(projectId, network, credentials = {}) {
    const sender = this.senders[network];
    if (!sender) throw fail("No server-side sender exists for this network.", 404);
    await sender.connect(projectId, credentials);
    await this.change(projectId, (state) => {
      if (state.networks[network]) Object.assign(state.networks[network], { retryAfter: null, retryBackoffCount: 0, autoStoppedCode: null, autoStoppedDetail: "" });
    });
    return this.view(projectId);
  }

  async disconnectSender(projectId, network) {
    const sender = this.senders[network];
    if (!sender) throw fail("No server-side sender exists for this network.", 404);
    await sender.disconnect(projectId);
    return this.view(projectId);
  }

  // The agent suggests subjects until a person writes their own.
  async setTopics(projectId, topics, { byPerson }) {
    const wanted = cleanTopics(topics);
    await this.change(projectId, (state) => {
      if (!byPerson && state.topicsByPerson) throw fail("A person chose the subjects: only they can change them.", 403);
      Object.assign(state, { topics: wanted, topicsByPerson: byPerson });
    });
    await this.deps.onProgress?.(projectId);
    return byPerson ? this.view(projectId) : { topics: wanted };
  }

  async askCommunity(projectId, value) {
    const name = communityName(value);
    await this.change(projectId, (state) => {
      if (state.communities[name]) return;
      if (Object.keys(state.communities).length >= MAX_COMMUNITIES) throw fail(`${MAX_COMMUNITIES} subreddits at most.`, 409);
      state.communities[name] = { rules: "", rulesAt: null, verdict: null, reason: "", verdictAt: null };
    });
    return { name };
  }

  // Noyau does not read Reddit: the rules come from a person, and a new text needs a new verdict.
  async setCommunityRules(projectId, value, rules) {
    const { name } = await this.askCommunity(projectId, value);
    const text = clean(rules, LIMITS.rules);
    if (!text) throw fail("Paste the rules of the subreddit.");
    await this.change(projectId, (state) => {
      state.communities[name] = { rules: text, rulesAt: this.now(), verdict: null, reason: "", verdictAt: null };
    });
    return this.view(projectId);
  }

  async judgeCommunity(projectId, value, { verdict, reason } = {}) {
    const name = communityName(value);
    if (!["allowed", "notAllowed", "unsure"].includes(verdict)) throw fail("Verdict: allowed, notAllowed or unsure.");
    const why = oneLine(reason, LIMITS.reason);
    if (!why) throw fail("Say which rule decides it.");
    await this.change(projectId, (state) => {
      if (!state.communities[name]?.rules) throw fail("A person has to paste these rules first.", 409);
      Object.assign(state.communities[name], { verdict, reason: why, verdictAt: this.now() });
    });
    return { name, verdict };
  }

  async removeCommunity(projectId, value) {
    const name = communityName(value);
    await this.change(projectId, (state) => { delete state.communities[name]; });
    return this.view(projectId);
  }

  // --- The agent's round ---

  // What the agent may do now. Includes networks with either stranger comments OR own-post answers enabled.
  brief(projectId, state = this.state(projectId)) {
    const now = this.now();
    const runStatus = this.runStatus(projectId);
    const networks = Object.entries(COMMENT_NETWORKS).flatMap(([id, { label, maxTextLength }]) => {
      const settings = state.networks[id];
      if (!settings?.isOn && !settings?.ownAnswersOn) return [];
      const blocked = settings.isOn ? networkBlock({ settings, runStatus, now }) : null;
      const waiting = state.cards.filter((card) => card.network === id && card.kind !== "ownAnswer" && card.status === "ready").length;
      const freeAt = settings.isOn && (settings.mode === "browserAuto" || settings.mode === "auto") ? nextSlotAt({ network: id, settings, cards: state.cards, now }) : 0;
      const ownBlocked = settings.ownAnswersOn ? ownAnswerBlock({ settings, runStatus, now }) : null;
      const waitingOwn = state.cards.filter((card) => card.network === id && card.kind === "ownAnswer" && card.status === "ready").length;
      const senderConnected = this.senders[id] ? Boolean(this.senders[id].status(projectId).connected) : false;
      return [{
        id, label, account: settings.handle,
        isOn: Boolean(settings.isOn),
        mode: settings.mode, maxTextLength,
        room: !settings.isOn || blocked ? 0 : Math.max(0, proposalRoomOf(id, settings) - waiting),
        canSendNow: Boolean(settings.isOn && settings.mode === "browserAuto" && !blocked && freeAt <= now),
        nextSendAt: freeAt > now ? freeAt : null,
        ownAnswersOn: Boolean(settings.ownAnswersOn),
        ownMode: settings.ownMode || "copy",
        ownRoom: !settings.ownAnswersOn || ownBlocked ? 0 : Math.max(0, ownDailyMaxOf(settings) - waitingOwn),
        ownBlocked: ownBlocked?.message || null,
        senderConnected,
        blocked: settings.isOn ? (blocked?.message || null) : null,
      }];
    });
    const readyToSend = state.cards.flatMap((card) => {
      if (card.status !== "ready" || claimRefusal(card, state.networks[card.network])) return [];
      const settings = state.networks[card.network];
      if (card.kind === "ownAnswer" && !this.readsAnswers(projectId, card.network)) return [];
      if (this.claimBlock(projectId, state, card, now) || slotOf(card, settings, state.cards, now) > now) return [];
      return [{ id: card.id, network: card.network, account: settings.handle, url: card.url, title: card.title, ...(card.kind === "ownAnswer" ? { isOwnAnswer: true } : {}) }];
    });
    return {
      status: runStatus, productName: this.deps.productName?.(projectId) || "", topics: state.topics, networks, readyToSend,
      communities: Object.entries(state.communities).map(([name, community]) => {
        const blocked = communityBlock(community, now);
        return { name, isUsable: !blocked, why: blocked?.message || community.reason, ...(community.rules && !community.verdict ? { rulesToJudge: community.rules } : {}) };
      }),
      round: state.rounds.find((round) => !round.endedAt) || null,
    };
  }

  async startRound(projectId, by = {}) {
    return this.change(projectId, (state) => {
      if (this.runStatus(projectId) !== "active") throw fail("The playbook is paused or not running: no round starts.", 409, "paused");
      const open = state.rounds.find((round) => !round.endedAt);
      if (open && open.agentId !== by.agentId) throw fail("Another agent is already doing this round.", 409, "roundOpen");
      state.roundAskedAt = null;
      if (!open) state.rounds.push({ id: newId("cr"), agentId: by.agentId || null, by: clean(by.name, LIMITS.by), startedAt: this.now(), endedAt: null, found: 0, dropped: 0 });
      return this.brief(projectId, state);
    });
  }

  // A person starts today's round without waiting for the clock: the same automation, the same limits. Never two at once.
  async startRoundNow(projectId) {
    const askedAt = await this.change(projectId, (state) => {
      const { round } = this.view(projectId);
      if (!round.canStart) throw fail(round.message, 409, round.code);
      state.roundAskedAt = this.now();
      return state.roundAskedAt;
    });
    const forget = () => this.change(projectId, (state) => { if (state.roundAskedAt === askedAt) state.roundAskedAt = null; });
    let run;
    try { run = await this.deps.runRound(projectId); } catch (error) { await forget(); throw error; }
    if (run?.status !== "ok") {
      if (run?.status !== "busy") await forget();
      throw fail(run?.status === "busy" ? "A round is already starting." : run?.error || "The round could not start.", run?.status === "busy" ? 409 : 502, run?.status === "busy" ? "starting" : "roundFailed");
    }
    return this.view(projectId);
  }

  openRound(state, by) {
    const round = state.rounds.find((item) => !item.endedAt);
    if (!round || round.agentId !== (by.agentId || null)) throw fail("Start a round first.", 409, "noRound");
    return round;
  }

  async endRound(projectId, { found, dropped, notes } = {}, by = {}) {
    const count = (value) => Math.min(10_000, Math.max(0, Math.trunc(Number(value)) || 0));
    const result = await this.change(projectId, (state) => {
      const round = this.openRound(state, by);
      const cards = state.cards.filter((card) => card.roundId === round.id);
      const waiting = cards.filter((card) => card.status === "ready").length;
      const sent = cards.filter((card) => card.status === "sent").length;
      // What the agent says of a network it could prepare nothing for: shown to the person as written.
      const said = Object.entries(notes && typeof notes === "object" ? notes : {}).filter(([id]) => Object.hasOwn(COMMENT_NETWORKS, id)).map(([id, note]) => [id, oneLine(note, LIMITS.reason)]).filter(([, note]) => note);
      if (said.length) round.notes = Object.fromEntries(said);
      Object.assign(round, { endedAt: this.now(), found: Math.max(count(found), cards.length), dropped: count(dropped), proposed: cards.filter((card) => card.status !== "refused").length, sent, refused: cards.filter((card) => card.status === "refused").length });
      return { round, waiting, sent };
    });
    await this.deps.onProgress?.(projectId);
    if (result.waiting) await this.deps.onRoundEnded?.({ projectId, ...result });
    return result;
  }

  // Accepted or refused, the comment is kept: the log says what was written and why it did not go out.
  // For automatic server-sent networks, runs the separate tool-less check step before accepting or sending.
  async propose(projectId, input = {}, by = {}) {
    this.network(input.network);
    const post = parsePostUrl(input.network, input.url);
    if (!post) throw fail("Give the https address of one post on this network.");
    const publishedAt = Date.parse(String(input.publishedAt || ""));
    if (!Number.isFinite(publishedAt)) throw fail("Give the date of the post. Unknown date: drop the post.");
    const score = Number(input.score);
    if (!Number.isInteger(score) || score < 0 || score > 100) throw fail("Give a score from 0 to 100.");
    const proposal = {
      network: input.network, postKey: post.key, url: post.url, community: post.community, publishedAt, score,
      author: oneLine(input.author, LIMITS.author), title: oneLine(input.title, LIMITS.title), reason: oneLine(input.reason, LIMITS.reason),
      text: clean(input.text, LIMITS.text), disclosure: clean(input.disclosure, LIMITS.disclosure),
      ...(input.excerpt ? { excerpt: clean(input.excerpt, LIMITS.excerpt) } : {}),
    };
    for (const name of ["author", "title", "reason", "text"]) if (!proposal[name]) throw fail(`Missing: ${name}.`);

    // Peek inside the serial queue to know whether the proposal already fails rules or needs the tool-less check step.
    const precheck = await this.serial(projectId, async () => {
      const state = this.state(projectId);
      this.openRound(state, by);
      const cut = cutCard(state, proposal);
      if (cut) return { cut };
      const settings = state.networks[input.network];
      const refused = checkProposal({ proposal, settings, communities: state.communities, cards: state.cards, productName: this.deps.productName?.(projectId) || "", runStatus: this.runStatus(projectId), now: this.now() });
      return { refused, needsAiCheck: !refused && settings?.mode === "auto", topics: state.topics };
    });

    if (precheck.cut) return precheck.cut;

    // Run the separate tool-less safety/quality check outside the project lock so other requests never stall.
    let checkResult = null;
    if (precheck.needsAiCheck) {
      if (!this.checker) {
        checkResult = { ok: false, verdict: "unsure", code: "checkUnsure", reason: "No check model is configured: automatic send is refused." };
      } else {
        const projectDocs = await Promise.resolve(this.deps.projectDocs?.(projectId)).catch(() => "");
        checkResult = await this.checker({
          profileId: this.deps.projectProfileId?.(projectId),
          post: { network: proposal.network, author: proposal.author, title: proposal.title, excerpt: proposal.excerpt || "", reason: proposal.reason },
          comment: proposal.text,
          productName: this.deps.productName?.(projectId) || "",
          projectDocs: projectDocs || "",
          topics: precheck.topics,
          disclosure: proposal.disclosure,
        });
      }
    }

    const saved = await this.change(projectId, (state) => {
      const round = this.openRound(state, by);
      const cut = cutCard(state, proposal);
      if (cut) return cut;
      const settings = state.networks[input.network];
      const ruleRefused = checkProposal({ proposal, settings, communities: state.communities, cards: state.cards, productName: this.deps.productName?.(projectId) || "", runStatus: this.runStatus(projectId), now: this.now() });
      const checkRefused = !ruleRefused && checkResult && !checkResult.ok ? refusal(checkResult.code || "checkFailed", checkResult.reason || "Check step refused this comment.") : null;
      const refused = ruleRefused || checkRefused;
      const card = {
        id: newId("cc"), roundId: round.id, ...proposal, account: settings?.handle || "", mode: settings?.mode || "copy", status: refused ? "refused" : "ready",
        ...(checkResult ? { checkVerdict: checkResult.verdict, checkedAt: this.now() } : {}),
        ...(!ruleRefused && checkResult?.isCut ? { isCheckCut: true } : {}),
        ...(refused ? { code: refused.code, detail: refused.message } : {}), createdAt: this.now(), openedAt: null, decidedAt: refused ? this.now() : null, decidedBy: null,
      };
      state.cards.push(card);
      return card;
    });

    if (saved.status === "ready" && saved.mode === "auto") {
      return this.trySendAuto(projectId, saved.id);
    }
    return saved;
  }

  // Propose an answer under one of the project's own posts (YouTube, Instagram, Facebook, Threads, TikTok, X).
  // Complaints, refunds, legal/health/safety/distress/minors, asking for a human, or questions not covered by project docs
  // NEVER send automatically — they wait in the queue for a person.
  async proposeOwnAnswer(projectId, input = {}, by = {}) {
    const offered = this.network(input.network);
    if (!offered.ownModes?.length) throw fail(`${offered.label} only supports answering comments by hand.`, 403, "modeNotOffered");
    const post = parsePostUrl(input.network, input.url);
    if (!post) throw fail("Give the https address of one post on this network.");
    const isInChrome = this.state(projectId).networks[input.network]?.ownMode === "browserAuto";
    const parentCommentId = isInChrome ? incomingId({ postKey: post.key, author: oneLine(input.author, LIMITS.author), text: input.incomingText }) : oneLine(input.parentCommentId, 160);
    if (!parentCommentId) throw fail("Missing: parentCommentId.");
    const rawInputIncoming = String(input.incomingText ?? "").trim();
    const proposal = {
      kind: "ownAnswer",
      network: input.network,
      postKey: post.key,
      url: post.url,
      parentCommentId,
      author: oneLine(input.author, LIMITS.author),
      isBot: input.isBot === true,
      title: oneLine(input.title, LIMITS.title),
      incomingText: clean(rawInputIncoming, LIMITS.excerpt),
      reason: oneLine(input.reason || "Answer to a comment under our own post.", LIMITS.reason),
      text: clean(input.text, LIMITS.text),
      score: 100,
      publishedAt: this.now(),
    };
    for (const name of ["author", "title", "incomingText", "text"]) if (!proposal[name]) throw fail(`Missing: ${name}.`);

    const precheck = await this.serial(projectId, async () => {
      const state = this.state(projectId);
      this.openRound(state, by);
      const cut = cutCard(state, proposal);
      if (cut) return { cut };
      const settings = state.networks[input.network];
      const refused = checkOwnAnswerProposal({ proposal, settings, cards: state.cards, runStatus: this.runStatus(projectId), now: this.now() });
      return { refused, settings };
    });
    if (precheck.cut) return precheck.cut;

    // Server-side verification: for API-backed networks, read the real parent comment AND verify post ownership
    // directly from the official API. Never trust the agent's copy of URL, postKey, author or incoming text.
    let parentCheck = null;
    let serverVerifiedOwnPost = false;
    let effectiveProposal = { ...proposal };
    let fullIncomingText = rawInputIncoming;
    let shownIncoming = "";
    let isTooOld = false;
    if (!precheck.refused && (precheck.settings?.ownMode === "auto" || precheck.settings?.ownMode === "tap")) {
      const sender = this.senders[input.network];
      if (!sender?.readParentComment) {
        parentCheck = { ok: false, unreadable: true, code: "parentUnreadable", detail: "Could not verify post ownership or read the original comment from the API: waits for a person." };
      } else {
        parentCheck = await sender.readParentComment({
          projectId,
          expectedHandle: precheck.settings.handle,
          parentCommentId: proposal.parentCommentId,
        });
      }
      if (parentCheck?.ok && parentCheck.owned) {
        const apiAuthor = oneLine(parentCheck.author, LIMITS.author);
        const apiText = String(parentCheck.text ?? "").trim();
        const apiPostKey = oneLine(parentCheck.postKey, 160);
        if (!apiAuthor || !apiText || !apiPostKey) {
          parentCheck = { ok: false, unreadable: true, code: "parentUnreadable", detail: "Original comment text, author or post ID was omitted by the API; waits for a person." };
        } else {
          serverVerifiedOwnPost = true;
          fullIncomingText = apiText;
          const apiUrl = safeHttpsUrl(parentCheck.permalink);
          effectiveProposal = {
            ...proposal,
            postKey: apiPostKey,
            ...(apiUrl ? { url: apiUrl } : {}),
            author: apiAuthor,
            incomingText: clean(apiText, LIMITS.excerpt),
            ...(parentCheck.title ? { title: oneLine(parentCheck.title, LIMITS.title) } : {}),
          };
        }
      }
    }

    if (!precheck.refused && isInChrome) {
      const page = await this.deps.readAgentPage?.(by.agentId || null);
      if (!page) throw fail("Open this post on the person's computer first (noyau-browser open <url>), show the comment, then propose the answer.", 409, "noChromePage");
      parentCheck = readIncoming({ network: input.network, page, postKey: post.key, author: proposal.author, text: rawInputIncoming, own: precheck.settings.handle });
      // The safety rules read all that the page shows of the comment, not only what the agent copied.
      if (parentCheck.ok) shownIncoming = parentCheck.around;
      if (parentCheck.ok && OWN_ON_COMMENT_PAGE.has(input.network)) {
        const found = addressOfComment({ network: input.network, page, postKey: post.key, author: proposal.author, text: rawInputIncoming });
        if (!found.ok) parentCheck = found;
        else {
          isTooOld = this.isOlderThanLog(this.state(projectId), found.age);
          if (!isTooOld) effectiveProposal = { ...proposal, commentPage: { key: found.key, url: found.url } };
        }
      }
    }

    let answerCheck = null;
    if (!precheck.refused) {
      if (parentCheck && parentCheck.owned === false) {
        answerCheck = { action: "refuse", verdict: "no", code: "notOwnPost", reason: parentCheck.detail || "This post does not belong to the connected account." };
      } else if (parentCheck?.isOwnComment) {
        answerCheck = { action: "skip", verdict: "no", code: "ownComment", reason: "Comment is from our own account." };
      } else if (parentCheck && !parentCheck.ok) {
        answerCheck = { action: "escalate", verdict: "unsure", code: parentCheck.code || "parentUnreadable", reason: parentCheck.detail || "Could not verify post ownership or read the original comment from the API: waits for a person." };
      } else {
        // Always triage on the FULL untruncated incoming text so nothing after char 1500 slips through.
        const triage = classifyOwnComment({ author: bareName(effectiveProposal.network, effectiveProposal.author), ownHandle: bareName(effectiveProposal.network, precheck.settings?.handle), isBot: effectiveProposal.isBot, incomingText: shownIncoming || fullIncomingText, answerText: effectiveProposal.text });
        if (triage.action !== "check") {
          answerCheck = { ...triage, verdict: "no" };
        } else if (isTooOld) {
          // After the safety rules: "refund" tells the person more than the age of the comment.
          answerCheck = { action: "escalate", verdict: "unsure", code: OLDER_THAN_LOG.code, reason: OLDER_THAN_LOG.detail };
        } else if ((shownIncoming || fullIncomingText).length > LIMITS.excerpt) {
          answerCheck = { action: "escalate", verdict: "unsure", code: "incomingTooLong", reason: "Incoming comment is over 1500 characters; a person must review it." };
        } else if (OWN_ALONE.has(precheck.settings?.ownMode)) {
          const projectDocs = await Promise.resolve(this.deps.projectDocs?.(projectId)).catch(() => "");
          if (!this.ownAnswerChecker) {
            answerCheck = { action: "escalate", verdict: "unsure", code: "checkUnsure", reason: "No check model is configured: waits for a person." };
          } else {
            answerCheck = await this.ownAnswerChecker({
              profileId: this.deps.projectProfileId?.(projectId),
              author: effectiveProposal.author,
              ownHandle: precheck.settings?.handle || "",
              isBot: effectiveProposal.isBot,
              incomingText: shownIncoming || fullIncomingText,
              answerText: effectiveProposal.text,
              productName: this.deps.productName?.(projectId) || "",
              projectDocs: projectDocs || "",
            });
          }
        }
      }
    }

    const saved = await this.change(projectId, (state) => {
      const round = this.openRound(state, by);
      const cut = cutCard(state, proposal);
      if (cut) return cut;
      const settings = state.networks[input.network];
      const ruleRefused = checkOwnAnswerProposal({ proposal: effectiveProposal, settings, cards: state.cards, runStatus: this.runStatus(projectId), now: this.now() });
      const skipOrOwnershipRefused = !ruleRefused && (answerCheck?.action === "skip" || answerCheck?.action === "refuse")
        ? refusal(answerCheck.code, answerCheck.reason)
        : null;
      const refused = ruleRefused || skipOrOwnershipRefused;
      const escalated = !refused && answerCheck?.action === "escalate";
      const card = {
        id: newId("ca"),
        roundId: round.id,
        ...effectiveProposal,
        account: settings?.handle || "",
        mode: settings?.ownMode || "copy",
        status: refused ? "refused" : "ready",
        serverVerifiedOwnPost,
        ...(escalated ? { needsPerson: true, escalationCode: answerCheck.code, escalationReason: answerCheck.reason } : {}),
        ...(answerCheck && !refused && !escalated ? { checkVerdict: answerCheck.verdict, checkedAt: this.now() } : {}),
        ...(escalated && answerCheck.isCut ? { isCheckCut: true } : {}),
        ...(refused ? { code: refused.code, detail: refused.message } : {}),
        createdAt: this.now(),
        openedAt: null,
        decidedAt: refused ? this.now() : null,
        decidedBy: null,
      };
      state.cards.push(card);
      return card;
    });

    if (saved.status === "ready" && saved.mode === "auto" && saved.serverVerifiedOwnPost && !saved.needsPerson && saved.checkVerdict === "yes") {
      return this.trySendAuto(projectId, saved.id);
    }
    return saved;
  }

  // Crash-safe 3-phase server send: reserve slot on disk first -> call external API -> record outcome.
  assertOutgoing() {
    if (this.outgoingHeld()) throw fail("Outgoing actions are paused since a restore. Turn them on in Administration > Storage and backups.", 409, "paused");
  }

  // Supports both comments on others' posts (sender.send) and answers under own posts (sender.reply).
  async executeServerSend(projectId, cardId, { allowedModes, isAutomatic = false, by, throwOnPreSendError }) {
    this.assertOutgoing();
    const job = await this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw fail("Comment not found.", 404);
      if (card.status !== "ready") throw fail(card.status === "expired" ? "This comment expired after 48 hours." : "This comment was already handled.", 409, "handled");
      const settings = state.networks[card.network];
      const isOwn = card.kind === "ownAnswer";
      const activeMode = isOwn ? settings?.ownMode : settings?.mode;
      const isEnabled = isOwn ? settings?.ownAnswersOn : settings?.isOn;
      if (!isEnabled || !allowedModes.includes(activeMode)) throw fail("This network is not set to server-side sending.", 403, "modeNotServerSend");
      if (isAutomatic) {
        const hasConsent = isOwn ? settings.ownConsentAt : settings.autoConsentAt;
        if (!hasConsent || card.checkVerdict !== "yes" || card.needsPerson || (isOwn && !card.serverVerifiedOwnPost)) {
          throw fail("Automatic send requires prior consent, server-verified ownership and a passing check step.", 403, "autoNotCleared");
        }
      }
      if (card.fallbackCode || (card.account && !isSameName(card.network, card.account, settings.handle))) {
        throw fail("This comment was prepared for another account: review it in Copy + open or skip it.", 409, "accountChanged");
      }
      const sender = this.senders[card.network];
      if (!sender || !sender.status(projectId).connected) throw fail(`Connect ${COMMENT_NETWORKS[card.network].label} API before sending through the server.`, 409, "senderMissing");
      const now = this.now();
      const blocked = isOwn ? ownAnswerBlock({ settings, runStatus: this.runStatus(projectId), now }) : networkBlock({ settings, runStatus: this.runStatus(projectId), now });
      if (blocked) throw fail(blocked.message, 409, blocked.code);
      if (isAutomatic) {
        if (settings.autoStoppedCode) throw fail(settings.autoStoppedDetail || "Automatic sending stopped until the account or connection changes.", 409, settings.autoStoppedCode);
        if (settings.retryAfter && settings.retryAfter > now) throw fail("Waiting before trying again on this network.", 409, "retryBackoff");
      }
      const freeAt = isOwn ? nextOwnAnswerSlotAt({ network: card.network, settings, cards: state.cards, card, now }) : nextSlotAt({ network: card.network, settings, cards: state.cards, card, now });
      if (freeAt > now) throw fail("The limit of this network is reached: this comment has to wait.", 409, "wait");
      Object.assign(card, { status: "sending", openedAt: now, account: settings.handle, fallbackDetail: "" });
      return { isOwn, network: card.network, expectedHandle: settings.handle, videoId: card.postKey, parentCommentId: card.parentCommentId || "", postUrl: card.url, text: card.text };
    });

    const sender = this.senders[job.network];
    let result;
    try {
      result = job.isOwn
        ? await sender.reply({ projectId, expectedHandle: job.expectedHandle, parentCommentId: job.parentCommentId, videoId: job.videoId, postUrl: job.postUrl, text: job.text })
        : await sender.send({ projectId, expectedHandle: job.expectedHandle, videoId: job.videoId, text: job.text });
    } catch (error) {
      result = { status: "unknown", code: "unknown", detail: error?.message || "Unexpected error while sending." };
    }

    let preSendError = null;
    const settled = await this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card || card.status !== "sending") return card;
      const now = this.now();
      const settings = state.networks[card.network];
      const actor = clean(by, LIMITS.by) || "Noyau";
      if (result.status === "sent") {
        const permalink = safeHttpsUrl(result.commentUrl);
        if (settings) Object.assign(settings, { retryAfter: null, retryBackoffCount: 0, autoStoppedCode: null, autoStoppedDetail: "" });
        Object.assign(card, { status: "sent", decidedAt: now, decidedBy: actor, ...(result.commentId ? { commentId: clean(result.commentId, 120) } : {}), ...(permalink ? { commentUrl: permalink } : {}) });
        return card;
      }
      if (result.status === "refused") {
        Object.assign(card, { status: "rejected", decidedAt: now, decidedBy: actor, detail: oneLine(result.detail, LIMITS.reason) });
        if (settings) this.recordRefusal(settings, now);
        return card;
      }
      if (result.status === "failed" && RETRYABLE_SEND_CODES.has(result.code)) {
        const detail = oneLine(result.detail, LIMITS.reason);
        Object.assign(card, { status: "ready", openedAt: null, fallbackDetail: detail });
        if (settings) {
          if (STOP_AUTO_CODES.has(result.code)) {
            Object.assign(settings, { autoStoppedCode: result.code, autoStoppedDetail: detail, retryAfter: null, retryBackoffCount: 0 });
          } else if (result.code === "quotaExceeded") {
            Object.assign(settings, { retryAfter: nextYouTubeQuotaReset(now), retryBackoffCount: 0 });
          } else if (result.code === "busy" || result.code === "channelCheckFailed") {
            const count = (settings.retryBackoffCount || 0) + 1;
            const delay = Math.min(DAY_MS, BACKOFF_BASE_MS * (2 ** (count - 1)));
            Object.assign(settings, { retryBackoffCount: count, retryAfter: now + delay });
          }
        }
        preSendError = fail(detail, result.code === "handleMismatch" ? 403 : 409, result.code);
        return card;
      }
      if (result.status === "failed") {
        Object.assign(card, { status: "rejected", decidedAt: now, decidedBy: actor, detail: oneLine(result.detail, LIMITS.reason) });
        return card;
      }
      Object.assign(card, { status: "unknown", decidedAt: now, decidedBy: actor, detail: oneLine(result.detail, LIMITS.reason) || "Send could not be confirmed." });
      return card;
    });

    if (throwOnPreSendError && preSendError) throw preSendError;
    return settled;
  }

  // Owner taps "Send" on a tap-mode or auto-mode card (a person's tap never requires checkVerdict).
  async sendCard(projectId, cardId, by = "") {
    await this.executeServerSend(projectId, cardId, { allowedModes: ["tap", "auto"], isAutomatic: false, by: by || "Owner", throwOnPreSendError: true });
    return this.view(projectId);
  }

  // Automatic server send: skips quietly when waiting on spacing, backoff, stopped error, or missing sender.
  async trySendAuto(projectId, cardId) {
    if (this.outgoingHeld()) return this.state(projectId).cards.find((item) => item.id === cardId) || null;
    try {
      return await this.executeServerSend(projectId, cardId, { allowedModes: ["auto"], isAutomatic: true, by: "Noyau (automatic)", throwOnPreSendError: false });
    } catch (error) {
      if (["wait", "retryBackoff", "handleMismatch", "authExpired", "senderMissing", "paused", "off", "refusedPause", "refusedTwice", "handled"].includes(error?.code)) {
        return this.state(projectId).cards.find((item) => item.id === cardId) || null;
      }
      throw error;
    }
  }

  // Background flush: sends ready checked cards on automatic networks as their 30-minute spacing / backoff slots open.
  async flushAuto() {
    const projectIds = Object.keys(this.store.all());
    const sent = [];
    for (const projectId of projectIds) {
      if (this.runStatus(projectId) !== "active") continue;
      const state = this.state(projectId);
      const now = this.now();
      const ready = state.cards
        .filter((card) => card.status === "ready" && card.mode === "auto" && card.checkVerdict === "yes" && !card.fallbackCode && !card.needsPerson)
        .sort((a, b) => a.createdAt - b.createdAt);
      for (const card of ready) {
        const settings = state.networks[card.network];
        const isOwn = card.kind === "ownAnswer";
        const isEnabled = isOwn ? settings?.ownAnswersOn : settings?.isOn;
        const activeMode = isOwn ? settings?.ownMode : settings?.mode;
        const hasConsent = isOwn ? settings?.ownConsentAt : settings?.autoConsentAt;
        if (!isEnabled || activeMode !== "auto" || !hasConsent) continue;
        if (settings.autoStoppedCode || (settings.retryAfter && settings.retryAfter > now)) continue;
        if (isOwn ? ownAnswerBlock({ settings, runStatus: "active", now }) : networkBlock({ settings, runStatus: "active", now })) continue;
        if (!this.senders[card.network]?.status(projectId).connected) continue;
        const freeAt = isOwn ? nextOwnAnswerSlotAt({ network: card.network, settings, cards: state.cards, card, now }) : nextSlotAt({ network: card.network, settings, cards: state.cards, card, now });
        if (freeAt > now) continue;
        const outcome = await this.trySendAuto(projectId, card.id);
        if (outcome?.status === "sent") sent.push({ projectId, cardId: card.id, network: card.network, kind: card.kind || "comment" });
        break;
      }
    }
    return sent;
  }

  // Reserve one ready comment for automatic browser sending. Only allowed when the owner explicitly enabled browserAuto for this network.
  // The Chrome is held for this comment first, then the project's account is put in front: another project's comment waits its turn.
  async claimCard(projectId, cardId, by = {}) {
    this.assertOutgoing();
    let lease = null;
    let claim;
    try {
      claim = await this.change(projectId, (state) => {
        this.openRound(state, by);
        const card = state.cards.find((item) => item.id === cardId);
        if (!card) throw fail("Comment not found.", 404);
        if (card.needsPerson) throw fail("This one waits for a person.", 403, "needsPerson");
        if (card.status !== "ready") throw fail(card.status === "expired" ? "This comment expired after 48 hours." : "This comment was already handled.", 409, "handled");
        const settings = state.networks[card.network];
        const refused = claimRefusal(card, settings);
        if (refused) throw fail(refused.message, 403, refused.code);
        if (card.kind === "ownAnswer" && !this.readsAnswers(projectId, card.network)) throw fail(`Noyau cannot read a whole ${COMMENT_NETWORKS[card.network].label} page on this computer now: leave the answers in the list.`, 409, "answersUnread");
        const now = this.now();
        const blocked = this.claimBlock(projectId, state, card, now);
        if (blocked) throw fail(blocked.message, 409, blocked.code);
        if (slotOf(card, settings, state.cards, now) > now) throw fail("The limit of this network is reached: this comment has to wait.", 409, "wait");
        lease = this.leases?.take({ profileId: this.profileOf(projectId, by), network: card.network, projectId, cardId, sessionId: by.agentId || null, account: settings.handle }) || null;
        Object.assign(card, { status: "sending", mode: "browserAuto", openedAt: now, sendingBy: by.agentId || null, account: settings.handle });
        // Typed without line breaks: Enter sends on most sites.
        return { card, account: settings.handle, url: card.commentPage?.url || card.url, text: sanitizePreparedText(card.text) };
      });
    } catch (error) {
      if (lease) await this.leases.release(lease);
      throw error;
    }
    if (!lease) return claim;
    let found = null;
    try { found = await this.bringAccount(lease); } catch (error) { await this.unclaim(lease); throw error; }
    // Chosen for this comment only: the page goes on saying which account is usually in front.
    await this.noteAccount(lease, found.outcome === "match" && found.earlier ? { outcome: "otherAccount", seen: found.earlier, inSwitcher: true } : found);
    if (found.outcome === "match") {
      if (!this.leases.current(lease)?.earlier) await this.rememberEarlier(lease, found.seen);
      if (claim.card.kind === "ownAnswer") await this.proveClaim(lease, claim.card);
      return claim;
    }
    await this.unclaim(lease);
    throw fail(accountRefusal(lease, found, this.deps.hasOwnBrowser?.(lease.projectId) ? "This project's browser" : "Your browser"), 409, "accountMissing");
  }

  // Our own post, proved by the profile page of the account that is now in front, in the same Chrome that is about to answer.
  async proveClaim(lease, { id, postKey }) {
    let outcome;
    try { ({ outcome } = await this.deps.proveOwnPost({ projectId: lease.projectId, network: lease.network, handle: lease.account, postKey, sessionId: lease.sessionId })); } catch (error) { await this.unclaim(lease); throw error; }
    if (!this.leases.current(lease)) throw fail("This comment is no longer claimed: nothing is sent.", 409, "claimOver");
    await this.change(lease.projectId, (state) => {
      const card = state.cards.find((item) => item.id === id);
      const settings = state.networks[lease.network];
      // No link at all is about this computer or this site, not about this post: the network says so.
      if (settings && (outcome === "proven" || outcome === "noLinks")) settings.ownProof = { at: this.now(), outcome };
      if (card && outcome === "proven") card.serverVerifiedOwnPost = true;
      if (card && outcome === "notFound") Object.assign(card, { needsPerson: true, escalationCode: "postNotProven", escalationReason: "This post is not on the first page of the account's profile, so Noyau cannot prove that it is ours: waits for a person." });
    });
    if (outcome === "proven") return;
    await this.unclaim(lease);
    throw fail(outcome === "notFound" ? "Noyau could not prove that this post is ours: the answer waits for a person. Go on with the next one."
      : outcome === "noLinks" ? "The profile page shows no address here, so Noyau cannot prove that a post is ours: leave the answers in the list."
      : "The profile page could not be read: leave this answer in the list and go on with the next one.", 409, outcome === "notFound" ? "postNotProven" : "proofUnread");
  }

  claimBlock(projectId, state, card, now) {
    const input = { settings: state.networks[card.network], runStatus: this.runStatus(projectId), now };
    return card.kind === "ownAnswer" ? ownAnswerBlock(input) : networkBlock(input) || (card.community ? communityBlock(state.communities[card.community], now) : null);
  }

  profileOf(projectId, by = {}) {
    return String(by.profileId || this.deps.projectProfileId?.(projectId) || "");
  }

  // The earlier account is written down before anything is clicked: a crash in the middle still knows what to give back.
  bringAccount(lease) {
    return this.deps.useAccount({ projectId: lease.projectId, network: lease.network, wanted: lease.account, sessionId: lease.sessionId, canSwitch: Boolean(this.state(lease.projectId).networks[lease.network]?.switchConsentAt), remember: (handle) => this.rememberEarlier(lease, handle) });
  }

  // front: the account Chrome shows. If a stopped agent had put it there, the one to give back is the one it found.
  async rememberEarlier(lease, front) {
    const { left } = this.leases.current(lease) || {};
    const earlier = left && isSameName(lease.network, front, left.account) ? left.earlier : isSameName(lease.network, front, lease.account) ? "" : front;
    await this.leases.update(lease, { earlier, left: null });
  }

  // What was seen also tells the page whether this network is ready.
  noteAccount(lease, { outcome, seen = "", inSwitcher = false }) {
    return this.change(lease.projectId, (state) => {
      const settings = state.networks[lease.network];
      if (settings && isSameName(lease.network, settings.handle, lease.account)) settings.accountCheck = { at: this.now(), handle: settings.handle, outcome, seen: oneLine(seen, LIMITS.handle), inSwitcher: Boolean(inSwitcher) };
    });
  }

  // Nothing was typed: the comment goes back to the list as it was, and its place of the day with it.
  async unclaim(lease) {
    await this.change(lease.projectId, (state) => {
      const card = state.cards.find((item) => item.id === lease.cardId);
      if (card?.status === "sending" && card.sendingBy === lease.sessionId) Object.assign(card, { status: "ready", openedAt: null, sendingBy: null });
    });
    await this.endLease(lease);
  }

  // Gives the earlier account back, then lets the next comment in. When it cannot, the next one still knows which account was there.
  async endLease(lease) {
    const current = this.leases?.current(lease);
    if (!current) return;
    let restored = true;
    if (current.earlier && !isSameName(lease.network, current.earlier, lease.account)) {
      await this.leases.update(lease, { isStopped: true, touchedAt: this.now() });
      restored = await this.deps.useAccount({ projectId: lease.projectId, network: lease.network, wanted: current.earlier, from: lease.account, sessionId: lease.sessionId }).then(({ outcome }) => outcome === "match", () => false);
    }
    await this.leases.release(lease, { restored });
  }

  // Read again by the server, in the browser: once before the text is typed, once before it is sent. Never what the agent says it saw.
  async checkClaim(projectId, cardId, by = {}) {
    const lease = this.leases?.forCard(cardId);
    if (!lease || lease.projectId !== projectId || lease.sessionId !== (by.agentId || null) || !this.leases.isLive(lease)) throw fail("This comment is no longer claimed: nothing is sent.", 409, "claimOver");
    const stop = async (message, code) => { await this.leases.update(lease, { isStopped: true, checkedAt: null }); throw fail(`${message} Nothing is sent. Run: node scripts/noyau-comments.mjs result ${cardId} notSent`, 409, code); };
    const state = this.state(projectId);
    const settings = state.networks[lease.network];
    if (lease.isStopped) return stop("The account changed.", "accountStopped");
    const card = state.cards.find((item) => item.id === cardId);
    if (!card || claimRefusal(card, settings) || (card.kind === "ownAnswer" && !card.serverVerifiedOwnPost) || !isSameName(lease.network, settings.handle, lease.account)) return stop("The person changed this network.", "consentGone");
    const blocked = this.claimBlock(projectId, state, card, this.now());
    if (blocked) return stop(blocked.message, blocked.code);
    if (card.kind === "ownAnswer") {
      const changed = await this.readClaimedComment(lease, card, settings.handle);
      if (changed) {
        await this.change(projectId, (current) => { const held = current.cards.find((item) => item.id === cardId); if (held) Object.assign(held, { needsPerson: true, escalationCode: changed.code, escalationReason: changed.reason }); });
        return stop(changed.reason, changed.code);
      }
    }
    const own = await this.deps.readAccount({ projectId, network: lease.network, sessionId: lease.sessionId });
    if (own.state === "unreadable") throw fail("The page does not show which account is signed in: nothing may be typed or sent. Read the page and try again, or give up with result notSent.", 409, "accountUnreadable");
    const isSame = own.state === "signedIn" && isSameName(lease.network, own.handle, lease.account);
    if (!isSame) await this.noteAccount(lease, { outcome: own.state === "signedIn" ? "otherAccount" : "signedOut", seen: own.handle || "" });
    if (!isSame) return stop(own.state === "signedIn" ? `Your browser is now signed in as ${own.handle}, not ${lease.account}.` : `Your browser is signed out of ${lease.network}.`, "accountStopped");
    if (!await this.leases.update(lease, { checkedAt: this.now(), touchedAt: this.now() })) throw fail("This comment is no longer claimed: nothing is sent.", 409, "claimOver");
    return { cardId, account: lease.account, isRight: true };
  }

  // Whether some answers under our own posts leave from the person's computer by themselves.
  answersAlone(projectId) { return Object.values(this.store.get(projectId)?.networks || {}).some((settings) => settings.ownAnswersOn && settings.ownMode === "browserAuto" && settings.ownConsentAt); }

  // Whether this computer reads the pages of this network to their end now: on the screen, or in a Chrome already connected.
  readsAnswers(projectId, network) { return OWN_ON_COMPUTER.has(network) && Boolean(this.deps.readsComments?.(projectId, network)); }

  // Written before the press, so that no restart or takeover ever offers this answer again.
  notePress(projectId, cardId, isPressed) {
    return this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (card?.status !== "sending") throw fail("This answer is no longer being sent: nothing is sent.", 409, "claimOver");
      card.pressedAt = isPressed ? this.now() : null;
    });
  }

  // Without a claim, the agent of the comments only reads the sites where our answers go: a stopped or unproven one may still be in the box there.
  // A comment the person sends themselves is typed by that agent under its own guard.
  // -> those networks.
  readsOnly({ projectId, sessionId }) {
    if (!sessionId || !projectId) return [];
    const state = this.state(projectId);
    if (!state.rounds.some((round) => round.agentId === sessionId) || this.sendGuard?.forSession(sessionId)) return [];
    return Object.entries(state.networks).filter(([, settings]) => settings.ownAnswersOn && settings.ownMode === "browserAuto" && settings.ownConsentAt).map(([network]) => network);
  }

  // What the server saw, before what the agent says: "sent" needs our answer on the page, and after the press nothing goes back to the list.
  async provenOutcome(card, lease, { outcome, detail }) {
    if (card?.kind !== "ownAnswer" || card.status !== "sending" || card.mode !== "browserAuto") return { outcome, detail };
    if (!card.pressedAt) {
      if (outcome === "sent") throw fail("The publish button was not pressed for this answer: report notSent.", 409, "notPressed");
      return { outcome, detail };
    }
    if (lease && await Promise.resolve(this.deps.showsAnswer?.(lease)).catch(() => false)) return { outcome: "sent", detail };
    if (outcome === "refused") return { outcome, detail };
    return { outcome: "unknown", detail: "Publish was pressed, and the answer does not show on the page yet: look at the post before you send it again." };
  }

  // Answers under our own posts need the whole page, line by line: this agent, at this address, is doing that work now.
  // Before a claim, the pages of our own posts while its round is open; after it, the site of the claimed answer. Never another comment's.
  answersOwnPosts({ projectId, sessionId, url }) {
    if (!sessionId || !projectId || this.runStatus(projectId) !== "active") return false;
    const state = this.state(projectId);
    const isOnComputer = (settings) => Boolean(settings?.ownAnswersOn && settings.ownMode === "browserAuto" && settings.ownConsentAt);
    const lease = this.leases?.forSession(sessionId);
    if (lease) return isOnNetwork(lease.network, url) && isOnComputer(state.networks[lease.network]) && state.cards.find(({ id }) => id === lease.cardId)?.kind === "ownAnswer";
    if (!state.rounds.some((round) => !round.endedAt && round.agentId === sessionId)) return false;
    return Object.entries(state.networks).some(([network, settings]) => isOnComputer(settings) && mayBeOwnPage(network, url, settings.handle));
  }

  // Up to two days can pass since the answer was written: the comment is read again on the page that is about to receive it.
  // -> null when nothing changed, else why it waits for a person.
  async readClaimedComment(lease, card, handle) {
    const page = await this.deps.readAgentPage?.(lease.sessionId);
    const found = page ? readClaimed({ network: card.network, page, card, own: handle, box: lease.isOpened ? { answer: sanitizePreparedText(card.text) } : null }) : null;
    if (!found || found.code === "otherPage") throw fail("Open the post on the person's computer and show the comment first, then read the account again. Nothing may be typed before.", 409, "noChromePage");
    if (!found.ok) return { code: found.code, reason: found.detail };
    if (card.commentPage && this.isOlderThanLog(this.state(lease.projectId), found.age)) return { code: OLDER_THAN_LOG.code, reason: OLDER_THAN_LOG.detail };
    const { action, code, reason } = classifyOwnComment({ author: card.author, ownHandle: handle, incomingText: found.around, answerText: card.text });
    return action === "check" ? null : { code, reason };
  }

  // An agent that stopped in the middle: the earlier account comes back without waiting for the next comment.
  async recoverLeases() {
    for (const left of this.leases?.abandoned() || []) {
      if (!this.deps.canRestoreAlone?.(left.profileId)) continue;
      const lease = this.leases.takeBack(left);
      if (lease) await this.endLease(lease);
    }
  }

  // Record the outcome of an automatic browser send. Captchas and unsubmitted attempts fall back to Copy + open; refusals trigger the 48h rest.
  async reportSend(projectId, cardId, { outcome, detail = "", commentUrl = "" } = {}, by = {}) {
    if (!AGENT_OUTCOMES.has(outcome)) throw fail("Expected: sent, notSent, refused, captcha or unknown.");
    const lease = this.leases?.forCard(cardId) || null;
    const asked = this.state(projectId).cards.find((item) => item.id === cardId);
    if (asked?.sendingBy === (by.agentId || null)) ({ outcome, detail } = await this.provenOutcome(asked, lease, { outcome, detail }));
    const settled = await this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw fail("Comment not found.", 404);
      if (card.status !== "sending") throw fail("This comment is not being sent right now.", 409, "handled");
      if (card.sendingBy !== (by.agentId || null)) throw fail("Another agent claimed this comment.", 403, "wrongAgent");
      const now = this.now();
      const note = oneLine(detail, LIMITS.reason);
      const actor = clean(by.name, LIMITS.by) || "Agent (browser)";
      // Pressed while this was being decided.
      if (card.kind === "ownAnswer" && card.pressedAt && (outcome === "notSent" || outcome === "captcha")) outcome = "unknown";
      if (outcome === "notSent" && lease?.stoppedBy === "person") {
        return Object.assign(card, { status: "ready", mode: "copy", openedAt: null, sendingBy: null, fallbackCode: "stoppedByPerson", fallbackDetail: "You stopped it: nothing was sent." });
      }
      // Another account was in front: the comment is as good as before, and waits for its own account.
      if (outcome === "notSent" && lease?.isStopped) return Object.assign(card, { status: "ready", openedAt: null, sendingBy: null });
      if (outcome === "captcha" || outcome === "notSent") {
        Object.assign(card, {
          status: "ready", mode: "copy", openedAt: null, sendingBy: null, fallbackCode: outcome,
          fallbackDetail: note || (outcome === "captcha" ? "Captcha or sign-in check stopped automatic sending." : "Could not send automatically."),
        });
        return card;
      }
      if (outcome === "sent") {
        const permalink = safeHttpsUrl(commentUrl);
        Object.assign(card, { status: "sent", sendingBy: null, decidedAt: now, decidedBy: actor, ...(note ? { detail: note } : {}), ...(permalink ? { commentUrl: permalink } : {}) });
        return card;
      }
      if (outcome === "refused") {
        Object.assign(card, { status: "rejected", sendingBy: null, decidedAt: now, decidedBy: actor, ...(note ? { detail: note } : {}) });
        if (state.networks[card.network]) this.recordRefusal(state.networks[card.network], now);
        return card;
      }
      Object.assign(card, { status: "unknown", sendingBy: null, decidedAt: now, decidedBy: actor, detail: note || "Send could not be confirmed on the page." });
      return card;
    });
    if (lease) await this.endLease(lease);
    return settled;
  }

  // Lists recent incoming comments on the project's own posts via each connected official API (returns authoritative API IDs).
  async listIncoming(projectId, { network = "" } = {}) {
    const state = this.state(projectId);
    const runStatus = this.runStatus(projectId);
    if (runStatus !== "active") throw fail("The playbook is paused or not running.", 409, "paused");
    const targetNetworks = network
      ? [this.network(network) && network]
      : Object.keys(COMMENT_NETWORKS).filter((id) => state.networks[id]?.ownAnswersOn);
    const items = [];
    const errors = [];
    // Read by the agent in Chrome: it opens these pages itself, and the server reads each comment again when an answer is proposed.
    const browser = [];
    for (const id of targetNetworks) {
      const settings = state.networks[id];
      if (!settings?.ownAnswersOn) continue;
      if (settings.ownMode === "browserAuto") { browser.push({ network: id, account: settings.handle, pages: profilePagesOf(id, settings.handle) }); continue; }
      const sender = this.senders[id];
      if (!sender?.listRecentOwnComments || !sender.status(projectId).connected) continue;
      const answered = new Set(state.cards.filter((c) => c.kind === "ownAnswer" && c.network === id && c.status !== "refused").map((c) => c.parentCommentId));
      const res = await sender.listRecentOwnComments({ projectId, expectedHandle: settings.handle });
      if (!res?.ok) {
        errors.push({ network: id, code: res?.code || "listFailed", detail: res?.detail || "Could not read comments." });
        continue;
      }
      for (const item of res.items || []) {
        if (!item.parentCommentId || answered.has(item.parentCommentId)) continue;
        items.push({ network: id, ...item });
      }
    }
    return { items, errors, browser };
  }

  // Reserve a ready comment for "Prepared in the browser": activates the server send guard so the agent can only type, never send.
  // Refuses (409) whenever this card OR this session already holds a locked or unclosed guard (whoever asks).
  async prepareCard(projectId, cardId, by = {}) {
    const sessionId = by.agentId || null;
    const existingForCard = this.sendGuard?.forCard(cardId) || null;
    if (existingForCard && (existingForCard.state === "locked" || existingForCard.settledUnclosed)) {
      throw fail("Send guard: this comment still has an unclosed browser tab. Ask the person to confirm the tab is closed first.", 409, "sendGuardAlreadyLocked");
    }
    const existing = sessionId ? this.sendGuard?.forSession(sessionId) : null;
    let replaceExistingClosed = false;
    if (existing) {
      if (existing.state === "locked" || existing.settledUnclosed) {
        throw fail("Send guard: this agent already has a locked prepared comment waiting for the person to click Send.", 409, "sendGuardAlreadyLocked");
      }
      const closed = this.deps.closeAgentBrowser
        ? await Promise.resolve(this.deps.closeAgentBrowser(sessionId, { browserKind: existing.browserKind || "unknown" })).catch(() => false)
        : false;
      replaceExistingClosed = closed === true || closed?.closed === true;
      if (!replaceExistingClosed) {
        throw fail("Send guard: close the previous browser tab before preparing another comment.", 409, "sendGuardCloseRequired");
      }
    }
    return this.change(projectId, (state) => {
      this.openRound(state, by);
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw fail("Comment not found.", 404);
      if (card.kind === "ownAnswer" || card.needsPerson) throw fail("Own-post answers and escalated cards cannot use prepared browser mode.", 403, "ownAnswerNotBrowser");
      if (card.preparedTabUnclosed) {
        throw fail("Send guard: this comment still has an unclosed browser tab. Ask the person to confirm the tab is closed first.", 409, "sendGuardAlreadyLocked");
      }
      if (card.status !== "ready") throw fail(card.status === "expired" ? "This comment expired after 48 hours." : "This comment was already handled.", 409, "handled");
      const settings = state.networks[card.network];
      if (settings?.mode !== "browser" || card.fallbackCode || (card.account && !isSameName(card.network, card.account, settings.handle))) {
        throw fail("This network is not set to prepared browser mode.", 403, "modeNotBrowser");
      }
      const now = this.now();
      const blocked = networkBlock({ settings, runStatus: this.runStatus(projectId), now });
      if (blocked) throw fail(blocked.message, 409, blocked.code);
      const freeAt = nextSlotAt({ network: card.network, settings, cards: state.cards, card, now });
      if (freeAt > now) throw fail("The limit of this network is reached: this comment has to wait.", 409, "wait");
      const preparedText = sanitizePreparedText(card.text);
      const profileId = this.profileOf(projectId, by);
      if (this.leases?.active(profileId, card.network)) throw fail("Another comment is using this site in the same browser: this one waits, and stays in the list.", 409, "accountBusy");
      // Re-check inside serial lock in case another request locked the card or session concurrently.
      const currentCardGuard = this.sendGuard?.forCard(cardId) || null;
      if (currentCardGuard && (currentCardGuard.state === "locked" || currentCardGuard.settledUnclosed)) {
        throw fail("Send guard: this comment still has an unclosed browser tab.", 409, "sendGuardAlreadyLocked");
      }
      const currentExisting = sessionId ? this.sendGuard?.forSession(sessionId) : null;
      if (currentExisting) {
        if (currentExisting.state === "locked" || currentExisting.settledUnclosed) {
          throw fail("Send guard: this agent already has a locked prepared comment waiting for the person to click Send.", 409, "sendGuardAlreadyLocked");
        }
        const prevCard = state.cards.find((item) => item.id === currentExisting.cardId);
        if (prevCard && prevCard.id !== card.id && prevCard.status === "prepared") {
          Object.assign(prevCard, { status: "ready", openedAt: null, sendingBy: null, preparedReady: false, preparedLocked: false, preparedLockedAt: null, preparedBrowserKind: null });
        }
      }
      this.sendGuard?.openPrepared({ cardId: card.id, projectId, profileId, sessionId, network: card.network, postUrl: card.url, text: preparedText, replaceExistingClosed });
      Object.assign(card, { status: "prepared", mode: "browser", openedAt: now, sendingBy: sessionId, account: settings.handle, preparedReady: false, preparedLocked: false, preparedLockedAt: null, preparedBrowserKind: "unknown", preparedTabUnclosed: false, preparedSendingBy: null, preparedProfileId: profileId, preparedText });
      return { card, account: settings.handle, url: card.url, text: preparedText };
    });
  }

  // Updates a prepared card after typing, on captcha/sign-in fallback, or on server-verified non-editable page confirmation.
  // Never trusts page text supplied by the agent, and closes the tab before releasing a locked guard on captcha/notSent.
  async finishPrepare(projectId, cardId, { outcome, detail = "" } = {}, by = {}) {
    if (!PREPARE_OUTCOMES.has(outcome)) throw fail("Expected: ready, confirm, captcha or notSent.");
    const peek = await this.serial(projectId, () => {
      const state = this.state(projectId);
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw fail("Comment not found.", 404);
      if (card.status !== "prepared") throw fail("This comment is not prepared in the browser.", 409, "handled");
      if (card.sendingBy !== (by.agentId || null)) throw fail("Another agent prepared this comment.", 403, "wrongAgent");
      const guard = this.sendGuard?.forCard(card.id) || null;
      return { card, isLocked: Boolean(card.preparedLocked || guard?.state === "locked"), browserKind: card.preparedBrowserKind || guard?.browserKind || "unknown", sendingBy: card.sendingBy || by.agentId || null };
    });

    if (outcome === "ready") {
      return this.change(projectId, (state) => {
        const card = state.cards.find((item) => item.id === cardId);
        if (!card || card.status !== "prepared") throw fail("This comment is not prepared in the browser.", 409, "handled");
        Object.assign(card, { preparedReady: true });
        return card;
      });
    }

    if (outcome === "confirm") {
      if (!peek.isLocked) return { ...peek.card, confirmed: false, askPerson: true };
      const pageData = this.deps.readNonEditablePageText
        ? await Promise.resolve(this.deps.readNonEditablePageText(peek.sendingBy)).catch(() => null)
        : null;
      const pageText = typeof pageData === "string" ? pageData : String(pageData?.text || "");
      const pageUrl = typeof pageData === "object" && pageData ? String(pageData.url || "") : "";
      const found = Boolean(
        pageText && (
          this.sendGuard
            ? this.sendGuard.confirmFromPage(cardId, pageText, pageUrl).found
            : pageText.replace(/\s+/g, " ").includes(sanitizePreparedText(peek.card.text))
        )
      );
      if (!found) return { ...peek.card, confirmed: false, askPerson: true };
      return this.change(projectId, (state) => {
        const card = state.cards.find((item) => item.id === cardId);
        if (!card || card.status !== "prepared") throw fail("This comment is not prepared in the browser.", 409, "handled");
        if (card.sendingBy !== (by.agentId || null)) throw fail("Another agent prepared this comment.", 403, "wrongAgent");
        this.sendGuard?.release(card.id);
        Object.assign(card, { status: "sent", sendingBy: null, preparedLocked: false, preparedLockedAt: null, preparedBrowserKind: null, preparedTabUnclosed: false, preparedSendingBy: null, decidedAt: this.now(), decidedBy: "Person (browser)" });
        return { ...card, confirmed: true };
      });
    }

    // captcha or notSent: once typed, the server must close the tab FIRST before lifting the lock.
    // Only a server-owned Chromium browser counts as closed when absent; for the person's Chrome, only the person can lift the lock.
    if (peek.isLocked) {
      const closed = this.deps.closeAgentBrowser
        ? await Promise.resolve(this.deps.closeAgentBrowser(peek.sendingBy, { browserKind: peek.browserKind })).catch(() => false)
        : false;
      const isClosed = closed === true || closed?.closed === true;
      if (!isClosed) {
        throw fail("Send guard: the browser tab must be closed by the server before lifting the lock on a typed comment. Ask the person to confirm the tab is closed.", 409, "sendGuardCloseRequired");
      }
    } else if (this.deps.closeAgentBrowser && peek.sendingBy) {
      await Promise.resolve(this.deps.closeAgentBrowser(peek.sendingBy, { browserKind: peek.browserKind })).catch(() => {});
    }

    return this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card || card.status !== "prepared") throw fail("This comment is not prepared in the browser.", 409, "handled");
      if (card.sendingBy !== (by.agentId || null)) throw fail("Another agent prepared this comment.", 403, "wrongAgent");
      const note = oneLine(detail, LIMITS.reason);
      this.sendGuard?.release(card.id);
      Object.assign(card, {
        status: "ready", mode: "copy", openedAt: null, sendingBy: null, preparedReady: false, preparedLocked: false, preparedLockedAt: null, preparedBrowserKind: null, preparedTabUnclosed: false, preparedSendingBy: null, fallbackCode: outcome,
        fallbackDetail: note || (outcome === "captcha" ? "Captcha or sign-in check stopped browser preparation." : "Could not prepare in the browser."),
      });
      return card;
    });
  }

  // --- A person's actions on a card ---

  changeCard(projectId, cardId, statuses, work) {
    return this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw fail("Comment not found.", 404);
      if (!statuses.includes(card.status)) throw fail(card.status === "expired" ? "This comment expired after 48 hours." : "This comment was already handled.", 409, "handled");
      work(card, state);
    }).then(() => this.view(projectId));
  }

  editCard(projectId, cardId, value) {
    return this.changeCard(projectId, cardId, ["ready"], (card, state) => {
      const text = clean(value, LIMITS.text);
      if (card.kind === "ownAnswer") {
        const refused = checkOwnAnswerText({ network: card.network, text });
        if (refused) throw fail(refused.message, 400, refused.code);
        // Keep needsPerson intact on escalated cards; clear checkVerdict so edited text never leaves automatically unchecked.
        if (text !== card.text) Object.assign(card, { originalText: card.originalText || card.text, text, isEdited: true, checkVerdict: null, checkedAt: null });
        return;
      }
      const productName = this.deps.productName?.(projectId) || "";
      const refused = checkText({ network: card.network, text, cards: state.cards, productName, disclosure: card.disclosure, exceptId: card.id });
      // A person may introduce themselves in their own words; on Reddit, or when the product is named, the sentence stays.
      if (refused) throw fail(refused.code === "disclosure" && card.disclosure ? `Keep the sentence that says who writes: "${card.disclosure}".` : refused.message, 400, refused.code);
      // An edit clears any prior automatic check verdict so edited text never leaves unchecked in automatic mode.
      if (text !== card.text) Object.assign(card, { originalText: card.originalText || card.text, text, isEdited: true, checkVerdict: null, checkedAt: null });
    });
  }

  // Taking the slot before the person leaves for the site: two tabs, or two people, cannot both pass the limit.
  // `anyway`: the person posts by hand before the spacing ends. The comment takes its slot all the same, so the next ones are spaced from it.
  openCard(projectId, cardId, { anyway = false } = {}) {
    return this.changeCard(projectId, cardId, ["ready"], (card, state) => {
      const now = this.now();
      const settings = state.networks[card.network];
      const isOwn = card.kind === "ownAnswer";
      const blocked = isOwn
        ? ownAnswerBlock({ settings, runStatus: this.runStatus(projectId), now })
        : (networkBlock({ settings, runStatus: this.runStatus(projectId), now }) || (card.community ? communityBlock(state.communities[card.community], now) : null));
      if (blocked) throw fail(blocked.message, 409, blocked.code);
      const freeAt = isOwn
        ? nextOwnAnswerSlotAt({ network: card.network, settings, cards: state.cards, card, now })
        : nextSlotAt({ network: card.network, settings, cards: state.cards, card, now, withoutSpacing: anyway === true && isByHand(card) });
      if (freeAt > now) throw fail("The limit of this network is reached: this comment has to wait.", 409, "wait");
      Object.assign(card, { status: "opened", openedAt: now, account: card.account || settings.handle });
    });
  }

  async settleCard(projectId, cardId, outcome, by = "") {
    if (!Object.hasOwn(OUTCOMES, outcome)) throw fail("Expected: sent, notSent or refused.");
    const peek = await this.serial(projectId, () => {
      const card = this.state(projectId).cards.find((item) => item.id === cardId);
      if (!card) throw fail("Comment not found.", 404);
      if (!["opened", "prepared"].includes(card.status)) throw fail(card.status === "expired" ? "This comment expired after 48 hours." : "This comment was already handled.", 409, "handled");
      const guard = this.sendGuard?.forCard(card.id) || null;
      return { status: card.status, sendingBy: card.sendingBy || guard?.sessionId || null, isLocked: Boolean(card.preparedLocked || guard?.state === "locked"), browserKind: card.preparedBrowserKind || guard?.browserKind || "unknown" };
    });

    // For prepared cards settled as notSent or refused, close the browser tab BEFORE lifting a locked guard.
    // If the server cannot close the tab (for example the person's own Chrome), keep the session locked until the person confirms it is closed.
    let keepLocked = false;
    if (peek.status === "prepared" && (outcome === "notSent" || outcome === "refused")) {
      const closed = this.deps.closeAgentBrowser && peek.sendingBy
        ? await Promise.resolve(this.deps.closeAgentBrowser(peek.sendingBy, { browserKind: peek.browserKind })).catch(() => false)
        : false;
      const isClosed = closed === true || closed?.closed === true;
      if (!isClosed && peek.isLocked) keepLocked = true;
    }

    return this.changeCard(projectId, cardId, ["opened", "prepared"], (card, state) => {
      const now = this.now();
      const prevSession = card.sendingBy || peek.sendingBy || null;
      if (keepLocked) {
        this.sendGuard?.keepLockedUntilClosed?.(card.id);
      } else {
        this.sendGuard?.release(card.id);
      }
      if (outcome === "notSent") {
        return Object.assign(card, {
          status: "ready", openedAt: null, sendingBy: null, preparedReady: false,
          preparedLocked: keepLocked, preparedLockedAt: keepLocked ? card.preparedLockedAt : null,
          preparedBrowserKind: keepLocked ? peek.browserKind : null,
          preparedTabUnclosed: keepLocked, preparedSendingBy: keepLocked ? prevSession : null,
        });
      }
      Object.assign(card, {
        status: OUTCOMES[outcome], sendingBy: null,
        preparedLocked: keepLocked, preparedLockedAt: keepLocked ? card.preparedLockedAt : null,
        preparedBrowserKind: keepLocked ? peek.browserKind : null,
        preparedTabUnclosed: keepLocked, preparedSendingBy: keepLocked ? prevSession : null,
        decidedAt: now, decidedBy: clean(by, LIMITS.by),
      });
      if (outcome === "refused") this.recordRefusal(state.networks[card.network], now);
    });
  }

  // Owner-only way out: the person confirms they closed the browser tab holding the draft, lifting the lock cleanly on disk and in memory.
  async confirmTabClosed(projectId, cardId) {
    await this.change(projectId, (state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw fail("Comment not found.", 404);
      const guard = this.sendGuard?.forCard(card.id) || null;
      if (!card.preparedTabUnclosed && !card.preparedLocked && card.status !== "prepared" && !guard) {
        throw fail("This comment does not have a locked browser tab.", 409, "noLockedTab");
      }
      this.sendGuard?.release(card.id);
      Object.assign(card, {
        preparedTabUnclosed: false,
        preparedSendingBy: null,
        preparedLocked: false,
        preparedLockedAt: null,
        preparedBrowserKind: null,
      });
      if (card.status === "prepared") {
        Object.assign(card, { status: "ready", openedAt: null, sendingBy: null, preparedReady: false });
      }
    });
    return this.view(projectId);
  }

  // First refusal: 48 hours of rest. A second one within 30 days waits for a person.
  recordRefusal(settings, now) {
    settings.refusals = [...settings.refusals.filter((at) => now - at < 30 * DAY_MS), now];
    if (settings.refusals.length > 1) settings.needsPerson = true;
    settings.pausedUntil = now + REFUSAL_PAUSE_MS;
  }

  skipCard(projectId, cardId, by = "") {
    return this.changeCard(projectId, cardId, ["ready"], (card) => { Object.assign(card, { status: "skipped", decidedAt: this.now(), decidedBy: clean(by, LIMITS.by) }); });
  }

  // --- Reading ---

  // What the playbook's setup steps wait for (detect.comments).
  facts(projectId) {
    const state = this.state(projectId);
    return { network: Object.values(state.networks).some((network) => network.isOn || network.ownAnswersOn), topics: state.topics.length > 0, round: state.rounds.some((round) => round.endedAt && !round.isInterrupted) };
  }

  waiting(projectId) {
    return this.state(projectId).cards.filter((card) => card.status === "ready" || card.status === "opened" || card.status === "prepared").length;
  }

  // What the last round did on each network: the page says why nothing waits.
  roundReport(state, round) {
    if (!round) return null;
    const cards = state.cards.filter((card) => card.roundId === round.id);
    const networks = Object.fromEntries(Object.keys(COMMENT_NETWORKS).map((id) => {
      const mine = cards.filter((card) => card.network === id);
      const refused = mine.filter((card) => card.status === "refused");
      return [id, { sent: mine.filter((card) => card.status === "sent").length, waiting: mine.filter((card) => ["ready", "opened", "prepared", "sending"].includes(card.status)).length, refused: refused.length, refusal: refused.at(-1)?.detail || "", note: round.notes?.[id] || "" }];
    }));
    return { ...round, networks };
  }

  view(projectId) {
    const state = this.state(projectId);
    const now = this.now();
    const runStatus = this.runStatus(projectId);
    const chromeWay = this.deps.chromeWay?.(projectId) || null;
    const computerMissing = chromeWay ? null : this.missingFor(projectId);
    const screenMissing = computerMissing || (chromeWay === "extension" ? this.deps.computerMissing?.(projectId) || null : null);
    const networks = Object.entries(COMMENT_NETWORKS).map(([id, offered]) => {
      const settings = state.networks[id] || { isOn: false, handle: "", mode: "copy", dailyMax: defaultDailyMax(id), browserAutoConfirmedAt: null, browserConfirmedAt: null, autoConsentAt: null, ownAnswersOn: false, ownMode: "copy", ownDailyMax: OWN_ANSWER_DEFAULT, ownConsentAt: null };
      const blocked = (settings.isOn || settings.ownAnswersOn) && runStatus === "active" ? (settings.isOn ? networkBlock({ settings, runStatus, now }) : ownAnswerBlock({ settings, runStatus, now })) : null;
      const sentTodayComments = state.cards.filter((card) => card.network === id && card.kind !== "ownAnswer" && card.status === "sent" && now - (card.decidedAt || card.openedAt || 0) < DAY_MS).length;
      const sentTodayOwn = state.cards.filter((card) => card.network === id && card.kind === "ownAnswer" && card.status === "sent" && now - (card.decidedAt || card.openedAt || 0) < DAY_MS).length;
      return {
        id, label: offered.label,
        modes: offered.modes.filter((mode) => this.readyModes.includes(mode)),
        ownModes: offered.ownModes || [],
        isOwnOnComputer: OWN_ON_COMPUTER.has(id),
        isOn: settings.isOn, handle: settings.handle, mode: settings.mode,
        movedToHand: Boolean(settings.movedToHand),
        browserAutoConfirmedAt: settings.browserAutoConfirmedAt || null,
        browserConfirmedAt: settings.browserConfirmedAt || null,
        autoConsentAt: settings.autoConsentAt || null,
        switchConsentAt: settings.switchConsentAt || null,
        dailyMax: dailyMaxOf(id, settings),
        adviceDailyMax: adviceDailyMax(id),
        mostBySpacing: MOST_BY_SPACING,
        consentLimit: finite(consentLimitOf(id, settings)),
        sentTodayComments,
        ownAnswersOn: Boolean(settings.ownAnswersOn),
        ownMode: settings.ownMode || "copy",
        ownConsentAt: settings.ownConsentAt || null,
        ownDailyMax: ownDailyMaxOf(settings),
        ownAdviceDailyMax: OWN_ANSWER_ADVICE,
        ownConsentLimit: finite(ownConsentLimitOf(settings)),
        sentTodayOwn,
        blocked: blocked ? { code: blocked.code, until: blocked.until || null } : null,
        setup: setupOf({ network: id, settings: this.deps.hasOwnBrowser?.(projectId) ? { ...settings, switchConsentAt: null } : settings, sender: this.senders[id]?.status(projectId) || null, runStatus, missing: computerMissing, screenMissing, readsComments: this.readsAnswers(projectId, id), readingNeeds: this.deps.readingNeeds?.() || null, noCheckModel: this.deps.checkModelDown?.(projectId) || false, hasReadKey: this.readKeys.get(projectId)?.has(id) || false, now }),
      };
    });
    const senderStatus = (id) => this.senders[id]?.status(projectId) || { connected: false, channelId: "", accountId: "", handle: "", title: "", updatedAt: null, notTriedOnRealService: ["facebook", "threads", "tiktok"].includes(id) };
    const senders = {
      youtube: senderStatus("youtube"),
      instagram: senderStatus("instagram"),
      facebook: senderStatus("facebook"),
      threads: senderStatus("threads"),
      tiktok: senderStatus("tiktok"),
    };
    const queue = state.cards.filter((card) => card.status === "ready" || card.status === "opened" || card.status === "prepared" || card.status === "sending").map((card) => {
      const settings = state.networks[card.network];
      const isOwn = card.kind === "ownAnswer";
      const needsSender = (card.mode === "tap" || card.mode === "auto") && !this.senders[card.network]?.status(projectId).connected;
      const blocked = (isOwn ? ownAnswerBlock({ settings, runStatus, now }) : networkBlock({ settings, runStatus, now })) || (!isOwn && card.community ? communityBlock(state.communities[card.community], now) : null) || (needsSender ? refusal("senderMissing", `Connect ${COMMENT_NETWORKS[card.network].label} API to send through the server.`) : null);
      const slot = { network: card.network, settings, cards: state.cards, card, now };
      const { at: freeAt, reason } = !settings ? { at: 0 } : isOwn ? { at: nextOwnAnswerSlotAt(slot), reason: "daily" } : nextSlot(slot);
      const canPostAnyway = reason === "spacing" && isByHand(card) && nextSlotAt({ ...slot, withoutSpacing: true }) <= now;
      const wait = blocked ? { code: blocked.code, until: blocked.until || null } : freeAt > now ? refusal("wait", "", { until: freeAt, reason, canPostAnyway }) : null;
      return { ...card, expiresAt: (card.openedAt || card.createdAt) + CARD_LIFE_MS, wait: card.status === "ready" && wait ? { code: wait.code, until: wait.until || null, ...(wait.reason ? { reason: wait.reason, canPostAnyway: wait.canPostAnyway } : {}) } : null };
    });
    const lockedTabs = state.cards
      .filter((card) => card.preparedTabUnclosed === true)
      .map((card) => ({ id: card.id, network: card.network, title: card.title, url: card.url, status: card.status, browserKind: card.preparedBrowserKind || "unknown" }));
    return {
      runStatus, chromeWay, computerMissing, networks, senders, topics: state.topics, lockedTabs, queue: queue.sort((a, b) => Number(b.status === "sending" || b.status === "opened" || b.status === "prepared") - Number(a.status === "sending" || a.status === "opened" || a.status === "prepared") || Number(Boolean(a.wait)) - Number(Boolean(b.wait)) || b.score - a.score),
      communities: Object.entries(state.communities).map(([name, community]) => ({ name, hasRules: Boolean(community.rules), rulesAt: community.rulesAt, verdict: community.verdict, reason: community.reason, isUsable: !communityBlock(community, now), isOld: communityBlock(community, now)?.code === "rulesOld" })),
      round: roundState({ task: this.deps.roundTask?.(projectId) || null, state, runStatus, networks, now }),
      lastRound: this.roundReport(state, state.rounds.filter((round) => round.endedAt).at(-1)), isRoundOpen: state.rounds.some((round) => !round.endedAt),
    };
  }

  // Everything already settled, newest first.
  log(projectId, { offset = 0, limit = 30 } = {}) {
    const settled = this.state(projectId).cards.filter((card) => card.status !== "ready" && card.status !== "opened" && card.status !== "prepared" && card.status !== "sending").sort((a, b) => b.decidedAt - a.decidedAt);
    return { total: settled.length, items: limit === Infinity ? settled : settled.slice(offset, offset + limit) };
  }
}
