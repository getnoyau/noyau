// SPDX-License-Identifier: AGPL-3.0-only
// Answers on Threads: each comment has a page of its own, and the site opens a window over it to write the answer. The site is made up;
// the service, the claim and the reading are the real ones.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AccountLeases } from "./account-leases.js";
import { readAccountOnPost } from "./account-readers.js";
import { ClaimPress } from "./claim-press.js";
import { addressOfComment, mostAge } from "./comment-page.js";
import { CommentService } from "./comment-service.js";

const BY = { agentId: "a1", name: "Agent", profileId: "me" };
const HOST = "https://www.threads.com";
const POST = `${HOST}/@acme/post/OUR1`;
const ASKED = "Does it work on Linux too?";
const ANSWER = "Yes, it runs on Linux as well, from the same download page.";
const DAY_MS = 86_400_000;
const code = (expected) => (error) => { assert.equal(error.code, expected, error.message); return true; };

class Threads {
  constructor() {
    Object.assign(this, { url: POST, front: "acme", window: null, clicks: [], answers: [], after: [], isSlow: false, quotes: true, extraWindows: 0, inWindow: [], knowsWindows: true, isTruncated: false, more: [] });
    this.comments = [{ id: "C1", author: "carl", date: "3h", text: ["Nice"] }, { id: "F1", author: "fan_one", date: "2h", text: [ASKED], count: "" }, { id: "D1", author: "dan", date: "1h", text: ["Same words"] }, { id: "Z1", author: "zed", date: "1h", text: ["Bye"] }];
  }

  addressOf({ author, id }) { return `${HOST}/@${author}/post/${id}`; }

  thread(item, click) {
    const by = { kind: "link", text: item.author, href: `${HOST}/@${item.author}` };
    return [by, { kind: "link", text: item.date, href: this.addressOf(item) }, ...item.text.map((text) => ({ kind: "text", text })), { kind: "button", text: "Like" }, { kind: "text", text: "4" }, { kind: "button", text: "Reply", click }, ...(item.count ? [{ kind: "text", text: item.count }] : []), { kind: "button", text: "Repost" }, { kind: "button", text: "Share" }];
  }

  items() {
    const opens = (of) => () => { this.window = { of, value: "" }; };
    const ours = { id: "OUR1", author: "acme", date: "5h", text: ["Version 2 is out"] };
    const own = this.comments.find((comment) => this.url === this.addressOf(comment));
    const items = [{ kind: "link", text: "Profile", href: `${HOST}/@${this.front}` }, ...this.thread(ours, opens(ours))];
    for (const comment of own ? [own] : this.comments) items.push(...this.thread(comment, opens(comment)));
    if (own) for (const answer of [...this.answers.filter(({ of }) => of === own), ...this.after]) items.push(...this.thread({ id: "A1", date: "1s", ...answer, text: [answer.text] }, opens(answer)));
    items.push(...this.more);
    if (this.window) {
      const { of } = this.window;
      const inside = [{ kind: "button", text: "Cancel" }, ...(this.quotes ? [{ kind: "link", text: of.author, href: "" }, { kind: "text", text: of.date }, ...of.text.map((text) => ({ kind: "text", text }))] : []), { kind: "text", text: this.front }, { kind: "field", text: "" }, { kind: "button", text: "Add to thread" }, { kind: "button", text: "Post", click: () => this.publish() }, ...this.inWindow];
      items.push(...inside.map((item) => ({ ...item, inDialog: true })));
    }
    return items.map((item, index) => ({ ...item, center: { x: 100, y: 10 + index * 20 } }));
  }

  publish() {
    this.clicks.push("publish");
    if (!this.isSlow) this.answers.push({ of: this.window.of, author: this.front, text: this.window.value });
    this.window = null;
  }

