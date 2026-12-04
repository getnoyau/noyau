// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/claude-accounts : the machine's Claude accounts, managed by the primary profile; /mine is a member's own sandboxed login.
export function claudeAccountRoutes({ store, tmux, migrations, providerState, claudeAccounts, claudeAccountsStore, claudeAccountQuotas, primaryProfileId, personalClaude, personalClaudeConnected }) {
  const router = express.Router();
  router.get("/api/claude-accounts/mine", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const sandboxed = Boolean(tmux.sandbox?.applies(profileId));
      const agents = sandboxed ? Object.entries(store.all()).filter(([, item]) => item?.profileId === profileId && ["claude", "claude-design"].includes(item.assistant) && personalClaude(profileId, item)).map(([id, item]) => ({ id, name: item.name || id })) : [];
      response.set("Cache-Control", "no-store").json({ sandboxed, connected: sandboxed ? await personalClaudeConnected(profileId) : null, agents: agents.slice(0, 5) });
    } catch (error) { next(error); }
  });

  router.get("/api/claude-accounts", async (request, response, next) => {
    try {
      if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Only the primary profile can use this." });
      const views = new Map((await claudeAccountQuotas.refreshIdentities()).map((account) => [account.id, account]));
      const accounts = claudeAccounts.list().map((account) => ({ ...account, ...views.get(account.id), loginCommand: claudeAccounts.loginCommand(account.id) }));
      response.set("Cache-Control", "no-store").json({ accounts });
    } catch (error) { next(error); }
  });

  router.post("/api/claude-accounts", async (request, response, next) => {
    try {
      if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Only the primary profile can use this." });
      if (request.body?.router) {
        const account = await claudeAccounts.addRouter({ name: request.body.name, ...request.body.router });
        await claudeAccountQuotas.refreshIdentities().catch(() => {});
        return response.status(201).json({ account: { id: account.id, name: account.name, router: account.router, connected: true, loginCommand: null } });
      }
      const account = await claudeAccounts.add(request.body?.name);
      response.status(201).json({ account: { ...account, connected: false, loginCommand: claudeAccounts.loginCommand(account.id) } });
    } catch (error) { next(error); }
  });

  router.patch("/api/claude-accounts/:accountId", async (request, response, next) => {
    try {
      if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Only the primary profile can use this." });
      if (request.body?.router) await claudeAccounts.updateRouter(request.params.accountId, request.body.router);
      const account = request.body?.name ? await claudeAccounts.rename(request.params.accountId, request.body.name) : { id: request.params.accountId, name: claudeAccountsStore.get(request.params.accountId)?.name };
      if (request.body?.router) await claudeAccountQuotas.refreshIdentities().catch(() => {});
      response.json({ account });
    } catch (error) { next(error); }
  });

  router.delete("/api/claude-accounts/:accountId", async (request, response, next) => {
    try {
      if (request.profile?.id !== primaryProfileId) return response.status(403).json({ error: "Only the primary profile can use this." });
      if ([...migrations.values()].some((migration) => migration.claudeAccountId === request.params.accountId)) throw new Error("Bascule vers ce compte en cours.");
      await claudeAccounts.remove(request.params.accountId, store.all());
      await providerState.remove(`claude-account:${request.params.accountId}`);
      response.json({ ok: true });
    } catch (error) { next(error); }
  });
  return router;
}
