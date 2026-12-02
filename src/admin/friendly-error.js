// SPDX-License-Identifier: AGPL-3.0-only
// Erreurs techniques (codes système, messages réseau en anglais, 5xx) remplacées par une phrase claire en français.
const RULES = [
  [/ECONNREFUSED|connection refused|connect ECONN/i, "Le service ne répond pas : il est arrêté ou pas encore démarré."],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, "Adresse introuvable : vérifie le nom du serveur."],
  [/ETIMEDOUT|timed? ?out|AbortError|aborted/i, "Le service a mis trop de temps à répondre. Réessaie dans un instant."],
  [/ECONNRESET|socket hang up|EPIPE/i, "La connexion a été coupée en cours de route. Réessaie."],
  [/EACCES|EPERM|permission denied/i, "Accès refusé par le système : Noyau n'a pas les droits nécessaires."],
  [/ENOSPC|no space left/i, "Le disque est plein."],
  [/ENOENT|no such file/i, "Fichier ou dossier introuvable."],
  [/certificate|CERT_|SSL|TLS/i, "Le certificat de sécurité du service n'est pas valide."],
  [/Failed to fetch|fetch failed|NetworkError|Load failed|network/i, "Impossible de joindre Noyau. Vérifie la connexion."],
  [/Unexpected token|JSON|not valid JSON/i, "Réponse illisible du serveur. Réessaie ; si ça persiste, redémarre Noyau."],
  [/^Erreur 5\d\d$|Internal Server Error|Bad Gateway|Service Unavailable/i, "Le serveur a rencontré un problème. Réessaie dans un instant."],
];

// Message anglais d'une bibliothèque : on ne l'affiche pas tel quel.
const looksEnglish = (text) => /^[\x20-\x7e]+$/.test(text) && /\b(the|is|not|failed|error|cannot|unable|invalid|undefined|null)\b/i.test(text) && !/[éèàçù]/.test(text);

// t : fonction de traduction (tr côté interface), passée en paramètre pour rester testable sans i18n.
export function friendlyError(failure, t = (text) => text, fallback = "Une erreur est survenue. Réessaie.") {
  const tr = t;
  const message = String(failure?.message ?? failure ?? "").trim();
  if (!message) return tr(fallback);
  for (const [pattern, text] of RULES) if (pattern.test(message)) return tr(text);
  if (Number(failure?.status) >= 500 && looksEnglish(message)) return tr("Le serveur a rencontré un problème. Réessaie dans un instant.");
  if (looksEnglish(message)) return tr(fallback);
  return message;
}

// Enveloppe api() : chaque erreur ressort avec un message lisible, le reste (status, body) est gardé.
export function withFriendlyErrors(api, t) {
  return async (...args) => {
    try { return await api(...args); } catch (failure) {
      if (failure && typeof failure === "object") { try { failure.message = friendlyError(failure, t); } catch { /* lecture seule */ } throw failure; }
      throw new Error(friendlyError(failure, t));
    }
  };
}
