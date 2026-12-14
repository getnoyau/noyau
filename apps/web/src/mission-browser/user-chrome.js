// SPDX-License-Identifier: AGPL-3.0-only
// When an ask is better done in the user's own Chrome: a bot check the server's browser cannot pass, or a sign-in in
// the browser that already knows them.
const SIGN_IN = /\b(?:sign[ -]?in|log[ -]?in|password|two-factor|2fa)\b/i;

export const suitsUserChrome = (ask, botCheck = ask?.botCheck) => Boolean(ask && (botCheck || SIGN_IN.test(ask.reason || "")));

// Which browser the pane shows: the agent's own, or one given lending of a Chrome tab.
export const browserKind = (data) => (!data?.open ? "none" : data.state?.lent ? `lent:${data.state.startedAtMs}` : "own");
