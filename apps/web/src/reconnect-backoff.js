// SPDX-License-Identifier: AGPL-3.0-only
// Delay before reconnect attempt n (0-based): doubles up to maxMs, "equal jitter" (between half and all of it),
// so tabs cut by the same server restart do not all come back in the same instant.
export function reconnectDelay(attempt, { baseMs = 1000, maxMs = 15_000, random = Math.random } = {}) {
  const ceiling = Math.min(maxMs, baseMs * 2 ** Math.max(0, Math.min(attempt, 20)));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}
