// SPDX-License-Identifier: AGPL-3.0-only
// Is a network ready to send, and if not, the one thing to do. Pure. Nothing is "ready" on trust: a recent check has to say so.
import { AUTO_SWITCHERS, COMMENT_NETWORKS, OWN_ON_COMMENT_PAGE } from "../../../packages/shared/comment-networks.js";
import { DAY_MS, isSameName, networkBlock, ownAnswerBlock } from "./comment-rules.js";

// Every send checks the account again; this only bounds how long the page may repeat an old answer.
export const CHECK_LIFE_MS = 7 * DAY_MS;
const BROWSER_MODES = new Set(["browser", "browserAuto"]);
const API_MODES = new Set(["tap", "auto"]);

const at = (handle) => `@${String(handle || "").replace(/^@/, "")}`;
const todo = (code, action, message, extra = {}) => ({ state: "todo", code, action, message, ...extra });

function browserStep({ network, settings, missing, now, mode }) {
  const { label } = COMMENT_NETWORKS[network];
  const check = settings.accountCheck;
  if (missing) return todo(missing.code, missing.action, missing.message, { alsoAction: missing.alsoAction });
  if (!check || !isSameName(network, check.handle, settings.handle)) return todo("neverChecked", "check", `Nobody has checked yet that your browser is signed in to ${label} as ${at(settings.handle)}.`);
  if (now - check.at >= CHECK_LIFE_MS) return todo("checkOld", "check", `The last check of ${at(settings.handle)} is too old: check it again.`, { checkedAt: check.at });
  if (check.outcome === "signedOut") return todo("signedOut", "signIn", `Your browser is signed out of ${label}: sign in as ${at(settings.handle)}, then check again.`, { checkedAt: check.at });
  if (check.outcome === "unreadable") return todo("unreadable", "check", `The last check could not read which ${label} account is signed in: check it again.`, { checkedAt: check.at });
  // Only for a comment it sends alone, once the person has allowed it, and proved again each time. Elsewhere the person switches.
  if (check.outcome === "otherAccount" && check.inSwitcher && mode === "browserAuto" && settings.switchConsentAt && AUTO_SWITCHERS.has(network)) return { state: "ready", code: "switches", action: null, message: `Your browser is signed in as ${at(check.seen)}. ${at(settings.handle)} is signed in there too: Noyau switches to it for each comment, then back.`, checkedAt: check.at, seen: check.seen };
  if (check.outcome === "otherAccount") return todo("otherAccount", "signIn", `Your browser is signed in as ${at(check.seen)}: ${check.inSwitcher ? `switch to ${at(settings.handle)}, already there in the site's account menu` : `switch to ${at(settings.handle)} in your browser, or add it there`}, then check again.`, { checkedAt: check.at, seen: check.seen });
  if (check.outcome !== "match") return todo("neverChecked", "check", `Check that your browser is signed in to ${label} as ${at(settings.handle)}.`);
  return { state: "ready", code: "signedIn", action: null, message: `Your browser is signed in as ${at(settings.handle)}.`, checkedAt: check.at };
}

function apiStep({ network, settings, sender, now, modes, kind, hasReadKey }) {
  const { label } = COMMENT_NETWORKS[network];
  // The person did connect something: say why it is not enough, the computer first.
  if (!sender?.connected && hasReadKey) {
    const message = `Your ${label} key only reads figures: it cannot post comments.`;
    return modes.includes("browserAuto") ? todo("keyReadsOnly", "useComputer", message, { alsoAction: "connect" }) : todo("keyReadsOnly", "connect", message);
  }
  // Chosen when "Automatic" still meant the official API: the computer needs no key, and the person allows the change in Noyau's window.
  if (!sender?.connected && modes.includes("browserAuto")) return todo("apiMissing", "useComputer", `Set to the official ${label} API, which is not connected: nothing can leave this way.`, { alsoAction: "connect" });
  if (!sender?.connected && kind === "own") return todo("apiMissing", "byHand", `Answers are set to the official ${label} API, which is not connected: none can leave. Answer by hand for now.`, { alsoAction: "connect" });
  if (!sender?.connected) return todo("apiMissing", "connect", `Set to the official ${label} API, which is not connected: nothing can leave this way.`);
  if (sender.canWrite === false) return todo("writeMissing", "connect", `The ${label} connection can read but not write: connect it again and allow comments.`);
  if (sender.isRefused || settings.autoStoppedCode === "authExpired") return todo("apiExpired", "connect", `The permission to write on ${label} has expired: connect it again.`);
  const names = [sender.handle, sender.accountId, sender.channelId].filter(Boolean);
  // Chosen by its display name, which another account can have too: Noyau does not send on that.
  if (!names.some((name) => isSameName(network, name, settings.handle)) && sender.title && isSameName(network, sender.title, settings.handle)) return todo("apiNameOnly", "connect", `"${settings.handle}" is only the display name of the connected ${label} account, and another account can have the same one: ${sender.handle ? `choose ${at(sender.handle)} as the account of this project, or connect ${label} again` : `connect ${label} again`}.`, { seen: sender.handle });
  if (settings.autoStoppedCode === "handleMismatch" || !names.some((name) => isSameName(network, name, settings.handle))) return todo("apiOtherAccount", "connect", `The ${label} connection belongs to ${at(sender.handle)}, not ${at(settings.handle)}: connect the right account.`, { seen: sender.handle });
  const checkedAt = sender.updatedAt || null;
  // null: this connection says nothing yet of its right to write.
  if (!checkedAt || sender.canWrite === null) return todo("neverChecked", "check", `The ${label} connection was never checked.`);
  if (now - checkedAt >= CHECK_LIFE_MS) return todo("checkOld", "check", `The last check of the ${label} connection is too old: check it again.`, { checkedAt });
  if (settings.retryAfter > now) return { state: "paused", code: "retryLater", action: null, message: "The site asked to slow down: Noyau tries again by itself.", until: settings.retryAfter };
  return { state: "ready", code: "apiConnected", action: null, message: `Noyau posts through ${label} as ${at(settings.handle)}.`, checkedAt };
}

function stepOf(mode, input) {
  if (input.kind === "own" && mode === "browserAuto") {
    const { label } = COMMENT_NETWORKS[input.network];
    // Never "install this first" for what would still not work afterwards.
    const { readingNeeds } = input;
    // Only the screen answers there: with a Chrome connected, what the computer misses still has to be said, and Chrome is no way out.
    if (!input.readsComments && !readingNeeds && input.screenMissing && OWN_ON_COMMENT_PAGE.has(input.network)) {
      const { code, action, message } = input.screenMissing;
      return todo(code, action && action !== "chrome" ? action : "byHand", message);
    }
    if (!input.readsComments && (readingNeeds || !input.missing)) {
      const byHand = { alsoAction: readingNeeds && !OWN_ON_COMMENT_PAGE.has(input.network) ? "chrome" : undefined };
      if (readingNeeds === "helper") return todo("answersNeedHelper", "byHand", `To answer comments on ${label} by itself, Noyau needs the next version of the helper app on this Mac. Answer by hand for now.`, byHand);
      return todo("answersComing", "byHand", `Noyau cannot answer comments on ${label} by itself on this computer yet: it is coming. Answer by hand for now.`, byHand);
    }
    if (input.settings.ownProof?.outcome === "noLinks") return todo("ownPostsUnread", "byHand", `The last reading of your ${label} profile showed no address, so Noyau cannot prove that a post is yours: answer by hand for now.`, { checkedAt: input.settings.ownProof.at });
  }
  if (BROWSER_MODES.has(mode)) return browserStep({ ...input, mode });
  if (API_MODES.has(mode)) return apiStep(input);
  // Not "ready": that word means checked, and able to send alone.
  return { state: "manual", code: "byHand", action: null, message: "You post each comment yourself: nothing leaves on its own." };
}

// By hand or on the official API, the computer stays one click away. Never where the server would refuse it, nor while paused.
function withComputer(step, { mode, modes, network }) {
  // Never pushed towards driving X: its posts are read through an API.
  if (network === "x" || BROWSER_MODES.has(mode) || !modes.includes("browserAuto") || step.state === "paused" || step.action === "useComputer") return step;
  return step.action ? { ...step, alsoAction: "useComputer" } : { ...step, action: "useComputer" };
}

const pausedBy = (block) => ({ state: "paused", code: block.code, action: ["refusedTwice", "refusedPause"].includes(block.code) ? "resume" : null, message: block.message, ...(block.until ? { until: block.until } : {}) });

function kindState({ kind, mode, modes, runStatus, ...input }) {
  if (runStatus !== "none") {
    const block = (kind === "own" ? ownAnswerBlock : networkBlock)({ settings: input.settings, runStatus, now: input.now });
    if (block) return pausedBy(block);
  }
  let step = withComputer(stepOf(mode, { ...input, modes, kind }), { mode, modes, network: input.network });
  // What leaves on its own is checked by a model first: with none to ask, it cannot leave.
  const isChecked = kind === "own" ? mode === "auto" || mode === "browserAuto" : mode === "auto";
  if (input.noCheckModel && isChecked && step.state === "ready") step = todo("noCheckModel", null, "No AI account can check comments at the moment, so none leaves on its own. Connect a Claude account.");
  return runStatus === "none" && step.state !== "todo" ? todo("notStarted", "start", "Comments are not started in this project yet.") : step;
}

// missing: what keeps Noyau from using this computer (screen-control/missing-piece.js), null when it can.
// screenMissing: the same, also when a connected Chrome does the rest.
// readsComments: this computer reads a page to its end, which an answer needs; readingNeeds: what this kind of computer misses for that, "helper" (the next one of the Mac) or "later".
// { state: ready|manual|todo|paused|off, code, action, alsoAction, message, kind, kinds }. Comments on others' posts speak for the network;
// kinds has the state of each kind that is on, so that one with something missing never hides one that works.
export function setupOf({ network, settings, sender = null, runStatus, missing = null, screenMissing = missing, readsComments = false, readingNeeds = null, noCheckModel = false, hasReadKey = false, now }) {
  if (!settings?.isOn && !settings?.ownAnswersOn) return { state: "off", code: settings?.handle ? "off" : "noAccount", action: settings?.handle ? null : "account", message: settings?.handle ? "Comments are off on this network." : "No account is connected for this project yet.", kinds: {} };
  const input = { network, settings, sender, missing, screenMissing, readsComments, readingNeeds, noCheckModel, hasReadKey, now, runStatus };
  const { modes, ownModes } = COMMENT_NETWORKS[network];
  const kinds = {
    ...(settings.isOn ? { others: kindState({ ...input, kind: "others", mode: settings.mode, modes }) } : {}),
    ...(settings.ownAnswersOn ? { own: kindState({ ...input, kind: "own", mode: settings.ownMode || "copy", modes: ownModes }) } : {}),
  };
  const kind = kinds.others ? "others" : "own";
  return { ...kinds[kind], kind, kinds };
}
