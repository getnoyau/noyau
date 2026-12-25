// SPDX-License-Identifier: AGPL-3.0-only
import { antigravityFamily, antigravityShown, usesGemini } from "../../../packages/shared/antigravity-family.js";
import { quotaConfirmed, quotaExhausted, quotaFallbacks, quotaWindows, subscriptionKey } from "../../../packages/shared/quota-fallback.js";
import { assertEngineAllowed } from "../agent-restrictions.js";
import { paneAgentState } from "../agent-status.js";
import { selectClaudeAccount, selectClaudeFallback } from "../claude-account-selection.js";
import { creationOrder, orderItems, priorityRank, quotaLeft } from "../engine-priority.js";
import { accountEngines, effectivePlan, manualPlan as manualPlanBadge, planChoices } from "../engine-accounts.js";
import { HOURLY, logEvent, swallow } from "../observability.js";
import { agentNotificationTitle } from "../prompt-watcher.js";
import { AccountAutoSwitch, CodexAutoSwitch, EngineAutoSwitch, pickAccount } from "../quota-switch.js";
import { assistantLabel } from "../sessions/assistants.js";
import { planBadge } from "../subscription-plan.js";
import { refreshExpiredQuota } from "../usage.js";
import { currentGoal, resumeWithGoal } from "../agent-goal.js";
import os from "node:os";
import path from "node:path";

const RESUME_AFTER_SWITCH_DELAY_MS = 12_000;
const CLAUDE_SWITCH_COOLDOWN_MS = 90_000;
// An engine that did not start is not tried again at once: the agent would go back and forth.
const FAILED_SWITCH_COOLDOWN_MS = 10 * 60_000;
const failedRecently = (metadata) => {
  const last = metadata?.contextEvents?.at(-1);
  return last?.kind === "switch-failed" && Date.now() - Date.parse(last.at) < FAILED_SWITCH_COOLDOWN_MS;
};
const MAX_CONTEXT_EVENTS = 30;
const CLAUDE_LIVE_SOURCES = new Set(["usage-live", "statusline-live"]);
const BUILTIN_QUOTA_ENGINES = new Set(["claude", "codex", "antigravity"]);

const claudeQuotaTrusted = (account) => CLAUDE_LIVE_SOURCES.has(account.quota?.source);
const quotaWindowsLeft = (account) => quotaWindows(account.quota).map((window) => window.remainingPercent);

