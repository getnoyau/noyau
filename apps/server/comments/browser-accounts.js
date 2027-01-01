// SPDX-License-Identifier: AGPL-3.0-only
// The accounts a project's own browser can be signed in to, as it last showed them.
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";
import { ACCOUNT_READERS } from "./account-readers.js";
import { isSameName } from "./comment-rules.js";

const STATE_OF = { match: "connected", otherAccount: "otherAccount", signedOut: "signedOut" };

// One line per network an account can be read on, whether the project comments there or not; the state is from the last check made in this browser.
export function browserAccounts(settings = {}) {
  return Object.keys(ACCOUNT_READERS).map((id) => {
    const one = settings[id] || {};
    const check = one.handle && one.accountCheck && isSameName(id, one.accountCheck.handle, one.handle) ? one.accountCheck : null;
    return { id, label: COMMENT_NETWORKS[id].label, account: one.handle || "", state: STATE_OF[check?.outcome] || "unknown", seen: check?.seen || "", checkedAt: check?.at || null };
  });
}

// Only those the project comments with.
export const commentingAccounts = (settings = {}) => browserAccounts(settings).filter(({ id }) => settings[id]?.handle || settings[id]?.isOn || settings[id]?.ownAnswersOn);
