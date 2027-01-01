// SPDX-License-Identifier: AGPL-3.0-only
// Facts of the demo project and the preview of what an agent receives. Everything is invented and kept in memory.
import { demoEnglish } from "./demo-english.js";

const DAY = 86_400_000;
const PROJECT = "orbit";
const say = (en, fr) => (demoEnglish() ? en : fr);

function facts(now) {
  const at = (days) => new Date(now - days * DAY).toISOString();
  const fact = (id, key, kind, text, days, agent, rest = {}) => ({ id, key, kind, text, visibility: "project", status: "current", createdAt: at(days), verifiedAt: at(days), expiresAt: null, source: { agent, commit: null, files: [] }, ...rest });
  return [
    fact("f_1", "releases", "constraint", say("Never release on a Friday: support is closed at the weekend.", "Jamais de mise en ligne le vendredi : le support est fermé le week-end."), 12, "Atlas", { isPinned: true }),
    fact("f_2", "customer.data", "constraint", say("Customer addresses never leave our server, not even in a test.", "Les adresses des clients ne quittent jamais notre serveur, même pour un essai."), 30, "Atlas"),
    fact("f_3", "release.live", "state", say("Version 2.4 is live. Version 2.5 waits for the new receipts.", "La version 2.4 est en ligne. La 2.5 attend les nouveaux reçus."), 1, "Release", { expiresAt: new Date(now + 6 * DAY).toISOString(), source: { agent: "Release", commit: "b46c0619", files: [] } }),
    fact("f_4", "payments.provider", "decision", say("Payments stay with one provider until spring: two would double the accounting work.", "Un seul prestataire de paiement jusqu'au printemps : deux doubleraient le travail de comptabilité."), 20, "Atlas"),
    fact("f_5", "database.copy", "howto", say("For a realistic test, copy the anonymised database with scripts/copy-db.sh.", "Pour un essai réaliste, copier la base anonymisée avec scripts/copy-db.sh."), 9, "Nova", { source: { agent: "Nova", commit: null, files: ["scripts/copy-db.sh"] } }),
    fact("f_6", "beta.testers", "state", say("Twelve customers are testing the new cart.", "Douze clients essaient le nouveau panier."), 11, "Nova", { status: "expired", expiresAt: at(4) }),
    fact("f_7", "receipts.template", "decision", say("Receipts use the template in emails/receipt-v1.html.", "Les reçus utilisent le modèle emails/receipt-v1.html."), 26, "Nova", { status: "outdated", doubt: { reasons: [{ kind: "file", name: "emails/receipt-v1.html" }] } }),
  ];
}

const proposals = (now) => [{
  id: "p_1", key: "emails.tone", kind: "decision", text: say("E-mails to customers address them by first name and stay under six lines.", "Les courriels aux clients les appellent par leur prénom et restent sous six lignes."),
  why: say("Asked twice by the founder.", "Demandé deux fois par le fondateur."),
  source: { agent: "Nova", at: new Date(now - 40 * DAY).toISOString(), notes: 2, excerpt: say("Founder: shorter e-mails, use the first name.", "Fondateur : des courriels plus courts, avec le prénom.") },
}];

export function createMemoryDemo({ now }) {
  const state = { facts: facts(now), archived: [], proposals: proposals(now) };
  let created = 0;
  const set = ({ key, kind, text }, source = { agent: say("You", "Vous"), commit: null, files: [] }) => {
    const at = new Date().toISOString();
    const old = state.facts.find((fact) => fact.key === key);
    if (old) state.archived.unshift({ ...old, archivedAt: at });
    created += 1;
    state.facts = [...state.facts.filter((fact) => fact !== old), { id: `f_new${created}`, key, kind, text, visibility: "project", status: "current", isPinned: old?.isPinned, createdAt: at, verifiedAt: at, expiresAt: null, source }];
  };
  const preview = (moment) => {
    const rules = say("Read your memory, note what the code does not say, and finish what you started.", "Lis ta mémoire, note ce que le code ne dit pas et termine ce que tu as commencé.");
    const list = state.facts.filter((fact) => fact.status === "current").map((fact) => `- [${fact.key}] ${fact.text}`).join("\n");
    const last = say("Add the receipt after payment.\n\nDone: the receipt leaves by e-mail. Next: the refund page.", "Ajoute le reçu après le paiement.\n\nFait : le reçu part par courriel. Ensuite : la page de remboursement.");
    const parts = (moment === "handover" ? [["Last exchange", last]] : [...(moment === "launch" ? [["Noyau rules and tools", rules]] : []), ["Project facts", list], ["Last reply saved", last]]).map(([title, text]) => ({ title, text, tokens: Math.ceil(text.length / 4) }));
    const text = parts.map((part) => `## ${part.title}\n${part.text}`).join("\n\n");
    return { moment, text, tokens: Math.ceil(text.length / 4), parts, aroundTokens: 0 };
  };
  return function route(method, url, body = {}) {
    const { pathname, searchParams } = new URL(url, "http://demo.local");
    if (method === "GET" && /^\/api\/sessions\/[^/]+\/memory-preview$/.test(pathname)) return preview(searchParams.get("moment") || "launch");
    const match = pathname.match(/^\/api\/projects\/([^/]+)\/memory(?:\/(facts|proposals)(?:\/([^/]+))?(?:\/(confirm|archive|pin|edit|restore))?)?$/);
    if (!match) return undefined;
    const [, project, kind, id, action] = match;
    if (method === "GET") return project === PROJECT ? { canEdit: true, ...state } : { canEdit: true, facts: [], archived: [], proposals: [] };
    const fact = state.facts.find((item) => item.id === id);
    if (kind === "proposals") {
      const item = state.proposals.find((proposal) => proposal.id === id);
      state.proposals = state.proposals.filter((proposal) => proposal.id !== id);
      if (item && body.isAccepted) set({ key: item.key, kind: body.kind || item.kind, text: body.text || item.text });
    } else if (!id) set(body);
    else if (action === "edit") state.facts = state.facts.map((item) => (item === fact ? { ...fact, kind: body.kind, text: body.text } : item));
    else if (action === "restore") {
      const { archivedAt: _archivedAt, ...old } = state.archived.find((item) => item.id === id);
      const replaced = state.facts.find((item) => item.key === old.key);
      state.archived = [...(replaced ? [{ ...replaced, archivedAt: new Date().toISOString() }] : []), ...state.archived.filter((item) => item.id !== id)];
      state.facts = [...state.facts.filter((item) => item !== replaced), old];
    }
    else if (action === "archive") { state.facts = state.facts.filter((item) => item !== fact); state.archived.unshift({ ...fact, archivedAt: new Date().toISOString() }); }
    else if (action === "pin") fact.isPinned = Boolean(body.isPinned);
    else if (action === "confirm") Object.assign(fact, { status: "current", doubt: null, verifiedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 7 * DAY).toISOString() });
    return {};
  };
}
