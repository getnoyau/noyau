// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

export function getPasswordFeedback(pwd) {
  if (!pwd) return null;
  const clean = String(pwd).trim();
  if (!clean) return null;
  if (clean.length < 8) return { level: "weak", label: `${clean.length}/8 car. min` };
  if (/^(.)\1+$/.test(clean)) return { level: "weak", label: tr("app.repeatedCharacter") };
  const common = ["12345678", "password", "azertyuiop", "qwertyuiop", "admin123", "noyau123"];
  if (common.includes(clean.toLowerCase())) return { level: "weak", label: tr("app.tooEasyGuess") };
  const hasLetters = /[a-zA-Z]/.test(clean);
  const hasDigitsOrSymbols = /[\d\W_]/.test(clean);
  if (clean.length < 12 && (!hasLetters || !hasDigitsOrSymbols)) {
    return { level: "weak", label: tr("app.addNumbersSymbols") };
  }
  if (clean.length >= 12 && hasLetters && hasDigitsOrSymbols) {
    return { level: "strong", label: tr("app.strongRobust") };
  }
  return { level: "medium", label: tr("app.fair") };
}
