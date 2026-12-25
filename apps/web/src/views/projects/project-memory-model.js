// SPDX-License-Identifier: AGPL-3.0-only
export const KINDS = ["constraint", "state", "decision", "howto"];
const PROPOSALS_SHOWN = 5;

// "Mise en production" -> "mise-en-production": the subject a person types becomes the key that replaces the old fact.
export const subjectKey = (subject) => String(subject || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);

// The fact a new one on this subject would replace; private facts have subjects of their own.
export const replacedBy = (facts, key, visibility = "project") => facts.find((fact) => fact.key === key && fact.visibility === visibility) || null;

export const proposalsToShow = (proposals, showsAll) => (showsAll ? proposals : proposals.slice(0, PROPOSALS_SHOWN));
