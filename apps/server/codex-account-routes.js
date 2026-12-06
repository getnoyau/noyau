// SPDX-License-Identifier: AGPL-3.0-only
// Additional Codex accounts: settings, per-account quota and switching an agent's Codex account.
import { readCodexRateLimits } from "./codex-quota.js";

const QUOTA_MS = 5 * 60_000;
const STATUS_MS = 15_000;

export function registerCodexAccountRoutes(app, { codexAccounts, store, tmux, isPrimary, canManage = isPrimary, canUse = () => true, primaryProfileId = null, sessionOwned, relaunchAgent, agentWorking = async () => false, codexBinary, readLimits = readCodexRateLimits, now = Date.now }) {
  const statuses = new Map();
  const quotas = new Map();
  const reading = new Map();

  async function status(id) {
    const cached = statuses.get(id);
    if (cached && now() - cached.at < STATUS_MS) return cached.value;
    const value = await codexAccounts.inspect(id).catch(() => ({ connected: false, method: null }));
    statuses.set(id, { at: now(), value });
    return value;
  }

  // Background reading: the list answers immediately with the last known value.
  function refreshQuota(id) {
    if (reading.has(id) || now() - (quotas.get(id)?.at || 0) < QUOTA_MS) return;
    const binary = codexBinary();
    if (!binary) return;
    reading.set(id, readLimits(binary, { env: codexAccounts.environment(id), timeout: 15_000, detailed: true })
      .then((result) => {
        const { windows = [], plan = null } = Array.isArray(result) ? { windows: result } : result || {};
        quotas.set(id, { at: now(), plan, windows: windows.map(({ label, remainingPercent, resetsAt }) => ({ label, remainingPercent, resetsAt: resetsAt || null })) });
      }, () => quotas.set(id, { at: now(), windows: [] }))
      .finally(() => reading.delete(id)));
  }

  async function view(account) {
    const state = await status(account.id);
    if (state.connected) refreshQuota(account.id);
    // Plan from the last quota reading, else from the account's own auth.json (inspect).
    return { ...account, ...state, plan: state.connected ? quotas.get(account.id)?.plan || state.plan || null : null, loginCommand: codexAccounts.loginCommand(account.id), quota: quotas.get(account.id)?.windows || null };
  }

  const primaryOnly = (handler) => async (request, response, next) => {
    if (!canManage(request)) return response.status(403).json({ error: "Your account is not allowed to manage subscriptions." });
    try { await handler(request, response); } catch (error) { next(error); }
  };
  // Each person manages the accounts they added; the primary also keeps those added before accounts had an owner.
  const ownerOf = (account) => account?.profileId || primaryProfileId;
  const mine = (request) => codexAccounts.list().filter((account) => ownerOf(account) === request.profile?.id || (!account.profileId && isPrimary(request)));
  const owned = (request, id) => mine(request).some((account) => account.id === id);
  const notFound = (response) => response.status(404).json({ error: "Codex account not found." });
  const fail = (response, error) => response.status(400).json({ error: error.message });

  app.get("/api/codex-accounts", primaryOnly(async (request, response) => {
    response.set("Cache-Control", "no-store").json({ accounts: await Promise.all(mine(request).map(view)) });
  }));

  app.post("/api/codex-accounts", primaryOnly(async (request, response) => {
    try { const account = await codexAccounts.add(request.body?.name, request.profile?.id || null); response.status(201).json({ account: { ...account, connected: false, loginCommand: codexAccounts.loginCommand(account.id) } }); }
    catch (error) { fail(response, error); }
  }));

  app.patch("/api/codex-accounts/:accountId", primaryOnly(async (request, response) => {
    if (!owned(request, request.params.accountId)) return notFound(response);
    try { response.json({ account: await codexAccounts.rename(request.params.accountId, request.body?.name) }); }
    catch (error) { fail(response, error); }
  }));

  app.delete("/api/codex-accounts/:accountId", primaryOnly(async (request, response) => {
    if (!owned(request, request.params.accountId)) return notFound(response);
    try { await codexAccounts.remove(request.params.accountId, store.all()); statuses.delete(request.params.accountId); quotas.delete(request.params.accountId); response.json({ ok: true }); }
    catch (error) { fail(response, error); }
  }));

  app.get("/api/sessions/:id/codex-account", primaryOnly(async (request, response) => {
    const metadata = store.get(request.params.id);
    if (!metadata || metadata.assistant !== "codex" || !sessionOwned(request.profile.id, request.params.id)) return response.status(404).json({ error: "Codex agent not found." });
    const accounts = await Promise.all(codexAccounts.list().filter((account) => canUse(request.profile.id, `codex:${account.id}`)).map(async (account) => ({ ...account, connected: (await status(account.id)).connected })));
    response.set("Cache-Control", "no-store").json({ current: metadata.codexAccountId || null, accounts });
  }));

  // Same thread, restarted with the chosen account's CODEX_HOME (null = ~/.codex).
  app.post("/api/sessions/:id/codex-account", primaryOnly(async (request, response) => {
    const id = request.params.id;
    const metadata = store.get(id);
    if (!metadata || metadata.assistant !== "codex" || !sessionOwned(request.profile.id, id)) return response.status(404).json({ error: "Codex agent not found." });
    const target = request.body?.accountId || null;
    if (target && (typeof target !== "string" || !codexAccounts.list().some((account) => account.id === target))) return response.status(404).json({ error: "Codex account not found." });
    if (!canUse(request.profile.id, target ? `codex:${target}` : "codex:primary")) return response.status(403).json({ error: "This subscription is not shared with you." });
    if ((metadata.codexAccountId || null) === target) return response.json({ ok: true, unchanged: true });
    if (target && !(await status(target)).connected) return response.status(409).json({ error: "Connect this Codex account in Settings first." });
    if (target && codexAccounts.list().find((account) => account.id === target)?.enabled === false) return response.status(409).json({ error: "This Codex account is disabled in Settings > Accounts and engines." });
    if (!(await tmux.list()).some((item) => item.id === id)) return response.status(404).json({ error: "Agent not found." });
    if (await agentWorking(id)) return response.status(409).json({ error: "The agent is working. Try again when it finishes." });
    const previous = metadata.codexAccountId || null;
    await store.set(id, { ...store.get(id), codexAccountId: target });
    try { response.json({ ok: true, ...(await relaunchAgent(id)) }); }
    catch (error) { await store.set(id, { ...store.get(id), codexAccountId: previous }); response.status(409).json({ error: error.message }); }
  }));

  // Accounts and last quotas read, for automatic switching; triggers a new reading if needed.
  return {
    // Last known plan of an added account, without waiting for a new reading.
    plan(id) { return quotas.get(id)?.plan || statuses.get(id)?.value?.plan || null; },
    // Last readings of the enabled, signed-in accounts, without waiting: kicks a background reading when stale.
    knownQuotas() {
      return codexAccounts.list().filter((account) => account.enabled !== false).flatMap((account) => {
        const state = statuses.get(account.id);
        if (!state || now() - state.at >= STATUS_MS) void status(account.id).then((value) => { if (value.connected) refreshQuota(account.id); });
        else if (state.value.connected) refreshQuota(account.id);
        const windows = state?.value?.connected ? quotas.get(account.id)?.windows || [] : [];
        return windows.length ? [{ id: account.id, windows }] : [];
      });
    },
    async snapshot() {
      return Promise.all(codexAccounts.list().map(async (account) => {
        const state = await status(account.id);
        if (state.connected) refreshQuota(account.id);
        const reading = quotas.get(account.id);
        return { ...account, connected: Boolean(state.connected), quota: reading?.windows?.length ? { windows: reading.windows, updatedAt: new Date(reading.at).toISOString() } : null };
      }));
    },
  };
}
