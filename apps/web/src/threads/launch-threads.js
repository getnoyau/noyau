// SPDX-License-Identifier: AGPL-3.0-only
// Même demande envoyée à plusieurs moteurs : un fil par moteur, nommés « Nom · Moteur » pour être regroupés en équipe.
export function threadLaunchPlans(base, engines = [], labelOf = (id) => id) {
  const list = [...new Set(engines.filter(Boolean))];
  if (list.length <= 1) return [{ ...base, assistant: list[0] || base.assistant }];
  const name = String(base.name || "").trim() || "Comparaison";
  return list.map((assistant) => ({ ...base, assistant, name: `${name} · ${labelOf(assistant)}`.slice(0, 60) }));
}

// Lance les fils l'un après l'autre (le garde-fou mémoire du serveur les espace) ; renvoie ceux créés et les erreurs.
export async function launchThreads(api, plans) {
  const created = [];
  const errors = [];
  for (const plan of plans) {
    try {
      const { session } = await api("/api/sessions", { method: "POST", body: JSON.stringify(plan) });
      if (session) created.push(session); else errors.push({ assistant: plan.assistant, message: "Réponse vide" });
    }
    catch (error) { errors.push({ assistant: plan.assistant, message: error.message }); }
  }
  return { created, errors };
}
