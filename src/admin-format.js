// SPDX-License-Identifier: AGPL-3.0-only
// Textes du centre admin. tr est injecté : node --test ne charge pas en.json.
const fill = (text, ...values) => text.replace(/\{(\d+)\}/g, (_match, index) => values[index] ?? "");

export function formatBytes(bytes, locale = "fr-FR", tr = fill) {
  const value = Number(bytes) || 0;
  // Clés avec le nombre : « Go » seul désigne aussi la décision go / no-go en anglais.
  const units = [(n) => tr("{0} o", n), (n) => tr("{0} Ko", n), (n) => tr("{0} Mo", n), (n) => tr("{0} Go", n), (n) => tr("{0} To", n)];
  let index = 0;
  let size = value;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  const digits = index === 0 || size >= 10 ? 0 : 1;
  return units[index](new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(size));
}

export function inviteLink(origin, code) {
  return `${origin}/?invite=${encodeURIComponent(code)}`;
}

export function userStatus(user) {
  if (user.disabled) return "disabled";
  if (user.pending) return "pending";
  if (user.invitation?.kind === "reset") return "reset";
  if (user.invitation) return "invited";
  if (!user.hasPassword && !user.primary) return "no-password";
  return "active";
}

export function shareKindLabel(kind, tr = fill) {
  return { project: tr("Projet"), "todo-folder": tr("Dossier Todo"), "files-folder": tr("Dossier de Fichiers"), note: tr("Note"), notebook: tr("Carnet") }[kind] || kind;
}

export function auditPhrase(entry, nameOf, tr = fill) {
  const actor = nameOf(entry.actorId);
  const target = nameOf(entry.targetId);
  const details = entry.details || {};
  switch (entry.action) {
    case "user.create": return tr("{0} a créé le compte {1}", actor, details.name || target);
    case "user.invite": return tr("{0} a envoyé une invitation à {1}", actor, target);
    case "user.invite-cancel": return tr("{0} a annulé l'invitation de {1}", actor, target);
    case "user.invite-accept": return tr("{0} a accepté son invitation", actor);
    case "user.role": return details.to === "admin" ? tr("{0} a nommé {1} administrateur", actor, target) : tr("{0} a retiré le rôle admin à {1}", actor, target);
    case "user.disable": return tr("{0} a désactivé {1}", actor, target);
    case "user.enable": return tr("{0} a réactivé {1}", actor, target);
    case "user.rename": return tr("{0} a renommé {1} en {2}", actor, details.from || target, details.to || target);
    case "user.remove": return tr("{0} a supprimé le compte {1}", actor, details.name || target);
    case "user.password-reset": return tr("{0} a changé le mot de passe de {1}", actor, target);
    case "user.avatar-set": return tr("{0} a changé la photo de {1}", actor, target);
    case "user.avatar-remove": return tr("{0} a retiré la photo de {1}", actor, target);
    case "user.password-clear": return tr("{0} a retiré le mot de passe de {1}", actor, target);
    case "user.approve": return tr("{0} a validé l'inscription de {1}", actor, target);
    case "user.reset-link": return tr("{0} a créé un lien de réinitialisation pour {1}", actor, target);
    case "user.password-reset-done": return tr("{0} a choisi un nouveau mot de passe", actor);
    case "user.sign-out": return entry.actorId === entry.targetId ? tr("{0} a déconnecté ses autres appareils", actor) : tr("{0} a déconnecté {1} de tous ses appareils", actor, target);
    case "session.revoke": return tr("{0} a fermé une session de {1}", actor, target);
    case "user.email": return tr("{0} a changé l'e-mail de {1}", actor, target);
    case "user.limits": return tr("{0} a changé les limites de {1}", actor, target);
    case "user.grants": return tr("{0} a changé les droits de {1}", actor, target);
    case "user.signup": return tr("{0} a créé son compte", actor);
    case "user.signup-request": return tr("{0} a demandé un compte", actor);
    case "instance.setup": return tr("{0} a installé Noyau", actor);
    case "storage.cleanup": return tr("{0} a lancé un nettoyage du stockage", actor);
    case "engine.enabled": return tr("{0} a activé le moteur {1}", actor, details.engine || "?");
    case "engine.disabled": return tr("{0} a désactivé le moteur {1}", actor, details.engine || "?");
    case "ollama.configured": return tr("{0} a réglé l'adresse d'Ollama", actor);
    case "ollama.pull": return tr("{0} a lancé le téléchargement de {1}", actor, details.model || "?");
    case "ollama.removed": return tr("{0} a supprimé le modèle {1}", actor, details.model || "?");
    case "instance.auth-settings": return tr("{0} a changé les règles de connexion", actor);
    case "instance.member-access": return tr("{0} a changé l'accès des membres aux moteurs", actor);
    case "update.start": return tr("{0} a lancé la mise à jour vers Noyau {1}", actor, details.to || "?");
    case "update.done": return tr("Noyau mis à jour : {0} → {1}", details.from || "?", details.to || "?");
    case "update.failed": return tr("Mise à jour vers Noyau {0} échouée, rien n'a changé", details.to || "?");
    case "update.rollback": return details.rolledBack === false ? tr("Mise à jour vers Noyau {0} échouée, retour à {1} impossible", details.to || "?", details.from || "?") : tr("Mise à jour vers Noyau {0} échouée, retour à {1}", details.to || "?", details.from || "?");
    case "update.settings": return tr("{0} a changé la vérification des mises à jour", actor);
    case "share.revoke": return tr("{0} a retiré {1} d'un partage", actor, entry.targetId === "*" ? tr("tout le monde") : target);
    default: return `${actor} · ${entry.action}`;
  }
}
