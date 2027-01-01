// SPDX-License-Identifier: AGPL-3.0-only
// The agent's browser when computer control is on: the founder's own Chrome driven through the real screen. It answers
// the same calls as a tab lent through the extension, so `noyau-browser` and every playbook work unchanged; the router
// below is the one place that decides between this, the extension and the isolated browser.
import { behindListRefusal, controlsNamed, isBehindList, isSignIn, isUnplaced, labelsSeen, shownPage, unplacedRefusal } from "./screen-control/labels.js";
import { cleanPageUrl } from "./chrome-extension.js";
import { LentTab, fail } from "./lent-tabs.js";
import { checkedKey, maskPage, noteShown, onlySecret, showsSecret } from "./mission-browser/secret-mask.js";
import { CODE_FIELD_UNSEEN } from "./mission-browser/secrets.js";
import { missionBrowserUrl } from "./mission-browser/session.js";

const AT_POINT = /^@(\d{1,5}),(\d{1,5})$/;
const NAVIGATE_SETTLE_MS = 400;
const DECLINED_REOFFER_MS = 30 * 60_000;
const MAX_SCROLL_PX = 5000;
const SETTLE_MS = 350;
const WAIT_POLL_MS = 500;
const MAX_WAIT_MS = 60_000;
const WHOLE_TRIES = 3;
const BESIDE_POLL_MS = 250;
const BESIDE_WAIT_MS = 12_000;
// A window of ours shows its page by then, or it is not known to be ours.
const BESIDE_SITE_MS = 6_000;
const BROWSER_WINDOW = /chrom/i;
const FIELD_TAGS = new Set(["input", "textarea", "select"]);
const KEY_FIELD_TAGS = new Set(["input", "textarea"]);
const CHOICE_TAGS = new Set(["select", "button", "input", "combobox"]);
const OPTION_TAGS = new Set(["option", "menuitem", "a", "button", "listitem"]);
// A click that signs in to an existing account needs the founder's one-tap approval, whatever the agent says.
// A bot check is never solved by Noyau: it is recognised so that the agent asks the person once and waits.
const CAPTCHAS = [
  ["recaptcha", /\bi'?m not a robot\b|\brecaptcha\b/i],
  ["hcaptcha", /\bhcaptcha\b|\bverify you are (?:a )?human by completing\b/i],
  ["turnstile", /\bverify(?:ing)? you are (?:a )?human\b|\bjust a moment\.\.\.|\bchecking (?:if the site connection is secure|your browser)\b|\bcloudflare\b.*\bverify\b/i],
  ["arkose", /\bfuncaptcha\b|\barkose\b|\bsolve the puzzle\b|\bpick the (?:image|picture)\b/i],
  ["image-check", /\bselect all (?:images|squares)\b|\bpress (?:&|and) hold\b|\bi am not a robot\b|\bprove you(?:'re| are) (?:a )?human\b/i],
];
const NON_MUTATING = new Set(["wait-text", "read"]);
const CAPTCHA_AFTER = new Set(["navigate", "click", "press", "wait-text", "select", "type"]);
const CAPTCHA_POLL_MS = 1500;
const CAPTCHA_CALL_MS = 240_000;
const CAPTCHA_MAX_MS = 30 * 60_000;
const UNLOCK_POLL_MS = 700;
const UNLOCK_REASON = "Your computer asks for a password, and the agent cannot go on before you answer. Most often it is to unlock the saved passwords that Chrome waits for. The agent never sees the password, and goes on by itself afterwards.";
const UNLOCK_NEEDED = "This computer itself asks for a password, and the page waits for it: read the page to wait for the person.";
const UNLOCK_WAITING = "Still waiting for the person to answer the password window of the computer: call again to keep waiting. Do not ask them again, and never type there.";
const UNLOCK_LEFT = "The password window of the computer is still open, and the person was already asked once. Do not ask again: stop here and tell them in your reply that the page cannot open before they answer it.";
const UNLOCK_DONE = "The computer asked for a password during this step, and the person has answered. Read the page to see what was done before you go on.";
export const CAPTCHA_REASON = (host) => `Captcha to solve on ${host}`;

export function detectCaptcha(page) {
  const haystack = [page?.title || "", page?.text || "", ...(page?.controls || []).map((control) => control.label || "")].join("\n");
  const hit = CAPTCHAS.find(([, pattern]) => pattern.test(haystack));
  return hit ? { kind: hit[0] } : null;
}

const REGION_PAD_PX = 170;
// Where the check is on the real screen (controls are centred points): the card zooms the live view on it.
export function captchaRegion(page, screen) {
  const marks = (page?.controls || []).filter((control) => CAPTCHAS.some(([, pattern]) => pattern.test(control.label || "")));
  if (!marks.length || !screen?.widthPx) return null;
  const left = Math.min(...marks.map((mark) => mark.x - mark.width / 2)) - REGION_PAD_PX;
  const top = Math.min(...marks.map((mark) => mark.y - mark.height / 2)) - REGION_PAD_PX;
  const right = Math.max(...marks.map((mark) => mark.x + mark.width / 2)) + REGION_PAD_PX;
  const bottom = Math.max(...marks.map((mark) => mark.y + mark.height / 2)) + REGION_PAD_PX;
  const x = Math.max(0, Math.round(left));
  const y = Math.max(0, Math.round(top));
  return { x, y, width: Math.min(screen.widthPx, Math.round(right)) - x, height: Math.min(screen.heightPx, Math.round(bottom)) - y };
}
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export const NOT_AT_POINT = "On the real screen a control is named by its position: use the @x,y that read shows (click @120,340), or click x y from a screenshot.";

const pageMark = (page) => ({ url: page.url || "", title: page.title || "", labels: page.controls.map((control) => `${control.label}${control.checked ?? ""}`).join("|") });

// {} when the agent had not read a page before: only the state left by the person is known.
function changeBetween(before, after) {
  if (!before) return {};
  if (before.url === after.url && before.title === after.title && before.labels === after.labels) return { changed: false, note: "The person had the screen and changed nothing this page shows (a field may have been filled): go on with your step." };
  return { changed: true, from: { url: before.url, title: before.title }, to: { url: after.url, title: after.title } };
}

const PARTLY_READ = "Only a part of this page could be read: what is missing may matter.";
const ENDS_EARLY = "The page is longer than what was read: its end is missing.";
// What the page says from its first line to its last. draftFields: how many text fields hold something, null when nobody can know.
// dialogs: how many windows are open over the page, null when this computer cannot tell; dialogFields: the fields in them.
function wholePage({ url, lines = [], links = [], fields = [], dialogs = null, isTruncated = false, hasGap = false, note }, seen) {
  const isKnown = !isTruncated && !hasGap && fields.every(({ isFilled }) => isFilled !== null);
  return {
    // Another page than the one whose controls were read just after: neither says anything of the other.
    url: url || seen.url, hasGap: hasGap || !url, isTruncated, lines, links: links.map(({ label, href }) => ({ label, href: cleanPageUrl(href) })),
    text: lines.map(({ text }) => text).join("\n"), draftFields: isKnown ? fields.filter(({ isFilled }) => isFilled).length : null,
    dialogs, dialogFields: fields.filter(({ inDialog }) => inDialog).map(({ label, center }) => ({ label, center: center || null })),
    note: [seen.note, note || (hasGap ? PARTLY_READ : isTruncated ? ENDS_EARLY : "")].filter(Boolean).join(" "),
  };
}

export class ComputerTab extends LentTab {
  // readsWhole(sessionId, url): this page is read to its end, in its own order (somebody's comment has to be found in it).
  constructor({ sessionId, profileId, url, now, screenControl, notifyAsk = async () => {}, readsWhole = () => false }) {
    super({ sessionId, profileId, tokenId: "computer", url, title: "", now, mode: "lend" });
    this.screenControl = screenControl;
    this.notifyAsk = notifyAsk;
    this.readsWhole = readsWhole;
    // The window to work in when it is known by its id, and the one Noyau opened beside it.
    this.windowId = null;
    this.beside = null;
    this.hasOpened = false;
    this.computer = true;
  }

  get screen() {
    return this.screenControl.get(this.sessionId);
  }

  // One shared state: who drives and what is asked live in the screen session.
  get controller() { return this.screen?.controller || "agent"; }
  set controller(_value) { /* the screen session owns it */ }
  get ask() { return this.screen?.ask || null; }

  state() {
    const session = this.screen;
    return {
      lent: true, computer: true, handover: false, requested: false, url: this.url, title: this.title, site: this.url ? new URL(this.url).origin : "",
      controller: this.controller, startedAtMs: this.startedAtMs, steps: (session?.steps || this.steps).slice(-10), remote: "on",
      widthPx: session?.screen.widthPx || null, heightPx: session?.screen.heightPx || null, ask: session?.askView() || null, askWithdrawn: false,
      botCheck: null, canGoBack: true, vaultDraft: this.vaultDraft, vaultSaved: this.vaultSaved || null, approval: null,
    };
  }

  askView() {
    return this.screen?.askView() || null;
  }

  async session(options) {
    return this.screenControl.acquire(this.sessionId, options);
  }

  assertAskable(reason) { return this.screen?.assertAskable(reason); }

  requestUser(reason) {
    const session = this.screen;
    if (!session) throw fail("The screen is not open.", 404);
    return session.requestUser(reason);
  }

  // Also once another agent has taken the screen from an ask nobody answered.
  waitForAsk(id, waitMs) { return this.screenControl.cardsOf(this.sessionId)?.waitForAsk(id, waitMs) ?? Promise.resolve({ id, status: "unknown" }); }
  cancelAsk(id) { return this.screen.cancelAsk(id); }
  setController(controller, options) { return this.screen.setController(controller, options); }
  signal() { /* no extension to message */ }
  changed() { /* the screen session broadcasts its own state */ }

  assertAgentCanAct(actor) {
    if (actor === "agent" && this.controller === "user") throw fail("The user has taken the screen back (taken over). Stop acting and wait for their message.", 409, "taken-over");
  }

  // @x,y of the last read, or nothing (act on what is focused).
  pointOf(selector) {
    if (!selector) return null;
    const match = AT_POINT.exec(String(selector).trim());
    if (!match) throw fail(NOT_AT_POINT, 400);
    return { x: Number(match[1]), y: Number(match[2]) };
  }

  // A control named by what the page shows: its visible text or label, best match first, from a fresh read.
  async find(name, { tags = null, page = null } = {}) {
    let read = page || await this.readPage();
    const candidates = controlsNamed(read.controls, name, tags);
    // An application that gives no places: neither waiting nor reloading would bring one.
    if (read.withoutPlaces) throw fail(read.note, 404);
    if (isUnplaced(read, candidates, name)) throw fail(unplacedRefusal(read, name), 409);
    // Not there yet: a page still loading or not yet exposed. Look again, then reload once, before giving up.
    if (!candidates.length && !page) {
      for (const attempt of [0, 1, 2]) {
        const session = await this.session();
        // A key shown a single time would be lost with a reload.
        if (attempt === 2 && !showsSecret(read)) await session.act("agent", { type: "press", key: session.shortcut("reload"), skipsEffect: true });
        await pause(attempt === 2 ? 2000 : 800);
        read = await this.readPage();
        if (controlsNamed(read.controls, name, tags).length || isUnplaced(read, [], name)) return this.find(name, { tags, page: read });
      }
    }
    if (!candidates.length) {
      throw fail(`No control named "${name}" on this page. It shows: ${labelsSeen(read.controls) || "no labelled control (use screenshots)"}.`, 404);
    }
    return { control: candidates[0], page: read };
  }

  // `selector` is @x,y, or the visible text of the control.
  async target(selector, tags) {
    const point = AT_POINT.test(String(selector || "").trim()) ? this.pointOf(selector) : null;
    if (point) return { point };
    let { control, page } = await this.find(selector, { tags });
    if (isBehindList(page, control)) {
      const session = await this.session();
      await session.act("agent", { type: "press", key: "Escape", skipsEffect: true });
      await pause(SETTLE_MS);
      ({ control, page } = await this.find(selector, { tags }));
      if (isBehindList(page, control)) throw fail(behindListRefusal(selector), 409);
    }
    return { point: control.center, control, page };
  }

  // The page of the window the agent works in, brought to the front first: another window or another Chrome process is
  // never a reason to fail. With no browser window at all, Chrome is launched on the page.
  async ensureFront(session) {
    if (this.windowId) {
      if (await session.showWindow(this.windowId)) return true;
      // The window beside is gone: another one is never read in its place.
      if (this.beside) throw fail("The window Noyau opened to read the account is gone: nothing is sent.", 409, "windowLost");
      this.windowId = null;
    }
    const own = await session.windowsOfPage(this.url);
    if (own) return this.showOwn(session, own);
    const windows = await session.browserWindows();
    if (!windows) return true;
    if (!windows.length) {
      if (this.url) await session.act("agent", { type: "open", url: this.url });
      await pause(SETTLE_MS * 4);
      return false;
    }
    if (windows.some((window) => window.active) && windows.length === 1) return true;
    let host = "";
    try { host = new URL(this.url).host; } catch { /* no page yet: any window will do */ }
    const shows = (window) => { try { return host && new URL(window.url).host === host; } catch { return false; } };
    // The only one, whose address could not be read, is the one the agent works in.
    const target = windows.find(shows) || (windows.length === 1 && !windows[0].url ? windows[0] : null);
    if (!target) return false;
    if (target.active) return true;
    return session.focusTitled(target.title);
  }

  // Never the front window for want of better: it can be another project's.
  async showOwn(session, windows) {
    const lost = () => fail("The window of this page could not be brought to the front: nothing is sent.", 409, "windowLost");
    let listed = windows;
    const isOpening = !listed.length && Boolean(this.url);
    if (isOpening) {
      await session.act("agent", { type: "open", url: this.url });
      await pause(SETTLE_MS * 4);
      listed = await session.windowsOfPage(this.url) || [];
    }
    // Nothing opened yet: the command that opens the page comes next.
    if (!listed.length && !this.url) return false;
    const titled = this.title && listed.find((window) => window.title.startsWith(this.title.slice(0, 40)));
    const target = listed.find((window) => window.isActive) || titled || (listed.length === 1 ? listed[0] : null);
    if (!target || !(target.isActive || await session.focusOwn(target))) throw lost();
    return !isOpening;
  }

  // recheck(): asked once more after the 3 seconds of the announcement, just before the action. says: the step in the words of the banner.
  async act(actor, rawAction, { recheck = null, says = "" } = {}) {
    const type = String(rawAction?.type || "");
    const session = await this.session({ isActing: actor === "agent" && !NON_MUTATING.has(type) });
    // One announced step for the founder (Supervised): its small actions follow without a second wait.
    const label = says || `${type} ${rawAction?.selector || rawAction?.url || rawAction?.text || rawAction?.key || ""}`.trim();
    const done = actor === "agent"
      ? await this.onceUnlocked(() => session.batch(label, async () => { await recheck?.(); return this.perform(actor, rawAction); }, { isMutating: !NON_MUTATING.has(type) }), { canRepeat: NON_MUTATING.has(type) })
      : await this.perform(actor, rawAction);
    if (actor !== "agent" || !CAPTCHA_AFTER.has(rawAction?.type)) return done;
    const outcome = await this.holdForCaptcha();
    return outcome ? { ...done, captcha: outcome } : done;
  }

  // A page that waits for the desktop's password store waits for the person: they are asked once, then the agent goes on.
  async onceUnlocked(run, { canRepeat }) {
    await this.holdForUnlock();
    try {
      return await run();
    } catch (error) {
      if (error.code !== "unlock-needed") throw error;
      await this.holdForUnlock();
      if (!canRepeat) throw fail(UNLOCK_DONE, 409);
      return run();
    }
  }

  // Asked after each wait, before anything is concluded from the screen: it may be another agent's by now.
  assertScreenKept(session) {
    const lost = session.hasLostScreen && session.unansweredMessage;
    if (lost) throw fail(lost, 409, "screen-lost");
  }

  async holdForUnlock() {
    const session = await this.session();
    const isAsked = (otherwise) => session.isPasswordAsked().catch(() => otherwise);
    let ask = session.ask?.unlock ? session.ask : null;
    if (!ask) {
      if (session.controller !== "agent") return;
      if (!await isAsked(false)) { session.hasAskedUnlock = false; return; }
      if (session.hasAskedUnlock) throw fail(UNLOCK_LEFT, 409, "unlock-left");
      const view = session.requestUnlock(UNLOCK_REASON);
      ask = session.ask;
      Promise.resolve(this.notifyAsk(this.sessionId, view)).catch(() => {});
    }
    const callEnd = this.now() + CAPTCHA_CALL_MS;
    for (;;) {
      this.assertScreenKept(session);
      if (session.isClosed) throw fail("The screen is not being controlled.", 404);
      const isOpen = await isAsked(true);
      this.assertScreenKept(session);
      const isCurrent = session.ask?.id === ask.id;
      if (!isOpen) {
        if (isCurrent) session.setController("agent", { note: "Password window gone", isSeen: true });
        return;
      }
      if (!isCurrent) throw fail(UNLOCK_LEFT, 409, "unlock-left");
      if (this.now() - ask.atMs > CAPTCHA_MAX_MS) { session.cancelAsk(ask.id); throw fail(UNLOCK_LEFT, 409, "unlock-left"); }
      if (this.now() >= callEnd) throw fail(UNLOCK_WAITING, 409, "unlock-waiting");
      await pause(UNLOCK_POLL_MS);
    }
  }

  // A bot check on the page: one card for the person (never retried, never solved here), then the agent goes on at once.
  async holdForCaptcha() {
    const session = await this.session();
    let ask = session.ask?.captcha ? session.ask : null;
    if (!ask) {
      const page = await this.readQuiet(session);
      const found = detectCaptcha(page);
      if (!found) return null;
      let host = "this site";
      try { host = new URL(page.url || this.url).host || host; } catch { /* keep the default */ }
      const view = session.requestCaptcha(CAPTCHA_REASON(host), found.kind, captchaRegion(page, session.screen));
      ask = session.ask;
      Promise.resolve(this.notifyAsk(this.sessionId, view)).catch(() => {});
    }
    const startedAt = this.now();
    const callEnd = startedAt + CAPTCHA_CALL_MS;
    for (;;) {
      this.assertScreenKept(session);
      if (!session.ask || session.ask.id !== ask.id) return "solved";
      const page = await this.readQuiet(session).catch(() => null);
      this.assertScreenKept(session);
      if (page && session.ask?.id === ask.id) { const region = captchaRegion(page, session.screen); if (region) session.setCaptchaRegion(region); }
      if (page && !detectCaptcha(page)) {
        session.setController("agent", { note: "Captcha gone", isSeen: true });
        return "solved";
      }
      if (this.now() - (ask.atMs || startedAt) > CAPTCHA_MAX_MS) { session.cancelAsk(ask.id); return "timeout"; }
      if (this.now() >= callEnd) return "waiting";
      await pause(CAPTCHA_POLL_MS);
    }
  }

  // Reads the tree without moving the window: the person may be solving the check in it.
  async readQuiet(session) {
    const page = await session.readPageQuiet();
    return noteShown(this, { url: page?.url || this.url, title: page?.title || "", text: String(page?.text || ""), controls: page?.controls || [] });
  }

  async perform(actor, rawAction) {
    const action = rawAction || {};
    const session = await this.session();
    const step = (detail) => session.act(actor, detail);
    switch (action.type) {
      case "navigate": {
        const target = missionBrowserUrl(action.url, []);
        if (!target) throw fail("Only http(s) addresses are allowed, and never Noyau itself.", 400);
        const done = await step({ type: "open", url: target.toString() });
        this.url = target.toString();
        this.hasOpened = true;
        if (!this.beside) this.windowId = null;
        await pause(NAVIGATE_SETTLE_MS);
        return done;
      }
      case "click": {
        if (!action.selector) return step({ type: "click", fromShot: true, x: action.x, y: action.y, ...(action.intent ? { intent: action.intent } : {}) });
        const { point, control, page } = await this.target(action.selector);
        const signsIn = control && isSignIn(control, page.controls);
        const intent = action.intent || (signsIn ? "sign-in" : undefined);
        const clicked = await step({ type: "click", ...point, ...(intent ? { intent } : {}) });
        // A checkbox that did not change state is clicked once more: the first click may have only focused the page.
        if (control && control.checked !== undefined) {
          await pause(SETTLE_MS);
          const after = await this.readPage();
          const same = after.controls.find((item) => item.label === control.label && Math.abs(item.center.x - point.x) < 6 && Math.abs(item.center.y - point.y) < 6);
          if (same && same.checked === control.checked) return step({ type: "click", ...point });
        }
        return clicked;
      }
      case "type": {
        const { point, control } = action.selector ? await this.target(action.selector, FIELD_TAGS) : { point: null };
        if (point) await step({ type: "click", ...point, skipsEffect: true });
        // A secret never reaches here: fill-secret does its own typing and logging.
        const done = await step({ type: "type", text: String(action.text ?? "") });
        const shown = point && control ? await session.readValueAt(point) : "";
        // A field that shows another text than the one typed is retried once the other way (select all, then type).
        if (point && shown && control.type !== "password" && !shown.includes(String(action.text ?? "").trim()) && String(action.text ?? "").length) {
          await step({ type: "press", key: session.shortcut("selectAll"), skipsEffect: true });
          await step({ type: "type", text: String(action.text ?? "") });
        }
        return done;
      }
      case "select": return this.selectOption(session, action);
      case "wait-text": return this.waitText(session, action);
      case "press": return step({ type: "press", key: String(action.key || ""), ...(action.intent ? { intent: action.intent } : {}) });
      case "scroll": return step({ type: "scroll", deltaY: Math.max(-MAX_SCROLL_PX, Math.min(MAX_SCROLL_PX, Number(action.deltaY) || 0)) });
      case "back": return step({ type: "press", key: session.shortcut("back") });
      case "forward": return step({ type: "press", key: session.shortcut("forward") });
      case "reload": return step({ type: "press", key: session.shortcut("reload"), skipsEffect: true });
      default: throw fail("Unknown browser action.", 400);
    }
  }

  // Opens a dropdown (native or custom), picks the option by its visible text and checks the value: through the
  // accessibility tree, then with the keyboard; an agent that still fails gets the exact state to continue by screenshot.
  async selectOption(session, { selector, option }) {
    const wanted = String(option || "").trim();
    if (!selector || !wanted) throw fail('select needs the dropdown and the option: select "Country" "France".', 400);
    const { point, control } = await this.target(selector, CHOICE_TAGS);
    // The value is checked where the control is: its own text, else a label shown next to it (a native select shows its
    // current value as a child item).
    const shows = async () => {
      const own = String(await session.readValueAt(point) || "");
      if (own.toLowerCase().includes(wanted.toLowerCase())) return own;
      const page = await this.readPage();
      const near = page.controls.find((item) => String(item.label || "").toLowerCase().includes(wanted.toLowerCase()) && Math.abs(item.center.y - point.y) < 45 && Math.abs(item.center.x - point.x) < 260);
      return near ? near.label : own;
    };
    const done = (method, step) => ({ ...step, method, verified: true, value: wanted });
    await session.act("agent", { type: "click", ...point, skipsEffect: true });
    await pause(SETTLE_MS);
    try {
      const { control: choice } = await this.find(wanted, { tags: OPTION_TAGS });
      if (choice.center.x !== point.x || choice.center.y !== point.y) {
        const step = await session.act("agent", { type: "click", ...choice.center, skipsEffect: true });
        await pause(SETTLE_MS);
        if ((await shows()).toLowerCase().includes(wanted.toLowerCase())) return done("a11y", step);
      }
    } catch { /* the list is not in the tree: the keyboard does it */ }
    await session.act("agent", { type: "press", key: "Escape", skipsEffect: true }).catch(() => {});
    await session.act("agent", { type: "click", ...point, skipsEffect: true });
    await pause(SETTLE_MS);
    await session.act("agent", { type: "type", text: wanted });
    const step = await session.act("agent", { type: "press", key: "Enter", skipsEffect: true });
    await pause(SETTLE_MS);
    if ((await shows()).toLowerCase().includes(wanted.toLowerCase())) return done("keyboard", step);
    throw fail(`Could not set "${control?.label || selector}" to "${wanted}" with the accessibility tree or the keyboard: take a screenshot and click the option by its position.`, 409);
  }

  async waitText(session, { text, timeoutMs }) {
    const wanted = String(text || "").trim().toLowerCase();
    if (!wanted) throw fail("Say which text to wait for.", 400);
    const deadline = this.now() + Math.min(MAX_WAIT_MS, Math.max(1000, Number(timeoutMs) || 15_000));
    for (;;) {
      const page = await this.readPage();
      const found = page.text.toLowerCase().includes(wanted) || page.controls.some((control) => String(control.label || "").toLowerCase().includes(wanted));
      if (found) return { action: "wait-text", found: true };
      if (this.now() >= deadline) throw fail(`"${text}" did not appear on the page in time.`, 408);
      await pause(WAIT_POLL_MS);
      session.assertCanAct("agent");
    }
  }

  async input() {
    throw fail("Take the screen to act yourself.", 409);
  }

  // What the agent asked to read: the one place that tells it what the person did meanwhile.
  // isWhole: it asked for the page to its end, and is told whether a field holds something, as Noyau for Chrome tells it.
  read({ isWhole = false } = {}) {
    return this.onceUnlocked(() => this.readForAgent({ isWhole }), { canRepeat: true });
  }

  async readForAgent({ isWhole = false } = {}) {
    const session = await this.session();
    if (session.controller === "agent") session.noteLook();
    const before = this.lastRead;
    const page = await this.readPage({ isWhole: isWhole || this.readsWhole(this.sessionId, this.url) });
    // The places it gives are clicked next: that click is compared with this moment, not with an older screenshot.
    await session.lookAgain();
    const handBack = session.takeHandBack();
    this.lastRead = pageMark(page);
    const { lines: _lines, links: _links, draftFields, ...rest } = page;
    const told = isWhole ? { ...rest, draftFields } : rest;
    const shown = shownPage(told);
    return maskPage(this, handBack ? { handBack: { ...handBack, ...changeBetween(before, this.lastRead) }, ...shown } : shown);
  }

  // Unmasked: for what Noyau does itself (find a control, save a key), never for an answer.
  // An empty field answers with its own name; no answer at all proves nothing.
  async fieldState({ label, center }) {
    const session = await this.session();
    const value = String(await session.readValueAt(center).catch(() => "") || "").trim();
    if (!value) return "unknown";
    // The browser's own address bar is on the screen too.
    const bare = (address) => String(address || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
    if (this.url && bare(value) === bare(this.url)) return "empty";
    return label && value === String(label).trim() ? "empty" : "filled";
  }

  // The typed field keeps the keyboard until something else is clicked; what is under a point is only a part of a long text.
  async fieldText(selector) {
    const session = await this.session();
    await this.ensureFront(session);
    const focused = await session.focusedText();
    if (focused !== null) return focused;
    return String(await session.readValueAt((await this.target(selector)).point) || "");
  }

  // For the server only: every control of the page, and its text to the end.
  readWhole() {
    return this.onceUnlocked(() => this.readPage({ isWhole: true }), { canRepeat: true });
  }

  // While a page loads, a part of it can go away under the reader: read again before saying that something is missing.
  async readDocument(session) {
    let whole;
    for (let turn = 0; turn < WHOLE_TRIES; turn += 1) {
      if (turn) await pause(SETTLE_MS * 2);
      whole = await session.readDocument();
      if (!whole.hasGap) break;
    }
    return whole;
  }

  async readPage({ isWhole = false } = {}) {
    const session = await this.session();
    // The person is solving a bot check: reading waits for them instead of failing or asking again.
    if (session.ask?.captcha && await this.holdForCaptcha() === "waiting") throw fail("Still waiting for the person to solve the captcha: call again to keep waiting.", 409, "captcha-waiting");
    if (session.controller === "agent" && await session.isPasswordAsked().catch(() => false)) throw fail(UNLOCK_NEEDED, 409, "unlock-needed");
    session.isUnseen = false;
    await this.ensureFront(session);
    const whole = isWhole ? await this.readDocument(session) : null;
    const { page: seen } = await session.act("agent", { type: "read", isInternal: true });
    const page = whole ? { ...seen, ...wholePage(whole, seen) } : seen;
    noteShown(this, page);
    this.url = page.url || this.url;
    this.seenUrl = page.url || null;
    this.title = page.title || "";
    const captcha = detectCaptcha(page);
    const read = {
      url: this.url, title: this.title, text: String(page.text || ""), isTruncated: false, untrusted: true,
      ...(whole ? { isTruncated: page.isTruncated, hasGap: page.hasGap, lines: page.lines, links: page.links, draftFields: page.draftFields, dialogs: page.dialogs, dialogFields: page.dialogFields } : {}),
      ...(captcha ? { captcha } : {}),
      ...(page.note ? { note: page.note } : {}),
      ...(page.withoutPlaces ? { withoutPlaces: true } : {}),
      ...(page.hasOpenList ? { hasOpenList: true } : {}),
      ...(page.unplaced?.length ? { unplaced: page.unplaced } : {}),
      controls: (page.controls || []).map((control) => ({ tag: control.tag, type: control.type || "", label: control.label || "", href: cleanPageUrl(control.href), selector: "", center: { x: Math.round(control.x + control.width / 2), y: Math.round(control.y + control.height / 2) }, ...(control.checked === undefined ? {} : { checked: control.checked }), ...(control.inMenu ? { inMenu: true } : {}), ...(control.inBrowserList ? { inBrowserList: true } : {}) })),
    };
    // What the page was before the person acted stays, until the agent is told.
    if (!session.handBack) this.lastRead = pageMark(read);
    return read;
  }

  // ---------- a window of Noyau's own beside the page, which stays as it is, typed text included ----------

  // The new window is the one Chrome opened between two lists, known by its id. When that is not clear, nothing goes on and nothing is closed.
  // isSiteAsked(asked, address), isSamePage(address, wanted): how the window that opened, and the page to come back to, are known by what they show.
  async openBeside(url, { isSiteAsked, isSamePage }) {
    const session = await this.session();
    if (this.hasOpened) await this.bringBack(session, isSamePage);
    const listed = await session.openWindows();
    const before = new Set(listed.map(({ id }) => id));
    const home = listed.find(({ isActive }) => isActive)?.id || null;
    await session.act("agent", { type: "open", url, isNewWindow: true, skipsEffect: true });
    const opened = async () => (await session.openWindows()).filter((window) => !before.has(window.id) && BROWSER_WINDOW.test(`${window.app} ${window.appId || ""}`));
    let found = [];
    for (const deadline = this.now() + BESIDE_WAIT_MS; !found.length && this.now() < deadline;) {
      await pause(BESIDE_POLL_MS);
      found = await opened();
    }
    // Another one may come right after it.
    await pause(BESIDE_POLL_MS * 2);
    let isOurs = false;
    for (const deadline = this.now() + BESIDE_SITE_MS; found.length === 1 && !isOurs;) {
      isOurs = await session.showWindow(found[0].id) && isSiteAsked(url, await this.addressInFront(session));
      if (isOurs || this.now() >= deadline) break;
      await pause(BESIDE_POLL_MS);
      found = await opened();
    }
    found = await opened();
    if (found.length !== 1 || !isOurs) {
      if (home) await session.showWindow(home);
      throw fail("Noyau could not tell which Chrome window it had just opened: it left them all open, and nothing is sent.", 409, "windowUnknown");
    }
    this.beside = { id: found[0].id, home, isOwnHome: this.hasOpened, homeUrl: this.url, tabs: 1, asked: url, opened, isSiteAsked };
    this.windowId = found[0].id;
    this.url = url;
  }

  // What the window in front shows; "" when it cannot be read, or may not be.
  async addressInFront(session) {
    return String((await session.readDocument().catch(() => null))?.url || "");
  }

  // The page of the comment comes in front, known by its address: a window of the person is never taken for it.
  async bringBack(session, isSamePage) {
    const isShown = async () => isSamePage(await this.addressInFront(session), this.url);
    await this.ensureFront(session);
    if (await isShown()) return;
    const listed = await session.openWindows();
    const own = await session.windowsOfPage(this.url);
    for (const { id } of own || listed.filter((window) => BROWSER_WINDOW.test(`${window.app} ${window.appId || ""}`))) {
      if (await session.showWindow(id) && await isShown()) { this.windowId = id; return; }
    }
    const front = listed.find(({ isActive }) => isActive);
    if (front) await session.showWindow(front.id);
    throw fail("The page you were on is no longer the one in Chrome: read the page (or open the post again), then try again. Nothing is sent.", 409, "pageChanged");
  }

  // Another address in the same window: Chrome opens it in the window that is in front.
  async goBeside(url) {
    const session = await this.session();
    if (!await session.showWindow(this.beside.id)) throw fail("The window Noyau opened to read the account is gone: nothing is sent.", 409, "windowLost");
    await session.act("agent", { type: "open", url, skipsEffect: true });
    this.beside.tabs += 1;
    this.beside.asked = url;
    this.url = url;
    await pause(NAVIGATE_SETTLE_MS);
  }

  // Closes that window, by its id, and comes back to the page. A tab that Noyau did not open there, another site, or one more new window keeps it open.
  async closeBeside() {
    const { beside } = this;
    if (!beside) return;
    Object.assign(this, { beside: null, windowId: beside.isOwnHome ? beside.home : null, url: beside.homeUrl });
    const session = await this.session();
    if (await session.showWindow(beside.id)) {
      const { tabs, url } = await session.readDocument();
      if (tabs === beside.tabs && beside.isSiteAsked(beside.asked, url) && (await beside.opened()).length === 1) await session.closeWindow(beside.id);
    }
    if (beside.home && !await session.showWindow(beside.home)) throw fail("The page of the comment did not come back in front: nothing is sent.", 409, "windowLost");
  }

  // The founder's one-tap approval card (sign-in, payment, deletion, public post): the agent waits, the card is theirs.
  async requestConfirm(kind, summary, short) {
    if (kind === "plan") return this.screenControl.requestPlan(this.sessionId, summary, short);
    const session = await this.session();
    return session.requestConfirm(kind, summary, short);
  }

  async waitForConfirm(id, waitMs) {
    const session = this.screenControl.cardsOf(this.sessionId);
    if (!session) throw fail("No such confirmation is waiting.", 404);
    return session.confirmations.wait(id, waitMs);
  }
  cancelConfirm(id) { this.screenControl.cardsOf(this.sessionId)?.confirmations.cancel(id); return { ok: true }; }

  async screenshotPng() {
    const session = await this.session();
    return (await session.screenshot()).data;
  }

  // The value goes from the vault to the keyboard only.
  // On the real screen the agent sees what is typed: a generated password, like a vault sign-in, goes into a password field only.
  async typeSecret(actor, selector, value, { isPasswordOnly = false, isGenerated = false, isCode = false, assertPlace = null, note = "" } = {}) {
    const session = await this.session({ isActing: true });
    // Asked before anything moves; fillSecretAt asks again just before typing.
    if (isCode && !await session.isFieldProven()) throw fail(CODE_FIELD_UNSEEN, 409);
    await session.fillSecretAt(selector ? (await this.target(selector, FIELD_TAGS)).point : null, value, { isPasswordOnly: isPasswordOnly || isGenerated, ...(isCode ? { isCode } : {}), ...(assertPlace ? { assertPlace } : {}), ...(note ? { note } : {}) });
  }

  async captureSecret(actor, { name, secret, selector, shape }, store) {
    this.assertAgentCanAct(actor);
    const session = await this.session();
    const { value, isFromField } = selector ? await this.valueNamed(session, selector) : { value: onlySecret(await this.readPage(), shape) };
    if (!value) throw fail("That element shows no value (the page may not expose it: select it and ask the founder).", 404);
    const saved = await store(checkedKey(this, value, { shape, isFromField }));
    this.logStep(actor, "save-secret", { name: saved.service, secrets: [secret], ...(selector ? { selector } : {}) });
    return { name: saved.service, secret, saved: true, pending: Boolean(saved.pending) };
  }

  // What the named field holds, and nothing else. Where a field shows no value the screen reader answers with its label or
  // with the window's title: such an answer, or one not read in a field, has to look like a key by itself (checkedKey).
  async valueNamed(session, selector) {
    const page = await this.readPage();
    const point = AT_POINT.test(String(selector).trim()) ? this.pointOf(selector) : null;
    // By its name only a field is looked for, on the page as it is: a reload would lose a key shown a single time.
    const control = point
      ? page.controls.find((item) => KEY_FIELD_TAGS.has(item.tag) && Math.abs(item.center.x - point.x) < 6 && Math.abs(item.center.y - point.y) < 6)
      : controlsNamed(page.controls, selector, KEY_FIELD_TAGS)[0];
    if (!point && !control) throw fail(`No field named "${selector}" on this page: nothing was saved. Name the field that holds the key, by its @x,y or its name as read shows them.`, 404);
    const value = String(await session.readValueAt(point || control.center) || "").trim();
    return { value, isFromField: Boolean(control) && value !== control.label && value !== page.title };
  }

  async upload() {
    const session = await this.session();
    throw fail(`Pick the file with the page's own file dialog: click the upload control, then ${session.fileDialogHint()} (noyau-screen).`, 409);
  }

  stop() {
    this.stopped = true;
  }
}

// The one routing point: which browser an agent gets from `noyau-browser open`.
//   computer: the option is on, this computer has a desktop and the agent may use it -> the founder's Chrome on the screen
//   isolated: the run asked for it (--isolated) -> the server's own Chromium
//   otherwise: today's path (Chrome through the extension, else the isolated browser); where the computer would help,
//   the founder is offered the Enable card, once in a while.
export class ComputerBrowser {
  constructor({ screenControl, now = () => Date.now(), notifyEnable = async () => {}, notifyAsk = async () => {}, prefersChrome = () => false, readsWhole = () => false }) {
    Object.assign(this, { screenControl, now, notifyEnable, notifyAsk, prefersChrome, readsWhole });
    this.tabs = new Map();
    this.declined = new Map();
  }

  usable(sessionId) {
    const { available, masterEnabled } = this.screenControl.availability();
    return available && masterEnabled && this.screenControl.isEnabled(sessionId) && !this.screenControl.isPaused?.(sessionId);
  }

  // A tab whose screen was switched off, stopped or closed no longer answers for the agent.
  get(sessionId) {
    const tab = this.tabs.get(sessionId);
    if (!tab) return null;
    if (tab.stopped || !this.usable(sessionId)) { this.tabs.delete(sessionId); return null; }
    return tab;
  }

  // Closes what this session opened, awaited (an account check that read the right account).
  tidy(sessionId) {
    return this.screenControl.tidySession(sessionId);
  }

  stop(sessionId) {
    const tab = this.tabs.get(sessionId);
    this.tabs.delete(sessionId);
    if (!tab) return false;
    tab.stop();
    void this.screenControl.release(sessionId);
    return true;
  }

  tabOf({ sessionId, profileId, url }) {
    const tab = this.tabs.get(sessionId) || new ComputerTab({ sessionId, profileId, url, now: this.now, screenControl: this.screenControl, notifyAsk: this.notifyAsk, readsWhole: this.readsWhole });
    this.tabs.set(sessionId, tab);
    return tab;
  }

  // -> the tab's state when this open goes to the computer, null when the caller continues with today's path.
  async route({ sessionId, profileId, body }) {
    const requested = body?.browser;
    if (requested === "isolated") return null;
    // Stopped by the person: no other way to their browser either.
    if (this.screenControl.isPaused?.(sessionId)) {
      this.offerEnable(sessionId);
      throw this.screenControl.pauseRefusal(sessionId);
    }
    // The person picked their connected Chrome for this playbook run, although full control could do it.
    if (requested === "chrome" && this.prefersChrome(sessionId)) return null;
    if (this.usable(sessionId)) {
      const target = missionBrowserUrl(body?.url || "https://www.google.com/", []);
      if (!target) throw fail("Only http(s) addresses are allowed, and never Noyau itself.", 400);
      const tab = this.tabOf({ sessionId, profileId, url: target.toString() });
      await tab.act("agent", { type: "navigate", url: target.toString() });
      return { ...tab.state(), chrome: true };
    }
    this.offerEnable(sessionId);
    return null;
  }

  offerEnable(sessionId) {
    const { available } = this.screenControl.availability();
    if (!available || (!this.screenControl.canRequest(sessionId) && !this.screenControl.isPaused?.(sessionId))) return;
    if (this.now() - (this.declined.get(sessionId) || 0) < DECLINED_REOFFER_MS) return;
    if (this.screenControl.pendingRequests().some((request) => request.sessionId === sessionId)) return;
    try {
      this.screenControl.requestEnable(sessionId);
      Promise.resolve(this.notifyEnable(sessionId)).catch(() => {});
    } catch { /* not offered: the agent carries on with its usual browser */ }
  }

  noteDeclined(sessionId) {
    this.declined.set(sessionId, this.now());
  }
}
