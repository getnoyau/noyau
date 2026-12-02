// SPDX-License-Identifier: AGPL-3.0-only
// Demo team: "Launch a team" creates real grouped agents; the homepage showcase then replays their exchanges and their tasks.
import { localized } from "./demo-english.js";
import { tr } from "../i18n.js";

// Set by the showcase renderer to start a page with the team already launched: { topic }.
export const TEAM_KEY = "noyau:demo-team";
export const TEAM_ID = "demo-team";

// Replayed from the "team" scene start: who writes to whom, then the task the team moves on the board.
export const TEAM_TALK = [
  { at: 600, from: 1, to: 2, text: "Le bouton « Réserver en un clic » est prêt : tu peux le tester ?" },
  { at: 2_400, from: 2, to: 1, text: "Deux tests échouent sur mobile : le bouton passe sous le clavier." },
  { at: 4_200, from: 3, to: 1, text: "Attention : un double clic débite deux fois. Ajoute un verrou." },
  { at: 6_000, from: 1, to: 3, text: "Corrigé et testé sur iPhone et Android : tu peux relire." },
];
export const TEAM_TASK_STEPS = { taken: 900, review: 2_600, done: 4_600 };
// "tasks" scene (Tasks and notes clip): Front creates the task from its conversation, then it moves once the board is on screen.
export const TASK_SCENE_STEPS = { created: 700, taken: 4_200, review: 6_000, done: 8_000 };
export const TEAM_TASK_ID = "demo-team-b7c4";

export function teamSessions({ topic, members, projectId, projects, now }) {
  const project = projects.find((item) => item.id === projectId) || projects[0];
  const at = new Date(now).toISOString();
  return members.map((member, index) => ({
    id: `demo-team-${index + 1}`, name: member.name, assistant: member.assistant || "claude", projectId: project.id,
    project: { name: project.name, logoUrl: project.logoUrl }, logoUrl: project.logoUrl, managed: true, canEdit: true,
    agentStatus: { state: "working", label: localized("Travaille") }, activityAt: at, createdAt: at, description: member.task || "",
    usage: { contextPercent: 8 + index * 5 }, team: { id: TEAM_ID, name: topic },
  }));
}

// Team the renderer seeds for the exchanges and tasks clips: the same three roles as the launch clip.
export function seededTeam(storage = localStorage) {
  let value = null;
  try { value = JSON.parse(storage.getItem(TEAM_KEY) || "null"); } catch {}
  if (!value?.topic) return null;
  return { topic: value.topic, projectId: "atlas", members: [
    { name: tr("Front"), task: tr("Interface et intégration : pages, composants, responsive"), assistant: "claude" },
    { name: tr("Tests"), task: tr("Écrit et lance les tests, traque les régressions"), assistant: "codex" },
    { name: tr("Revue"), task: tr("Relit le travail des coéquipiers et signale les bugs"), assistant: "antigravity" },
  ] };
}

// Team tasks on the Atlas board; elapsed = time since the "team" scene started (null outside it).
export function teamTodos(sessions, elapsed, now, steps = TEAM_TASK_STEPS) {
  const [front, tests] = [sessions.find((item) => item.id === "demo-team-1"), sessions.find((item) => item.id === "demo-team-2")];
  if (!front) return [];
  const iso = (ms) => new Date(now - ms).toISOString();
  const t = elapsed ?? 0;
  const status = t >= steps.done ? "done" : t >= steps.review ? "review" : "todo";
  const comments = [];
  if (t >= steps.review) comments.push({ id: "demo-team-c1", kind: "agent", author: front.name, text: localized("Fait : bouton sur l'écran de réservation, verrou contre le double clic, 14 tests au vert."), createdAt: iso(t - steps.review) });
  if (t >= steps.done && tests) comments.push({ id: "demo-team-c2", kind: "agent", author: tests.name, text: localized("Validé sur iPhone et Android."), createdAt: iso(t - steps.done) });
  const created = elapsed == null || !steps.created || t >= steps.created;
  return [
    ...(created ? [{ id: TEAM_TASK_ID, text: localized("Bouton « Réserver en un clic »"), status, completed: status === "done", projectId: "atlas", priority: "high", createdAt: iso(3_600_000), updatedAt: iso(0),
      ...(t >= steps.taken ? { takenBy: (status === "done" && tests ? tests : front).name } : {}), comments, ...(status === "done" ? { completedAt: iso(t - steps.done) } : {}) }] : []),
    ...(tests ? [{ id: "demo-team-todo-2", text: localized("Tests du parcours sur mobile"), status: "todo", completed: false, projectId: "atlas", createdAt: iso(3_500_000), updatedAt: iso(0), takenBy: tests.name, comments: [] }] : []),
  ];
}

// Front's own conversation during the "team" scene: teammates write in it, then a quota switch lands mid-work.
export const TEAM_CHAT_STEPS = { quota: 9_000, resume: 10_400, done: 12_000 };
export function teamConversation(sessions, elapsed, now, scene = "team") {
  const [front, tests, review] = ["demo-team-1", "demo-team-2", "demo-team-3"].map((id) => sessions.find((item) => item.id === id));
  if (!front) return [];
  const t = elapsed ?? -1;
  const at = (ms) => (ms < 0 ? now + ms : now - t + ms);
  const ask = { direction: "in", kind: "founder", text: "Ajoute un bouton « Réserver en un clic » sur l'écran de réservation.", at: at(-180_000) };
  if (scene === "tasks") return [ask, ...(t >= TASK_SCENE_STEPS.created ? [{ direction: "out", kind: "reply", text: "Je crée la tâche *B7C4 « Bouton Réserver en un clic » sur le tableau Atlas et je la prends.", at: at(TASK_SCENE_STEPS.created) }] : [])].map((item) => localized(item));
  const list = [
    ask,
    { direction: "out", kind: "reply", text: "C'est parti : je fais l'écran, puis je demande à l'équipe de le tester et de le relire.", at: at(-170_000) },
    { step: 600, direction: "out", kind: "reply", text: "Bouton prêt. Je l'envoie à **Tests** pour vérification.", at: at(600) },
    { step: 2_400, direction: "in", kind: "agent", from: tests?.name, text: "Deux tests échouent sur mobile : le bouton passe sous le clavier." },
    { step: 4_200, direction: "in", kind: "agent", from: review?.name, text: "Attention : un double clic débite deux fois. Ajoute un verrou." },
    { step: TEAM_CHAT_STEPS.quota, direction: "in", kind: "incident", from: "Noyau", text: "Quota Claude atteint sur le compte « Perso ». Noyau a basculé l'agent sur le compte « Équipe », sans relancer la conversation." },
    { step: TEAM_CHAT_STEPS.resume, direction: "out", kind: "reply", text: "Je continue sur le compte « Équipe », même contexte : bouton remonté au-dessus du clavier, verrou contre le double clic." },
    { step: TEAM_CHAT_STEPS.done, direction: "out", kind: "reply", text: "Corrigé et testé sur iPhone et Android : **Revue**, tu peux relire." },
  ];
  return list.filter((item) => item.step == null || t >= item.step).map(({ step, ...item }) => localized({ ...item, at: item.at ?? at(step) }));
}
