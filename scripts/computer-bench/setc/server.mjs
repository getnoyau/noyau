// SPDX-License-Identifier: AGPL-3.0-only
// Runs on the scratch desktop (start.sh): an isolated Noyau server, an agent session with screen control on in Autonomous
// mode (nobody is there to approve plans), and agent.env with what an agent needs to drive it.
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau, TOKEN } from "../../../e2e/isolated-noyau.mjs";

const out = process.env.SETC_OUT;
const FAKE_CLAUDE = `#!/usr/bin/env node
if (!process.argv.includes("--append-system-prompt")) process.exit(0);
require("fs").writeFileSync(process.env.HOME + "/launch.json", JSON.stringify({ env: process.env }));
setInterval(() => {}, 1000);`;
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const noyau = await startIsolatedNoyau({ claudeScript: FAKE_CLAUDE, env: { DISPLAY: process.env.DISPLAY, XDG_CURRENT_DESKTOP: process.env.XDG_CURRENT_DESKTOP, LANG: process.env.LANG, PULSE_SERVER: process.env.PULSE_SERVER, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME, DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS, XAUTHORITY: "/dev/null", XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: null, GDK_BACKEND: "x11", HOME: path.join(out, "home") } });
const call = async (method, route, body) => {
  const response = await fetch(`${noyau.url}${route}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!response.ok) throw new Error(`${method} ${route} ${response.status} ${await response.text()}`);
  return response.json();
};
await call("PUT", "/api/screen-control/enabled", { enabled: true });
const { project } = await call("POST", "/api/projects", { name: "Set C", rootPath: noyau.directory });
const { session } = await call("POST", "/api/sessions", { name: "Set C agent", assistant: "claude", cwd: noyau.directory, projectId: project.id });
await call("PUT", `/api/projects/${project.id}/screen/enabled`, { enabled: true });
await call("PUT", `/api/sessions/${session.id}/screen/mode`, { mode: "autonomous" });
let launch = null;
for (let attempt = 0; attempt < 60 && !launch; attempt += 1) {
  launch = await fs.readFile(path.join(out, "home", "launch.json"), "utf8").then(JSON.parse, () => null);
  if (!launch) await new Promise((resolve) => { setTimeout(resolve, 500); });
}
if (!launch) throw new Error("the agent session never launched");
const keep = ["NOYAU_AGENT_TOKEN", "NOYAU_SESSION_ID", "NOYAU_API_URL"];
await fs.writeFile(path.join(out, "agent.env"), `${keep.map((key) => `${key}=${launch.env[key]}`).join("\n")}\nNODE_TLS_REJECT_UNAUTHORIZED=0\nDBUS_SESSION_BUS_ADDRESS=${process.env.DBUS_SESSION_BUS_ADDRESS}\nSETC_HOME=${path.join(out, "home")}\n`);
setInterval(() => {}, 1000);
