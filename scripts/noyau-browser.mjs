#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// The agent's browser: the user's own Chrome (open --chrome, through Noyau for Chrome) or the isolated mission Chromium
// on the Noyau server; either way the user watches it live and can take over.
import { NOT_ALERTED, askText } from "./screen-client.mjs";
import { print } from "./agent-cli.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { BOT_CHECK_HINT } from "../apps/server/mission-browser/bot-check.js";
import { isMainScript } from "./main-script.mjs";

const USAGE = `Usage: node scripts/noyau-browser.mjs <command>
  open [url] [--viewport desktop|tablet|mobile]   start the isolated mission browser (the user sees it in the conversation)
  open <url> --isolated    the server's own Chromium, only when a run says so (without a flag or with --chrome, Noyau
                           picks how the founder's browser is driven: computer control when it is on)
  open <url> --chrome      open the page in a new tab of the user's own Chrome (Noyau for Chrome) and drive it;
                           fails when no Chrome is connected: then tell the user, never fall back on your own
  go <url>                 navigate
  read                     page text and clickable controls with their selectors
  click <selector> [--intent <pay|delete|publish|sign-in>]   click an element (or: click <x> <y>); --intent repeats a click
                           the founder approved with confirm (also on press)
  type <selector> <text>   fill a field (--secret hides the text in the step log)
  press <key> [--intent <kind>]   Enter, Tab, Escape, ArrowDown, Control+a...
  select "<dropdown>" "<option>"   open a dropdown (native or custom), pick the option by its visible text and check the value
  wait-text "<text>" [--timeout <seconds>]   wait until the page shows that text
  confirm <pay|delete|publish|sign-in|accept|plan> "<what will happen>" [--timeout <minutes>]   (plan: Supervised mode, numbered steps, approved once; --summary "<one line>" shows your short version first)
                           when the page is the real screen (computer control): the founder approves on one card (exit 0
                           approved, 3 declined, 2 timed out). Signing in, paying, deleting or posting publicly is refused
                           without it. accept (terms, a permission window) is for Full autonomy only. Use confirm, not ask, for these; use ask only for a captcha, a code or a face/ID check
  upload <selector> <image>  put an image from your working folder in a file field (or the button that opens the picker)
  scroll <deltaY>          scroll by pixels (negative = up)
  back | forward | reload
  screenshot <file.png>    save what the page shows
  annotations              notes the user pinned on the page (selector, box, image path)
  record start [title] | record stop | recordings
  ask "<what to do>" ["<second thing>" ...] [--timeout <minutes>]   (short sentences: the user reads them on a phone)
                           do all you can first, then ask once for everything that is left
                           hand the browser to the user (captcha, SMS or e-mail code, sign-in) and wait
                           until they hand it back; exit 0 done, 2 timed out, 3 cancelled or closed
  fill-secret --generate --name <ENTRY> [--username u] [--email e] [--url u] [--notes t] [--selector css] [--length n]
                           save a new strong password to the project vault, then type it into the field
                           (vault locked: kept sealed until the next unlock); you only get the entry name
  fill-secret --name <ENTRY> [--secret password] [--selector css]
                           type a value from the project vault (unlocked) without seeing it, only on the site
                           written in the entry's URL; a password goes in a password field only. An entry with no URL
                           is refused: ask the owner once to fill it in
  fill-code --name <ENTRY> --selector <css>   Full autonomy only: type the code the site has just e-mailed for the sign-in you
                           started with fill-secret for that entry. A one-line field only, and not on the real screen.
                           You are not given it; exit 1 says why nothing was typed
  save-secret --name <ENTRY> --secret <NAME> [--selector <css>]
                           store the key the page shows (API key, client secret) in the project vault under ENTRY / NAME,
                           without seeing it: read masks keys. Without a selector, the only key in the page's text;
                           give the selector of the field when the key is in a field
  close

An unknown option is refused. After --, everything is taken as written (type "#q" -- --help).

Rules:
  - The user watches live and can take over: an action refused with "taken over" means wait.
  - A Chrome tab the user lent you: open answers "lent": true; screenshot and record are unavailable; never type into
    password or payment fields; a site refused as "not allowed yet" needs the user's Allow in the panel; close hands it back.
  - Cookie banners: refuse the optional cookies when one click does it, otherwise accept. Tick sign-up terms yourself.
  - Only a person may solve a captcha, enter an SMS or e-mail code or pass a face or ID check: use ask, never try yourself.
    A sign-in password is typed by fill-secret from the vault, never by you; when it is not there, use ask.
  - A bot check (read or ask reports it; the user's click fails too): do not ask again in a loop; use the site's CLI or
    device web login (e.g. npm login --auth-type=web), or one ask the user can continue in their own Chrome.
  - Sign-up passwords: fill-secret --generate --name <ENTRY>; you only ever get the entry name.
  - A public link you cannot read (login wall, JavaScript-only page, blocked fetch): try read-only mirrors before giving up.
    X/Twitter: https://api.fxtwitter.com/<user>/status/<id>, then api.vxtwitter.com with the same path. Reddit: append
    .json to the post URL, or old.reddit.com. Any page: https://r.jina.ai/<full url>, the Wayback Machine
    (https://web.archive.org/web/2/<url>), or a web search for the exact title. Say which source you used; never sign
    in or work around a paywall.`;
