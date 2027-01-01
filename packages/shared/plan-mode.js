// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Plan first: the agent proposes a plan and stops; the founder approves or corrects it before any change.
export const PLAN_MARKER = "PLAN FOR APPROVAL";
const LEGACY_PLAN_MARKER = "PLAN À VALIDER";

export const PLAN_INSTRUCTION = `Plan mode first: do not modify any file and do not run any command that changes anything. Read what is needed, then reply with your plan (steps, affected files, risks, how you will verify). End your reply with the exact line "${PLAN_MARKER}" and wait for approval.`;
const LEGACY_PLAN_INSTRUCTION = `Mode plan d'abord : ne modifie aucun fichier et ne lance aucune commande qui change quelque chose. Lis ce qu'il faut, puis réponds avec ton plan (étapes, fichiers touchés, risques, comment tu vérifieras). Termine ta réponse par la ligne exacte « ${LEGACY_PLAN_MARKER} » et attends l'approbation.`;

export const PLAN_APPROVED = "Plan approved: execute it now without asking again, then verify and report back.";

export function planRequest(text) {
  return `${String(text || "").trim()}\n\n${PLAN_INSTRUCTION}`;
}

// The agent's last message carries the marker and nobody has answered since: Noyau's own checks do not.
export function planAwaiting(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.final === false) continue;
    if (message.direction === "in") {
      if (message.kind === "incident") continue;
      return false;
    }
    if (message.direction === "out") {
      const content = String(message.text || "");
      return content.includes(PLAN_MARKER) || content.includes(LEGACY_PLAN_MARKER);
    }
  }
  return false;
}

// Display: the technical instruction is replaced by a simple mention.
export function stripPlanInstruction(text) {
  const value = String(text ?? "");
  for (const instruction of [PLAN_INSTRUCTION, LEGACY_PLAN_INSTRUCTION]) {
    const index = value.indexOf(instruction);
    if (index >= 0) return { text: (value.slice(0, index) + value.slice(index + instruction.length)).trim(), plan: true };
  }
  return { text: value, plan: false };
}
