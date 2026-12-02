// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";

const VENDORS = { anthropic: "Anthropic", openai: "OpenAI" };

// Infobulle d'un tarif estimé (resolvePrice côté serveur) : sur quel tarif connu l'estimation repose.
export function estimateTitle(estimate) {
  if (!estimate) return "";
  if (estimate.method === "family") return tr("Estimation : tarif de {0}", estimate.basis);
  if (estimate.method === "vendor-median") return tr("Estimation : tarif médian {0}", VENDORS[estimate.basis] || estimate.basis);
  return tr("Estimation : tarif médian des modèles connus");
}
