// SPDX-License-Identifier: AGPL-3.0-only
// Notification permission behind noyau:reminders: "granted", "denied" or "prompt" (never asked). A refusal is final
// for the page: it is reported, never asked again; the first ask happens only when the page call allows it.
export async function reminderPermission({ check, request, ask = true }) {
  const known = (await check())?.display;
  if (known === "granted" || known === "denied") return known;
  if (!ask) return "prompt";
  const answer = (await request())?.display;
  return answer === "granted" || answer === "denied" ? answer : "prompt";
}
