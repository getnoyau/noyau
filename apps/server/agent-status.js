// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { parsePanePrompt } from "./pane-prompt.js";
import { blockedScreen } from "./submit-confirm.js";
import { terminalOverlay } from "./terminal-overlay.js";
import { engineSetupPending, signInBlocking } from "./engine-setup.js";

const STATES = {
  working: { state: "working", label: "Working" },
  available: { state: "available", label: "Available" },
  waiting: { state: "waiting", label: "Waiting for reply" },
  limited: { state: "limited", label: "Limit reached" },
};

// Engine limit screen: its "esc to cancel" is not work, the agent is just waiting for the renewal.
// Only a notice printed by the engine counts (start of a line, after its mark) or its choice menu: the same words in a
// reply, a command or its output are not a limit. Claude's fast mode has its own limit, the agent keeps working.
// The mark is any short symbol, not a fixed list: engines change theirs.
const LIMIT_HINT = new RegExp([
  String.raw`^\s*(?:[^\s\p{L}\p{N}"'\x60❯›>$#/|+*-]{1,2}\s+){0,2}(?:error:\s*)?(?:(?:claude |codex )?(?:ai )?(?:[\w-]+ )?usage limit reached|you.ve hit your (?!fast )(?:[\w-]+ )?limit|(?:(?!fast )[\w-]+ ){0,2}limit (?:reached )?[·∙] resets |(?:[\w-]+ )?limit resets (?:at|in)|(?:third-party|individual)\s+quota\s+reached|resource_exhausted)`,
  String.raw`^\s*[❯›>]?\s*\d+[.)]\s+(?:stop and wait for limit to reset|wait here, then continue automatically)`,
  String.raw`^\s*(?:[⎿■⚠✗×]|\w*error\b)[^\n]*\b(?:(?:third-party|individual)\s+quota\s+reached|resource_exhausted)`,
].join("|"), "iu");
// Claude warns from 75 % on ("You've used 82% of your weekly limit · resets 9pm"), wrapped on a narrow pane: not a limit.
const LIMIT_WARNING = /\b\d{1,2}\s?% (?:of your|used)\b/i;
const isLimitLine = (line, previous = "") => LIMIT_HINT.test(line) && !LIMIT_WARNING.test(`${previous.trim()} ${line.trim()}`);

// Working indicators: TUI duration counter, running tool output, interrupt hint, or Antigravity background/command status.
// Copilot "Working ctrl+c interrupt", Pi "── ⠹ Working ───" (spinner inside the editor's top rule).
const WORKING_HINT = /((esc|échap|ctrl[-+]c)[^\n]{0,24}(to )?(interrupt|interrompre|cancel|annuler)|ctrl\+c to stop|tab to queue message|⎿\s*(running|exécution)|\(\s*\d+\s*(h|m|s)[^)\n]{0,24}·|^\s*(?:─+\s*)?[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]\s+\S+|^\s*[✻✽✢✳✶*]\s+\S+…|^\s*○\s+Running\b|^\s*[●•○]\s+\[\d{2}:\d{2}:\d{2}\]\s+\S[^\n]*\s+running(?:\.{0,3}|…)?\s*$|\b[1-9]\d*\s+task\(s\)\s*·\s*\/tasks\b|\bbackground\s+(?:task|command|shell)s?\s+running\b|^\s*(?:npm|pnpm|yarn|bun|node|cargo|pytest|vitest|playwright|make|docker|git)\b[^\n]{0,50}\s+running(?:\.{0,3}|…)?\s*$|running command\.{0,3}$|thinking…)/im;
// Footers that name the interrupt key with no turn running: Antigravity shell mode, Pi's startup key list.
const SHELL_MODE_FOOTER = /activated bash mode|escape interrupt · ctrl\+c\/ctrl\+d clear\/exit/i;
// Idle indicators: empty composer, finished turn, inactive footer.
const IDLE_HINT = /(ask codex to do anything|worked for \d|\b(gpt|claude|o\d)[\w.-]*\s+(minimal|low|medium|high|xhigh)\s*·|\? for shortcuts|── acp · (?:ready|prêt))/i;

