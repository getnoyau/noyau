// SPDX-License-Identifier: AGPL-3.0-only
// What Noyau's window over a plugin's page shows and saves. Pure: nothing may be saved that the window did not show.
import { CONSENT_MODES } from "../../../../../packages/shared/comment-networks.js";

export function planRequest({ network, change, isNewAccount, dailyMax, ownDailyMax }) {
  const isOn = change.isOn ?? network.isOn;
  const mode = change.mode ?? network.mode;
  const ownAnswersOn = change.ownAnswersOn ?? network.ownAnswersOn;
  const ownMode = change.ownMode ?? network.ownMode;
  // Everything automatic that this window changes is allowed again here, in full view, even when an older consent could cover it.
  const asksOthers = isOn && CONSENT_MODES.includes(mode) && (isNewAccount || !network.isOn || mode !== network.mode || Number(dailyMax) !== network.dailyMax);
  const asksOwn = ownAnswersOn && CONSENT_MODES.includes(ownMode) && (isNewAccount || !network.ownAnswersOn || ownMode !== network.ownMode || Number(ownDailyMax) !== network.ownDailyMax);
  return { mode, ownMode, asksOthers, asksOwn, showsOthers: asksOthers || (isOn && !asksOwn) };
}

export function requestBody({ plan, handle, dailyMax, ownDailyMax }) {
  const { mode, ownMode, asksOthers, asksOwn, showsOthers } = plan;
  return {
    handle,
    ...(showsOthers ? { isOn: true, mode, dailyMax: Number(dailyMax) } : {}),
    ...(asksOthers ? { [mode === "auto" ? "confirmConsent" : "confirmRisk"]: true } : {}),
    ...(asksOwn ? { ownAnswersOn: true, ownMode, ownDailyMax: Number(ownDailyMax), confirmOwnConsent: true } : {}),
  };
}

// The computer is asked for the comments it was offered for: an offer about the answers never turns on comments on other people's posts.
export const computerChange = (kind) => (kind === "own" ? { ownMode: "browserAuto", ownAnswersOn: true } : { mode: "browserAuto", isOn: true });
