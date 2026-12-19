// SPDX-License-Identifier: AGPL-3.0-only
// Commands shown in the voice panel, as they must be said: in French, the only language of apps/server/voice-commands.js.
// Each one is checked against the real parser in voice-examples.test.js.
const GENERAL_EXAMPLES = ["Noyau, va sur les tâches", "Noyau, ouvre les projets", "Noyau, coupe le son", "Noyau, arrête d'écouter"];
const MAX_NAME_LENGTH = 24;

export function commandExamples(sessions = []) {
  const agent = sessions.find((session) => session.managed && session.assistant !== "shell" && session.name && session.name.length <= MAX_NAME_LENGTH);
  return agent ? [`Noyau, ouvre l'agent ${agent.name}`, ...GENERAL_EXAMPLES] : GENERAL_EXAMPLES;
}
