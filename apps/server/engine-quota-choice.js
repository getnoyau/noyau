// SPDX-License-Identifier: AGPL-3.0-only
// Engine (and account) for a new agent: the first one with quota that starts, unless the founder named it (strict).
export const ENGINE_PREFERENCE = ["codex", "claude", "antigravity"];
const QUOTA_ENGINES = new Set(ENGINE_PREFERENCE);

const accountOf = (state) => state?.accountId ? { accountId: state.accountId } : {};
const usable = (state) => !state.exhausted && !state.failed;
const why = (engine, state) => state.failed ? `engine failed to start: ${state.failed}` : `${engine} quota exhausted`;
// An order entry is an engine ("codex") or one subscription of it ({ engine, account: "primary" | id }).
const entryOf = (item) => typeof item === "string" ? { engine: item, account: null, key: item } : { engine: item.engine, account: item.account || "primary", key: `${item.engine}:${item.account || "primary"}` };

// probe(engine, account?) -> { exhausted: boolean, accountId?: string, failed?: string }; an unknown quota is not exhausted,
// failed is the first error line of a CLI that does not start. Without account the engine picks its own best account.
// allowed(engine) -> whether the caller may start it at all. skip: engines already known to fail for this launch.
export async function chooseEngine({ requested = null, strict = false, allowed = () => true, probe, order = ENGINE_PREFERENCE, skip = {} }) {
  if (requested && (strict || !QUOTA_ENGINES.has(requested))) return { engine: requested };
  const entries = order.map(entryOf).filter((entry) => entry.engine === requested || allowed(entry.engine));
  const states = new Map();
  const stateOf = async ({ engine, account, key }) => {
    if (skip[engine]) return { exhausted: false, failed: skip[engine] };
    if (!states.has(key)) states.set(key, await Promise.resolve(account ? probe(engine, account) : probe(engine)).catch(() => ({ exhausted: false })) || { exhausted: false });
    return states.get(key);
  };
  let from = null, fromState = null;
  if (requested) {
    const own = await stateOf(entryOf(requested));
    if (usable(own)) return { engine: requested, ...accountOf(own) };
    from = requested; fromState = own;
  }
  // A preferred engine that does not start is reported even when nobody named it.
  for (const entry of entries) {
    if (entry.engine === requested) continue;
    const state = await stateOf(entry);
    if (!usable(state)) { if (!from && state.failed) { from = entry.engine; fromState = state; } continue; }
    return {
      engine: entry.engine,
      ...accountOf(state),
      ...(from ? { fallback: { from, to: entry.engine, reason: why(from, fromState) } } : {}),
    };
  }
  // Nothing usable: keep the requested engine, or the preferred one, and say so.
  const engine = requested || entries[0]?.engine || entryOf(order[0] || ENGINE_PREFERENCE[0]).engine;
  return { engine, allExhausted: true };
}
