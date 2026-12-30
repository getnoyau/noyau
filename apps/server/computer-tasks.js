// SPDX-License-Identifier: AGPL-3.0-only
// A spoken or typed goal handed to a computer-control agent: Noyau starts the agent, the generic loop does the work
// (understand, look at the screen or its accessibility tree, search the web when unsure, act, verify) and the task reports
// its state and result. Nothing here knows an app or a setting.
import { SCREEN_RULES } from "./screen-control/rules.js";

const GOAL_FRAME = (goal, mode) => `The founder asks you, for their computer: ${goal}

Work it out yourself with the computer-control tools (noyau-screen for the whole screen, noyau-browser for web pages): understand the goal, look at the screen or read the page's accessibility tree, search the web when you do not know where something is, act, then check the result on screen before you go on. ${mode === "supervised" ? "You are in Supervised mode: show your plan first (noyau-screen plan), then each action shows for 3 seconds with a Stop." : "You are in Autonomous mode: no plan to approve; only captchas, codes, passwords and approval cards stop you."} When you are finished, run noyau-screen done "<what you did and what you saw>" (add --failed if you could not do it, and say exactly why). Never claim success you did not see on screen.

${SCREEN_RULES}`;

export const TASK_MODES = ["supervised", "autonomous"];

export class ComputerTasks {
  // createAgent({ name, prompt, projectId }) -> session id; enable(sessionId) turns screen control on for it.
  constructor({ screenControl, createAgent, enable, now = () => Date.now() }) {
    Object.assign(this, { screenControl, createAgent, enable, now });
    this.tasks = new Map();
  }

  async start({ goal, source = "voice", projectId = null, mode = "supervised", profileId }) {
    const text = String(goal || "").trim().slice(0, 1000);
    if (!text) throw Object.assign(new Error("Say what the computer should do."), { statusCode: 400 });
    const chosen = TASK_MODES.includes(mode) ? mode : "supervised";
    const { available, message } = this.screenControl.availability();
    if (!available) return { state: "unavailable", mode: chosen, message };
    if (!this.screenControl.isMasterOn()) return { state: "disabled", mode: chosen, message: "Computer control is off. Turn it on in Settings or with the enable card, then ask again." };
    const taskId = await this.createAgent({ name: `Computer: ${text.slice(0, 40)}`, prompt: GOAL_FRAME(text, chosen), projectId, profileId });
    await this.enable(taskId);
    this.screenControl.setMode(taskId, chosen);
    this.tasks.set(taskId, { goal: text, source, mode: chosen, startedAtMs: this.now(), result: null, stopped: false });
    return { taskId, conversationId: taskId, mode: chosen, state: chosen === "supervised" ? "planning" : "running" };
  }

  setResult(sessionId, summary, { failed = false } = {}) {
    const task = this.tasks.get(sessionId);
    if (!task) return false;
    task.result = { summary: String(summary || "").slice(0, 2000), failed: Boolean(failed), atMs: this.now() };
    return true;
  }

  stop(taskId) {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    task.stopped = true;
    void this.screenControl.stop(taskId).catch(() => {});
    return true;
  }

  view(taskId) {
    const task = this.tasks.get(taskId);
    if (!task) return null;
    const session = this.screenControl.cardsOf(taskId);
    const confirm = session?.confirmations.view() || null;
    const mode = session?.mode || this.screenControl.modeOf(taskId);
    let state = "running";
    if (task.stopped) state = "stopped";
    else if (task.result) state = task.result.failed ? "failed" : "done";
    else if (!session) state = mode === "supervised" ? "planning" : "running";
    else if (session.ask) state = "asking";
    else if (confirm) state = "needs-approval";
    else if (mode === "supervised" && !session.planApproved) state = "planning";
    return {
      taskId, goal: task.goal, mode, state,
      ...(confirm?.kind === "plan" ? { plan: confirm.summary } : {}),
      ...(session?.pendingStop ? { pendingStop: { label: session.pendingStop.label, untilMs: session.pendingStop.untilMs } } : {}),
      ...(session?.ask ? { ask: { reason: session.ask.reason, captcha: session.ask.captcha || null } } : {}),
      ...(task.result ? { result: { summary: task.result.summary } } : {}),
    };
  }
}
