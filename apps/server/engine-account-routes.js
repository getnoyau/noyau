// SPDX-License-Identifier: AGPL-3.0-only
// Accounts of the other engines (apps/server/engine-accounts.js): settings, guided sign-in, quota and plan per
// account, and the account an agent runs on. Every route is scoped to the profile that owns the account.
import { ACCOUNT_SPECS, effectivePlan, planChoices, supportsAccounts } from "./engine-accounts.js";

const STATUS_MS = 15_000;
const QUOTA_MS = 5 * 60_000;
const PLAN_MS = 6 * 60 * 60_000;
const shellQuote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

/**
 * accounts: EngineAccounts; logins: LoginJobs; binary(engine) -> absolute path or null;
 * readQuota(engine, env) -> { windows } (engines whose spec has quota: true);
 * detectPlan(engine, dir) -> plan badge or null, read-only and silent on failure;
 * labels(engine) -> display name; loginArgs(engine) -> arguments of the CLI's sign-in; sessionOwned(profileId, id); relaunchAgent(id); agentWorking(id).
 */
export function registerEngineAccountRoutes(app, { accounts, logins, store, tmux, primaryProfileId, canUse = (profileId, _key, account) => (account?.profileId || primaryProfileId) === profileId, binary, labels = (engine) => engine, loginArgs = (engine) => ACCOUNT_SPECS[engine].login || [], readQuota = null, detectPlan = null, sessionOwned, relaunchAgent, agentWorking = async () => false, onChanged = () => {}, now = Date.now }) {
  const statuses = new Map();
  const quotas = new Map();
  const plans = new Map();
  const reading = new Map();
  const ownerOf = (request) => request.profile?.id;
  const fail = (status, message) => Object.assign(new Error(message), { statusCode: status });

  async function connected(id) {
    const hit = statuses.get(id);
    if (hit && now() - hit.at < STATUS_MS) return hit.value;
    const value = await accounts.connected(id).catch(() => false);
    statuses.set(id, { at: now(), value });
    return value;
  }
  const forget = (id) => { statuses.delete(id); quotas.delete(id); plans.delete(id); };

  // Background readings: lists answer at once with the last known value.
  function refresh(account) {
    if (reading.has(account.id)) return;
    const env = accounts.environment(account.id);
    const tasks = [];
    if (readQuota && ACCOUNT_SPECS[account.engine]?.quota && now() - (quotas.get(account.id)?.at || 0) >= QUOTA_MS) {
      tasks.push(Promise.resolve(readQuota(account.engine, env)).then((result) => {
        quotas.set(account.id, { at: now(), windows: (result?.windows || []).map(({ label, remainingPercent, resetsAt, windowMinutes }) => ({ label, remainingPercent, resetsAt: resetsAt || null, windowMinutes: windowMinutes || null })) });
      }, () => quotas.set(account.id, { at: now(), windows: [] })));
    }
    if (detectPlan && now() - (plans.get(account.id)?.at || 0) >= PLAN_MS) {
      tasks.push(Promise.resolve(detectPlan(account.engine, accounts.directory(account.id))).then((plan) => plans.set(account.id, { at: now(), plan: plan || null }), () => plans.set(account.id, { at: now(), plan: null })));
    }
    if (tasks.length) reading.set(account.id, Promise.allSettled(tasks).finally(() => reading.delete(account.id)));
  }

  async function view(account) {
    const isConnected = await connected(account.id);
    if (isConnected) refresh(account);
    const detected = isConnected ? plans.get(account.id)?.plan || null : null;
    const login = await logins.view(logins.key(account.engine, account.id));
    if (login?.state === "connected") statuses.delete(account.id);
    return {
      ...account,
      connected: isConnected,
      plan: effectivePlan(detected, account.engine, account.manualPlan),
      detectedPlan: detected,
      quota: isConnected ? quotas.get(account.id)?.windows || null : null,
      login: login && login.state !== "connected" ? login : null,
    };
  }

  const owned = (request, id) => {
    const account = accounts.owned(id, ownerOf(request), primaryProfileId);
    if (!account) throw fail(404, "Account not found.");
    return account;
  };

  const guard = (handler) => async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    try { await handler(request, response); }
    catch (error) {
      if (error.statusCode && error.statusCode < 500) return response.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  };

  function loginCommand(account) {
    const bin = binary(account.engine);
    if (!bin) throw fail(409, `${labels(account.engine)} is not installed on this computer.`);
    const env = Object.entries(accounts.environment(account.id) || {}).map(([key, value]) => `${key}=${shellQuote(value)}`).join(" ");
    return `env BROWSER=true NO_BROWSER=true ${env} ${shellQuote(bin)} ${loginArgs(account.engine).map(shellQuote).join(" ")}`.trim();
  }

  app.get("/api/engine-accounts", guard(async (request, response) => {
    const list = accounts.list({ profileId: ownerOf(request), primaryProfileId });
    const engines = Object.keys(ACCOUNT_SPECS).map((id) => ({ id, label: labels(id), installed: Boolean(binary(id)), quota: Boolean(ACCOUNT_SPECS[id].quota), plans: planChoices(id) }));
    response.json({ engines, guided: Boolean(logins.available), accounts: await Promise.all(list.map(view)) });
  }));

  app.post("/api/engine-accounts", guard(async (request, response) => {
    const engine = String(request.body?.engine || "");
    if (!supportsAccounts(engine)) throw fail(400, "This engine does not support multiple accounts.");
    const account = await accounts.add({ engine, name: request.body?.name, profileId: ownerOf(request) });
    onChanged();
    response.status(201).json({ account: await view(accounts.list({ profileId: ownerOf(request), primaryProfileId }).find((item) => item.id === account.id)) });
  }));

  app.patch("/api/engine-accounts/:accountId", guard(async (request, response) => {
    owned(request, request.params.accountId);
    const changes = {};
    if (request.body?.name !== undefined) changes.name = request.body.name;
    if (request.body?.manualPlan !== undefined) changes.manualPlan = request.body.manualPlan || null;
    await accounts.update(request.params.accountId, changes);
    onChanged();
    response.json({ account: await view(accounts.list({ profileId: ownerOf(request), primaryProfileId }).find((item) => item.id === request.params.accountId)) });
  }));

  app.delete("/api/engine-accounts/:accountId", guard(async (request, response) => {
    const account = owned(request, request.params.accountId);
    await logins.cancel(account.engine, account.id);
    await accounts.remove(account.id, store.all());
    forget(account.id);
    onChanged();
    response.json({ ok: true });
  }));

  app.post("/api/engine-accounts/:accountId/login", guard(async (request, response) => {
    const account = owned(request, request.params.accountId);
    if (!logins.available) throw fail(409, "Guided sign-in is unavailable on this machine.");
    await accounts.prepare(account.id);
    const command = loginCommand(account);
    statuses.delete(account.id);
    response.status(202).json({ login: await logins.start({ engine: account.engine, account: account.id, command, connected: async () => { forget(account.id); return connected(account.id); } }) });
  }));

  app.get("/api/engine-accounts/:accountId/login", guard(async (request, response) => {
    const account = owned(request, request.params.accountId);
    const login = await logins.view(logins.key(account.engine, account.id));
    if (!login) throw fail(404, "No sign-in in progress for this account.");
    if (login.state === "connected") forget(account.id);
    response.json({ login });
  }));

  app.post("/api/engine-accounts/:accountId/login/input", guard(async (request, response) => {
    const account = owned(request, request.params.accountId);
    response.json({ login: await logins.input(account.engine, account.id, { code: request.body?.code, key: request.body?.key }) });
  }));

  app.delete("/api/engine-accounts/:accountId/login", guard(async (request, response) => {
    const account = owned(request, request.params.accountId);
    await logins.cancel(account.engine, account.id);
    response.json({ ok: true });
  }));

  // An agent runs only on its owner's accounts; null = the machine's own sign-in of the engine.
  const agentOf = (request) => {
    const metadata = store.get(request.params.id);
    if (!metadata || !supportsAccounts(metadata.assistant) || !sessionOwned(request.profile.id, request.params.id)) throw fail(404, "Agent not found.");
    return metadata;
  };
  // Accounts a profile may run on: its own and those shared with it.
  const usableAccounts = (profileId, engine = null) => accounts.list({ engine, primaryProfileId }).filter((account) => canUse(profileId, `${account.engine}:${account.id}`, account));
  const ownerAccounts = (metadata) => usableAccounts(metadata.profileId || primaryProfileId, metadata.assistant);

  app.get("/api/sessions/:id/engine-account", guard(async (request, response) => {
    const metadata = agentOf(request);
    const list = await Promise.all(ownerAccounts(metadata).map(async (account) => ({ id: account.id, name: account.name, enabled: account.enabled, connected: await connected(account.id), plan: effectivePlan(plans.get(account.id)?.plan || null, account.engine, account.manualPlan) })));
    response.json({ engine: metadata.assistant, current: metadata.engineAccountId || null, accounts: list });
  }));

  app.post("/api/sessions/:id/engine-account", guard(async (request, response) => {
    const id = request.params.id;
    const metadata = agentOf(request);
    const target = request.body?.accountId || null;
    const account = target ? ownerAccounts(metadata).find((item) => item.id === target) : null;
    if (target && !account) throw fail(404, "Account not found.");
    if ((metadata.engineAccountId || null) === target) return response.json({ ok: true, unchanged: true });
    if (account && !await connected(account.id)) throw fail(409, "Sign in to this account in Settings first.");
    if (account && account.enabled === false) throw fail(409, "This account is disabled in Settings > Accounts and engines.");
    if (!(await tmux.list()).some((item) => item.id === id)) throw fail(404, "Agent not found.");
    if (await agentWorking(id)) throw fail(409, "The agent is working. Try again when it finishes.");
    const previous = metadata.engineAccountId || null;
    await store.set(id, { ...store.get(id), engineAccountId: target });
    try { response.json({ ok: true, ...(await relaunchAgent(id)) }); }
    catch (error) { await store.set(id, { ...store.get(id), engineAccountId: previous }); throw fail(409, error.message); }
  }));

  return {
    // Candidates for the automatic switch of one agent: its owner's accounts, with the last confirmed quota.
    async candidates(metadata) {
      return Promise.all(ownerAccounts(metadata).map(async (account) => {
        const isConnected = await connected(account.id);
        if (isConnected) refresh(account);
        const quota = quotas.get(account.id);
        return { id: account.id, name: account.name, enabled: account.enabled, connected: isConnected, quota: quota?.windows?.length ? { windows: quota.windows, updatedAt: new Date(quota.at).toISOString() } : null };
      }));
    },
    // Last readings of a profile's usable, enabled, signed-in accounts, without waiting: kicks a background reading when stale.
    knownQuotas(profileId) {
      return usableAccounts(profileId).filter((account) => account.enabled !== false).flatMap((account) => {
        const state = statuses.get(account.id);
        if (!state || now() - state.at >= STATUS_MS) void connected(account.id).then((value) => { if (value) refresh(account); });
        else if (state.value) refresh(account);
        const windows = state?.value ? quotas.get(account.id)?.windows || [] : [];
        return windows.length ? [{ id: account.id, engine: account.engine, windows }] : [];
      });
    },
    // Subscriptions list: owner's accounts, detected plan (if connected) and manual plan kept apart.
    items(profileId) {
      return accounts.list({ profileId, primaryProfileId }).map((account) => ({ engine: account.engine, accountId: account.id, name: account.name, enabled: account.enabled, detectedPlan: statuses.get(account.id)?.value ? plans.get(account.id)?.plan || null : null, manualPlan: account.manualPlan }));
    },
  };
}
