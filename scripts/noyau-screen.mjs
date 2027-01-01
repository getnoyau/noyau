#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// The computer's real screen, mouse and keyboard, for agents their owner allowed (agent settings > Control this
// computer's screen). Coordinates are those of the screenshots, whatever the real resolution is.
import { print } from "./agent-cli.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { MS_PER_MINUTE, MS_PER_SECOND, askText, screenClient } from "./screen-client.mjs";

const USAGE = `Usage: node scripts/noyau-screen.mjs <command>
  status                   is screen control on for you, is this computer supported, who has the screen, and your mode (supervised: is your plan approved)
  screenshot <file.png> [--region x,y,width,height]
                           save what the screen shows (1280 px wide at most); --region enlarges a part of it.
                           Clicks always use the coordinates of the full screenshot, never of a region
  read                     the window in front, in any app: its text, and its menus, buttons and fields with their place
  click "<label>"          click the control of the window in front that shows this text (click "File", then click "New")
  click <x> <y> [--button left|right|middle] [--double]
  double <x> <y> | right <x> <y>
  move <x> <y>
  drag <x1> <y1> <x2> <y2>
  type <text>              type in the focused field (never a password: ask the user)
  press <key>              Enter, Tab, Escape, ArrowDown, F5, Control+l, Alt+F4, Meta... (on a Mac, see status)
  scroll <deltaY> [<x> <y>]  scroll by pixels (negative = up), over a point when given
  wait <seconds>           wait up to 10 seconds, stopped at once if the user takes the screen back
  windows                  the open windows, front one first: id, title, app and place
  focus <id>               bring a window to the front and give it the keyboard
  open <url> [--browser <name>] [--second "<reason>"]
                           open a page in the person's default browser, already signed in to their accounts
                           (macOS: or in the one named). On a Mac your pages have a window of their own with one working
                           tab: a new address takes its place, an address already there is shown again. --second opens
                           beside it, when you need both (to compare, to sign in): 3 tabs at most
  open-app <name>          macOS: open or bring up an application by its name or bundle id (off-limits ones are refused)
  ask "<what to do>" ["<second thing>" ...] [--timeout <minutes>]   (short sentences: the user reads them on a phone)
                           do all you can first, then ask once for everything that is left on the page in front. Bring that
                           page in front yourself: an ask that sends the person to a tab is refused
                           look at the result of your last action first, and say exactly what to do
                           hand the screen to the user (password, code, permission) and wait until they give it
                           back; exit 0 done, 2 timed out, 3 cancelled or closed
  confirm accept "<what, on which site>"   Full autonomy only: terms, an agreement or a permission window the task needs;
                           then click with --intent accept. A window that pays, deletes, signs in or changes
                           the system still needs that kind. In any other mode, hand it over with ask
  confirm <pay|delete|publish|sign-in|system> "<what will happen>" [--timeout <minutes>]
                           before a payment, a deletion, a public post or signing in to an existing account: the user
                           approves on a card; exit 0 approved, 3 declined, 2 timed out. Then repeat the action (click, drag,
                           key) with --intent <kind>: without the approval it is refused
  confirm system "<what will happen>" --steps "<step>" ...
                           one card for a short task in a panel of the system settings that is open in front: at most 5 steps,
                           done in that order, once each, within 2 minutes. A step is "click <name>", "open-files <name>" (a button
                           that opens a file window), "type <text>" or "press <Enter|Escape|Tab|Meta+Shift+g|Control+l>"; a name is
                           the exact one that read gives, or [button] / [field] for the only one without a name. Then do each step:
                           click "<name>", type, press. Anything else, or anything new on the screen, ends the approval: ask again
  plan "<1. step>" "<2. step>" ... [--summary "<one line>"] [--timeout <minutes>]
                           Supervised mode: the founder approves the steps once, then each action shows for 3 s.
                           --summary: the goal in one short line, shown first on the card as your summary; the full
                           plan opens with Show more
  done ["<what you did and saw>"] [--failed] [--keep "<why>"]
                           you are finished with the screen (always run it at the end; the summary is the task's result).
                           The pages and app windows you opened are closed; --keep leaves them for the person, who
                           reads your reason in Noyau: only for a page you prepared for them
An action refused with "taken over" means the user has the screen: stop and wait for their message.`;
const DEFAULT_ASK_MINUTES = 30;

let screen = null;
const action = (body) => screen.action(body).then(print);

function numbers(values, names) {
  const parsed = values.map(Number);
  if (values.length !== names.length || parsed.some((value) => !Number.isFinite(value))) throw new Error(`Give ${names.join(" ")} as numbers.`);
  return parsed;
}

async function screenshot(file, region) {
  if (!file) throw new Error("Give the PNG file to write.");
  let area;
  if (region) {
    const [x, y, width, height] = numbers(region.split(","), ["x", "y", "width", "height"]);
    area = { x, y, width, height };
  }
  const { data, widthPx, heightPx, handBack } = await screen.screenshot(area);
  await fs.writeFile(file, data);
  const size = `${widthPx}x${heightPx}`;
  print(`${path.resolve(file)} (${size}${region ? ", enlarged region: click with the full screenshot's coordinates" : ""})`);
  if (handBack) print({ handBack });
}

