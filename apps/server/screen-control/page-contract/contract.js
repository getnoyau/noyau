// SPDX-License-Identifier: AGPL-3.0-only
// What every computer's `readDocument()` gives of a web page (drivers/README.md), checked on made-up pages: one contract for Linux, the helper
// of the Mac and Windows. A comment is answered on the word of this reader: what it leaves out without saying so could be "I want a refund".
import assert from "node:assert/strict";
import { COMMENTS, DRAFT, LONG_LAST, POSTS, THREADS_COMMENT, commentPath, shownDate, shownName } from "./site.js";

// The box of a new comment, which is never the one of an answer.
const NEW_COMMENT = { instagram: "Add a comment…", tiktok: "Add comment..." };
const THREAD_BUTTONS = [["button", "Like"], ["button", "Reply"], ["button", "Repost"], ["button", "Share"]];
const KINDS = new Set(["text", "link", "button", "field"]);
const oneSpace = (text) => String(text).replace(/\s+/g, " ").trim();

// The lines of the page from its first to its last, each with what it is. Other lines may come between, none of these may be missing or moved.
export function expectedLines(network) {
  const isYouTube = network === "youtube";
  return [
    ["text", "Version 2 is out"],
    ...(network === "threads" ? THREAD_BUTTONS : []),
    ...COMMENTS.flatMap(({ author, date, text }, index) => [
      ["link", shownName(network, author)], ["link", shownDate(network, { date }, index)], ...text.map((line) => ["text", line]),
      ...(isYouTube ? [["button", "Like this comment"], ["text", "3"], ["button", "Dislike this comment"]] : [["button", "Like"]]), ["button", "Reply"],
      ...(network === "threads" ? THREAD_BUTTONS.slice(2) : []),
      ...(network === "tiktok" ? [["text", "7"]] : []),
    ]),
    ...(isYouTube || network === "threads" ? [] : [["field", NEW_COMMENT[network]], ["button", "Post"]]),
  ];
}

// places: where the page itself says its buttons are. scale: units of the reader per point of the screen.
// address: the one that was opened, when it is not the site's own name (site.plain).
export function checkDocument(network, document, { places = [], scale = 1, slackPx = 4, address = POSTS[network] } = {}) {
  assert.equal(document.url, address, "the whole address of the page, never what a page says of itself");
  assert.deepEqual([document.hasGap, document.isTruncated], [false, false], "a page read to its end says so");
  for (const { kind } of document.lines) assert.ok(KINDS.has(kind), `unknown kind of line: ${kind}`);
  const lines = document.lines.map(({ kind, text }) => [kind, oneSpace(text)]);
  let from = 0;
  for (const wanted of expectedLines(network)) {
    const at = lines.findIndex((line, index) => index >= from && line[0] === wanted[0] && line[1] === wanted[1]);
    assert.ok(at >= 0, `missing or out of order after line ${from}: ${wanted.join(" ")}\n${lines.map((line) => line.join(" ")).join("\n")}`);
    from = at + 1;
  }
  const said = lines.map(([, text]) => text).join("\n");
  assert.equal(lines.filter(([, text]) => text === "Same words").length, 2, "what is written twice comes twice");
  assert.ok(lines.some(([kind, text]) => kind === "text" && text === "Reply"), "a word a person wrote is never a button");
  assert.ok(!said.includes("Nobody sees this line"), "nothing that nobody sees");
  assert.ok(!said.includes("a word the person typed"), "what a field holds is never told, only that it holds something");
  if (network === "youtube") assert.equal(document.fields.find(({ label }) => label === "Search")?.isFilled, true);
  else if (NEW_COMMENT[network]) assert.equal(document.fields.find(({ label }) => label === NEW_COMMENT[network])?.isFilled, false);
  const origin = new URL(address).origin;
  for (const [index, { author, date }] of COMMENTS.entries()) {
    assert.ok(document.links.some(({ label, href }) => oneSpace(label) === shownName(network, author) && href.startsWith(`${origin}/`)), `the address of ${author}`);
    assert.ok(document.links.some(({ label, href }) => oneSpace(label) === shownDate(network, { date }, index) && href === `${origin}${commentPath(network, { author }, index)}`), `the whole address of "${date}"`);
  }
  // The same buttons in the same order; a place only for those that show, and it is the right one.
  const buttons = document.lines.filter(({ kind }) => kind === "button");
  const isNear = (one, two) => Math.abs(one - two) <= slackPx * scale;
  assert.deepEqual(buttons.map(({ text }) => oneSpace(text)), places.map(({ label }) => oneSpace(label)));
  for (const [index, { box, text }] of buttons.entries()) {
    const place = places[index];
    assert.equal(Boolean(box), place.isShown, `${text} number ${index}: a place while it shows, none otherwise`);
    if (box) assert.ok(isNear(box.x + box.width / 2, (place.x + place.width / 2) * scale) && isNear(box.y + box.height / 2, (place.y + place.height / 2) * scale), `${text} number ${index}: ${JSON.stringify(box)} is not ${JSON.stringify(place)}`);
  }
}

