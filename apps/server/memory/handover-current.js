// SPDX-License-Identifier: AGPL-3.0-only
// The handover is an excerpt of the conversation, saved when an engine stops. It is the end of the previous conversation only until the
// agent goes on: after that it is false in an excerpt, and stays readable through the search.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const HANDOVER_ID = "handover";

export function isHandoverCurrent(state, metadata = null, now = Date.now()) {
  const at = Date.parse(state.snapshotAt);
  if (!state.snapshot || !Number.isFinite(at)) return false;
  if (Date.parse(state.checkpoints?.at(-1)?.at) > at) return false;
  // Some engines do not report the end of a turn: without a reply to compare with, a day is the limit, counted from an agent's restore.
  return now - Math.max(at, Date.parse(metadata?.restoredAt) || 0) < MAX_AGE_MS;
}
