// SPDX-License-Identifier: AGPL-3.0-only
import { AutonomyEstimator } from "./autonomy-estimate.js";

const claudeOnly = (agent) => ({ sources: { claude: agent.sources?.claude || [], codex: [] } });

// Each Claude account has its own weekly limit, hence its own quota reading and tokens-per-percent yield.
// Codex has one login on the machine: everything about it comes from the machine's estimator.
export class AccountEstimator extends AutonomyEstimator {
  constructor({ machine, ...options }) {
    super(options);
    this.machine = machine;
  }

  async runRefresh(agents, force) {
    await this.machine.refresh({ agents, force });
    await super.runRefresh(agents.map(claudeOnly), force);
  }

  async jsonlFiles(root, since) {
    return root === this.roots.codex ? [] : super.jsonlFiles(root, since);
  }

  windows(now = this.now()) {
    return { claude: super.windows(now).claude, codex: this.machine.windows(now).codex };
  }

  measure(autonomy, provider, now = this.now()) {
    return provider === "codex" ? this.machine.measure(autonomy, provider, now) : super.measure(autonomy, provider, now);
  }

  budgetYield(provider, now = this.now()) {
    return provider === "codex" ? this.machine.budgetYield(provider, now) : super.budgetYield(provider, now);
  }

  turnMedian(provider, key, now = this.now()) {
    return provider === "codex" ? this.machine.turnMedian(provider, key, now) : super.turnMedian(provider, key, now);
  }

  providerUsage(provider, since) {
    return provider === "codex" ? this.machine.providerUsage(provider, since) : super.providerUsage(provider, since);
  }

  agentUsage(agent, since, onlyProvider = null) {
    if (onlyProvider === "codex") return this.machine.agentUsage(agent, since, "codex");
    const claude = super.agentUsage(agent, since, "claude");
    if (onlyProvider === "claude") return claude;
    const codex = this.machine.agentUsage(agent, since, "codex");
    return { fresh: claude.fresh + codex.fresh, cached: claude.cached + codex.cached, messages: claude.messages + codex.messages };
  }
}
