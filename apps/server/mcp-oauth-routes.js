// SPDX-License-Identifier: AGPL-3.0-only
// End of an MCP server's OAuth login: the pasted return address is replayed on the PC, to that agent's CLI.
import { finishMcpSignIn, listeningPorts } from "./mcp-oauth.js";

export function registerMcpOAuthRoutes(app, { store, tmux, sessionOwned, panePids, processTree, ports = listeningPorts, fetchImpl = fetch }) {
  app.post("/api/sessions/:id/mcp-oauth", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!store.get(id)) return response.status(404).json({ error: "Agent not found." });
      // The /api/sessions/:id guard already answered 404 to anyone who cannot see the agent.
      if (!sessionOwned(request.profile?.id, id)) return response.status(403).json({ error: "Only the agent owner can connect its MCP servers." });
      if (!(await tmux.list()).some((item) => item.id === id)) return response.status(404).json({ error: "Agent not found." });
      const pids = [...new Set((await Promise.all((await panePids(id)).map((pid) => processTree(pid)))).flat())];
      try { response.json(await finishMcpSignIn(request.body?.url, { pids, ports, fetchImpl })); }
      catch (error) { response.status(400).json({ error: error.message }); }
    } catch (error) { next(error); }
  });
}
