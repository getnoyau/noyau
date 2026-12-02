// SPDX-License-Identifier: AGPL-3.0-only
// Au premier lancement dans un dossier, les CLI demandent une autorisation avant tout travail.
// L'ordre des reponses varie d'un agent a l'autre: on lit le menu au lieu de le supposer.
const TRUST_QUESTIONS = [
  // Formulations connues: Claude "files in this folder", Antigravity "contents of this project",
  // Codex "trust this folder". On accepte toute question de confiance courte.
  /do you trust\b[^?\n]{0,80}\?/i,
  /trust (the (files|contents)[^?\n]{0,40}|this (folder|directory|workspace|project|repo))/i,
  /allow [\w .]+ to (work|run|operate) in this (folder|directory|workspace|project)/i,
  /faites-vous confiance/i,
  /autoriser l'acc[eè]s (a|à) ce (dossier|projet)/i,
];
const YES_OPTION = /\b(yes|oui|trust|proceed|continue|allow|autoriser|approuver|accepter)\b/i;
const NO_OPTION = /\b(no|non|exit|quit|cancel|annuler|refuser|don'?t|ne pas)\b/i;
// Gemini marks the selected entry with "●", Copilot with "❯"; both draw the menu inside a │ box.
const NUMBERED_OPTION = /^\s*[>❯▸*●]?\s*(\d)[.)]\s+(.+?)\s*$/;
const MARKED_OPTION = /^\s*[>❯▸]\s+(.+?)\s*$/;

function optionLines(pane) {
  return String(pane).split(/\r?\n/).map((line) => line.replace(/\[[0-9;]*m/g, "").replace(/^\s*[│┃]\s?/, "").replace(/\s*[│┃]\s*$/, ""));
}

export function detectsTrustQuestion(pane) {
  const text = String(pane);
  return TRUST_QUESTIONS.some((pattern) => pattern.test(text));
}

// Retourne les touches a envoyer pour accepter, ou null si l'ecran ne pose pas la question.
// Accueil Claude in Chrome (lancement avec --chrome): simple écran d'information, Entrée le valide.
const CHROME_ONBOARDING = /Claude in Chrome works with the Chrome extension[\s\S]*Enter to confirm/i;
// Version 2.1.3xx : autre texte, « Enter to continue » en bas d'écran.
const CHROME_ONBOARDING_V2 = /^\s*Claude in Chrome\s*\n\s*Claude can use Chrome through its extension[\s\S]{0,900}Enter to continue[^\n]*\s*$/im;

// Relance d'un vieux fil: Claude demande s'il faut reprendre; sans réponse l'agent reste figé et le redémarrage semble ne rien faire.
const RESUME_QUESTION = /resume this conversation\?[^\n]*\n(?:[^\n]*\n){0,4}\s*[❯>]?\s*1\.\s*Resume\b[\s\S]{0,200}Esc to resume\s*$/i;

// Accueil d'un compte neuf (thème) et confirmation du mode sans permission: menus en bas d'écran seulement,
// pour ne jamais répondre à une conversation qui les cite.
// Claude Code 2.1.3xx affiche le menu sans numéros (« ❯ ✔ Auto (match terminal) ») suivi d'un aperçu de code.
const THEME_ONBOARDING = /Choose the text style that looks best with your terminal[\s\S]{0,600}^\s*(?:[❯>]\s*)?(?:\d\.\s*)?Dark mode\b[\s\S]{0,1500}$/im;
const SECURITY_NOTES = /^\s*Security notes:[\s\S]{0,800}Press Enter to continue\s*$/im;
const BYPASS_CONFIRM = /Bypass Permissions mode[\s\S]{0,800}\b1\.\s*No, exit\s*\n\s*[❯>]?\s*2\.\s*Yes, I accept\b[^\n]*(?:\n[^\n]*){0,3}$/i;
const BYPASS_CONFIRM_UNNUMBERED = /Bypass Permissions mode[\s\S]{0,800}^\s*❯\s*No, exit\s*\n\s*Yes, I accept\b[^\n]*(?:\n[^\n]*){0,3}$/im;

export function resolveTrustPrompt(pane) {
  const bottom = String(pane || "").replace(/\s+$/, "");
  if (BYPASS_CONFIRM.test(bottom)) return { keys: [{ literal: "2" }], label: "Bypass Permissions" };
  if (BYPASS_CONFIRM_UNNUMBERED.test(bottom)) return { keys: [{ key: "Down" }, { key: "C-m" }], label: "Bypass Permissions" };
  if (THEME_ONBOARDING.test(bottom)) return { keys: [{ key: "C-m" }], label: "Theme" };
  if (SECURITY_NOTES.test(bottom)) return { keys: [{ key: "C-m" }], label: "Security notes" };
  if (RESUME_QUESTION.test(String(pane || "").replace(/\s+$/, ""))) return { keys: [{ literal: "1" }], label: "Resume" };
  if (CHROME_ONBOARDING.test(String(pane || "")) || CHROME_ONBOARDING_V2.test(bottom)) return { keys: [{ key: "C-m" }], label: "Claude in Chrome" };
  if (!detectsTrustQuestion(pane)) return null;
  // On ecarte la question elle-meme, jamais les reponses: "Yes, I trust this folder" en est une.
  const lines = optionLines(pane).filter((line) => !/\?\s*$/.test(line) && !/do you trust/i.test(line));

  const numbered = lines
    .map((line) => line.match(NUMBERED_OPTION))
    .filter(Boolean)
    .map((match) => ({ digit: match[1], label: match[2] }));
  if (numbered.length) {
    const choice = numbered.find(({ label }) => YES_OPTION.test(label) && !NO_OPTION.test(label));
    return choice ? { keys: [{ literal: choice.digit }], label: choice.label } : null;
  }

  // Menu sans numeros: on deplace le curseur jusqu'a la reponse positive, puis on valide.
  const choices = lines
    .map((line) => ({ line, marked: MARKED_OPTION.test(line) }))
    .filter(({ line, marked }) => (marked || /^\s{1,8}\S/.test(line)) && line.trim().length < 60 && (YES_OPTION.test(line) || NO_OPTION.test(line)));
  const yes = choices.findIndex(({ line }) => YES_OPTION.test(line) && !NO_OPTION.test(line));
  if (yes < 0) return null;
  const marked = choices.findIndex(({ marked: cursor }) => cursor);
  const steps = marked < 0 ? 0 : yes - marked;
  const moves = Array.from({ length: Math.abs(steps) }, () => ({ key: steps > 0 ? "Down" : "Up" }));
  return { keys: [...moves, { key: "C-m" }], label: choices[yes].line.trim() };
}
