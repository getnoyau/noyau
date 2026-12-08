// SPDX-License-Identifier: AGPL-3.0-only
// Engine (and account) for a new agent: the first one with quota, unless the founder named it (strict).
export const ENGINE_PREFERENCE = ["codex", "claude", "antigravity"];
const QUOTA_ENGINES = new Set(ENGINE_PREFERENCE);

const accountOf = (state) => state?.accountId ? { accountId: state.accountId } : {};

// probe(engine) -> { exhausted: boolean, accountId?: string }; an unknown quota is not exhausted.
// allowed(engine) -> whether the caller may start that engine at all.
export async function chooseEngine({ requested = null, strict = false, allowed = () => true, probe, order = ENGINE_PREFERENCE }) {
  if (requested && (strict || !QUOTA_ENGINES.has(requested))) return { engine: requested };
  const candidates = order.filter((engine) => engine === requested || allowed(engine));
  const states = new Map();
  const stateOf = async (engine) => {
    if (!states.has(engine)) states.set(engine, await Promise.resolve(probe(engine)).catch(() => ({ exhausted: false })) || { exhausted: false });
    return states.get(engine);
  };
  if (requested) {
    const own = await stateOf(requested);
    if (!own.exhausted) return { engine: requested, ...accountOf(own) };
  }
  for (const engine of candidates) {
    if (engine === requested) continue;
    const state = await stateOf(engine);
    if (state.exhausted) continue;
    return {
      engine,
      ...accountOf(state),
      ...(requested ? { fallback: { from: requested, to: engine, reason: `${requested} quota exhausted` } } : {}),
    };
  }
  // Nothing has quota: keep the requested engine, or the preferred one, and say so.
  const engine = requested || candidates[0] || order[0];
  return { engine, allExhausted: true };
}
