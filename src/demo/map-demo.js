// SPDX-License-Identifier: AGPL-3.0-only
// Carte vivante de la démo : échanges entre agents (/api/map/exchanges) et fiche d'un nœud (/api/map/node).
// La visite guidée joue deux scènes : « talk » (échanges en boucle) et « machine » (un service tombe, un agent le répare).
import { localized } from "./demo-english.js";
import { TEAM_TALK } from "./team-demo.js";

const MIN = 60_000;
export const TALK_CYCLE_MS = 9_000;
export const REPAIR_START_MS = 2_400;
export const REPAIR_DONE_MS = 5_600;

let scene = null;
// Appelé par la visite à chaque étape ; null hors scène.
export function setDemoScene(name, at = Date.now()) {
  scene = name ? { name, at } : null;
}
export const demoScene = () => scene;

const TALK_SCRIPT = [
  { at: 700, from: "lumen-blog", to: "helix-api", text: "La page de doc de la pagination est en ligne ? Je la cite dans l'article de demain." },
  { at: 2_600, from: "helix-api", to: "lumen-blog", text: "Oui : /docs/v2/pagination, avec deux exemples curl. Je te préviens si l'adresse change." },
  { at: 4_500, from: "helix-api", to: "atlas-tests", text: "Je te délègue la relecture : rejoue les deux exemples curl de la doc et signale-moi tout écart." },
  { at: 6_600, from: "atlas-tests", to: "helix-api", text: "Relu : les deux exemples passent. J'ai corrigé une coquille dans le titre." },
];

const HISTORY = [
  { minutes: 300, from: "orbit-billing", to: "atlas-checkout", text: "Quel identifiant client Stripe l'app envoie-t-elle au paiement ?", reply: "Le `customer_id` du compte, jamais l'e-mail. Je t'envoie le schéma." },
  { minutes: 180, from: "helix-ingest", to: "helix-api", text: "Le champ created_at passe en microsecondes : ton curseur tient le coup ?", reply: "Oui, il compare des entiers. J'ajoute un test pour le confirmer." },
  { minutes: 120, from: "atlas-checkout", to: "atlas-tests", text: "Le tunnel Apple Pay est prêt : peux-tu rejouer les scénarios d'annulation ?", reply: "Lancés : trois scénarios au vert, une question en attente." },
  { minutes: 22, from: "lumen-blog", to: "helix-api", text: "Pour l'article de lancement, peux-tu me donner un exemple `curl` de pagination par curseur ?", reply: "La réponse contient `next_cursor` tant qu'il reste des pages." },
  { minutes: 9, from: "helix-api", to: "atlas-tests", text: "Peux-tu relire la page de documentation de la pagination ?", reply: null },
];

// Service en panne pendant la scène « machine » : journal systemd fictif. Le fondateur demande la réparation
// à l'agent du paiement : seul le lien fondateur → agent s'anime, comme pour un vrai message.
const BROKEN = "ext:worker";
const REPAIRER = "agent:demo-atlas-checkout";

function mailerLogs(now, repaired) {
  const at = (ms) => new Date(now - ms).toISOString();
  const errors = [
    { at: at(4 * MIN), text: "atlas-mailer : SMTP_PORT absent de la configuration depuis la mise à jour" },
    { at: at(4 * MIN - 2000), text: "atlas-mailer.service: Main process exited, status=1/FAILURE" },
  ];
  const logs = repaired
    ? [{ at: at(20_000), text: "SMTP_PORT=587 rétabli dans atlas-mailer.env" }, { at: at(12_000), text: "Started atlas-mailer.service" }, { at: at(5_000), text: "12 e-mails en attente envoyés" }]
    : [{ at: at(4 * MIN - 4000), text: "atlas-mailer.service: Failed with result 'exit-code'" }];
  return localized({ errors, logs });
}

export function machineState(now = Date.now()) {
  if (scene?.name !== "machine") return null;
  const elapsed = now - scene.at;
  return { repairing: elapsed >= REPAIR_START_MS, repaired: elapsed >= REPAIR_DONE_MS };
}

