// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Unknown model ids use the default Claude Opus pool.
export function usesGemini(model) {
  return /gemini/i.test(model || "");
}

export function antigravityFamily(quota, model) {
  if (!quota?.families?.length) return quota;
  const claude = quota.families.filter(({ family }) => /claude|gpt/i.test(family));
  const gemini = quota.families.filter(({ family }) => /^gemini models$/i.test(family));
  const primary = usesGemini(model) && gemini.length ? gemini : claude.length ? claude : gemini;
  const windows = (primary.length ? primary : quota.families.slice()).sort((a, b) => a.windowMinutes - b.windowMinutes);
  const unavailableWindows = windows.some((window) => window.renewed) ? [] : (quota.disabledFamilies || quota.unavailableWindows || []).filter(({ family }) => family === windows[0].family);
  return { ...quota, windows, unavailableWindows };
}
