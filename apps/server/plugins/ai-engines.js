// SPDX-License-Identifier: AGPL-3.0-only
// Engines a plugin may choose for ctx.ai.complete, in the order they are offered.
// Antigravity is left out: its CLI has no option that keeps only web search.
export const AI_ENGINES = { codex: "Codex", claude: "Claude" };
const KEPT_MS = 60_000;

// Engines a plugin can offer: signed in on this Noyau, not turned off by its administrator, and able to search the web safely.
export function connectedAiEngines({ webEngines, agents, disabled = () => [], clock = Date.now }) {
  let kept = null;
  return async () => {
    if (!kept || clock() - kept.at >= KEPT_MS) {
      const ready = Promise.all([webEngines().catch(() => []), agents().catch(() => [])]).then(([web, known]) => {
        const off = disabled();
        const connected = new Set(known.filter(({ id, signedIn }) => signedIn && !off.includes(id)).map(({ id }) => id));
        return Object.entries(AI_ENGINES).filter(([id]) => web.includes(id) && connected.has(id)).map(([id, label]) => ({ id, label }));
      });
      kept = { at: clock(), ready };
    }
    return kept.ready;
  };
}
