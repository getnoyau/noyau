#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// The computer's real screen, mouse and keyboard, for agents their owner allowed (agent settings > Control this
// computer's screen). Coordinates are those of the screenshots, whatever the real resolution is.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import fs from "node:fs/promises";
import path from "node:path";

const USAGE = `Usage: node scripts/noyau-screen.mjs <command>
  status                   is screen control on for you, and is this computer supported
  screenshot <file.png> [--region x,y,width,height]
                           save what the screen shows (1280 px wide at most); --region enlarges a part of it.
                           Clicks always use the coordinates of the full screenshot, never of a region
  click <x> <y> [--button left|right|middle] [--double]
  double <x> <y> | right <x> <y>
  move <x> <y>
  drag <x1> <y1> <x2> <y2>
  type <text>              type in the focused field (never a password: ask the user)
  press <key>              Enter, Tab, Escape, ArrowDown, F5, Control+l, Alt+F4, Meta...
  scroll <deltaY> [<x> <y>]  scroll by pixels (negative = up), over a point when given
  wait <seconds>           wait up to 10 seconds, stopped at once if the user takes the screen back
  ask "<what to do>" [--timeout <minutes>]   (one short sentence: the user reads it on a phone)
                           hand the screen to the user (password, code, permission) and wait until they give it
                           back; exit 0 done, 2 timed out, 3 cancelled or closed
  done                     you are finished with the screen (always run it at the end)
An action refused with "taken over" means the user has the screen: stop and wait for their message.`;
const ASK_POLL_MS = 50_000;
const DEFAULT_ASK_MINUTES = 30;
const MS_PER_SECOND = 1000;

const apiBase = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";
const sessionId = process.env.NOYAU_SESSION_ID;

async function api(pathname, { method = "GET", body } = {}) {
  const headers = { authorization: `Bearer ${process.env.NOYAU_AGENT_TOKEN}` };
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(`${apiBase}/api/sessions/${encodeURIComponent(sessionId)}/screen${pathname}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Noyau: error ${response.status}`);
  }
  return response.headers.get("content-type")?.startsWith("image/") ? response : response.json();
}

const print = (data) => process.stdout.write(`${typeof data === "string" ? data : JSON.stringify(data, null, 2)}\n`);
const action = (body) => api("/action", { method: "POST", body }).then(({ step }) => print(step));

function numbers(values, names) {
  const parsed = values.map(Number);
  if (values.length !== names.length || parsed.some((value) => !Number.isFinite(value))) throw new Error(`Give ${names.join(" ")} as numbers.`);
  return parsed;
}

async function screenshot(file, region) {
  if (!file) throw new Error("Give the PNG file to write.");
  let query = "";
  if (region) {
    const [x, y, width, height] = numbers(region.split(","), ["x", "y", "width", "height"]);
    query = `?${new URLSearchParams({ x, y, width, height })}`;
  }
  const response = await api(`/screenshot${query}`);
  await fs.writeFile(file, Buffer.from(await response.arrayBuffer()));
  const size = `${response.headers.get("x-image-width")}x${response.headers.get("x-image-height")}`;
  print(`${path.resolve(file)} (${size}${region ? ", enlarged region: click with the full screenshot's coordinates" : ""})`);
}

// Long-polls the ask until the user gives the screen back; a timeout withdraws it so no stale card stays.
async function ask(words, minutes) {
  const reason = words.join(" ").trim();
  if (!reason) throw new Error('Say what the user should do: ask "Type your password, then give the screen back".');
  const asked = await api("/ask", { method: "POST", body: { reason } });
  process.stderr.write("Waiting for the user to act on the screen (notified)...\n");
  const deadline = Date.now() + minutes * 60 * MS_PER_SECOND;
  while (Date.now() < deadline) {
    const outcome = await api(`/ask/${asked.id}?waitMs=${Math.min(ASK_POLL_MS, Math.max(MS_PER_SECOND, deadline - Date.now()))}`);
    if (outcome.status === "pending") continue;
    print(outcome);
    if (outcome.status !== "done") process.exitCode = 3;
    return;
  }
  await api(`/ask/${asked.id}`, { method: "DELETE" }).catch(() => {});
  print({ id: asked.id, status: "timeout" });
  process.exitCode = 2;
}

async function main([command, ...rest]) {
  if (!command || command === "help" || command === "--help") return print(USAGE);
  if (!process.env.NOYAU_AGENT_TOKEN || !sessionId) throw new Error("Run this from a Noyau agent (NOYAU_AGENT_TOKEN and NOYAU_SESSION_ID are missing).");
  // The text to type may itself contain "--": only the other commands take options.
  const option = (name) => {
    const index = rest.indexOf(name);
    return index < 0 ? null : rest.splice(index, 2)[1] ?? "";
  };
  const click = (values, extra) => {
    const [x, y] = numbers(values, ["x", "y"]);
    return action({ type: "click", x, y, ...extra });
  };
  switch (command) {
    case "status": {
      const { enabled, available, message, open, state } = await api("");
      return print({ enabled, available, ...(message ? { message } : {}), open, controller: state?.controller || null });
    }
    case "screenshot": {
      const region = option("--region");
      return screenshot(rest[0], region);
    }
    case "click": {
      const button = option("--button") || "left";
      const isDouble = rest.includes("--double");
      return click(rest.filter((value) => value !== "--double"), { button, count: isDouble ? 2 : 1 });
    }
    case "double": return click(rest, { count: 2 });
    case "right": return click(rest, { button: "right" });
    case "move": {
      const [x, y] = numbers(rest, ["x", "y"]);
      return action({ type: "move", x, y });
    }
    case "drag": {
      const [fromX, fromY, toX, toY] = numbers(rest, ["x1", "y1", "x2", "y2"]);
      return action({ type: "drag", from: { x: fromX, y: fromY }, to: { x: toX, y: toY } });
    }
    case "type": return action({ type: "type", text: rest.join(" ") });
    case "press": return action({ type: "press", key: rest[0] });
    case "scroll": {
      const [deltaY, x, y] = numbers(rest, rest.length > 1 ? ["deltaY", "x", "y"] : ["deltaY"]);
      return action({ type: "scroll", deltaY, x, y });
    }
    case "wait": return action({ type: "wait", ms: numbers(rest, ["seconds"])[0] * MS_PER_SECOND });
    case "ask": {
      const minutes = Number(option("--timeout")) || DEFAULT_ASK_MINUTES;
      return ask(rest, minutes);
    }
    case "done": return print(await api("", { method: "DELETE" }));
    default: throw new Error(`Unknown command "${command}".\n${USAGE}`);
  }
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