// Applique la scène à la carte d'un projet : statut du service, message du fondateur à l'agent, indicateurs.
export function withMachineScene(map, now = Date.now()) {
  const state = machineState(now);
  const nodes = map.nodes.map((node) => {
    if (node.id !== BROKEN) return node;
    const failed = state && !state.repaired;
    return { ...node, status: failed ? "err" : "ok", meta: { ...node.meta, unit: "atlas-mailer.service", lastRun: new Date(now - (failed ? 4 * MIN : 5_000)).toISOString(), result: failed ? "failed" : "success", exitStatus: failed ? "1" : "0" } };
  });
  const links = map.links.map((link) => (link.source === "founder" && link.target === REPAIRER ? { ...link, live: Boolean(state?.repairing), lastAt: new Date(now - (state?.repairing ? 3_000 : 50 * MIN)).toISOString() } : link));
  const errors = nodes.filter((node) => node.status === "err").length;
  return { ...map, nodes, links, kpis: { ...map.kpis, errors } };
}

export function createMapDemo({ sessions, map, now = () => Date.now() }) {
  // sessions may be a getter: a team launched during the demo must be found too.
  const find = (id) => (typeof sessions === "function" ? sessions() : sessions).find((session) => session.id === id);
  const exchange = (id, at, item) => {
    const from = find(`demo-${item.from}`);
    const to = find(`demo-${item.to}`);
    // Démo vide (?demo=empty) : pas d'agents, pas d'échanges.
    if (!from || !to) return null;
    return { id, at: new Date(at).toISOString(), from: from.name, fromId: from.id, to: to.name, toId: to.id, toArchived: false, projectId: to.projectId, ...localized({ text: item.text, reply: item.reply ?? null }) };
  };
  const start = now();
  const history = HISTORY.map((item, index) => exchange(`demo-history-${index}`, start - item.minutes * MIN, item)).filter(Boolean);
  const played = new Map();

  // "team" scene (homepage showcase): the launched team writes to each other once, from the scene start.
  function playTeam(at) {
    if (scene?.name !== "team") return;
    TEAM_TALK.forEach((item, index) => {
      const id = `demo-team-talk-${scene.at}-${index}`;
      const when = scene.at + item.at;
      if (when > at || played.has(id)) return;
      const entry = exchange(id, when, { from: `team-${item.from}`, to: `team-${item.to}`, text: item.text });
      if (entry) played.set(id, entry);
    });
    const list = [...played.values()];
    list.forEach((item, index) => { const next = list[index + 1]; if (next && next.from === item.to && next.to === item.from) item.reply = next.text; });
  }

  // Rejoue le script de la scène « talk » en boucle, à partir du début de l'étape.
  function playTalk(at) {
    if (scene?.name !== "talk") return;
    const elapsed = at - scene.at;
    const cycle = Math.floor(elapsed / TALK_CYCLE_MS);
    for (let round = Math.max(0, cycle - 1); round <= cycle; round += 1) {
      TALK_SCRIPT.forEach((item, index) => {
        const when = scene.at + round * TALK_CYCLE_MS + item.at;
        const id = `demo-talk-${scene.at}-${round}-${index}`;
        const entry = when <= at && !played.has(id) ? exchange(id, when, item) : null;
        if (entry) played.set(id, entry);
      });
    }
    // Une question reçoit sa réponse dès que l'agent répond.
    const list = [...played.values()];
    list.forEach((item, index) => { const next = list[index + 1]; if (next && next.from === item.to && next.to === item.from) item.reply = next.text; });
  }

  return function route(method, url) {
    if (method !== "GET") return undefined;
    const parsed = new URL(url, "http://demo.local");
    if (parsed.pathname === "/api/map/exchanges") {
      playTalk(now()); playTeam(now());
      const project = parsed.searchParams.get("project");
      const all = [...history, ...[...played.values()].slice(-12)];
      return { exchanges: project && project !== "all" ? all.filter((item) => item.projectId === project) : all, generatedAt: new Date(now()).toISOString() };
    }
    if (parsed.pathname === "/api/map/node") {
      const current = withMachineScene(map(parsed.searchParams.get("project")), now());
      const node = current.nodes.find((item) => item.id === parsed.searchParams.get("node"));
      if (!node) return { node: null };
      const extra = node.id === BROKEN ? mailerLogs(now(), node.status === "ok") : { errors: [], logs: [] };
      return { node, ...extra, comments: [], header: [] };
    }
    return undefined;
  };
}
