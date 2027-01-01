// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// "Send now" on an engine without a shortcut for it: the turn that runs must be interrupted, never the one that answers
// this very message. Interrupting is the exception: it needs the message in sight, waiting behind another turn.
import { paneAgentState } from "../agent-status.js";
import { sendNowPlan, stillInInput } from "../submit-confirm.js";
import { stopKey } from "./agent-stop.js";

const POLL_MS = 300;
// Enter was just pressed: a CLI under load shows its turn late.
const SLOW_START_MS = 2_500;
// After the interrupt key: the CLI sends its queue by itself, puts it back in its input, or drops it.
const AFTER_KEY_MS = 8_000;
const IDLE_MS = 1_500;

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const TURN_LINE = /(?:\besc\b|ctrl[-+]c)[^\n]{0,24}(?:interrupt|cancel|stop)|^\s*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]\s/i;
// Codex: "Messages to be submitted after next tool call (press esc to interrupt and send immediately)", "Queued follow-up inputs".
const QUEUE_TITLE = /\bqueued?\b|to be submitted|\bpending\b|\bsteering\b|\bfollow-?up\b/i;
const QUEUE_TITLE_LINES = 6;
const squash = (value) => String(value || "").replace(/\s+/g, "");

/** The screen shows the message waiting behind the turn that runs. In doubt it does not: nothing is cut for a guess. @param {string} screen @param {string} text */
export function waitsInQueue(screen, text) {
  const needle = squash(text).slice(0, 20);
  const lines = String(screen || "").replace(ANSI, "").split("\n").filter((line) => line.trim());
  const at = needle.length < 2 ? -1 : lines.findLastIndex((line, index) => squash(lines.slice(index, index + 3).join("")).includes(needle) && !squash(lines.slice(index + 1, index + 4).join("")).includes(needle));
  if (at < 0) return false;
  if (lines.slice(Math.max(0, at - QUEUE_TITLE_LINES), at).some((line) => QUEUE_TITLE.test(line))) return true;
  const turn = lines.findLastIndex((line) => TURN_LINE.test(line));
  return turn >= 0 && turn < at;
}

/**
 * hasArrived: the conversation holds it, null when this engine keeps none that can be read. isSpent: typing it again could double it.
 * type: types the text and waits for the CLI to absorb it. enter: presses Enter and checks that the input let it go.
 * @typedef {{ assistant: string, text: string, capture: () => Promise<string>, press: (key: string) => Promise<any>, type: () => Promise<any>, enter: () => Promise<any>,
 *   hasArrived: () => Promise<boolean | null>, hasRepliedSince: (ms: number) => Promise<boolean>, isSpent: () => boolean, now?: () => number, wait?: (ms: number) => Promise<any> }} SendNowDeps
 */

/**
 * An interrupted turn has no end of its own to report: when nothing runs after the keys, onIdle says so.
 * @param {SendNowDeps & { onIdle?: () => Promise<any> }} deps
 */
export async function sendNow({ onIdle = async () => {}, ...deps }) {
  const decision = await decide(deps);
  if (!["delivered", "blocked"].includes(decision) && paneAgentState(await deps.capture()) !== "working") await onIdle();
  return decision;
}

/**
 * What was done, for the log: "delivered" (the agent has it, nothing pressed), "blocked", "enter", "retype",
 * "interrupt" (the CLI sent it by itself), "interrupt-enter", "interrupt-retype", "interrupt-pending".
 * @param {SendNowDeps} deps
 */
async function decide({ assistant, text, capture, press, type, enter, hasArrived, hasRepliedSince, isSpent, now = () => Date.now(), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  const look = async () => {
    const screen = await capture();
    return { screen, isTyped: stillInInput(screen, text), isShown: squash(screen.replace(ANSI, "")).includes(squash(text).slice(0, 40)), isWorking: assistant !== "shell" && paneAgentState(screen) === "working" };
  };
  const startedAt = now();
  let seen;
  for (;;) {
    if (await hasArrived()) return "delivered";
    seen = await look();
    if (sendNowPlan({ screen: seen.screen, text, assistant }) === "blocked") return "blocked";
    if (seen.isTyped) { await enter(); return "enter"; }
    if (seen.isWorking || !seen.isShown || now() - startedAt >= SLOW_START_MS) break;
    await wait(POLL_MS);
  }
  if (!seen.isShown) {
    if (isSpent()) return "delivered";
    await type();
    await enter();
    return "retype";
  }
  if (!seen.isWorking || !waitsInQueue(seen.screen, text)) return "delivered";

  await press(stopKey(assistant, seen.screen));
  const pressedAt = now();
  let idleSince = 0;
  let arrivedAt = 0;
  while (now() - pressedAt < AFTER_KEY_MS) {
    await wait(POLL_MS);
    seen = await look();
    if (seen.isTyped) { await enter(); return "interrupt-enter"; }
    if (!arrivedAt && await hasArrived()) arrivedAt = now();
    if (seen.isWorking) { idleSince = 0; if (arrivedAt && now() - pressedAt >= IDLE_MS) return "interrupt"; continue; }
    idleSince ||= now();
    if (now() - idleSince < IDLE_MS) continue;
    // Nothing runs. Answered already, or cut before its answer: then it goes once more, whatever the screen still shows.
    if (arrivedAt && await hasRepliedSince(arrivedAt - POLL_MS)) return "interrupt";
    await type();
    await enter();
    return "interrupt-retype";
  }
  return "interrupt-pending";
}
