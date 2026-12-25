// SPDX-License-Identifier: AGPL-3.0-only
// Words for the kind and expiry of a project fact, shared by the Memory tab and the request card.
import { LOCALE, tr } from "../../i18n.js";

export const KIND_LABELS = { constraint: () => tr("projectMemory.kindConstraint"), state: () => tr("projectMemory.kindState"), decision: () => tr("projectMemory.kindDecision"), howto: () => tr("projectMemory.kindHowto") };
export const factDay = (at) => new Date(at).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" });
export const factTerms = ({ kind, expiresAt }) => [KIND_LABELS[kind]?.(), expiresAt && tr("projectMemory.until", factDay(expiresAt))].filter(Boolean).join(" · ");
