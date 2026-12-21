// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";
import { assertEngineAllowed } from "../agent-restrictions.js";
import { agentNotificationTitle } from "../prompt-watcher.js";
import { QUOTA_REPLY, assistantLabel } from "../sessions/assistants.js";
import { matchModel, unknownModelMessage } from "../engine-catalog.js";

const CONVERSATIONAL_ASSISTANTS = ["codex", "claude", "antigravity"];
const SWITCH_MODES = ["auto", "agent", "transcript"];
// A source agent that never returns its recap (quota hit midway, stuck) is switched from its transcript instead.
const MIGRATION_FALLBACK_MS = 90 * 1000;
// At or below this remaining quota, asking the source agent for a recap would fail: switch from the transcript.
const QUOTA_EXHAUSTED_PERCENT = 5;
const HANDOVER_REQUEST = "Reply only with a self-contained summary: goal, decisions, changed files, current state, tests, useful commands, blockers, and next steps. The next agent sees only this summary, so include everything it needs to continue. Take no other action.";

export function sessionMigrateRoutes({ engineCatalog = null, assertSessionWritable, claudeAccounts, canUseSubscription = (profileId) => profileId === primaryProfileId, claudeAccountsStore, fallbackMs = MIGRATION_FALLBACK_MS, installedAssistants, logoUrl, migrations, primaryProfileId, projects, notify, sessionHandover, store, subscriptions, tmux }) {
  const router = createRouter();

  async function switchFromTranscript({ session, metadata, target, claudeAccountId, model, effort }) {
    const { history, created } = await sessionHandover.switchFromTranscript({ session, metadata, target, claudeAccountId, model, effort });
    return { ok: true, state: "complete", mode: "transcript", history, target, session: { ...created, logoUrl: logoUrl(created) } };
  }

  router.post("/api/sessions/:id/migrate", async (request, response, next) => {
    let migration = null;
    try {
      assertSessionWritable(request.profile.id, request.params.id);
      const session = (await tmux.list()).find((item) => item.id === request.params.id);
      if (!session || !CONVERSATIONAL_ASSISTANTS.includes(session.assistant)) throw new Error("Switching is limited to conversational agents.");
      const target = request.body?.target || (session.assistant === "codex" ? "claude" : "codex");
      if (!CONVERSATIONAL_ASSISTANTS.includes(target) || target === session.assistant) throw new Error("Invalid target provider.");
      if (installedAssistants[target] === false) throw new Error(`${assistantLabel(target)} is not installed on this machine.`);
      const metadata = store.get(session.id) || {};
      assertEngineAllowed(metadata.restrictions, target);
      const accountId = request.body?.claudeAccountId || null;
      if (accountId) {
        const account = claudeAccountsStore.get(accountId);
        // Only an account the requester owns or was shared with.
        const allowed = canUseSubscription(request.profile.id, `claude:${accountId}`);
        if (target !== "claude" || !allowed || !account) throw new Error("Invalid Claude account.");
        if (!subscriptions.enabled("claude", accountId)) throw new Error("This Claude account is disabled in Settings > Accounts and engines.");
        if (!await claudeAccounts.connected(accountId)) throw new Error("Reconnecte d'abord ce compte Claude.");
        await claudeAccounts.assertCompatible(accountId, session.cwd);
        await claudeAccounts.prepare(accountId);
      }
      const targetAccount = target === "claude" ? accountId : undefined;
      let targetModel = request.body?.model ? String(request.body.model).trim().slice(0, 120) : null;
      if (targetModel && engineCatalog) {
        const { models = [] } = await engineCatalog.options(target).catch(() => ({}));
        if (models.length) {
          const known = matchModel(target, models, targetModel);
          if (!known) return response.status(400).json({ error: unknownModelMessage(target, models, targetModel) });
          targetModel = known;
        }
      }
      const targetEffort = request.body?.effort ? String(request.body.effort).trim().slice(0, 32) : null;
      const mode = SWITCH_MODES.includes(request.body?.mode) ? request.body.mode : "auto";
      await store.set(session.id, { ...store.get(session.id), contextTransition: { kind: "switch", from: session.assistant, to: target, startedAt: new Date().toISOString() } });
      const pending = migrations.get(session.id);
      // By default (auto / transcript) switch straight from the local transcript, without spending tokens on a recap.
      // A source agent that cannot start has no recap to write.
      if (mode !== "agent" || pending || metadata.launchError) {
        if (pending) {
          clearTimeout(pending.timer);
          migrations.delete(session.id);
        }
        return response.status(201).json(await switchFromTranscript({ session, metadata, target, claudeAccountId: targetAccount, model: targetModel, effort: targetEffort }));
      }
      const remaining = await sessionHandover.sourceQuotaRemaining(session, metadata);
      const paneQuotaExhausted = QUOTA_REPLY.test(await tmux.capture(session.id).catch(() => ""));
      if (session.assistant === "antigravity" || paneQuotaExhausted || (Number.isFinite(remaining) && remaining <= QUOTA_EXHAUSTED_PERCENT)) {
        return response.status(201).json(await switchFromTranscript({ session, metadata, target, claudeAccountId: targetAccount, model: targetModel, effort: targetEffort }));
      }
      const started = { target, claudeAccountId: targetAccount, startedAt: new Date().toISOString(), timer: null };
      migration = started;
      started.timer = setTimeout(async () => {
        // Only its own switch: a later one for the same agent may have another target.
        if (migrations.get(session.id) !== started) return;
        migrations.delete(session.id);
        if (!store.get(session.id)) return;
        try {
          const { prompt, history, packet } = await sessionHandover.prompt({ session, metadata, target });
          const created = await sessionHandover.spawn({ sessionId: session.id, session, metadata, target, prompt, replace: true, claudeAccountId: targetAccount, model: targetModel, effort: targetEffort, carried: history ? "history" : "none", packet });
          await notify(metadata.profileId || primaryProfileId, {
            kind: "agent",
            level: "info",
            title: agentNotificationTitle(metadata.projectId ? projects.get(metadata.projectId)?.name : metadata.name, `Contexte repris par ${assistantLabel(target)}`),
            body: "Handover prepared from the last conversation.",
            group: `agent:${created.id}`,
            url: `/?session=${encodeURIComponent(created.id)}&profile=${encodeURIComponent(metadata.profileId || primaryProfileId)}`,
          });
        } catch (error) {
          const current = store.get(session.id);
          if (current) await store.set(session.id, { ...current, migrationState: "failed", migrationError: error.message });
        }
      }, fallbackMs);
      started.timer.unref?.();
      migrations.set(session.id, started);
      await store.set(session.id, { ...store.get(session.id), migrationState: "summarizing", migrationTarget: target, migratedTo: null, agentState: "working", agentStateUpdatedAt: new Date().toISOString() });
      // Not held over a menu or a question: the fallback above would replace the agent, then the request would reach the new one.
      await tmux.submit(session.id, `Prepare a handover to ${assistantLabel(target)}. ${HANDOVER_REQUEST}`, { force: !tmux.inputGate?.busy(session.id) });
      response.status(202).json({ ok: true, state: "summarizing", target });
    } catch (error) {
      clearTimeout(migration?.timer);
      if (migration && migrations.get(request.params.id) === migration) migrations.delete(request.params.id);
      // A refused request leaves a switch already under way alone, timer and state included.
      if (migrations.has(request.params.id)) return next(error);
      const current = store.get(request.params.id);
      if (current?.contextTransition) await store.set(request.params.id, { ...store.get(request.params.id), contextTransition: null });
      if (current?.migrationState === "summarizing") await store.set(request.params.id, { ...store.get(request.params.id), migrationState: "failed", migrationError: error.message });
      next(error);
    }
  });

  return router;
}
