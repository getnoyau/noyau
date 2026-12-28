// SPDX-License-Identifier: AGPL-3.0-only
// Runs the sign-up actions of packages/shared/social-account.js against a browser driver.
// Assisted, not autonomous: a field it cannot find stops the run and hands the rest to the agent. It answers cookie
// banners (only the necessary cookies when that is one click) and ticks the sign-up terms; captchas, codes and
// sign-in passwords are always the founder's.
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NETWORKS, profileUrl, validHandle } from "../../packages/shared/social-account.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// driver = { open(url), controls() -> [{ selector, label, tag, type }], type(selector, text), click(selector),
//   fillSecret({ name, generate, selector, username, email, url, notes }), ask(reason) -> { status, note? } }
// Cookie banner buttons, in English, French, Spanish and German: refusing the optional cookies wins over accepting.
const REJECT_COOKIES = /reject (all|optional|non.?essential|additional)|decline (all|optional)|only (allow |use )?(essential|necessary|required)|(essential|necessary|required) (cookies )?only|use necessary cookies|refuse|continuer sans accepter|nur (notwendige|erforderliche)|ablehnen|rechazar/i;
const ACCEPT_COOKIES = /accept (all|cookies)|allow (all|cookies)|^accept$|^allow$|tout accepter|^accepter|alle akzeptieren|^akzeptieren|aceptar( todo| todas)?|^(i agree|agree|got it|ok)$/i;
const TERMS = /terms|conditions|agree|policy|privacy|cgu|bedingungen|condiciones|términos|datenschutz/i;
const isButton = (control) => control.selector && (control.tag === "button" || control.tag === "a" || control.type === "submit" || control.type === "button");

// The button that closes the cookie banner, or null when there is none.
export function consentControl(controls) {
  const buttons = controls.filter(isButton);
  return buttons.find((control) => REJECT_COOKIES.test(control.label || "")) || buttons.find((control) => ACCEPT_COOKIES.test((control.label || "").trim())) || null;
}

// The sign-up's terms and privacy boxes.
export function termsControls(controls) {
  return controls.filter((control) => control.selector && control.type === "checkbox" && TERMS.test(control.label || ""));
}

export function findControl(controls, action) {
  const pattern = new RegExp(action.match, "i");
  const fields = controls.filter((control) => control.selector && (control.tag === "input" || control.tag === "textarea"));
  if (action.type === "secret") return fields.find((control) => control.type === "password") || fields.find((control) => pattern.test(control.label || "")) || null;
  if (action.type === "submit") return controls.filter((control) => control.selector && (control.tag === "button" || control.type === "submit")).find((control) => pattern.test(control.label || "")) || null;
  return fields.find((control) => control.type !== "password" && control.type !== "checkbox" && pattern.test(control.label || "")) || null;
}

export async function runSignup(actions, driver, { plan = {}, log = () => {} } = {}) {
  const done = [];
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index];
    const stop = (reason) => ({ ok: false, reason, done, pending: actions.slice(index) });
    if (action.type === "open") { await driver.open(action.url); done.push(action); log(`opened ${action.url}`); continue; }
    if (action.type === "ask") {
      const outcome = await driver.ask(action.reason);
      if (outcome?.status !== "done") return stop(`The founder did not finish: ${outcome?.status || "no answer"}${outcome?.note ? ` (${outcome.note})` : ""}.`);
      done.push({ ...action, note: outcome.note || "" });
      log(`founder done: ${action.reason}`);
      continue;
    }
    if (action.type === "consent") {
      const button = consentControl(await driver.controls());
      if (button) { await driver.click(button.selector); done.push({ ...action, selector: button.selector }); log(`cookie banner: ${button.label}`); }
      continue;
    }
    if (action.type === "terms") {
      for (const box of termsControls(await driver.controls())) { await driver.click(box.selector); log(`terms: ${box.label}`); }
      done.push(action);
      continue;
    }
    const control = findControl(await driver.controls(), action);
    if (!control) {
      if (action.optional) { log(`no ${action.field} field, skipped`); continue; }
      return stop(`No ${action.field || action.type} control found on this page: continue by hand (noyau-browser read, or a screenshot when the page cannot be read).`);
    }
    if (action.type === "fill") {
      if (!action.value) { if (action.optional) continue; return stop(`No value for ${action.field}.`); }
      await driver.type(control.selector, action.value);
    } else if (action.type === "secret") {
      await driver.fillSecret({ name: action.name, generate: action.generate, selector: control.selector, username: plan.handles?.[0], email: plan.email, url: plan.signupUrl, notes: plan.label ? `${plan.label} account` : undefined });
    } else if (action.type === "submit") {
      await driver.click(control.selector);
    }
    done.push({ ...action, selector: control.selector, value: undefined });
    log(`${action.type} ${action.field || ""} -> ${control.selector}`);
  }
  return { ok: true, done, pending: [] };
}