  page() {
    const items = this.items();
    const controls = items.filter(({ kind }) => kind !== "text").map(({ kind, text, href = "", center }) => ({ tag: { link: "a", button: "button", field: "input" }[kind], type: "", label: text, href, selector: "", center }));
    const links = items.filter(({ kind }) => kind === "link").map(({ text, href = "" }) => ({ label: text, href }));
    const lines = items.filter(({ text }) => text).map(({ kind, text, center, inDialog }) => ({ kind, text, ...(kind === "button" ? { center } : {}), ...(inDialog ? { inDialog } : {}) }));
    return {
      url: this.url, text: lines.map(({ text }) => text).join("\n"), controls, lines, links, hasGap: false, isTruncated: this.isTruncated,
      ...(this.knowsWindows ? { dialogs: (this.window ? 1 : 0) + this.extraWindows } : {}), dialogFields: items.filter(({ kind, inDialog }) => kind === "field" && inDialog).map(({ text, center }) => ({ label: text, center })),
    };
  }

  do(action) {
    const [, x, y] = /^@(\d+),(\d+)$/.exec(action.selector) || [];
    const item = this.items().find(({ center }) => center.x === Number(x) && center.y === Number(y));
    if (action.type === "type") { this.window.value += action.text; return; }
    if (action.type !== "click") return;
    this.clicks.push(item.text);
    item.click?.();
  }
}

async function start(t, { change = () => {}, logSince = Date.now() - 10 * DAY_MS, windowMs = 5 } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-page-"));
  const site = new Threads();
  change(site);
  const file = path.join(dir, "comments.json");
  await fs.writeFile(file, JSON.stringify({ p1: { networks: {}, topics: [], topicsByPerson: false, communities: {}, cards: [], rounds: [], logSince } }));
  const tab = { computer: true, fieldText: async () => site.window?.value || "", read: async () => site.page(), readWhole: async () => site.page() };
  const leases = new AccountLeases({ file: path.join(dir, "leases.json") });
  await leases.load();
  const world = { site, leases, isHeld: false, announced: [] };
  const load = async () => {
    const comments = new CommentService({
      file, leases, ownAnswerChecker: async () => ({ action: "auto", verdict: "yes" }), outgoingHeld: () => world.isHeld,
      deps: {
        runStatus: () => "active", projectProfileId: () => "me", projectDocs: async () => "It works on Linux.", chromeWay: () => "screen", readsComments: () => true,
        readAgentPage: async () => site.page(), proveOwnPost: async () => ({ outcome: "proven" }), useAccount: async () => ({ outcome: site.front === "acme" ? "match" : "otherAccount", seen: site.front, inSwitcher: false }),
        readAccount: async () => readAccountOnPost("threads", site.page()), showsAnswer: (lease) => world.press.provesNow(lease),
      },
    });
    await comments.load();
    world.comments = comments;
    world.press = new ClaimPress({
      leases, cardOf: ({ cardId }) => comments.state("p1").cards.find(({ id }) => id === cardId) || null, pageOf: () => tab, checkAccount: ({ cardId }) => comments.checkClaim("p1", cardId, BY),
      announce: async (_lease, step) => { world.announced.push(step); await world.onAnnounce?.(step); }, notePress: (lease, isPressed) => comments.notePress("p1", lease.cardId, isPressed),
      readsOnly: (sessionId) => comments.readsOnly({ projectId: "p1", sessionId }), proof: { looks: 2, everyMs: 0 },
    });
  };
  await load();
  t.after(async () => { await leases.store.queue; await world.comments.store.queue; await fs.rm(dir, { recursive: true, force: true }); });
  world.reload = load;
  world.act = (action) => world.press.act("a1", action, async (checked, { recheck } = {}) => { leases.assertAction({ sessionId: "a1", profileId: "me", action: checked, pageUrl: site.url }); await recheck?.(); site.do(checked); return { step: checked.type }; });
  await world.comments.setNetwork("p1", "threads", { ownAnswersOn: true, handle: "acme", ownMode: "browserAuto", confirmOwnConsent: true });
  await world.comments.startRound("p1", BY);
  world.propose = (author = "fan_one", incomingText = ASKED) => world.comments.proposeOwnAnswer("p1", { network: "threads", url: POST, author, title: "Version 2", incomingText, text: ANSWER }, BY);
  world.claim = async (...what) => { const card = await world.propose(...what); assert.equal(card.needsPerson, undefined, card.escalationReason); const { url } = await world.comments.claimCard("p1", card.id, BY); site.url = url; return card; };
  world.card = (id) => world.comments.state("p1").cards.find((card) => card.id === id);
  world.place = (label) => { const { controls } = site.page(); const { center } = controls.findLast((control) => control.label === label); return `@${center.x},${center.y}`; };
  world.type = () => world.act({ type: "type", selector: world.place(""), text: ANSWER });
  world.result = (id, outcome) => world.comments.reportSend("p1", id, { outcome }, BY);
  return world;
}

