// SPDX-License-Identifier: AGPL-3.0-only
// Who answers the tool-less check of an automatic comment: the model proxy when there is one, otherwise the owner's own
// accounts, headless and without tools (the runner of the second-model review).
const DEFAULT_LLM_URL = "http://127.0.0.1:3001/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 3_000;
const KNOWN_FOR_MS = 5 * 60_000;
const ENGINE_TRIES = 2;
// The whole check, proxy and accounts together: the agent that proposed the comment is still waiting for the answer.
const BUDGET_MS = 100_000;

// The text checked comes from strangers. Claude runs with no tool at all; the other CLIs can run commands, so none reads it.
const toolLess = (engines) => (engines || []).filter((engine) => String(engine).split(":")[0] === "claude").slice(0, ENGINE_TRIES);

/** engines(profileId) -> engines with quota, best first; run({ engine, prompt, timeoutMs }) -> the reply. */
export function createCheckModel({ fetchImpl = fetch, url = process.env.NOYAU_LLM_PROXY_URL || DEFAULT_LLM_URL, timeoutMs = DEFAULT_TIMEOUT_MS, budgetMs = BUDGET_MS, engines = async () => [], run = null, now = () => Date.now() } = {}) {
  const known = new Map();
  const probing = new Set();
  const remember = (profileId, isUp) => known.set(profileId, { isUp, at: now() });
  const usable = async (profileId) => (run ? toolLess(await Promise.resolve().then(() => engines(profileId)).catch(() => [])) : []);

  async function fromProxy({ system, user, client, budget }) {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-llm-tier": "mini", "x-llm-client": client },
      body: JSON.stringify({ model: "auto", temperature: 0, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), budget]),
    });
    if (!response.ok) throw new Error(`Check model answered ${response.status}`);
    const data = await response.json().catch(() => null);
    return data?.choices?.[0]?.message?.content ?? "";
  }

  async function answer({ system, user, client, profileId, budget, endsAt }) {
    let failure = null;
    try {
      const reply = await fromProxy({ system, user, client, budget });
      if (reply) return reply;
    } catch (error) { failure = error; }
    for (const engine of await usable(profileId)) {
      const timeLeft = Math.round(endsAt - performance.now());
      if (budget.aborted || timeLeft <= 0) break;
      try {
        const reply = String(await run({ engine, prompt: `${system}\n\n${user}`, timeoutMs: timeLeft }) || "").trim();
        if (reply) return reply;
      } catch (error) { failure = error; }
    }
    throw failure || new Error("No check model answered.");
  }

  // Out of time is not the same as nobody there: the error says so, and the setup state keeps what it last saw.
  async function ask(request) {
    // A timer of its own, not AbortSignal.timeout: that one does not keep Node running while everything else hangs.
    const budget = new AbortController();
    const outOfTime = () => Object.assign(new Error("The check took too long."), { code: "checkCut" });
    let timer;
    const cut = new Promise((resolve, reject) => {
      timer = setTimeout(() => { budget.abort(); reject(outOfTime()); }, budgetMs);
    });
    try {
      const reply = await Promise.race([answer({ ...request, budget: budget.signal, endsAt: performance.now() + budgetMs }), cut]);
      remember(request.profileId, true);
      return reply;
    } catch (error) {
      if (budget.signal.aborted) throw outOfTime();
      remember(request.profileId, false);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // Looks without spending anything: a proxy that answers at all, or an account that could run the check.
  async function probe(profileId) {
    const isProxyThere = await Promise.resolve().then(() => fetchImpl(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })).then(() => true, () => false);
    remember(profileId, isProxyThere || (await usable(profileId)).length > 0);
  }

  /** What was last seen, without waiting; an old answer is looked at again for next time. Unknown is not "down". */
  function isDown(profileId) {
    const seen = known.get(profileId);
    if ((!seen || now() - seen.at >= KNOWN_FOR_MS) && !probing.has(profileId)) {
      probing.add(profileId);
      void probe(profileId).finally(() => probing.delete(profileId));
    }
    return seen ? !seen.isUp : false;
  }

  return { ask, isDown };
}