// YouTube sends a visitor without a consent choice to consent.youtube.com, whatever the handle: this cookie is that choice
// ("refuse the optional ones"), so the page itself answers.
const CHECK_COOKIES = { youtube: "SOCS=CAI" };

// Public page check. Only meaningful where a free handle answers 404 (NETWORKS[n].publicCheck); elsewhere the sign-up form decides.
export async function checkHandle(network, handle, { fetchImpl = fetch } = {}) {
  if (!validHandle(network, handle)) return { handle, status: "invalid", reliable: true };
  if (!NETWORKS[network].publicCheck) return { handle, status: "unknown", reliable: false, hint: `${NETWORKS[network].label} hides this behind sign-in: the sign-up form tells whether it is free.` };
  try {
    const response = await fetchImpl(profileUrl(network, handle), { method: "GET", redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (Noyau handle check)", ...(CHECK_COOKIES[network] ? { cookie: CHECK_COOKIES[network] } : {}) }, signal: AbortSignal.timeout(10_000) });
    return { handle, status: response.status === 404 ? "free" : response.status === 200 ? "taken" : "unknown", reliable: response.status === 404 || response.status === 200 };
  } catch {
    return { handle, status: "unknown", reliable: false };
  }
}

// Production driver: the mission browser CLI the founder watches live. Secrets are typed server-side; this process never holds them.
// browser "chrome" (the default): the founder's own Chrome; "chromium": the isolated mission browser the founder chose.
export function browserCliDriver({ script = path.join(root, "scripts/noyau-browser.mjs"), run = runNode, browser = "chrome" } = {}) {
  const call = (...args) => run(script, args);
  return {
    open: (url) => call("open", url, browser === "chromium" ? "--isolated" : "--chrome"),
    async controls() { return parseControls(await call("read")); },
    async read() { return parsePage(await call("read")); },
    press: (key) => call("press", key),
    type: (selector, value) => call("type", selector, value),
    click: (selector) => call("click", selector),
    fillSecret: ({ name, generate, selector, username, email, url, notes }) => call("fill-secret", ...(generate ? ["--generate"] : []), "--name", name,
      ...(selector ? ["--selector", selector] : []), ...(generate && username ? ["--username", username] : []), ...(generate && email ? ["--email", email] : []),
      ...(generate && url ? ["--url", url] : []), ...(generate && notes ? ["--notes", notes] : [])),
    async ask(reason) {
      try { return JSON.parse(await call("ask", reason)); }
      // Exit 2 = timeout, 3 = handed back without "done": the outcome JSON is still on stdout.
      catch (error) { try { return JSON.parse(error.stdout); } catch { return { status: error.code === 2 ? "timeout" : "cancelled", note: "" }; } }
    },
  };
}

// The whole of `noyau-browser read`: "# title", the address, the page's text, then the controls.
export function parsePage(output) {
  const lines = String(output || "").split("\n");
  const title = lines.findIndex((line) => line.startsWith("# "));
  const controls = lines.findIndex((line) => line.trim() === "## Controls");
  return { url: title < 0 ? "" : (lines[title + 1] || "").trim(), title: title < 0 ? "" : lines[title].slice(2), text: lines.slice(title + 2, controls < 0 ? undefined : controls).join("\n").trim(), controls: parseControls(output) };
}

// "## Controls" lines of `noyau-browser read`: "3. [input:email] E-mail  #email". On the real screen a control is named by its
// position (@x,y): usable when it has a label, which is how the sign-up finds it.
export function parseControls(output) {
  const lines = String(output || "").split("\n");
  const start = lines.findIndex((line) => line.trim() === "## Controls");
  return lines.slice(start + 1).map((line) => line.match(/^\d+\. \[(\w+)(?::([\w-]+))?\] (.*?) {2}(\S.*)$/)).filter(Boolean)
    .map(([, tag, type, label, selector]) => ({ tag, type: type || "", label: label === "(no label)" ? "" : label, selector: selector.startsWith("@") && label === "(no label)" ? "" : selector }));
}

function runNode(script, args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [script, ...args], { maxBuffer: 4 * 1024 * 1024, timeout: 35 * 60_000 }, (error, stdout, stderr) => {
      if (error) return reject(Object.assign(new Error(String(stderr || error.message).trim()), { code: error.code, stdout }));
      resolve(stdout);
    });
  });
}
