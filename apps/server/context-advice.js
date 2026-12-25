// SPDX-License-Identifier: AGPL-3.0-only
import { publicError } from "./http-error.js";
// Context maintenance advice: an agent nearing its full window costs
// more on every turn, since the whole history is sent again as model input.

const LEVELS = {
  ok: { level: "ok", rank: 0 },
  watch: { level: "watch", rank: 1, label: "Context filling up", message: "The context is half full. Compact it to keep the essentials and reduce the size of future turns.", action: "compact" },
  warn: { level: "warn", rank: 2, label: "Compaction recommended", message: "The context is nearly full. Compact it now to avoid sending the entire history again.", action: "compact" },
  critical: { level: "critical", rank: 3, label: "Start fresh", message: "The context is full. Compaction is no longer enough; start with a fresh context.", action: "clear" },
};

const SATURATED = { level: "saturated", rank: 4, label: "Context full", message: "No room left: restart it, it resumes on its own and nothing is lost.", action: "fresh" };
const SATURATED_PERCENT = 5;

const THRESHOLDS = [
  { max: 12, ...LEVELS.critical },
  { max: 25, ...LEVELS.warn },
  { max: 50, ...LEVELS.watch },
];

// Each agent names the reset differently; compaction has the same name everywhere.
const COMMANDS = {
  codex: { compact: "/compact", clear: "/new" },
  claude: { compact: "/compact", clear: "/clear" },
  "claude-design": { compact: "/compact", clear: "/clear" },
  antigravity: { compact: "/compact", clear: "/clear" },
};

export function optimizeCommand(assistant, mode = "compact") {
  const commands = COMMANDS[assistant];
  if (!commands) throw publicError("optimization-unsupported", "Agent has no optimization command.");
  const command = commands[mode];
  if (!command) throw publicError("optimization-mode-invalid", "Unknown optimization mode.");
  return command;
}

export function supportsOptimize(assistant) {
  return Boolean(COMMANDS[assistant]);
}

export function contextAdvice(session) {
  if (!session || !supportsOptimize(session.assistant)) return null;
  // Number(null) is 0: an unknown window must not pass for a full context.
  if (session.usage?.contextPercent === null || session.usage?.contextPercent === undefined) return null;
  const percent = Number(session.usage.contextPercent);
  if (!Number.isFinite(percent)) return null;
  // Unknown remaining tokens (null) are not zero tokens either.
  const tokens = session.usage.remainingTokens ?? NaN;
  const match = THRESHOLDS.find((item) => percent <= item.max);
  const base = {
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    estimated: Boolean(session.usage?.estimated),
    remainingTokens: Number.isFinite(Number(tokens)) ? Number(tokens) : null,
  };
  if (percent <= SATURATED_PERCENT || base.remainingTokens === 0) return { ...base, ...SATURATED };
  if (!match) return { ...base, level: "ok", rank: 0, label: "Healthy context", message: "", action: null };
  return { ...base, level: match.level, rank: match.rank, label: match.label, message: match.message, action: match.action };
}

// One alert at a time: the agent closest to saturation speaks first.
export function contextAlerts(sessions = []) {
  return sessions
    .map((session) => ({ session, advice: contextAdvice(session) }))
    .filter(({ advice }) => advice && advice.rank > 0)
    .sort((left, right) => right.advice.rank - left.advice.rank || left.advice.percent - right.advice.percent)
    .map(({ session, advice }) => ({
      id: `${session.id}:${advice.level}`,
      sessionId: session.id,
      name: session.name || session.id,
      assistant: session.assistant,
      ...advice,
    }));
}
