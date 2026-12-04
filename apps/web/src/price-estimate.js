// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";

const VENDORS = { anthropic: "Anthropic", openai: "OpenAI" };

// Infobulle d'un tarif estimé (resolvePrice côté serveur) : sur quel tarif connu l'estimation repose.
export function estimateTitle(estimate) {
  if (!estimate) return "";
  if (estimate.method === "family") return tr("price.estimatePricing", estimate.basis);
  if (estimate.method === "vendor-median") return tr("price.estimateMedianPricing", VENDORS[estimate.basis] || estimate.basis);
  return tr("price.estimateMedianPricingKnownModels");
}
