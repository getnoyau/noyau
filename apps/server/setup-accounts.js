// SPDX-License-Identifier: AGPL-3.0-only
// /api/setup/accounts: each engine's accounts for the setup assistant (one or more per engine),
// with guided sign-in (apps/server/setup-login.js). Reserved to the main profile, like the account settings.
const MAIN = "main";
const STATUS_MS = 10_000;

/**
 * adapters: { [engine]: { multi, list(), connected(accountId), loginCommand(accountId), add?(name), remove?(accountId) } }
 * engines(): the guide's engines ({ id, label, installed, version, install, docs }); logins: LoginJobs.
 */
export function registerSetupAccountRoutes(app, { isPrimary, engines, adapters, logins, now = Date.now }) {
  const cache = new Map();
  const connected = async (engine, account) => {
    const key = `${engine}:${account}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < STATUS_MS) return hit.value;
    const value = await Promise.resolve(adapters[engine].connected(account)).then((result) => (typeof result === "object" ? result : { connected: Boolean(result) }), () => ({ connected: false }));
    cache.set(key, { at: now(), value });
    return value;
  };
  const forget = (engine, account) => cache.delete(`${engine}:${account}`);
  const guard = (handler) => async (request, response, next) => {
    if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can use this." });
    response.set("Cache-Control", "no-store");
    try { await handler(request, response); }
    catch (error) {
      if (error.statusCode && error.statusCode < 500) return response.status(error.statusCode).json({ error: error.message });
      if (error.userFacing) return response.status(400).json({ error: error.message });
      next(error);
    }
  };
  const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
  const adapterOf = (engine) => {
    if (!Object.hasOwn(adapters, engine)) throw fail(404, "Unknown engine.");
    return adapters[engine];
  };
  const accountOf = async (engine, account) => {
    const found = (await adapterOf(engine).list()).find((item) => item.id === account);
    if (!found) throw fail(404, "Account not found.");
    return found;
  };

  async function engineView(engine) {
    const adapter = adapters[engine.id];
    if (!adapter || !engine.installed) return { ...engine, multi: Boolean(adapter?.multi), guided: false, accounts: [] };
    const accounts = await Promise.all((await adapter.list()).map(async (account) => {
      const job = await logins.view(logins.key(engine.id, account.id));
      if (job?.state === "connected") forget(engine.id, account.id);
      const state = await connected(engine.id, account.id);
      return { ...account, connected: Boolean(state.connected), plan: state.plan || null, login: job && job.state !== "connected" ? job : null };
    }));
    return { ...engine, multi: Boolean(adapter.multi), guided: Boolean(logins.available && (await adapter.loginCommand(MAIN)) !== null), accounts };
  }

  app.get("/api/setup/accounts", guard(async (_request, response) => {
    const list = await engines();
    response.json({ engines: await Promise.all(list.map(engineView)) });
  }));

  app.post("/api/setup/accounts/:engine", guard(async (request, response) => {
    const adapter = adapterOf(request.params.engine);
    if (!adapter.multi || !adapter.add) throw fail(409, "This engine supports only one account per machine.");
    try { response.status(201).json({ account: await adapter.add(request.body?.name) }); }
    catch (error) { throw fail(400, error.message); }
  }));

  app.delete("/api/setup/accounts/:engine/:account", guard(async (request, response) => {
    const { engine, account } = request.params;
    const adapter = adapterOf(engine);
    if (account === MAIN || !adapter.remove) throw fail(409, "The primary account cannot be removed here.");
    await accountOf(engine, account);
    await logins.cancel(engine, account);
    try { await adapter.remove(account); } catch (error) { throw fail(409, error.message); }
    forget(engine, account);
    response.json({ ok: true });
  }));

  app.post("/api/setup/accounts/:engine/:account/login", guard(async (request, response) => {
    const { engine, account } = request.params;
    const adapter = adapterOf(engine);
    await accountOf(engine, account);
    if (!logins.available) throw fail(409, "Guided sign-in is unavailable on this machine.");
    const command = await adapter.loginCommand(account);
    if (!command) throw fail(409, "This engine signs in during its first conversation: start an agent with it and follow the card in the thread.");
    forget(engine, account);
    response.status(202).json({ login: await logins.start({ engine, account, command, connected: async () => { forget(engine, account); return (await connected(engine, account)).connected; } }) });
  }));

  app.get("/api/setup/accounts/:engine/:account/login", guard(async (request, response) => {
    const { engine, account } = request.params;
    adapterOf(engine);
    const login = await logins.view(logins.key(engine, account));
    if (!login) throw fail(404, "No sign-in is in progress for this account.");
    response.json({ login });
  }));

  app.post("/api/setup/accounts/:engine/:account/login/input", guard(async (request, response) => {
    const { engine, account } = request.params;
    adapterOf(engine);
    response.json({ login: await logins.input(engine, account, { code: request.body?.code, key: request.body?.key }) });
  }));

  app.delete("/api/setup/accounts/:engine/:account/login", guard(async (request, response) => {
    const { engine, account } = request.params;
    adapterOf(engine);
    await logins.cancel(engine, account);
    response.json({ ok: true });
  }));
}
