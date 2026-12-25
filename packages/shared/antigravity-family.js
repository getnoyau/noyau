// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
export function usesGemini(model) {
  return /gemini/i.test(model || "");
}

// The pool an agent spends: its own model, else the default model set in agy, else Claude and GPT.
export function antigravityFamily(quota, model) {
  if (!quota?.families?.length) return quota;
  const claude = quota.families.filter(({ family }) => /claude|gpt/i.test(family));
  const gemini = quota.families.filter(({ family }) => /^gemini models$/i.test(family));
  const primary = usesGemini(model || quota.defaultModel) && gemini.length ? gemini : claude.length ? claude : gemini;
  const windows = (primary.length ? primary : quota.families.slice()).sort((a, b) => a.windowMinutes - b.windowMinutes);
  const unavailableWindows = windows.some((window) => window.renewed) ? [] : (quota.disabledFamilies || quota.unavailableWindows || []).filter(({ family }) => family === windows[0].family);
  return { ...quota, windows, unavailableWindows };
}

// The pool shown for the Antigravity subscription: Google's own models. Never decides whether an agent can run.
export const antigravityShown = (quota) => antigravityFamily(quota, "gemini");
