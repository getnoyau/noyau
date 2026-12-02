// SPDX-License-Identifier: AGPL-3.0-only
// Badge d'offre d'un abonnement (Pro, Max 5x, Plus…), commun à tous les moteurs ; rien si l'offre est inconnue.
// plan : { id, label } (server/subscription-plan.js) ; une chaîne seule vient d'une réponse en cache plus ancienne.
import { tr } from "./i18n.js";

export const planLabel = (plan) => (typeof plan === "string" ? plan : plan?.label) || "";

export function PlanBadge({ plan, provider }) {
  const label = planLabel(plan);
  if (!label) return null;
  const manual = typeof plan === "object" && plan?.manual === true;
  // A plan picked by hand is marked so it is never taken for one read from the engine.
  return <small className="quota-plan-badge" data-plan={(typeof plan === "object" && plan.id) || label} data-provider={provider || undefined} data-manual={manual || undefined} title={manual ? tr("Offre choisie à la main") : undefined}>{label}{manual && <span className="quota-plan-manual" aria-label={tr("choisie à la main")}>*</span>}</small>;
}

// Plan picker for an engine that does not tell its plan: the badge then says it was set by hand.
export function ManualPlanSelect({ plans, value, disabled, onChange, label }) {
  return <select className="nyacc-plan" aria-label={label || tr("Offre de l'abonnement")} value={value || ""} disabled={disabled} onChange={(event) => onChange(event.target.value || null)}>
    <option value="">{tr("Offre non précisée")}</option>
    {(plans || []).map((plan) => <option key={plan.id} value={plan.id}>{tr(plan.label)}</option>)}
  </select>;
}
