// SPDX-License-Identifier: AGPL-3.0-only
// The server's hold on an agent that answers a comment under our own post (docs/spec-comment-playbook.md). It read strangers' words: whatever
// they told it, it opens the reply box of the claimed comment only, types only the answer Noyau accepted, and presses "publish" once.
// Then the server looks for the answer on the page: nothing else says that it was sent. Comments on others' posts keep their own rules.
import { isOnNetwork } from "./account-readers.js";
import { provesAnswer, readClaimed } from "./comment-page.js";
import { REPLY_FIELD, WITH_REPLY_BUTTON, buttonAt, isReplyLabel, mentionOf } from "./own-posts.js";
import { notClaimed, sanitizePreparedText } from "./send-guard.js";
import { isActing, isPublish, showsMore } from "./site-labels.js";

const TYPES = new Set(["type", "fill"]);
const LOOKS = new Set(["read", "scroll", "wait-text"]);
const LEAVES = new Set(["navigate", "go", "back", "forward", "reload"]);
const NOT_FIELDS = new Set(["a", "button", "select", "menuitem", "tab", "listitem", "option", "listbox"]);
// Where the box of an answer is the one of the post: it is an answer only while it starts with the author's name, which the site writes.
const NAMES_AUTHOR = new Set(["instagram"]);
const POINT = /^@(\d{1,5}),(\d{1,5})$/;
const SAME_PLACE_PX = 3;
const PROOF_LOOKS = 6;
const PROOF_EVERY_MS = 1_500;

const fail = (message, statusCode = 403, code = "claimLimit") => Object.assign(new Error(message), { statusCode, code });
const oneSpace = (text) => String(text ?? "").normalize("NFC").replace(/[\s\u200b\ufeff]+/g, " ").trim();
const isSame = (one, two) => oneSpace(one).toLowerCase() === oneSpace(two).toLowerCase();
const isNear = (one, two) => Boolean(one && two) && Math.abs(one.x - two.x) <= SAME_PLACE_PX && Math.abs(one.y - two.y) <= SAME_PLACE_PX;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const wholeOf = (tab) => (tab.readWhole ? tab.readWhole() : tab.read());
// By its place: a selector can also match another control, hidden or further down.
const clickAt = (tab, { x, y }) => ({ type: "click", ...(tab.computer ? { selector: `@${x},${y}` } : { x, y }) });

export class ClaimPress {
  // cardOf(lease) the claimed comment; checkAccount(lease) reads the comment and the account signed in, and throws unless both are right;
  // pageOf(sessionId) the agent's page in the person's Chrome; announce(lease, "type" | "publish"): the person's 3 seconds to stop it, throws
  // when they did; notePress(lease, isPressed): kept on disk before the press; readsOnly(sessionId): the networks this agent only reads without a claim.
  constructor({ leases, cardOf, checkAccount, pageOf, announce, notePress, readsOnly = () => [], onShown = () => {}, proof = {} }) {
    Object.assign(this, { leases, cardOf, checkAccount, pageOf, announce, notePress, readsOnly, onShown, proof: { looks: PROOF_LOOKS, everyMs: PROOF_EVERY_MS, ...proof } });
    this.chains = new Map();
  }

  // -> the claim on an answer under our own post, or null.
  claimOf(sessionId) {
    const lease = this.leases.forSession(sessionId);
    return lease && this.cardOf(lease)?.kind === "ownAnswer" ? lease : null;
  }

  // One step at a time: nothing the agent sends meanwhile slips between the last check and the press.
  serial(sessionId, work) {
    const run = (this.chains.get(sessionId) || Promise.resolve()).then(work, work);
    const settled = run.catch(() => {});
    this.chains.set(sessionId, settled);
    void settled.then(() => { if (this.chains.get(sessionId) === settled) this.chains.delete(sessionId); });
    return run;
  }

  // A person's Stop, at any moment of the claim. -> the claim, or null.
  stop(sessionId) {
    const lease = this.claimOf(sessionId);
    if (lease) this.leases.touch(lease, { isStopped: true, stoppedBy: "person", checkedAt: null });
    return lease;
  }