// A page that is too long: its end is there, or the reader says that it is missing.
export function checkLong(document) {
  const isWhole = document.lines?.some(({ text }) => oneSpace(text) === LONG_LAST);
  assert.ok(document.isTruncated || document.hasGap || isWhole, "the end of a long page was left out without a word");
  const numbers = (document.lines || []).flatMap(({ text }) => /^Comment number (\d+) /.exec(text)?.[1] ?? []).map(Number);
  if (!document.hasGap) assert.ok(numbers.length > 100 && numbers.every((number, index) => number === index), "what comes before the cut is whole");
}

// A page that changes under the reader: it says so, or what it gives has no hole.
export function checkChanging(document) {
  if (document.hasGap) return;
  const numbers = document.lines.flatMap(({ text }) => /^Comment number (\d+)$/.exec(text)?.[1] ?? []).map(Number);
  assert.ok(numbers.length > 0 && numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1), `a comment vanished from a page said to be whole: ${numbers.slice(0, 40)}`);
}

// An answer typed but not sent is in a field: told as a line of the page, it would pass for an answer already published.
export function checkDraft(document) {
  assert.ok(!JSON.stringify(document).includes(DRAFT), "what the reply box holds is never told");
  if (document.hasGap) return;
  assert.equal(document.fields.find(({ label }) => label === "Add a reply...")?.isFilled, true);
  assert.ok(document.lines.some(({ kind, text }) => kind === "field" && oneSpace(text) === "Add a reply..."));
}

// A link or a button that holds a box: what the person typed in it never names them, whoever builds the name.
export function checkNamed(document) {
  assert.ok(!JSON.stringify(document).includes(DRAFT), "what a box holds never names the link or the button around it");
  if (!document.hasGap) assert.ok(document.lines.some(({ text }) => oneSpace(text).startsWith("Edit note")), "the link is there");
}

// A window the page opened over itself: what is in it is told apart from the page behind, and its field and its buttons have a place.
export function checkWindow(document) {
  assert.deepEqual([document.url, document.hasGap, document.dialogs], [THREADS_COMMENT, false, 1]);
  const inside = document.lines.filter(({ inDialog }) => inDialog).map(({ kind, text }) => [kind, oneSpace(text)]);
  const { author, text } = COMMENTS[1];
  for (const wanted of [["link", author], ["text", text[0]], ["button", "Post"]]) assert.ok(inside.some((line) => line[0] === wanted[0] && line[1] === wanted[1]), `not in the window: ${wanted.join(" ")}\n${JSON.stringify(document.lines)}`);
  assert.ok(!inside.some(([, line]) => ["Version 2 is out", "Profile", "Share"].includes(line)), "the page behind is not in the window");
  assert.ok(document.lines.some(({ inDialog, text: line }) => !inDialog && oneSpace(line) === "Version 2 is out"), "nor lost");
  const fields = document.fields.filter(({ inDialog }) => inDialog);
  assert.deepEqual([fields.length, Boolean(fields[0]?.box)], [1, true], "its only field, with its place");
  assert.ok(document.lines.find(({ inDialog, text: line }) => inDialog && oneSpace(line) === "Post").box);
}
