#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// MCP server (stdio) started with a Claude agent allowed to use this computer's screen: the commands of noyau-screen.mjs
// as tools, screenshots included as images. Every right is checked by Noyau, never here.
import "./agent-cli.mjs";
import readline from "node:readline";
import { MS_PER_MINUTE, MS_PER_SECOND, screenClient } from "./screen-client.mjs";
import { isMainScript } from "./main-script.mjs";

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_ASK_MINUTES = 30;
const INSTRUCTIONS = "This computer's real screen, mouse and keyboard. Take a screenshot first; coordinates are those of the last full screenshot. The user watches and can take the screen back or stop you at any time: refused means stop. Never type a password or a code, solve a captcha or pay: use ask. Call done when finished.";

const number = { type: "number" };
const text = { type: "string" };
const point = { x: number, y: number };
const tool = (name, description, properties, required, run) => ({ name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, run });

export const DESKTOP_TOOLS = [
  tool("status", "Whether you may use the screen, who has it now, and your mode: supervised (a plan to approve first), autonomous, or unattended (no card except for payments).", {}, [], (screen) => screen.status()),
  tool("screenshot", "What the screen shows, pointer included. region enlarges a part of it; clicks always use the full screenshot's coordinates.", { region: { type: "object", properties: { ...point, width: number, height: number }, required: ["x", "y", "width", "height"], additionalProperties: false } }, [], (screen, { region }) => screen.screenshot(region)),
  tool("click", "Click a point.", { ...point, button: { type: "string", enum: ["left", "right", "middle"] }, count: { type: "integer", minimum: 1, maximum: 3, description: "2 = double click" } }, ["x", "y"], (screen, { x, y, button, count }) => screen.action({ type: "click", x, y, button, count })),
  tool("read", "The window in front, in any app: its text, and its menus, buttons and fields. x and y are the top left corner of each control.", {}, [], (screen) => screen.action({ type: "read" }).then(({ page, handBack }) => ({ ...(handBack ? { handBack } : {}), ...page }))),
  tool("click_label", "Click the control of the window in front that shows this text: File, then New.", { label: text }, ["label"], (screen, { label }) => screen.action({ type: "click", label })),
  tool("move", "Move the pointer without clicking.", point, ["x", "y"], (screen, { x, y }) => screen.action({ type: "move", x, y })),
  tool("drag", "Press at one point, release at another.", { fromX: number, fromY: number, toX: number, toY: number }, ["fromX", "fromY", "toX", "toY"], (screen, { fromX, fromY, toX, toY }) => screen.action({ type: "drag", from: { x: fromX, y: fromY }, to: { x: toX, y: toY } })),
  tool("scroll", "Scroll by pixels (negative = up), over a point when given.", { deltaY: number, ...point }, ["deltaY"], (screen, { deltaY, x, y }) => screen.action({ type: "scroll", deltaY, x, y })),
  tool("type", "Type text in the focused field. Never a password or a code.", { text }, ["text"], (screen, args) => screen.action({ type: "type", text: args.text })),
  tool("press", "Press a key or shortcut: Enter, Tab, Escape, ArrowDown, F5, Control+l, Alt+F4.", { key: text }, ["key"], (screen, { key }) => screen.action({ type: "press", key })),
  tool("wait", "Wait up to 10 seconds.", { seconds: number }, ["seconds"], (screen, { seconds }) => screen.action({ type: "wait", ms: seconds * MS_PER_SECOND })),
  tool("windows", "The open windows, front one first: id, title, app and place.", {}, [], (screen) => screen.action({ type: "windows" }).then(({ windows, handBack }) => (handBack ? { handBack, windows } : windows))),
  tool("focus_window", "Bring a window to the front and give it the keyboard.", { id: number }, ["id"], (screen, { id }) => screen.action({ type: "focus", id })),
  tool("open", "Open a web page on this computer, in the person's browser, already signed in to their accounts.", { url: text }, ["url"], (screen, { url }) => screen.action({ type: "open", url })),
  tool("ask", "Hand the screen to the user (password, code, captcha, payment) and wait until they give it back. One short sentence.", { reason: text, timeoutMinutes: number }, ["reason"], (screen, { reason, timeoutMinutes }) => screen.ask(reason, (timeoutMinutes || DEFAULT_ASK_MINUTES) * MS_PER_MINUTE)),
  tool("done", "You are finished with the screen.", {}, [], (screen) => screen.done()),
];

const contentOf = (result) => (Buffer.isBuffer(result?.data)
  ? [{ type: "image", data: result.data.toString("base64"), mimeType: "image/png" }, { type: "text", text: `${result.widthPx}x${result.heightPx}${result.handBack ? ` ${JSON.stringify({ handBack: result.handBack })}` : ""}` }]
  : [{ type: "text", text: JSON.stringify(result) }]);

// One JSON-RPC message -> its reply, null for a notification.
export async function handleMessage(message, getScreen) {
  const { id, method, params = {} } = message || {};
  if (id === undefined || id === null) return null;
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    const protocolVersion = PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0];
    return reply({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "noyau-desktop", version: "1.0.0" }, instructions: INSTRUCTIONS });
  }
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools: DESKTOP_TOOLS.map(({ run: _run, ...item }) => item) });
  if (method !== "tools/call") return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  const called = DESKTOP_TOOLS.find((item) => item.name === params.name);
  if (!called) return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${params.name}` } };
  try {
    return reply({ content: contentOf(await called.run(getScreen(), params.arguments || {})) });
  } catch (error) {
    return reply({ content: [{ type: "text", text: error.message }], isError: true });
  }
}

function serve() {
  let screen = null;
  const getScreen = () => (screen ||= screenClient());
  readline.createInterface({ input: process.stdin }).on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const reply = await handleMessage(message, getScreen);
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  });
}

if (isMainScript(import.meta.url)) serve();