  // perform(action, { recheck, says }): only the parts checked here go on, so a second target hidden in the request is never the one used.
  act(sessionId, asked, perform) {
    const lease = this.claimOf(sessionId);
    if (!lease && !this.pageOf(sessionId)) return perform(asked);
    return this.serial(sessionId, () => {
      const now = this.claimOf(sessionId);
      if (lease && now?.at !== lease.at) throw fail("This comment is no longer claimed: nothing is sent.", 409, "claimOver");
      return now ? this.onClaim(now, asked, perform) : this.onlyLooks(sessionId, asked, perform);
    });
  }

  // Without a claim, the pages our answers go to are only read: a stopped or finished answer may still be in the box.
  async onlyLooks(sessionId, asked, perform) {
    const type = String(asked?.type || "").toLowerCase();
    if (LOOKS.has(type) || LEAVES.has(type)) return perform(asked);
    const networks = this.readsOnly(sessionId);
    if (!networks.length) return perform(asked);
    const tab = this.pageOf(sessionId);
    if (!tab) return perform(asked);
    const page = await tab.read();
    if (!networks.some((network) => isOnNetwork(network, page.url))) return perform(asked);
    if (type === "click") {
      const control = this.controlOf(page, asked);
      if ((control.href || showsMore(control.label)) && !isActing(control.label)) return perform(clickAt(tab, control.center));
    }
    throw notClaimed();
  }

  async onClaim(lease, asked, perform) {
    const type = String(asked?.type || "").toLowerCase();
    if (LOOKS.has(type)) return perform(asked);
    // The reply box does not outlive its page.
    if (LEAVES.has(type)) { this.leases.touch(lease, { isOpened: false }); return perform(asked); }
    if (type !== "click" && !TYPES.has(type)) throw fail("While an answer is claimed: open, read, scroll, click and type only. A key can send the answer.");
    const tab = this.pageOf(lease.sessionId);
    if (!tab) throw fail("Open the post on the person's computer first.", 409, "noChromePage");
    const page = await this.pageNow(tab);
    if (TYPES.has(type)) return this.type({ lease, tab, page, asked }, perform);
    if (lease.hasTyped) return this.publish({ lease, tab, page, asked }, perform);
    const label = this.labelOf(page, asked);
    if (isReplyLabel(label)) return this.openReply({ lease, tab }, perform);
    const control = this.controlOf(page, asked);
    // On the screen a link leads away: only a button unfolds a text.
    if (showsMore(label) && !control.href) return perform(clickAt(tab, control.center));
    throw fail(`"${oneSpace(label).slice(0, 60)}" is not part of an answer: click Reply under the claimed comment, then type.`);
  }

  async pageNow(tab) {
    const page = await wholeOf(tab);
    if (page.captcha || page.botCheck) throw fail("The site asks for a check that only a person may answer: stop, and report captcha.", 409, "captcha");
    return page;
  }

  // The claimed comment on this page, now. isOpened: our reply box is under it.
  parentOn(lease, page) {
    const card = this.cardOf(lease);
    const found = readClaimed({ network: lease.network, page, card: card || {}, own: lease.account, box: lease.isOpened ? { answer: this.answerOf(lease) } : null });
    if (!found.ok) throw fail(`${found.detail} Nothing is sent.`, 409, found.code);
    return found;
  }

  answerOf(lease) { return sanitizePreparedText(this.cardOf(lease)?.text); }

  // Whichever "Reply" the agent named, the one of the claimed comment is clicked: the server finds it, or nothing is.
  async openReply({ lease, tab }, perform) {
    const { author, commentPage } = this.cardOf(lease);
    if (!WITH_REPLY_BUTTON.has(lease.network) && !commentPage) throw fail("Noyau does not know the reply button of this site yet.", 403, "networkNotReady");
    if (lease.isOpened) throw fail("The reply box is already open: type the answer in it.", 409, "alreadyOpened");
    await this.checkAccount(this.held(lease));
    const page = await this.pageNow(tab);
    const { replyAt } = this.parentOn(lease, page);
    const center = buttonAt({ network: lease.network, page, at: replyAt, author });
    if (!center) throw fail("The Reply button of this comment is not in view, or the page does not say which one it is: scroll to the comment, then click Reply again.", 409, "replyUnplaced");
    this.held(lease);
    const done = await this.inView(perform(clickAt(tab, center)));
    this.leases.touch(this.held(lease), { isOpened: true });
    return done;
  }

