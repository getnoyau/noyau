// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

// Same request sent to several engines: one thread per engine, named "Name · Engine" to be grouped as a team.
export function threadLaunchPlans(base, engines = [], labelOf = (id) => id) {
  const list = [...new Set(engines.filter(Boolean))];
  if (list.length <= 1) return [{ ...base, assistant: list[0] || base.assistant }];
  const name = String(base.name || "").trim() || "Comparaison";
  return list.map((assistant) => ({ ...base, assistant, name: `${name} · ${labelOf(assistant)}`.slice(0, 60) }));
}

// Launches threads one after the other (the server memory guard spaces them out); returns those created and the errors.
export async function launchThreads(api, plans) {
  const created = [];
  const errors = [];
  for (const plan of plans) {
    try {
      const { session } = await api("/api/sessions", { method: "POST", body: JSON.stringify(plan) });
      if (session) created.push(session); else errors.push({ assistant: plan.assistant, message: tr("threads.emptyResponse") });
    }
    catch (error) { errors.push({ assistant: plan.assistant, message: error.message }); }
  }
  return { created, errors };
}
