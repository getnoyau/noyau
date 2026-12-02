// SPDX-License-Identifier: AGPL-3.0-only
// Erreur de connexion lisible : un titre court et ce qu'il faut faire. tr injecté pour rester testable sous Node.
export function authError(reason, { tr = (text, ...values) => values.reduce((out, value, index) => out.replace(`{${index}}`, value), text), host = "", online = true, fallback = "Connexion impossible." } = {}) {
  if (!reason) return null;
  const code = reason.body?.code || reason.code || "";
  if (reason.status === 429) {
    const minutes = Math.max(1, Math.ceil((reason.retryAfter || 60) / 60));
    return { title: tr("Trop de tentatives."), detail: minutes === 1 ? tr("Réessaie dans une minute.") : tr("Réessaie dans {0} minutes.", minutes) };
  }
  if (code === "profile-disabled") return { title: tr("Compte suspendu"), detail: tr("Un administrateur a suspendu ce compte. Tes données sont conservées : demande-lui de le réactiver.") };
  if (code === "profile-pending") return { title: tr("Compte en attente de validation"), detail: tr("Un administrateur doit d'abord accepter ta demande. Tu pourras te connecter ensuite.") };
  if (code === "invalid-credentials") return { title: tr("Identifiant ou mot de passe incorrect."), detail: tr("Vérifie les majuscules et la disposition du clavier.") };
  if (code === "signup-closed") return { title: tr("Les inscriptions sont fermées."), detail: tr("Demande une invitation à la personne qui administre Noyau.") };
  if (reason.network || reason.status === 0 || reason.name === "TypeError") {
    return online
      ? { title: tr("Noyau ne répond pas"), detail: host ? tr("Le serveur {0} est injoignable. Réessaie dans quelques secondes.", host) : tr("Le serveur est injoignable. Réessaie dans quelques secondes.") }
      : { title: tr("Pas de connexion réseau"), detail: tr("Cet appareil n'est relié à aucun réseau. Vérifie le Wi-Fi ou les données mobiles.") };
  }
  return { title: reason.message || tr(fallback) };
}

// Écran « Noyau ne répond pas » : distingue l'absence de réseau du serveur injoignable, et dit quoi faire.
export function connectionState({ online = true, native = false, address = "" } = {}, tr = (text) => text) {
  if (!online) return { kind: "network", title: tr("Pas de connexion réseau"), lead: tr("Cet appareil n'est relié à aucun réseau. Noyau se reconnecte tout seul dès que le Wi-Fi ou les données mobiles reviennent.") };
  return {
    kind: "server",
    title: tr("Serveur injoignable"),
    lead: native
      ? tr("Le réseau fonctionne, mais le serveur ne répond pas. Il est peut-être éteint, ou hors de portée sans le tunnel WireGuard.")
      : tr("Le réseau fonctionne, mais le serveur ne répond pas. Il redémarre peut-être, ou il est éteint."),
    address,
  };
}

// Adresse affichée sans le schéma ni la barre finale : « atlas.local:4242 ».
export function displayAddress(url = "") {
  return String(url || "").replace(/^[a-z]+:\/\//i, "").replace(/\/+$/, "");
}
