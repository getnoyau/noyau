// SPDX-License-Identifier: AGPL-3.0-only
// Plan d'abord: l'agent propose un plan et s'arrête; le fondateur l'approuve ou le corrige avant tout changement.
export const PLAN_MARKER = "PLAN À VALIDER";

export const PLAN_INSTRUCTION = `Mode plan d'abord : ne modifie aucun fichier et ne lance aucune commande qui change quelque chose. Lis ce qu'il faut, puis réponds avec ton plan (étapes, fichiers touchés, risques, comment tu vérifieras). Termine ta réponse par la ligne exacte « ${PLAN_MARKER} » et attends l'approbation.`;

export const PLAN_APPROVED = "Plan approuvé : exécute-le maintenant, sans redemander, puis vérifie et rends compte.";

export function planRequest(text) {
  return `${String(text || "").trim()}\n\n${PLAN_INSTRUCTION}`;
}

// Le dernier message de l'agent porte le marqueur et rien n'a été envoyé depuis.
export function planAwaiting(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.final === false) continue;
    if (message.direction === "in") return false;
    if (message.direction === "out") return String(message.text || "").includes(PLAN_MARKER);
  }
  return false;
}

// Affichage: la consigne technique est remplacée par une simple mention.
export function stripPlanInstruction(text) {
  const value = String(text ?? "");
  const index = value.indexOf(PLAN_INSTRUCTION);
  if (index < 0) return { text: value, plan: false };
  return { text: (value.slice(0, index) + value.slice(index + PLAN_INSTRUCTION.length)).trim(), plan: true };
}
