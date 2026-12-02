// SPDX-License-Identifier: AGPL-3.0-only
// Comptes des moteurs en démo (et dans la page e2e de l'assistant) : même forme que /api/setup/accounts,
// connexion simulée sans terminal ni réseau. Scénario « network » : échec réseau, nouvel essai automatique, puis échec.
const ENGINES = [
  { id: "claude", label: "Claude Code", installed: true, version: "2.4.1", multi: true, install: "curl -fsSL https://claude.ai/install.sh | bash", docs: "https://docs.claude.com/claude-code", accounts: [{ id: "main", name: "Compte principal", main: true, connected: true, plan: "Max" }] },
  { id: "codex", label: "Codex", installed: true, version: "0.98.0", multi: true, install: "npm install -g @openai/codex", docs: "https://developers.openai.com/codex/cli", accounts: [{ id: "main", name: "Compte principal", main: true, connected: false, plan: null }] },
  { id: "antigravity", label: "Antigravity", installed: false, version: null, multi: false, install: null, docs: "https://antigravity.google", accounts: [] },
  { id: "gemini", label: "Gemini CLI", installed: false, version: null, multi: false, install: "npm install -g @google/gemini-cli", docs: "https://github.com/google-gemini/gemini-cli", accounts: [] },
];

const copy = (value) => JSON.parse(JSON.stringify(value));

export function createSetupAccountsDemo({ engines = ENGINES, scenario = () => "ok" } = {}) {
  const state = copy(engines);
  const jobs = new Map();
  let next = 1;
  let started = 0;
  const engineOf = (id) => state.find((engine) => engine.id === id);
  const accountOf = (engine, id) => engineOf(engine)?.accounts.find((account) => account.id === id);
  const fail = (status, error) => { throw Object.assign(new Error(error), { status }); };

  function advance(job) {
    job.polls += 1;
    if (job.state === "connected" || job.state === "failed") return job;
    if (job.scenario === "network") {
      if (job.polls >= 2 && job.attempt === 1) Object.assign(job, { state: "retrying", retryInMs: 3000, error: { kind: "network", transient: true, detail: "getaddrinfo ENOTFOUND" }, url: null, userCode: null });
      if (job.polls >= 4) Object.assign(job, { state: "failed", attempt: 2, retryInMs: null });
      return job;
    }
    if (job.polls >= 1 && job.state === "starting") {
      Object.assign(job, job.engine === "codex"
        ? { state: "waiting", url: "https://auth.openai.com/codex/device", userCode: "7P0K-M9U5" }
        : { state: "waiting", url: "https://claude.ai/oauth/authorize?code=true&demo=1", needsCode: true });
    }
    // Codex : le code se saisit sur la page du fournisseur ; la démo considère la connexion faite peu après.
    if (job.engine === "codex" && job.polls >= 6) connect(job);
    return job;
  }
  function connect(job) {
    Object.assign(job, { state: "connected", needsCode: false, error: null });
    const account = accountOf(job.engine, job.account);
    if (account) Object.assign(account, { connected: true, plan: job.engine === "claude" ? "Pro" : null });
  }
  const view = (job) => ({ engine: job.engine, account: job.account, state: job.state, attempt: job.attempt, startedAt: job.startedAt, url: job.url || null, userCode: job.userCode || null, needsCode: Boolean(job.needsCode), lines: [], error: job.error || null, retryInMs: job.retryInMs ?? null });

  function route(method, url, body = {}) {
    const { pathname } = new URL(url, "http://demo.local");
    if (!pathname.startsWith("/api/setup/accounts")) return undefined;
    if (pathname === "/api/setup/accounts" && method === "GET") {
      return { engines: state.map((engine) => ({ ...engine, guided: engine.installed, accounts: engine.accounts.map((account) => {
        const job = jobs.get(`${engine.id}:${account.id}`);
        if (job) advance(job);
        return { ...account, login: job && job.state !== "connected" ? view(job) : null };
      }) })) };
    }
    const parts = pathname.split("/").slice(4).map(decodeURIComponent);
    const [engineId, accountId, action, sub] = parts;
    const engine = engineOf(engineId);
    if (!engine) return fail(404, "Moteur inconnu.");
    if (parts.length === 1 && method === "POST") {
      const name = String(body.name || "").trim();
      if (!name) return fail(400, "Donne un nom à ce compte.");
      const account = { id: `demo-${next++}`, name, connected: false, plan: null };
      engine.accounts.push(account);
      return { account };
    }
    if (parts.length === 2 && method === "DELETE") { engine.accounts = engine.accounts.filter((account) => account.id !== accountId || account.main); return { ok: true }; }
    if (action !== "login" || !accountOf(engineId, accountId)) return fail(404, "Compte introuvable.");
    const key = `${engineId}:${accountId}`;
    if (!sub && method === "POST") {
      const previous = jobs.get(key);
      // Un nouvel essai demandé à la main réussit : le réseau est revenu.
      const job = { engine: engineId, account: accountId, attempt: 1, polls: 0, startedAt: ++started, state: "starting", scenario: previous ? "ok" : scenario(engineId, accountId) };
      jobs.set(key, job);
      return { login: view(job) };
    }
    if (!sub && method === "GET") { const job = jobs.get(key); return job ? { login: view(advance(job)) } : fail(404, "Aucune connexion en cours."); }
    if (!sub && method === "DELETE") { jobs.delete(key); return { ok: true }; }
    if (sub === "input" && method === "POST") {
      const job = jobs.get(key);
      if (!job) return fail(409, "Aucune connexion en cours pour ce compte.");
      if (body.code !== undefined && !/^[\w\-#.~:/=+@]{4,500}$/.test(String(body.code).trim())) return fail(400, "Code invalide : colle le code tel qu'il est affiché.");
      connect(job);
      return { login: view(job) };
    }
    return undefined;
  }
  // Un moteur est prêt dès qu'un de ses comptes est connecté (état repris par /api/setup/status en démo).
  route.signedIn = (id) => Boolean(engineOf(id)?.accounts.some((account) => account.connected));
  return route;
}
