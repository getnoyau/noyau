// SPDX-License-Identifier: AGPL-3.0-only
import { cleanGoal } from "../../../../packages/shared/voice-delegate-brief.js";

const MODES = ["supervised", "autonomous"];

export const tools = [{
  name: "computer",
  description: "Do something on the person's own computer: change a setting, open or use an app, click through a website, any task that needs the screen or a browser rather than Noyau's data. Proposes a card; nothing moves until the person confirms. Not for questions Noyau's own tools can answer.",
  args: { goal: "one line: what the computer must do, in the person's words", mode: "optional: supervised (default, plan shown first) or autonomous" },
  async run(args, ctx) {
    const goal = cleanGoal(args.goal);
    if (!goal) return { result: { error: "computer needs a goal" } };
    const status = ctx.deps?.computer?.status?.();
    if (!status) return { result: { error: "Computer control is not available here." } };
    const values = { goal, mode: MODES.includes(args.mode) ? args.mode : "supervised", needsEnable: status.enabled ? "" : "1" };
    if (!status.available) values.blocked = status.message || "Computer control is not available on this computer.";
    return { result: { summary: values.blocked || `Do on the computer: ${goal}` }, propose: { kind: "computer-task", values } };
  },
}];