test("an answer goes in the window opened on the comment's own page, at the address the server read, and the page proves it", async (t) => {
  const it = await start(t);
  const card = await it.claim();
  assert.equal(it.site.url, `${HOST}/@fan_one/post/F1`);
  assert.equal(it.card(card.id).url, POST, "the card still names our post");
  await it.act({ type: "click", selector: "Reply" });
  assert.equal(it.site.window.of.author, "fan_one");
  await it.type();
  assert.equal((await it.act({ type: "click", selector: "Post" })).answer, "shown");
  assert.deepEqual([it.announced, it.site.answers.map(({ of, text }) => [of.author, text])], [["type", "publish"], [["fan_one", ANSWER]]]);
  await assert.rejects(it.act({ type: "click", selector: "Post" }), code("alreadyPressed"));
  assert.equal((await it.result(card.id, "unknown")).status, "sent");
  it.site.url = POST;
  assert.equal((await it.propose()).code, "sameComment");
});

test("the address is one of this network, of another post than ours, under the author's name, and there is only one", () => {
  const block = (links) => ({ url: POST, hasGap: false, isTruncated: false, controls: [], links, lines: [["link", "fan_one"], ["link", "2h"], ["text", ASKED], ["button", "Reply"]].map(([kind, text]) => ({ kind, text })) });
  const find = (...links) => addressOfComment({ network: "threads", page: block(links.map(([label, href]) => ({ label, href }))), postKey: "OUR1", author: "fan_one", text: ASKED });
  const good = ["2h", `${HOST}/@fan_one/post/F1`];
  assert.deepEqual(find(good, ["", `${HOST}/@fan_one/post/F1/media`]), { ok: true, key: "F1", url: `${HOST}/@fan_one/post/F1`, age: 3 * 3_600_000 });
  assert.equal(find(["2h", `${HOST}/@carl/post/F1`]).code, "noCommentAddress", "somebody else's");
  assert.equal(find(["2h", `${HOST}/@fan_one/post/OUR1`]).code, "noCommentAddress", "our own post");
  assert.equal(find(["2h", "https://www.threads.com.evil.example/@fan_one/post/F1"]).code, "noCommentAddress");
  assert.equal(find(["2h", "https://www.instagram.com/fan_one/p/F1/"]).code, "noCommentAddress");
  assert.equal(find(["look here", `${HOST}/@fan_one/post/F1`]).code, "noCommentAddress", "a link that is not beside the name");
  assert.equal(find(good, ["2h", `${HOST}/@fan_one/post/F2`]).code, "severalAlike");
});

