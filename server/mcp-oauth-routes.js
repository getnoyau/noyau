// SPDX-License-Identifier: AGPL-3.0-only
// Fin de connexion OAuth d'un serveur MCP : l'adresse de retour collée est rejouée sur le PC, vers le CLI de cet agent.
import { finishMcpSignIn, listeningPorts } from "./mcp-oauth.js";

export function registerMcpOAuthRoutes(app, { store, tmux, sessionOwned, panePids, processTree, ports = listeningPorts, fetchImpl = fetch }) {
  app.post("/api/sessions/:id/mcp-oauth", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!store.get(id)) return response.status(404).json({ error: "Agent introuvable." });
      // The /api/sessions/:id guard already answered 404 to anyone who cannot see the agent.
      if (!sessionOwned(request.profile?.id, id)) return response.status(403).json({ error: "Seul le propriétaire de l'agent connecte ses serveurs MCP." });
      if (!(await tmux.list()).some((item) => item.id === id)) return response.status(404).json({ error: "Agent introuvable." });
      const pids = [...new Set((await Promise.all((await panePids(id)).map((pid) => processTree(pid)))).flat())];
      try { response.json(await finishMcpSignIn(request.body?.url, { pids, ports, fetchImpl })); }
      catch (error) { response.status(400).json({ error: error.message }); }
    } catch (error) { next(error); }
  });
}