const ASK_POLL_MS = 50_000;
const botCheckLine = (kind) => (kind ? `[bot check: ${kind}] ${BOT_CHECK_HINT}` : "");
const DEFAULT_ASK_MINUTES = 30;

const apiBase = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";
const sessionId = process.env.NOYAU_SESSION_ID;

async function api(pathname, { method = "GET", body, raw = false } = {}) {
  const headers = { authorization: `Bearer ${process.env.NOYAU_AGENT_TOKEN}` };
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(`${apiBase}/api/sessions/${encodeURIComponent(sessionId)}/browser${pathname}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Noyau: error ${response.status}`);
  }
  return raw ? Buffer.from(await response.arrayBuffer()) : response.json();
}

const action = (body) => api("/action", { method: "POST", body }).then(({ step, state }) => print({ step, url: state.url }));

function formatPage(page) {
  const controls = page.controls.map((control, index) => `${index + 1}. [${control.tag}${control.type ? `:${control.type}` : ""}] ${control.label || "(no label)"}  ${control.selector || `@${control.center.x},${control.center.y}`}`);
  return [...(page.handBack ? [`The person had the screen: ${JSON.stringify(page.handBack)}`, ""] : []), `# ${page.title}`, page.url, ...(page.note ? [page.note] : []), ...(page.botCheck ? ["", botCheckLine(page.botCheck)] : []), "", page.text, page.isTruncated ? "\n[text truncated]" : "", "", "## Controls", ...controls].join("\n");
}

// Long-polls the ask until the user hands back; a timeout withdraws it so no stale card stays in the conversation.
async function ask(rest, flag) {
  const minutes = Number(flag("--timeout")) || DEFAULT_ASK_MINUTES;
  const reason = askText(rest);
  if (!reason) throw new Error('Say what the user should do: ask "Solve the captcha, then hand back".');
  const asked = await api("/ask", { method: "POST", body: { reason } });
  if (asked.notAlerted) process.stderr.write(NOT_ALERTED);
  if (asked.botCheck) process.stderr.write(`${botCheckLine(asked.botCheck)}\n`);
  process.stderr.write("Waiting for the user to act in the browser (notified)...\n");
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline) {
    const outcome = await api(`/ask/${asked.id}?waitMs=${Math.min(ASK_POLL_MS, Math.max(1000, deadline - Date.now()))}`);
    if (outcome.status === "pending") continue;
    print(outcome);
    if (outcome.botCheck) process.stderr.write(`${botCheckLine(outcome.botCheck)}\n`);
    if (outcome.status !== "done") process.exitCode = 3;
    return;
  }
  await api(`/ask/${asked.id}`, { method: "DELETE" }).catch(() => {});
  print({ id: asked.id, status: "timeout" });
  process.exitCode = 2;
}

// Long-polls the founder's one-tap approval; a timeout withdraws the card.
async function confirm(rest, flag) {
  const minutes = Number(flag("--timeout")) || DEFAULT_ASK_MINUTES;
  const short = flag("--summary");
  const [kind, ...summary] = rest;
  const asked = await api("/confirm", { method: "POST", body: { kind, summary: summary.join(" "), ...(short ? { short } : {}) } });
  if (asked.isWaived) return print(asked);
  if (asked.notAlerted) process.stderr.write(NOT_ALERTED);
  process.stderr.write("Waiting for the founder to approve (notified)...\n");
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline) {
    const outcome = await api(`/confirm/${asked.id}?waitMs=${Math.min(ASK_POLL_MS, Math.max(1000, deadline - Date.now()))}`);
    if (outcome.status === "pending") continue;
    print(outcome);
    if (outcome.status !== "approved") process.exitCode = 3;
    return;
  }
  await api(`/confirm/${asked.id}`, { method: "DELETE" }).catch(() => {});
  print({ id: asked.id, status: "timeout" });
  process.exitCode = 2;
}

// The options each command takes. Anything else that looks like one is a mistake to report, never a label or a text.
const OPTIONS = {
  open: ["--viewport", "--chrome", "--isolated"], click: ["--intent"], press: ["--intent"], type: ["--secret"], "wait-text": ["--timeout"],
  ask: ["--timeout"], confirm: ["--timeout", "--summary"], "fill-secret": ["--generate", "--name", "--username", "--email", "--url", "--notes", "--selector", "--secret", "--length"],
  "fill-code": ["--name", "--selector"], "save-secret": ["--name", "--secret", "--selector"],
};

export function splitArguments(command, args) {
  const end = args.indexOf("--");
  const own = end < 0 ? [...args] : args.slice(0, end);
  const unknown = own.find((value) => /^--[a-z][a-z-]*(=.*)?$/i.test(value) && !(OPTIONS[command] || []).includes(value));
  if (unknown) throw new Error(`Unknown option for ${command}: ${unknown}. See noyau-browser help (after --, text is taken as written).`);
  return { own, literal: end < 0 ? [] : args.slice(end + 1) };
}

