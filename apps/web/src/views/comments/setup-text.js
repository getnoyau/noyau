// SPDX-License-Identifier: AGPL-3.0-only
// Why a network is not ready, in the language of the interface: from the code the server gives. Its English sentence is only for a code this version does not know.
import { tr } from "../../i18n.js";

const API_MODES = ["tap", "auto"];
// {0} the network, {1} the project's account, {2} the account seen.
const TEXT = {
  keyReadsOnly: "comments.setupKeyReadsOnly",
  screenHelper: "comments.needsHelper", screenService: "comments.needsService", screenPermission: "comments.needsPermission", screenOff: "comments.needsSwitch",
  screenNotAllowed: "comments.needsProject", screenShared: "comments.needsProjectShared", screenUnavailable: "comments.computerUnavailable", screenNotOwner: "comments.computerNotOwner",
  neverChecked: "comments.needsCheck", checkOld: "comments.checkTooOld", signedOut: "comments.needsSignIn", unreadable: "comments.accountUnreadable", otherAccount: "comments.otherAccountSeen",
  apiMissing: "comments.apiNotConnected", writeMissing: "comments.apiCannotWrite", apiExpired: "comments.apiPermissionExpired", apiOtherAccount: "comments.apiOfAnother", apiNameOnly: "comments.apiNameOnly", notStarted: "comments.needsStart", noCheckModel: "comments.noCheckModel",
  answersComing: "comments.answersComing", answersNeedHelper: "comments.answersNeedHelper", ownPostsUnread: "comments.ownPostsUnread",
  // Refusals of the account window.
  accountBusy: "comments.accountInUse", checking: "comments.alreadyChecking", timeout: "comments.chromeSilent", computerMissing: "comments.computerUnavailable",
};
const API_TEXT = { neverChecked: "comments.apiNeverChecked", checkOld: "comments.apiCheckTooOld" };

/** reason: { code, message } from the server, a setup or a refusal. network: the row it is about, with its shown account. */
export function reasonText(reason, { label = "", account = "", mode = "", seen = "" } = {}, translate = tr) {
  const key = (API_MODES.includes(mode) && Object.hasOwn(API_TEXT, reason.code) && API_TEXT[reason.code]) || (Object.hasOwn(TEXT, reason.code || "") && TEXT[reason.code]);
  return key ? translate(key, label, account, seen) : reason.message;
}