async function read() {
  const { page, handBack } = await screen.action({ type: "read" });
  if (handBack) print({ handBack });
  const controls = (page.controls || []).map((control) => `[${control.tag}${control.type ? `:${control.type}` : ""}] ${control.label || "(no label)"}${control.checked ? " (on)" : ""}  ${Math.round(control.x + control.width / 2)} ${Math.round(control.y + control.height / 2)}`);
  print([`# ${page.title || "no window"}`, ...(page.note ? [page.note] : []), "", page.text || "", "", "## Controls (x y)", ...controls].join("\n"));
}

async function ask(words, minutes) {
  const reason = askText(words);
  if (!reason) throw new Error('Say what the user should do: ask "Type your password, then give the screen back".');
  const outcome = await screen.ask(reason, minutes * MS_PER_MINUTE, () => process.stderr.write("Waiting for the user to act on the screen (notified)...\n"));
  print(outcome);
  process.exitCode = { done: 0, timeout: 2 }[outcome.status] ?? 3;
}

async function main([command, ...rest]) {
  if (!command || command === "help" || command === "--help") return print(USAGE);
  screen = screenClient();
  // The text to type may itself contain "--": only the other commands take options.
  const option = (name) => {
    const index = rest.indexOf(name);
    return index < 0 ? null : rest.splice(index, 2)[1] ?? "";
  };
  const intent = option("--intent");
  const click = (values, extra) => {
    const [x, y] = numbers(values, ["x", "y"]);
    return action({ type: "click", x, y, ...extra, ...(intent ? { intent } : {}) });
  };
  switch (command) {
    case "status": return print(await screen.status());
    case "screenshot": {
      const region = option("--region");
      return screenshot(rest[0], region);
    }
    case "read": return read();
    case "click": {
      const button = option("--button") || "left";
      const isDouble = rest.includes("--double");
      const target = rest.filter((value) => value !== "--double");
      const extra = { button, count: isDouble ? 2 : 1 };
      if (target.length === 2 && target.every((value) => /^-?\d+(\.\d+)?$/.test(value))) return click(target, extra);
      if (!target.length) throw new Error('Give the text of the control (click "File"), or x and y.');
      return action({ type: "click", label: target.join(" "), ...extra, ...(intent ? { intent } : {}) });
    }
    case "double": return click(rest, { count: 2 });
    case "right": return click(rest, { button: "right" });
    case "move": {
      const [x, y] = numbers(rest, ["x", "y"]);
      return action({ type: "move", x, y });
    }
    case "drag": {
      const [fromX, fromY, toX, toY] = numbers(rest, ["x1", "y1", "x2", "y2"]);
      return action({ type: "drag", from: { x: fromX, y: fromY }, to: { x: toX, y: toY }, ...(intent ? { intent } : {}) });
    }
    case "type": return action({ type: "type", text: rest.join(" ") });
    case "press": return action({ type: "press", key: rest[0], ...(intent ? { intent } : {}) });
    case "scroll": {
      const [deltaY, x, y] = numbers(rest, rest.length > 1 ? ["deltaY", "x", "y"] : ["deltaY"]);
      return action({ type: "scroll", deltaY, x, y });
    }
    case "wait": return action({ type: "wait", ms: numbers(rest, ["seconds"])[0] * MS_PER_SECOND });
    case "windows": {
      const { windows, handBack } = await screen.action({ type: "windows" });
      return print(handBack ? { handBack, windows } : windows);
    }
    case "focus": return action({ type: "focus", id: numbers(rest, ["id"])[0] });
    case "open": { const browser = option("--browser"); const second = option("--second"); return action({ type: "open", url: rest[0], ...(browser ? { browser } : {}), ...(second ? { second } : {}) }); }
    case "open-app": return action({ type: "open-app", name: rest.join(" ") });
    case "ask": {
      const minutes = Number(option("--timeout")) || DEFAULT_ASK_MINUTES;
      return ask(rest, minutes);
    }
    case "confirm": {
      const minutes = Number(option("--timeout")) || DEFAULT_ASK_MINUTES;
      const stepsAt = rest.indexOf("--steps");
      const steps = stepsAt < 0 ? null : rest.splice(stepsAt).slice(1);
      const [kind, ...summary] = rest;
      const outcome = await screen.confirm(kind, summary.join(" "), minutes * MS_PER_MINUTE, () => process.stderr.write("Waiting for the user to approve (notified)...\n"), "", steps);
      print(outcome);
      process.exitCode = { approved: 0, timeout: 2 }[outcome.status] ?? 3;
      return undefined;
    }
    case "plan": {
      const minutes = Number(option("--timeout")) || DEFAULT_ASK_MINUTES;
      const short = option("--summary");
      const outcome = await screen.confirm("plan", rest.join("\n"), minutes * MS_PER_MINUTE, () => process.stderr.write("Waiting for the user to approve the plan (notified)...\n"), short);
      print(outcome);
      process.exitCode = { approved: 0, timeout: 2 }[outcome.status] ?? 3;
      return undefined;
    }
    case "done": {
      const isKeeping = rest.includes("--keep");
      const why = option("--keep");
      if (isKeeping && !why) throw new Error('Say why the person needs these pages: done "<summary>" --keep "<why>".');
      return print(await screen.done(rest.filter((word) => word !== "--failed").join(" "), rest.includes("--failed"), isKeeping, why || ""));
    }
    default: throw new Error(`Unknown command "${command}".\n${USAGE}`);
  }
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
