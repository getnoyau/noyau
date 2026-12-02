// SPDX-License-Identifier: AGPL-3.0-only
// Message envoyé que le fil ne voit pas arriver. Avant : bandeau après 8 s sur le seul âge du message, d'où des faux
// positifs (relevé du transcript en retard, état « travaille » pas encore remonté) qui s'affichaient puis disparaissaient,
// et une attente de plusieurs minutes avant un clic sur « Débloquer ».
// Maintenant : blocage confirmé par plusieurs signaux, reprise automatique côté serveur, bouton seulement si elle échoue.

export const SUBMIT_WATCH = Object.freeze({
  checkAfterMs: 3000,    // un relevé du transcript ne compte que s'il part au moins 3 s après l'envoi
  freshChecks: 2,        // deux relevés frais sans le message
  autoAfterMs: 8000,     // âge minimal avant la reprise automatique
  idleForMs: 4000,       // agent au repos depuis au moins 4 s (l'état « travaille » remonte avec du retard)
  retryBusyMs: 8000,     // le serveur a répondu « occupé » : nouvel essai plus tard
  maxAttempts: 2,
  manualAfterMs: 9000,   // reprise faite (Entrée ou renvoi) mais message toujours absent : bouton manuel
  deliveredGraceMs: 90_000, // le CLI l'a reçu (visible à l'écran) : bouton seulement si rien ne bouge pendant 90 s
  showAfterMs: 1500,     // hystérésis : le bandeau n'apparaît qu'après 1,5 s de blocage confirmé
  hideAfterMs: 3000,     // et ne disparaît (hors message arrivé) qu'après 3 s sans blocage
});

const age = (item, now) => now - (item.createdAt || now);

/**
 * Décide, pour le plus ancien message en attente : reprise automatique à lancer, bandeau à proposer ou rien.
 * tracks[id] = { attempts, lastAt, outcome } (réponses du serveur) ; item.checks = relevés frais sans le message.
 */
export function submitWatch(pending, { now = Date.now(), working = false, idleSince = 0, tracks = {}, unconfirmed = false } = {}, rules = SUBMIT_WATCH) {
  const item = (pending || []).filter((entry) => !entry.queuedItem).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0] || null;
  if (!item) return { item: null, auto: false, stuck: false, reason: "" };
  // Le serveur a constaté que le texte est resté dans la saisie malgré ses Entrée : c'est sûr, on le dit.
  if (unconfirmed) return { item, auto: false, stuck: true, reason: "unconfirmed" };
  if (working) return { item, auto: false, stuck: false, reason: "working" };
  const track = tracks[item.id] || { attempts: 0, lastAt: 0, outcome: "" };
  const idle = now - (idleSince || now) >= rules.idleForMs;
  const confirmed = age(item, now) >= rules.autoAfterMs && (item.checks || 0) >= rules.freshChecks && idle;
  if (!confirmed) return { item, auto: false, stuck: false, reason: "waiting" };
  if (!track.attempts) return { item, auto: true, stuck: false, reason: "auto" };
  const since = now - (track.lastAt || now);
  if (!track.outcome) return since >= rules.manualAfterMs ? { item, auto: false, stuck: true, reason: "no-reply" } : { item, auto: false, stuck: false, reason: "auto-pending" };
  if (track.outcome === "busy") {
    if (since < rules.retryBusyMs) return { item, auto: false, stuck: false, reason: "busy" };
    return track.attempts < rules.maxAttempts ? { item, auto: true, stuck: false, reason: "auto" } : { item, auto: false, stuck: true, reason: "busy" };
  }
  if (track.outcome === "delivered") return since >= rules.deliveredGraceMs ? { item, auto: false, stuck: true, reason: "delivered" } : { item, auto: false, stuck: false, reason: "delivered" };
  // enter ou resend : la reprise a été faite ; si le message reste absent, la main passe à la personne.
  return since >= rules.manualAfterMs ? { item, auto: false, stuck: true, reason: "auto-failed" } : { item, auto: false, stuck: false, reason: "auto-done" };
}

/**
 * Hystérésis du bandeau : il n'apparaît qu'après `showAfterMs` de blocage continu, et ne disparaît qu'après
 * `hideAfterMs` sans blocage, sauf si le message est arrivé (plus rien en attente), qui le retire aussitôt.
 */
export function bannerHysteresis(previous, { stuck, hasItem, now = Date.now() }, rules = SUBMIT_WATCH) {
  const state = { visible: false, stuckSince: 0, clearSince: 0, ...previous };
  if (!hasItem) return { visible: false, stuckSince: 0, clearSince: 0 };
  if (stuck) {
    const stuckSince = state.stuckSince || now;
    return { visible: state.visible || now - stuckSince >= rules.showAfterMs, stuckSince, clearSince: 0 };
  }
  if (!state.visible) return { visible: false, stuckSince: 0, clearSince: 0 };
  const clearSince = state.clearSince || now;
  return now - clearSince >= rules.hideAfterMs ? { visible: false, stuckSince: 0, clearSince: 0 } : { visible: true, stuckSince: state.stuckSince, clearSince };
}

/** Après un relevé du transcript : un message toujours absent gagne un relevé frais si le relevé est parti assez tard. */
export function countFreshChecks(pending, refreshStartedAt, rules = SUBMIT_WATCH) {
  return (pending || []).map((item) => (refreshStartedAt - (item.createdAt || refreshStartedAt) >= rules.checkAfterMs ? { ...item, checks: (item.checks || 0) + 1 } : item));
}