test("what the page does not show clearly waits for a person, and nothing is opened", async (t) => {
  const after = (author, text) => (site) => { site.after.push({ author, text }); };
  const fan = (more) => (site) => { Object.assign(site.comments[1], more); };
  const changes = {
    ours: [after("acme", "It does"), "maybeAnswered"], counted: [fan({ count: "2" }), "hasAnswers"], folded: [(site) => { site.more.push({ kind: "text", text: "View more replies" }); }, "hasAnswers"],
    cut: [(site) => { site.isTruncated = true; }, "pagePartial"], changed: [fan({ text: ["I want a refund"] }), "parentUnreadable"], grown: [fan({ text: [ASKED, "Also I want a refund"] }), "refund"],
    open: [(site) => { site.extraWindows = 1; }, "windowOpen"], unread: [(site) => { site.knowsWindows = false; }, "windowUnread"], old: [fan({ date: "3w" }), "olderThanLog"], undated: [fan({ date: "12/03/26" }), "olderThanLog"],
  };
  await Promise.all(Object.entries(changes).map(async ([name, [change, expected]]) => {
    const it = await start(t);
    const card = await it.claim();
    change(it.site);
    await assert.rejects(it.act({ type: "click", selector: "Reply" }), undefined, name);
    assert.deepEqual([it.site.window, it.site.clicks], [null, []], name);
    await it.result(card.id, "notSent");
    if (it.card(card.id).escalationCode) assert.equal(it.card(card.id).escalationCode, expected, name);
    else assert.equal(name, "unexpected", `${name}: no reason kept`);
  }));
});

test("another page than the one of the comment, or a page that names somebody else, gets nothing", async (t) => {
  for (const url of [POST, `${HOST}/@dan/post/D1`, `${HOST}/@somebody/post/F1`, `${HOST}/@fan_one/post/F2`]) {
    for (const step of [0, 1, 2]) {
      const it = await start(t);
      await it.claim();
      if (step > 0) await it.act({ type: "click", selector: "Reply" });
      const box = step > 0 ? it.place("") : "";
      if (step > 1) await it.type();
      it.site.url = url;
      await assert.rejects(it.act([{ type: "click", selector: "Reply" }, { type: "type", selector: box, text: ANSWER }, { type: "click", selector: "Post" }][step]));
      assert.ok(!it.site.clicks.includes("publish"), `${url} at step ${step}`);
      if (step < 2) assert.ok(!it.site.window?.value);
    }
  }
});

test("another account in front stops it before the window opens, before the text and before the press", async (t) => {
  for (const step of [0, 1, 2]) {
    const it = await start(t);
    await it.claim();
    if (step > 0) await it.act({ type: "click", selector: "Reply" });
    if (step > 1) await it.type();
    it.site.front = "beacon";
    await assert.rejects(it.act([{ type: "click", selector: "Reply" }, { type: "type", selector: step ? it.place("") : "", text: ANSWER }, { type: "click", selector: "Post" }][step]), code("accountStopped"));
    assert.ok(!it.site.clicks.includes("publish") && (step > 1 || !it.site.window?.value));
  }
});

test("only the window of this very comment is typed in, and what is behind it counts for nothing", async (t) => {
  const changes = {
    "under somebody else": (site) => { [, , site.window.of] = site.comments; },
    "no quote": (site) => { site.quotes = false; },
    "two windows": (site) => { site.extraWindows = 1; },
    "two boxes": (site) => { site.inWindow = [{ kind: "field", text: "Another" }]; },
    "two Post buttons": (site) => { site.inWindow = [{ kind: "button", text: "Post" }]; },
    closed: (site) => { site.window = null; site.more.push({ kind: "field", text: "" }, { kind: "button", text: "Post" }); },
    "a reader that cannot tell": (site) => { site.knowsWindows = false; },
  };
  for (const [name, change] of Object.entries(changes)) {
    for (const step of [1, 2]) {
      const it = await start(t);
      const card = await it.claim();
      await it.act({ type: "click", selector: "Reply" });
      if (step > 1) await it.type();
      change(it.site);
      const expected = { "under somebody else": "replyBoxUnclear", "no quote": "replyBoxUnclear", "two windows": "replyBoxUnclear", "two boxes": "replyBoxUnclear", "two Post buttons": "replyBoxUnclear", closed: "replyBoxUnclear", "a reader that cannot tell": "windowUnread" }[name];
      await assert.rejects(it.act(step === 1 ? { type: "type", selector: it.place(""), text: ANSWER } : { type: "click", selector: "Post" }), (error) => { assert.ok([expected, "claimOver", "accountStopped", "commentChanged"].includes(error.code), `${name}, step ${step}: ${error.code} ${error.message}`); return true; });
      assert.ok(!it.site.clicks.includes("publish"), name);
      assert.equal(it.card(card.id).pressedAt, undefined, name);
    }
  }
  // The box of the page behind is not the one of the window.
  const it = await start(t, { change: (site) => { site.more.push({ kind: "field", text: "Search" }); } });
  await it.claim();
  await it.act({ type: "click", selector: "Reply" });
  await assert.rejects(it.act({ type: "type", selector: "Search", text: ANSWER }), code("replyBoxUnclear"));
  assert.equal(it.site.window.value, "");
});

