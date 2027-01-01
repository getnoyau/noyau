// SPDX-License-Identifier: AGPL-3.0-only
// What Noyau's window over a plugin's page shows and saves. Pure: nothing may be saved that the window did not show.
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
