// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Which automatic sending a change of settings has to be allowed again. Read by Noyau's window over a plugin, and by the
// server for the card of an agent's request: both ask for the same consents.
import { CONSENT_MODES } from "./comment-networks.js";

/** @param {{ network: Record<string, any>, change: Record<string, any>, isNewAccount: boolean, dailyMax: number|string, ownDailyMax: number|string }} request */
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