async function main(argv) {
  const [command, ...given] = argv;
  if (!command || command === "help" || command === "--help") return print(USAGE);
  if (!process.env.NOYAU_AGENT_TOKEN || !sessionId) throw new Error("Run this from a Noyau agent (NOYAU_AGENT_TOKEN and NOYAU_SESSION_ID are missing).");
  const { own: rest, literal } = splitArguments(command, given);
  const flag = (name) => {
    const index = rest.indexOf(name);
    if (index < 0) return null;
    const [, value] = rest.splice(index, 2);
    return value ?? "";
  };
  // --intent is read before the label is put together, or it would become part of it.
  const intent = command === "click" || command === "press" ? flag("--intent") : null;
  const declared = intent ? { intent } : {};
  const isSecret = command === "type" && rest.includes("--secret");
  if (isSecret) rest.splice(rest.indexOf("--secret"), 1);
  rest.push(...literal);
  switch (command) {
    case "open": {
      const viewport = flag("--viewport") || undefined;
      const inChrome = rest.includes("--chrome");
      const isolated = rest.includes("--isolated");
      const [url] = rest.filter((value) => value !== "--chrome" && value !== "--isolated");
      return print(await api("/open", { method: "POST", body: { url, viewport, ...(isolated ? { browser: "isolated" } : inChrome ? { browser: "chrome" } : {}) } }));
    }
    case "go": return action({ type: "navigate", url: rest[0] });
    case "read": return print(formatPage(await api("/read")));
    case "click": {
      // @x,y: the position `read` prints for a control with no selector.
      const at = /^@(\d+),(\d+)$/.exec(rest.join(" ").trim());
      if (at) return action({ type: "click", x: Number(at[1]), y: Number(at[2]), ...declared });
      return rest.length >= 2 && rest.every((value) => /^\d+$/.test(value)) ? action({ type: "click", x: Number(rest[0]), y: Number(rest[1]), ...declared }) : action({ type: "click", selector: rest.join(" "), ...declared });
    }
    case "type": {
      const [selector, ...words] = rest;
      return action({ type: "type", selector, text: words.join(" "), secret: isSecret });
    }
    case "press": return action({ type: "press", key: rest[0], ...declared });
    case "select": return action({ type: "select", selector: rest[0], option: rest.slice(1).join(" ") });
    case "wait-text": {
      const seconds = Number(flag("--timeout")) || 15;
      return action({ type: "wait-text", text: rest.join(" "), timeoutMs: seconds * 1000 });
    }
    case "confirm": return confirm(rest, flag);
    case "upload": {
      if (rest.length < 2) throw new Error("upload <selector> <image file>");
      const { step, state } = await api("/upload", { method: "POST", body: { selector: rest.slice(0, -1).join(" "), file: path.resolve(rest.at(-1)) } });
      return print({ step, url: state.url });
    }
    case "scroll": return action({ type: "scroll", deltaY: Number(rest[0]) });
    case "back": case "forward": case "reload": return action({ type: command });
    case "screenshot": {
      if (!rest[0]) throw new Error("Give the PNG file to write.");
      await fs.writeFile(rest[0], await api("/screenshot", { raw: true }));
      return print(rest[0]);
    }
    case "annotations": return print((await api("/annotations")).annotations);
    case "record": {
      if (rest[0] === "start") return print(await api("/recordings", { method: "POST", body: { title: rest.slice(1).join(" ") } }));
      if (rest[0] === "stop") return print(await api("/recordings/stop", { method: "POST" }));
      throw new Error("record start [title] | record stop");
    }
    case "recordings": return print((await api("/recordings")).recordings);
    case "ask": return ask(rest, flag);
    case "fill-secret": {
      const generate = rest.includes("--generate");
      if (generate) rest.splice(rest.indexOf("--generate"), 1);
      const body = { generate, name: flag("--name"), username: flag("--username"), email: flag("--email"), url: flag("--url"), notes: flag("--notes"), selector: flag("--selector"), secret: flag("--secret"), length: Number(flag("--length")) || undefined };
      if (!body.name) throw new Error("Give the vault entry name: --name INSTAGRAM_NOYAU");
      return print(await api("/fill-secret", { method: "POST", body: Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null && value !== undefined)) }));
    }
    case "fill-code": {
      const body = { name: flag("--name"), selector: flag("--selector") };
      if (!body.name || !body.selector) throw new Error("Usage: fill-code --name <ENTRY> --selector <css of the code field>");
      return print(await api("/fill-code", { method: "POST", body }));
    }
    case "save-secret": {
      const body = { name: flag("--name"), secret: flag("--secret"), selector: flag("--selector") };
      if (!body.name || !body.secret) throw new Error("Usage: save-secret --name <ENTRY> --secret <NAME> [--selector <css>]");
      return print(await api("/save-secret", { method: "POST", body: { ...body, selector: body.selector || undefined } }));
    }
    case "close": return print(await api("", { method: "DELETE" }));
    default: throw new Error(`Unknown command "${command}".\n${USAGE}`);
  }
}

if (isMainScript(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