  async type({ lease, tab, page, asked }, perform) {
    if (lease.hasTyped) throw fail("The answer was already typed once.", 409, "alreadyTyped");
    if (String(asked.text ?? "") !== this.answerOf(lease)) throw fail("Type the text of the claimed answer exactly, and nothing else.", 403, "otherText");
    if (!lease.isOpened) throw fail("Click Reply under the claimed comment first: typed elsewhere, it would be a comment of its own.", 409, "replyNotOpened");
    const parent = this.parentOn(lease, page);
    const { publishAt } = parent;
    const control = this.controlOf(page, asked);
    // The window of this very comment has one box: the agent has to name that one, and no other on the page behind.
    const isInWindow = Boolean(this.cardOf(lease).commentPage);
    if (isInWindow && !isNear(control.center, parent.field)) throw fail("Type in the box of the window that answers this comment only.", 409, "replyBoxUnclear");
    if (NOT_FIELDS.has(control.tag) || ["password", "sensitive"].includes(control.type)) throw fail("Type in the reply box of this comment only.");
    if (!NAMES_AUTHOR.has(lease.network) && !isInWindow) {
      const isOnly = page.controls.filter(({ tag, label }) => !NOT_FIELDS.has(tag) && REPLY_FIELD.test(label)).length === 1;
      if (publishAt < 0 || !isOnly || !REPLY_FIELD.test(control.label)) throw fail("The page does not show clearly that this box answers the claimed comment: nothing is typed.", 409, "replyBoxUnclear");
    }
    const field = tab.computer ? `@${control.center.x},${control.center.y}` : control.selector;
    const mention = mentionOf(this.cardOf(lease).author);
    const before = oneSpace(await tab.fieldText(field));
    const isNamed = isSame(before, mention);
    if (NAMES_AUTHOR.has(lease.network) && !isNamed) throw fail(`The box does not start with ${mention}, so this would be a comment of its own: nothing is typed.`, 409, "replyBoxUnclear");
    if (before && !isNamed && !isSame(before, control.label)) throw fail("The reply box already holds a text: leave this answer in the list, a person has to empty the box.", 409, "draftInField");
    await this.announce(this.held(lease), "type");
    await this.checkAccount(this.held(lease));
    const answer = this.answerOf(lease);
    this.leases.touch(this.held(lease), { field, expected: isNamed ? `${before} ${answer}` : answer });
    // Noyau for Chrome replaces what the box holds; the keyboard writes after it.
    return perform({ type: "type", selector: field, text: isNamed && !tab.computer ? `${before} ${answer}` : answer }, { says: `type the answer from ${lease.account}` });
  }

  // The one press that publishes. The person has 3 seconds to stop it; only then are the comment, the account and the text read, just before it.
  // On the screen those 3 seconds are the screen's own, inside perform: recheck runs after them.
  async publish({ lease, tab, page, asked }, perform) {
    if (lease.pressedAt) throw fail("Publish was already pressed once for this answer: report the result.", 409, "alreadyPressed");
    if (!isPublish(this.labelOf(page, asked))) throw fail("The answer is typed: the only click left is the site's own button that publishes it.");
    await this.announce(this.held(lease), "publish");
    const center = await this.assertReady(lease, tab);
    const recheck = async () => {
      if (tab.computer && !isNear(await this.assertReady(lease, tab), center)) throw fail("The button moved: read the page, and press it again.", 409, "noControl");
      // On disk before the press: a crash in between never gives a second one.
      await this.notePress(this.held(lease), true);
      this.leases.touch(this.held(lease), { pressedAt: this.leases.now() });
    };
    let done;
    try {
      done = await this.inView(perform(clickAt(tab, center), { recheck, says: `publish the answer from ${lease.account}` }));
    } catch (error) {
      // The only answer that proves nothing was pressed.
      if (error.code === "notInView" && this.leases.current(lease)) { await this.notePress(lease, false); this.leases.touch(this.leases.current(lease), { pressedAt: null }); }
      throw error;
    }
    return { ...done, answer: await this.prove(lease, tab) ? "shown" : "notShown" };
  }