// Spinner line only: the word alone may appear in displayed prose.
const COMPACTING = /^\s*[^\s\w]{0,2}\s*Compacting\b[^\n]*(…|\.\.\.|\()/im;

const PROMPT_CHOICE = /^\s*[❯›>]\s*1[.)]\s|do you want|would you like|enter to select|esc to cancel/im;
const FOOTER_OR_CHROME = /^\s*(?:[─━═\-]{3,}|[❯›>]\s*(?:$|Ask Codex)|⚠\s*Heads up|←\s*for agents|\?\s*for shortcuts|worked for \d|── acp · (?:ready|prêt)|shift\+tab|ctrl\+|esc to |enter to |.*\b(?:minimal|low|medium|high|xhigh)\s*·)/i;

function paneEndsWithQuestion(screen) {
  const clean = String(screen || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  while (lines.length && FOOTER_OR_CHROME.test(lines[lines.length - 1])) lines.pop();
  const last = lines[lines.length - 1] || "";
  return last.length >= 8 && /\?\s*$/.test(last) && !/^https?:\/\//i.test(last);
}

// The pane tells the truth: stored state stays stale if an end-of-turn hook never fired.
// Text typed or pasted into Claude's input box (between its last two ─ rules) is not the agent's output: a pasted log
// line such as "(3 m · …" or "✻ Done…" made a held message look like a running turn.
const INPUT_RULE = /^\s*─{3,}/;
function withoutInputBox(lines) {
  const rules = [];
  for (let index = lines.length - 1; index >= 0 && rules.length < 2; index -= 1) if (INPUT_RULE.test(lines[index])) rules.push(index);
  if (rules.length < 2 || rules[0] - rules[1] < 2) return lines;
  // Only Claude's (❯) or Antigravity's (>) input box, or a scrolled input rule ("─── ↑ 66 more ───").
  // Kiro draws its "Thinking…" line between rules too, and that one is the agent's own.
  if (!/↑ \d+ more/.test(lines[rules[1]]) && !/^[❯>](?:\s|$)/.test(lines[rules[1] + 1])) return lines;
  return [...lines.slice(0, rules[1] + 1), ...lines.slice(rules[0])];
}

// Older Codex shows "% context left"; newer shows "<model> <effort> · <cwd>".
const CODEX_COMPOSER_FOOTER = /\d+% context (?:left|used)|^\s*(?:gpt|o\d|codex)[\w.-]*\s+(?:minimal|low|medium|high|xhigh)\s+·/i;

export function paneAgentState(screen) {
  const clean = String(screen || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").replace(/\n+$/, "");
  const tail = clean.split("\n").slice(-18).join("\n");
  if (!tail.trim()) return null;
  const lines = withoutInputBox(tail.split("\n"));
  const recentLines = lines.filter((line) => line.trim()).slice(-14);
  const limitIndex = recentLines.findLastIndex((line, index) => isLimitLine(line, recentLines[index - 1]));
  const after = recentLines.slice(limitIndex + 1);
  // A prompt typed after the limit clears it; Codex's empty composer ("› Ask Codex…" above its "% context left" footer) does not.
  const typedPrompt = (line, index) => /^[›❯>]\s*\S/.test(line) && !after.slice(index + 1).some((next) => CODEX_COMPOSER_FOOTER.test(next));
  const limited = limitIndex >= 0 && !after.some(typedPrompt);
  // Antigravity's shell mode footer ("activated bash mode · esc to cancel") is a typed "!", not a running turn.
  const rest = lines.filter((line, index) => !isLimitLine(line, lines[index - 1]) && !SHELL_MODE_FOOTER.test(line) && !(limited && /enter to (?:select|confirm)|esc to cancel/i.test(line))).join("\n");
  if (COMPACTING.test(rest) || WORKING_HINT.test(rest)) return "working";
  if (limited) return "limited";
  if (IDLE_HINT.test(tail)) return "available";
  return null;
}

export function agentStatus(session, metadata = {}, promptWaiting = false, now = Date.now(), pane = "") {
  // Its CLI died at launch: the session only shows why (see tmux watchLaunch).
  if (metadata?.launchError) return { state: "error", label: "Failed to start", detail: metadata.launchError.message, launchError: metadata.launchError };
  const activityAt = Date.parse(session.activityAt || "");
  const recoveredAt = Date.parse(metadata.claudeAuthRecoveredAt || "");
  const claudeRecovered = (session.assistant === "claude" || session.assistant === "claude-design")
    && Number.isFinite(recoveredAt) && (!Number.isFinite(activityAt) || recoveredAt >= activityAt);
  // Sign-in or folder-trust screen: the person must answer it; the client's queue must not type into it.
  // Relaunched since: "Login expired" is only the old message still on screen, an open sign-in menu is not.
  const isLeftover = claudeRecovered && engineSetupPending(pane, session.assistant)?.step === "expired";
  if (session.assistant !== "shell" && (blockedScreen(pane, session.assistant) || (!isLeftover && signInBlocking(pane, session.assistant)))) return { state: "waiting", label: "Sign-in required", blocked: true };
  if (promptWaiting) return STATES.waiting;
  if (session.assistant === "shell") return STATES.available;
  // Menu open on screen: no Claude hook reliably reports it, the agent is blocked until it is answered.
  if (parsePanePrompt(pane)) return STATES.waiting;
  // Engine menu over the composer: a turn may still run behind it, but nothing can be sent until it closes.
  const overlay = terminalOverlay(pane, session.assistant);
  if (overlay) return { state: "waiting", label: "Menu open in the terminal", menu: { kind: overlay.kind, canClose: Boolean(overlay.back) }, ...(overlay.back ? {} : { blocked: true }) };
  if (COMPACTING.test(String(pane || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").split("\n").slice(-18).join("\n"))) return { state: "working", label: "Compacting context", compacting: true };
  const observed = paneAgentState(pane);
  const dismissedAt = Date.parse(metadata.waitingDismissedAt || "");
  const waitingDismissed = Number.isFinite(dismissedAt) && (!Number.isFinite(activityAt) || dismissedAt >= activityAt);
  if (observed === "available" && !waitingDismissed && paneEndsWithQuestion(pane)) return STATES.waiting;
  if (observed) return STATES[observed];
  const storedState = STATES[metadata.agentState] ? metadata.agentState : null;
  // A hook said "waiting" but the visible screen offers no choice: the prompt is gone.
  if (storedState === "waiting" && String(pane || "").trim() && !PROMPT_CHOICE.test(pane) && !paneEndsWithQuestion(pane)) return STATES.available;
  const stateAt = Date.parse(metadata.agentStateUpdatedAt || "");
  // The stored state is only valid while fresh: a missed end hook would leave the agent "Travail" forever.
  if (storedState && Number.isFinite(stateAt) && now - stateAt < 90_000) {
    if (storedState === "working" && Number.isFinite(activityAt) && now - activityAt > 30_000) return STATES.available;
    return STATES[storedState];
  }
  // Readable screen with no work marker: the agent is waiting, even if a sentence is being typed.
  if (String(pane || "").trim()) return STATES.available;
  return Number.isFinite(activityAt) && now - activityAt < 15_000 ? STATES.working : STATES.available;
}

// Sub-agents are running in the background: the agent stays "working" while they work.
export function withSubagents(status, subagents = []) {
  const running = subagents.filter((item) => item.running).length;
  if (!running || status.state !== "available") return running ? { ...status, subagents: running } : status;
  return { ...status, state: "working", label: "Waiting for its subagents", subagents: running };
}

// Claude prints each tool call as "⏺ Bash(…)": only the tool's name is kept, never its arguments (commands may hold secrets).
const TOOL_CALL = /^\s*[⏺●]\s+([A-Z][A-Za-z]{1,30})\(/;
export function paneCurrentTool(screen) {
  const lines = String(screen || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").split("\n").slice(-40);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = TOOL_CALL.exec(lines[index]);
    if (match) return match[1];
  }
  return null;
}

// What the phone shows on the lock screen: since when the agent works or waits, and the tool it runs.
export function statusDetails(status, metadata = {}, pane = "") {
  if (!status || !["working", "waiting"].includes(status.state)) return status;
  const at = metadata?.agentState === status.state ? Date.parse(metadata.agentStateUpdatedAt || "") : NaN;
  const tool = status.state === "working" ? paneCurrentTool(pane) : null;
  return { ...status, ...(Number.isFinite(at) ? { since: new Date(at).toISOString() } : {}), ...(tool ? { tool } : {}) };
}