// Manages automatic account/engine failover when quotas run out, plus host quota and subscription views.
export function createQuotaSwitchService({
  adminDisabledEngines,
  claudeAccountQuotas,
  claudeAccountSwitching,
  claudeAccounts,
  codexAccountRoutes,
  codexAccounts,
  engineAccountRoutes,
  engineProviders,
  inputGate,
  installedAssistants,
  canUseSubscription = (profileId) => profileId === primaryProfileId,
  migrations,
  primaryProfileId,
  projects,
  providerState,
  notify,
  relaunchAgent,
  sessionHandover,
  store,
  subscriptions,
  tmux,
}) {
  // Only live quota readings count: session-derived readings mix multiple accounts.
  const liveCodexQuota = () => {
    const quota = providerState.get("codex");
    return quota?.source === "live" ? quota : null;
  };

  const ownerOf = (metadata) => metadata?.profileId || primaryProfileId;
  // Saved priority of a profile, as key -> rank and account -> rank for one engine; null keeps the built-in order.
  const keyRank = (profileId) => priorityRank(subscriptions.priority?.(profileId));
  const accountRank = (profileId, engine) => {
    const rank = keyRank(profileId);
    return rank ? (account) => rank(subscriptionKey(engine, account.id && account.id !== "primary" ? account.id : null)) : null;
  };

  // The machine's Codex sign-in and the settings accounts the agent's owner may run on.
  async function codexAccountCandidates(metadata = null) {
    const profileId = ownerOf(metadata);
    const quota = liveCodexQuota();
    return [
      { id: "primary", name: null, connected: Boolean(quota), enabled: subscriptions.enabled("codex"), quota },
      ...await codexAccountRoutes.snapshot(),
    ].filter((account) => canUseSubscription(profileId, `codex:${account.id}`));
  }

  // Idle accounts are only measured when one is needed: select() gets a second look at fresh readings before answering "none".
  async function chooseClaude(select) {
    const found = select(claudeAccountQuotas.snapshot());
    if (found) return found;
    await claudeAccountQuotas.refreshToChoose().catch(swallow("claude-quotas.choose", { repeatMs: HOURLY }));
    return select(claudeAccountQuotas.snapshot());
  }

  const claudeEngineAccount = (profileId) => chooseClaude((accounts) => {
    const eligible = accounts
      .filter((account) => account.id !== "primary" && canUseSubscription(profileId, `claude:${account.id}`) && !account.router && account.enabled !== false && claudeQuotaTrusted(account));
    return selectClaudeAccount(eligible, { currentId: null, rank: accountRank(profileId, "claude") });
  });

  const engineAllowedFor = (metadata, id) => (
    installedAssistants[id] !== false
    && !adminDisabledEngines().includes(id)
    && (!metadata.restrictions || metadata.restrictions.engines?.includes(id))
  );

  async function quotaEngineTarget(session, metadata) {
    const assistants = {
      ...installedAssistants,
      adminDisabled: adminDisabledEngines(),
      disabledSubscriptions: subscriptions.disabledKeys(),
    };
    const fallbacks = quotaFallbacks({
      assistant: session.assistant,
      assistants,
      restrictions: metadata.restrictions,
      quotas: { codex: liveCodexQuota(), antigravity: providerState.get("antigravity") },
    });
    const rank = keyRank(ownerOf(metadata));
    if (fallbacks[0] && !rank) return { target: fallbacks[0] };
    // Falling back to Claude: an enabled settings account with a live quota that the owner may use.
    const account = session.assistant !== "claude" && engineAllowedFor(metadata, "claude") ? await claudeEngineAccount(ownerOf(metadata)) : null;
    if (!rank) return account ? { target: "claude", claudeAccountId: account.id } : null;
    // Saved priority: the first of every funded option, whatever its engine.
    const options = [
      ...fallbacks.map((engine) => ({ target: engine, key: subscriptionKey(engine) })),
      ...(account ? [{ target: "claude", claudeAccountId: account.id, key: subscriptionKey("claude", account.id) }] : []),
    ];
    const [best] = options.sort((a, b) => rank(a.key) - rank(b.key));
    if (!best) return null;
    const { key: _key, ...choice } = best;
    return choice;
  }

  // New agent: an account of `engine` with quota for this owner, primary first (or the saved priority). Unknown quota counts as available.
  function firstFunded(accounts, limited = new Set(), rank = null) {
    const open = accounts.filter((account) => !limited.has(account.id) && !quotaExhausted(account.quota));
    if (!accounts.length) return { exhausted: false };
    if (rank) {
      const [first] = [...open].sort((a, b) => rank(a) - rank(b));
      return !first ? { exhausted: true } : first.id === "primary" ? { exhausted: false } : { exhausted: false, accountId: first.id };
    }
    const primary = open.find((account) => account.id === "primary");
    if (primary) return { exhausted: false };
    const confirmed = open.filter((account) => quotaConfirmed(account.quota)).sort((a, b) => Math.min(...quotaWindowsLeft(b)) - Math.min(...quotaWindowsLeft(a)));
    const account = confirmed[0] || open[0];
    return account ? { exhausted: false, accountId: account.id } : { exhausted: true };
  }

  // Accounts with an agent showing its engine's limit screen: exhausted whatever the readings say.
  async function limitedAccounts(engine, model) {
    const key = engine === "claude" ? "claudeAccountId" : engine === "codex" ? "codexAccountId" : "engineAccountId";
    if (!tmux?.list) return new Set();
    const defaultModel = engine === "antigravity" ? providerState.get("antigravity")?.defaultModel : null;
    const sessions = (await tmux.list().catch(() => [])).filter((session) => session.managed && session.assistant === engine &&
      (engine !== "antigravity" || usesGemini((store?.get(session.id)?.model ?? session.model) || defaultModel) === usesGemini(model || defaultModel)));
    const hits = await Promise.all(sessions.map(async (session) => (
      paneAgentState(await tmux.captureVisible(session.id).catch(() => "")) === "limited" ? store?.get(session.id)?.[key] || "primary" : null
    )));
    return new Set(hits.filter(Boolean));
  }

  // account: one subscription only ("primary" or an id), as a row of the saved priority; it is exhausted when unusable.
  async function engineQuota(engine, { profileId = primaryProfileId, model, account: only = null } = {}) {
    const limited = await limitedAccounts(engine, model);
    const rank = accountRank(profileId || primaryProfileId, engine);
    const funded = (accounts) => {
      if (!only) return firstFunded(accounts, limited, rank);
      const one = accounts.filter((account) => account.id === only);
      return one.length ? firstFunded(one, limited) : { exhausted: true };
    };
    const usable = (account) => account.enabled !== false && subscriptions.enabled(engine, account.id === "primary" ? null : account.id);
    if (engine === "claude") {
      // Session-derived Claude readings mix accounts: only live ones may mark an account as exhausted.
      const accounts = claudeAccountQuotas.snapshot()
        .filter((account) => canUseSubscription(profileId, `claude:${account.id}`) && !account.router && usable(account) && (account.id === "primary" || account.connected !== false))
        .map((account) => ({ ...account, quota: claudeQuotaTrusted(account) ? account.quota : null }));
      return funded(accounts);
    }
    if (engine === "codex") {
      // The sessions view rewrites the machine reading as source "session": still good enough to see 0 %.
      const accounts = (await codexAccountCandidates({ profileId }))
        .filter((account) => usable(account) && (account.id === "primary" || account.connected))
        .map((account) => account.id === "primary" && !account.quota ? { ...account, quota: providerState.get("codex") || null } : account);
      return funded(accounts);
    }
    if (engine === "antigravity") {
      if (!canUseSubscription(profileId, "antigravity") || !subscriptions.enabled("antigravity")) return { exhausted: false };
      return { exhausted: limited.has("primary") || quotaExhausted(antigravityFamily(providerState.get("antigravity"), model)) };
    }
    return { exhausted: false };
  }

  // Second-model review: every other engine with confirmed quota, best first (a funded Claude settings account as "claude:<id>").
  async function reviewerEngines(metadata) {
    const assistants = { ...installedAssistants, adminDisabled: adminDisabledEngines(), disabledSubscriptions: subscriptions.disabledKeys() };
    const engines = quotaFallbacks({ assistant: metadata.assistant, assistants, restrictions: metadata.restrictions, quotas: { claude: providerState.get("claude"), codex: liveCodexQuota(), antigravity: providerState.get("antigravity") } });
    if (metadata.assistant !== "claude" && !engines.some((id) => id.startsWith("claude")) && engineAllowedFor(metadata, "claude")) {
      const account = await claudeEngineAccount(ownerOf(metadata));
      if (account) engines.unshift(`claude:${account.id}`);
    }
    return engines;
  }

  async function sameEngineReady(session, metadata) {
    const profileId = ownerOf(metadata);
    if (subscriptions.mode(profileId) === "off") return false;
    if (session.assistant === "claude") {
      return Boolean(await chooseClaude((accounts) => selectClaudeFallback(accounts.filter((account) => canUseSubscription(profileId, `claude:${account.id}`)), { currentId: metadata.claudeAccountId || "primary" })));
    }
    if (session.assistant === "codex") {
      return Boolean(pickAccount(await codexAccountCandidates(metadata), { currentId: metadata.codexAccountId }));
    }
    return false;
  }

  // Other engines: the owner's own and shared accounts; the machine's sign-in when its owner shares it.
  async function engineAccountCandidates(metadata) {
    const own = await engineAccountRoutes.candidates(metadata);
    if (metadata.assistant !== "antigravity" || !canUseSubscription(ownerOf(metadata), "antigravity")) return own;
    const quota = antigravityFamily(providerState.get("antigravity"), metadata.model);
    return [
      { id: "primary", name: null, connected: Boolean(quota), enabled: subscriptions.enabled("antigravity"), quota },
      ...own,
    ];
  }

  async function otherEngineAccountReady(session, metadata) {
    if (!accountEngines().includes(session.assistant) || subscriptions.mode(metadata.profileId || primaryProfileId) === "off") {
      return false;
    }
    return Boolean(pickAccount(await engineAccountCandidates(metadata), { currentId: metadata.engineAccountId }));
  }

  async function notifyQuotaSwitch(id, target) {
    const latest = store.get(id);
    if (!latest) return;
    // The agent keeps working: a result for the inbox, not a reason to ring.
    await notify(latest.profileId || primaryProfileId, {
      kind: "agent",
      level: "info",
      title: agentNotificationTitle(latest.projectId ? projects.get(latest.projectId)?.name : latest.name, "Bascule automatique"),
      body: `Quota atteint : l'agent continue sur ${target}.`,
      group: `agent:${id}`,
      url: `/?session=${encodeURIComponent(id)}&profile=${encodeURIComponent(latest.profileId || primaryProfileId)}`,
    }).catch(swallow("quota-switch.push", { repeatMs: HOURLY }));
  }

  // Records a marker in the thread and notifies the owner.
  async function noteQuotaSwitch(id, event) {
    const latest = store.get(id);
    if (!latest) return;
    const events = [...(latest.contextEvents || []), { ...event, ...(latest.model ? { model: latest.model } : {}), reason: "quota", at: new Date().toISOString() }].slice(-MAX_CONTEXT_EVENTS);
    await store.set(id, { ...latest, contextEvents: events });
    await notifyQuotaSwitch(id, event.toName || (event.engine !== "claude" ? "le compte habituel" : "le compte principal"));
  }

  // The goal set before the switch (/goal) goes along: the engine's own command when it has one, else in the resume text.
  const resumeAfterSwitch = (id, text, goal = null) => {
    const timer = setTimeout(async () => {
      if (tmux.isHeld?.(id)) return;
      try {
        for (const message of resumeWithGoal(store.get(id)?.assistant, text, goal)) await tmux.submit(id, message);
      } catch (error) { logEvent("warn", "agent_switch_resume_failed", { sessionId: id, message: error.message }); }
    }, RESUME_AFTER_SWITCH_DELAY_MS);
    timer.unref?.();
  };

  const codexHome = (accountId) => {
    try { return accountId ? codexAccounts.homeFor(accountId) : process.env.CODEX_HOME || path.join(os.homedir(), ".codex"); }
    catch { return null; }
  };

  const quotaSwitchCommon = {
    listSessions: () => tmux.list(),
    metadata: (id) => store.get(id),
    primaryProfileId,
    mode: (profileId) => subscriptions.mode(profileId || primaryProfileId),
    paneLimited: async (id) => paneAgentState(await tmux.captureVisible(id)) === "limited",
    hasPending: (id) => Boolean(inputGate.busy(id) || tmux.submitQueues?.has(id)),
    busy: (id) => (
      migrations.has(id)
      || Boolean(store.get(id)?.contextTransition)
      || failedRecently(store.get(id))
      || Date.now() - (claudeAccountSwitching.get(id) || 0) < CLAUDE_SWITCH_COOLDOWN_MS
    ),
  };

  const codexAutoSwitch = new CodexAutoSwitch({
    ...quotaSwitchCommon,
    accounts: (metadata) => codexAccountCandidates(metadata),
    rank: (metadata) => accountRank(ownerOf(metadata), "codex"),
    switchAccount: async ({ id, metadata, target }) => {
      const previous = metadata.codexAccountId || null;
      const next = target.id === "primary" ? null : target.id;
      const goal = await currentGoal(metadata, { codexHome: codexHome(previous) });
      await store.set(id, { ...store.get(id), codexAccountId: next });
      try {
        await relaunchAgent(id);
      } catch (error) {
        await store.set(id, { ...store.get(id), codexAccountId: previous });
        throw error;
      }
      await noteQuotaSwitch(id, { kind: "account", engine: "codex", from: previous, to: next, toName: target.name || null });
      resumeAfterSwitch(id, "Noyau: You reached the quota limit and were automatically switched to another Codex account. Resume the interrupted task where you left off.", goal);
    },
  });

  const engineAccountAutoSwitch = new AccountAutoSwitch({
    ...quotaSwitchCommon,
    label: "bascule de compte moteur",
    engines: accountEngines(),
    accountKey: "engineAccountId",
    accounts: (metadata) => engineAccountCandidates(metadata),
    rank: (metadata) => accountRank(ownerOf(metadata), metadata.assistant),
    switchAccount: async ({ id, metadata, target }) => {
      const previous = metadata.engineAccountId || null;
      const next = target.id === "primary" ? null : target.id;
      await store.set(id, { ...store.get(id), engineAccountId: next });
      try {
        await relaunchAgent(id);
      } catch (error) {
        await store.set(id, { ...store.get(id), engineAccountId: previous });
        throw error;
      }
      await noteQuotaSwitch(id, { kind: "account", engine: metadata.assistant, from: previous, to: next, toName: target.name || null });
      resumeAfterSwitch(id, "Noyau: You reached the quota limit and were automatically switched to another account. Resume the interrupted task where you left off.", await currentGoal(metadata));
    },
  });

  const engineAutoSwitch = new EngineAutoSwitch({
    ...quotaSwitchCommon,
    sameEngineReady: async (session, metadata) => await sameEngineReady(session, metadata) || await otherEngineAccountReady(session, metadata),
    target: quotaEngineTarget,
    migrate: async ({ session, metadata, target, claudeAccountId = null }) => {
      assertEngineAllowed(metadata.restrictions, target);
      if (claudeAccountId) {
        await claudeAccounts.assertCompatible(claudeAccountId, session.cwd);
        await claudeAccounts.prepare(claudeAccountId);
      }
      await store.set(session.id, {
        ...store.get(session.id),
        contextTransition: { kind: "switch", from: session.assistant, to: target, startedAt: new Date().toISOString() },
      });
      try {
        const { prompt, history, packet } = await sessionHandover.prompt({ session, metadata, target });
        const created = await sessionHandover.spawn({
          sessionId: session.id,
          session,
          metadata,
          target,
          prompt,
          replace: true,
          claudeAccountId: target === "claude" ? claudeAccountId : undefined,
          carried: history ? "history" : "none",
          packet,
        });
        const latest = store.get(created.id) || {};
        const events = [...(latest.contextEvents || [])];
        const last = events.at(-1);
        if (last?.kind === "switch") {
          events[events.length - 1] = { ...last, reason: "quota" };
        }
        await store.set(created.id, { ...latest, contextEvents: events });
        await notifyQuotaSwitch(created.id, assistantLabel(target)).catch(swallow("quota-switch.notify"));
        return created;
      } catch (error) {
        if (store.get(session.id)?.contextTransition) {
          await store.set(session.id, { ...store.get(session.id), contextTransition: null });
        }
        throw error;
      }
    },
  });

  // Codex reports several windows; the first one is the headline quota.
  function codexQuotaView(state) {
    if (!state?.windows?.length) return null;
    const [first] = state.windows;
    return refreshExpiredQuota({
      remainingPercent: first.remainingPercent,
      resetsAt: first.resetsAt,
      windowMinutes: first.windowMinutes,
      windows: state.windows,
      plan: state.plan || null,
      limitResets: state.limitResets || null,
      updatedAt: state.updatedAt,
      source: state.source,
    });
  }

  function withHostManualPlan(engine, quota) {
    if (!quota || quota.plan) return quota;
    const plan = manualPlanBadge(engine, subscriptions.manualPlan(subscriptionKey(engine)));
    return plan ? { ...quota, plan } : quota;
  }

  // Each person sees the quotas of the subscriptions they own or that were shared with them, nothing else.
  function hostQuotas(profileId, codexState) {
    const usable = (key) => canUseSubscription(profileId, key);
    return {
      codex: usable("codex:primary") ? codexQuotaView(codexState) : null,
      claude: usable("claude:primary") ? refreshExpiredQuota(providerState.get("claude")) || null : null,
      claudeAccounts: claudeAccountQuotas.view().filter((account) => usable(`claude:${account.id}`)),
      codexAccounts: (codexAccountRoutes.knownQuotas?.() || []).filter((account) => usable(`codex:${account.id}`)),
      engineAccounts: engineAccountRoutes.knownQuotas?.(profileId) || [],
      antigravity: usable("antigravity") ? withHostManualPlan("antigravity", refreshExpiredQuota(antigravityShown(providerState.get("antigravity"))) || null) : null,
    };
  }

  function withManualPlan(item) {
    const manual = item.manual !== undefined ? item.manual : subscriptions.manualPlan(item.key);
    const detected = item.plan && !item.plan.manual ? item.plan : null;
    const { manual: _drop, ...rest } = item;
    return {
      ...rest,
      plan: effectivePlan(detected, item.engine, manual),
      planDetected: Boolean(detected),
      manualPlan: manual || null,
      plans: planChoices(item.engine),
    };
  }

  // Lowest quota left per subscription key, for the priority list's ring.
  function quotaLeftByKey(profileId) {
    const left = new Map();
    for (const account of claudeAccountQuotas.view()) left.set(subscriptionKey("claude", account.id === "primary" ? null : account.id), quotaLeft(refreshExpiredQuota(account.quota)));
    left.set(subscriptionKey("codex"), quotaLeft(codexQuotaView(providerState.get("codex"))));
    for (const account of codexAccountRoutes.knownQuotas?.() || []) left.set(subscriptionKey("codex", account.id), quotaLeft(account));
    left.set(subscriptionKey("antigravity"), quotaLeft(refreshExpiredQuota(antigravityShown(providerState.get("antigravity")))));
    for (const account of engineAccountRoutes.knownQuotas?.(profileId) || []) left.set(subscriptionKey(account.engine, account.id), quotaLeft(account));
    return left;
  }

  // In the profile's saved priority (or the built-in order), each with its quota left.
  function subscriptionItems(profileId = primaryProfileId) {
    const items = [];
    const disabledEngines = adminDisabledEngines();
    const offered = (id) => installedAssistants[id] !== false && !disabledEngines.includes(id);
    const primary = profileId === primaryProfileId;
    const owns = (account) => (account.profileId || primaryProfileId) === profileId;
    {
      const claudePlans = new Map(claudeAccountQuotas.snapshot().map((entry) => [entry.id, entry.connected ? entry.plan || null : null]));
      if (offered("claude")) {
        const views = new Map(claudeAccountQuotas.view().map((entry) => [entry.id, entry]));
        // No account in Settings: the machine's own sign-in still gets its row in the priority list.
        if (primary && !claudeAccounts.list().length) {
          items.push({ key: subscriptionKey("claude"), engine: "claude", accountId: null, name: null, plan: providerState.get("claude")?.plan || null, enabled: subscriptions.enabled("claude") });
        }
        for (const account of claudeAccounts.list().filter(owns)) {
          const view = views.get(account.id);
          // Settings shows why an account cannot serve and how to sign it back in.
          const status = account.router || !view ? null : view.duplicateOf ? "duplicate" : view.tokenExpired ? "tokenExpired" : view.connected ? null : "disconnected";
          items.push({
            ...(status ? { status, loginCommand: claudeAccounts.loginCommand(account.id) } : {}),
            key: subscriptionKey("claude", account.id),
            engine: "claude",
            accountId: account.id,
            name: account.name,
            plan: account.router ? planBadge(account.router.preset || "api", account.router.label) : claudePlans.get(account.id) || null,
            enabled: account.enabled !== false,
            ...(account.router ? { manual: null } : {}),
          });
        }
      }
      if (offered("codex") && primary) {
        items.push({
          key: subscriptionKey("codex"),
          engine: "codex",
          accountId: null,
          name: null,
          plan: providerState.get("codex")?.plan || null,
          enabled: subscriptions.enabled("codex"),
        });
      }
      if (offered("codex")) {
        for (const account of codexAccounts.list().filter(owns)) {
          items.push({
            key: subscriptionKey("codex", account.id),
            engine: "codex",
            accountId: account.id,
            name: account.name,
            plan: codexAccountRoutes.plan(account.id),
            enabled: account.enabled !== false,
          });
        }
      }
      // Engines signed in on the machine itself (Gemini CLI...): only a hand-picked plan can show their badge.
      for (const engine of primary ? engineProviders.list() : []) {
        if (!engine || BUILTIN_QUOTA_ENGINES.has(engine.id) || !offered(engine.id) || engine.auth?.state !== "connected") continue;
        items.push({
          key: subscriptionKey(engine.id),
          engine: engine.id,
          accountId: null,
          name: null,
          plan: engine.auth.plan?.manual ? null : engine.auth.plan || null,
          enabled: subscriptions.enabled(engine.id),
        });
      }
      if (offered("antigravity") && primary) {
        items.push({
          key: subscriptionKey("antigravity"),
          engine: "antigravity",
          accountId: null,
          name: null,
          plan: providerState.get("antigravity")?.plan || null,
          enabled: subscriptions.enabled("antigravity"),
        });
      }
    }
    for (const account of engineAccountRoutes.items(profileId)) {
      if (account.engine === "antigravity" ? !offered("antigravity") : disabledEngines.includes(account.engine)) continue;
      items.push({
        key: subscriptionKey(account.engine, account.accountId),
        ...account,
        plan: account.detectedPlan,
        manual: account.manualPlan,
      });
    }
    const left = quotaLeftByKey(profileId);
    return orderItems(items.map((item) => ({ ...withManualPlan(item), left: left.get(item.key) ?? null })), subscriptions.priority?.(profileId));
  }

  // Engine and account rows a new agent tries in turn, or null for the built-in order.
  const creationRows = (profileId = primaryProfileId) => {
    const order = subscriptions.priority?.(profileId);
    return order ? creationOrder(subscriptionItems(profileId), order) : null;
  };

  function start() {
    codexAutoSwitch.start();
    engineAccountAutoSwitch.start();
    engineAutoSwitch.start();
  }

  return {
    codexQuotaView,
    creationRows,
    engineQuota,
    hostQuotas,
    quotaEngineTarget,
    reviewerEngines,
    noteQuotaSwitch,
    start,
    subscriptionItems,
  };
}