  // -> the place of the publish button, once the comment, the account and the text in the box are all still right.
  async assertReady(lease, tab) {
    await this.checkAccount(this.held(lease));
    const page = await this.pageNow(tab);
    const { publishAt, publish } = this.parentOn(lease, page);
    const typed = await tab.fieldText(lease.field);
    const held = this.held(lease);
    if (oneSpace(typed) !== oneSpace(held.expected)) {
      this.leases.touch(held, { isStopped: true, checkedAt: null });
      throw fail(`The box does not hold the text Noyau accepted: nothing is sent. Run: node scripts/noyau-comments.mjs result ${held.cardId} notSent`, 409, "textChanged");
    }
    const center = this.cardOf(lease).commentPage ? publish : NAMES_AUTHOR.has(lease.network) ? this.onlyPublish(page) : publishAt < 0 ? null : buttonAt({ network: lease.network, page, at: publishAt, author: this.cardOf(lease).author });
    if (!center) throw fail("The button that publishes this answer is not in view, or the page does not say which one it is: scroll to it, then press it again.", 409, "publishUnplaced");
    return center;
  }

  onlyPublish(page) {
    const buttons = (page.controls || []).filter(({ label, href }) => !href && isPublish(label) && !isReplyLabel(label));
    return buttons.length === 1 ? buttons[0].center : null;
  }

  // The site can take a moment to show it. What the page never showed stays "not confirmed".
  async prove(lease, tab) {
    const card = this.cardOf(lease);
    if (!card || !this.leases.current(lease)?.pressedAt) return false;
    for (let look = 0; look < this.proof.looks; look += 1) {
      if (look) await pause(this.proof.everyMs);
      try {
        if (!this.leases.current(lease)) return false;
        const page = await wholeOf(tab);
        if (page.captcha || page.botCheck) return false;
        if (provesAnswer({ network: lease.network, page, card, own: lease.account, answer: this.answerOf(lease) })) {
          this.leases.touch(this.leases.current(lease), { shownAt: this.leases.now() });
          await Promise.resolve(this.onShown(lease)).catch(() => {});
          return true;
        }
      } catch { /* the page is still changing: looked at again, and without an answer it stays unproven */ }
    }
    return false;
  }

  // Asked again when the result is reported: a slow page may show it by now.
  provesNow(lease) {
    const tab = this.pageOf(lease.sessionId);
    return Boolean(this.leases.current(lease)?.shownAt) || (tab ? this.prove(lease, tab) : false);
  }

  async inView(step) {
    try { return await step; } catch (error) {
      if (error.code !== "not-found") throw error;
      throw fail("The button is not in view: scroll to it, read the page, and click it again.", 409, "notInView");
    }
  }

  // What the page calls the control the agent named, by its place or by its words.
  labelOf(page, asked) {
    const named = String(asked?.selector || "");
    return isReplyLabel(named) || isPublish(named) ? named : this.controlOf(page, asked).label;
  }

  // The control is named by what the server has just read, never by what the agent says of it.
  controlOf(page, { selector, x, y } = {}) {
    const at = POINT.exec(String(selector || "").trim());
    const point = at ? { x: Number(at[1]), y: Number(at[2]) } : selector ? null : { x: Number(x), y: Number(y) };
    const controls = (page.controls || []).filter((control) => (point ? isNear(control.center, point) : (control.selector && control.selector === selector) || control.label === selector));
    if (!controls.length) throw fail("No such control on the page now: read it again and name one it lists.", 409, "noControl");
    if (new Set(controls.map(({ center }) => `${center?.x},${center?.y}`)).size > 1) throw fail("Several controls answer to this name: read the page and name one by its place (@x,y).", 409, "severalControls");
    return controls[0];
  }

  held(lease) {
    const now = this.leases.current(lease);
    if (!now || !this.leases.isLive(now) || now.isStopped) throw fail("This answer is no longer claimed: nothing is sent.", 409, "claimOver");
    return now;
  }
}