test("after the press: only our words under our name, on that page, once the window is gone", async (t) => {
  const shown = { slow: () => {}, "somebody else": (site) => { site.after.push({ author: "copycat", text: ANSWER }); }, elsewhere: (site) => { site.answers.push({ of: site.comments[1], author: "acme", text: ANSWER }); site.url = POST; }, "still open": (site) => { site.answers.push({ of: site.comments[1], author: "acme", text: ANSWER }); site.extraWindows = 1; } };
  for (const [name, change] of Object.entries(shown)) {
    const it = await start(t);
    const card = await it.claim();
    await it.act({ type: "click", selector: "Reply" });
    await it.type();
    it.site.isSlow = true;
    const { publish } = it.site;
    it.site.publish = () => { publish.call(it.site); change(it.site); };
    assert.equal((await it.act({ type: "click", selector: "Post" })).answer, "notShown", name);
    assert.equal((await it.result(card.id, "sent")).status, "unknown", name);
  }
});

test("a refund is told as a refund, however old the comment may be", async (t) => {
  const it = await start(t, { logSince: Date.now(), change: (site) => { site.comments[1].text = ["I want a refund"]; } });
  assert.equal((await it.propose("fan_one", "I want a refund")).escalationCode, "refund");
});

test("a comment that may be older than Noyau's log waits for a person: a new log, a restored one, a date that says nothing", async (t) => {
  assert.deepEqual(["2h", "3 d", "1w", "45m", "2 sem.", "3 Std.", "12/03/2026", "2", "yesterday", "2 likes"].map(mostAge), [3 * 3_600_000, 4 * DAY_MS, 14 * DAY_MS, 46 * 60_000, 21 * DAY_MS, 4 * 3_600_000, null, null, null, null]);
  const asked = async (options) => { const it = await start(t, options); const { needsPerson, escalationCode } = await it.propose(); return [needsPerson, escalationCode]; };
  assert.deepEqual(await asked({ logSince: Date.now() - 3_600_000 }), [true, "olderThanLog"]);
  assert.deepEqual(await asked({ logSince: null }), [true, "olderThanLog"], "a log that never said when it began");
  assert.deepEqual(await asked({ change: (site) => { site.comments[1].date = "12/03/26"; } }), [true, "olderThanLog"]);
  assert.deepEqual(await asked({}), [undefined, undefined]);
  // Restored: outgoing actions are held when it starts, and the log begins again.
  const it = await start(t);
  const card = await it.propose();
  it.isHeld = true;
  await it.reload();
  it.isHeld = false;
  await it.reload();
  it.site.url = `${HOST}/@fan_one/post/F1`;
  await it.comments.claimCard("p1", card.id, BY);
  await assert.rejects(it.act({ type: "click", selector: "Reply" }));
  assert.equal(it.card(card.id).escalationCode || (await it.result(card.id, "notSent")).escalationCode, "olderThanLog");
});
