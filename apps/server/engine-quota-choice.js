// SPDX-License-Identifier: AGPL-3.0-only
// Engine (and account) for a new agent: the first one with quota that starts, unless the founder named it (strict).
export const ENGINE_PREFERENCE = ["codex", "claude", "antigravity"];
const QUOTA_ENGINES = new Set(ENGINE_PREFERENCE);

const accountOf = (state) => state?.accountId ? { accountId: state.accountId } : {};
const usable = (state) => !state.exhausted && !state.failed;
const why = (engine, state) => state.failed ? `engine failed to start: ${state.failed}` : `${engine} quota exhausted`;

// probe(engine) -> { exhausted: boolean, accountId?: string, failed?: string }; an unknown quota is not exhausted,
// failed is the first error line of a CLI that does not start. allowed(engine) -> whether the caller may start it at all.
// skip: engines already known to fail for this launch.
export async function chooseEngine({ requested = null, strict = false, allowed = () => true, probe, order = ENGINE_PREFERENCE, skip = {} }) {
  if (requested && (strict || !QUOTA_ENGINES.has(requested))) return { engine: requested };
  const candidates = order.filter((engine) => engine === requested || allowed(engine));
  const states = new Map(Object.entries(skip).map(([engine, failed]) => [engine, { exhausted: false, failed }]));
  const stateOf = async (engine) => {
    if (!states.has(engine)) states.set(engine, await Promise.resolve(probe(engine)).catch(() => ({ exhausted: false })) || { exhausted: false });
    return states.get(engine);
  };
  if (requested) {
    const own = await stateOf(requested);
    if (usable(own)) return { engine: requested, ...accountOf(own) };
  }
  // A preferred engine that does not start is reported even when nobody named it.
  let from = requested;
  for (const engine of candidates) {
    if (engine === requested) continue;
    const state = await stateOf(engine);
    if (!usable(state)) { if (!from && state.failed) from = engine; continue; }
    return {
      engine,
      ...accountOf(state),
      ...(from ? { fallback: { from, to: engine, reason: why(from, states.get(from)) } } : {}),
    };
  }
  // Nothing usable: keep the requested engine, or the preferred one, and say so.
  const engine = requested || candidates[0] || order[0];
  return { engine, allExhausted: true };
}
