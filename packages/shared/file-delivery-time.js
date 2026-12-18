// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
export const timeOf = (value) => (typeof value === "number" ? value : Date.parse(value) || 0);

// Some engines (e.g. Antigravity) truncate transcript timestamps to whole seconds (.000Z): match same-second deposits.
export function depositPrecedes(depositAt, messageAt) {
  const deposit = timeOf(depositAt);
  const message = timeOf(messageAt);
  return message >= deposit || (message % 1000 === 0 && message >= Math.floor(deposit / 1000) * 1000);
}
