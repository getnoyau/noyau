// SPDX-License-Identifier: AGPL-3.0-only
// Where a comment has a page of its own (Threads), it is answered there: its address says which comment it is, and the site writes the answer
// in a window over the page. The server reads that address on our own post, under the author's name; the agent never gives it.
import { parsePostUrl } from "../../../packages/shared/comment-networks.js";
import { isSameName, normalName } from "./comment-rules.js";
import { ABOUT_ANSWERS, COUNT, CUT, MAX_LEFT_OUT_CHARS, authorInAddress, isNamed, isReplyLabel, linesOn, no, oneSpace, pageRefusal, placesOf, readIncoming, showsAnswer } from "./own-posts.js";
import { isPublish } from "./site-labels.js";

const MAX_ABOUT_CHARS = 60;
const HOUR_MS = 3_600_000;
const UNITS = [
  [/^(?:s|sec|sek|seg)\.?$/i, 1_000], [/^(?:m|min)\.?$/i, 60_000], [/^(?:h|std)\.?$/i, HOUR_MS],
  [/^(?:d|j|t|tg)\.?$/i, 24 * HOUR_MS], [/^(?:w|sem|wo)\.?$/i, 7 * 24 * HOUR_MS],
];
const ADDRESS = { threads: (author, key) => `https://www.threads.com/@${author}/post/${key}` };

// "5h", "2 d": how old a comment can be at most. null when the page gives no such date: a day of the calendar may be any year.
export function mostAge(line) {
  const [, count, unit] = /^(\d{1,3})\s?([a-z]+\.?)$/i.exec(oneSpace(line)) || [];
  const ms = unit && UNITS.find(([name]) => name.test(unit))?.[1];
  return ms ? (Number(count) + 1) * ms : null;
}

const ageAbove = (lines, { from, start }) => lines.slice(from + 1, start).map(mostAge).find((age) => age !== null) ?? null;

// The comment's own address, among the links between its author's name and its words.
// -> { ok: true, key, url, age } | { ok: false, code, detail }
export function addressOfComment({ network, page, postKey, author, text }) {
  const refused = pageRefusal(network, page, postKey);
  if (refused) return refused;
  const read = linesOn(page);
  const { places } = placesOf({ network, read, author, text });
  if (places.length !== 1) return no("parentUnreadable", "The comment was not found on the page as written: waits for a person.");
  const links = [...(page.links || []), ...(page.controls || [])].filter(({ href }) => href);
  const found = links.flatMap(({ label, href }) => {
    const post = parsePostUrl(network, href);
    return post && post.key !== postKey && isSameName(network, authorInAddress(network, href), author) ? [{ key: post.key, label: oneSpace(label) }] : [];
  });
  const [{ from, start }] = places;
  const above = new Set(read.lines.slice(from + 1, start));
  if (!found.some(({ label }) => above.has(label))) return no("noCommentAddress", "The page does not give the address of this comment: waits for a person.");
  // Another comment, or a quoted post, of the same person: which address belongs to these words is not clear.
  if (new Set(found.map(({ key }) => key)).size > 1) return no("severalAlike", "This person wrote more than once here, and Noyau cannot tell which address is the one of this comment: waits for a person.");
  const [{ key }] = found;
  return { ok: true, key, url: ADDRESS[network](String(author).trim().replace(/^@/, ""), key), age: ageAbove(read.lines, places[0]) };
}

// The words that are not the ones of the comment, its date, a count or the site's own buttons.
const leftOut = ({ lines, isButton }, from, to, { start, after }) => lines.slice(from, to)
  .filter((line, index) => { const at = from + index; return !(at >= start && at < after) && !isButton(at) && !COUNT.test(line) && mostAge(line) === null; });

function pageOfComment({ network, page, commentPage, author }) {
  const refused = pageRefusal(network, page, commentPage.key);
  if (refused) return refused;
  if (!isSameName(network, authorInAddress(network, page.url), author)) return no("otherPage", "The page in front is not this comment: waits for a person.");
  if (!page.lines || !Number.isInteger(page.dialogs)) return no("windowUnread", "This computer cannot tell a window from the page behind it: waits for a person.");
  if (page.isTruncated) return no("pagePartial", "The end of this page is missing, and our answer may be there: waits for a person.");
  return null;
}

// The comment on its own page, before the window opens. -> { ok, around, replyAt, age } | { ok: false, code, detail }
export function readOnItsPage({ network, page, commentPage, author, text, own }) {
  const refused = pageOfComment({ network, page, commentPage, author });
  if (refused) return refused;
  if (page.dialogs) return no("windowOpen", "A window is open over this comment: close it first.");
  const read = linesOn(page);
  const { lines, isButton } = read;
  const { wanted, places } = placesOf({ network, read, author, text });
  if (!places.length) return no("parentUnreadable", "The comment was not found on its page as written: waits for a person.");
  if (places.length > 1) return no("severalAlike", "This person wrote the same words more than once here, and Noyau cannot tell which one to answer: waits for a person.");
  const [place] = places;
  if (CUT.test(wanted.at(-1)) || CUT.test(lines[place.after] || "")) return no("incomingCut", "The page shows only the start of this comment: open it in full, or it waits for a person.");
  const replyAt = lines.findIndex((line, at) => at >= place.after && isButton(at) && isReplyLabel(line));
  if (replyAt < 0) return no("incomingEndUnclear", "The page does not show clearly where this comment ends: waits for a person.");
  if (leftOut(read, place.from + 1, replyAt, place).join(" ").length > MAX_LEFT_OUT_CHARS) return no("incomingPartial", "A part of this comment was left out: waits for a person.");
  const below = lines.slice(replyAt + 1);
  if (below.some((line) => isNamed(line, normalName(own)))) return no("maybeAnswered", "Our account already shows under this comment: waits for a person.");
  const count = /\d+/.exec(lines[replyAt])?.[0] || (COUNT.test(below[0] || "") ? below[0] : "0");
  if (count !== "0" || below.some((line) => line.length <= MAX_ABOUT_CHARS && !isReplyLabel(line) && ABOUT_ANSWERS.test(line))) return no("hasAnswers", "This comment already has answers, and ours may be one of them: waits for a person.");
  return { ok: true, around: lines.slice(place.from + 1, replyAt).join("\n"), replyAt, age: ageAbove(lines, place) };
}

// The window the site opened to write the answer, and nothing behind it: it quotes the comment, and has one field and one button that publishes.
// -> { ok, around, field: { x, y } | null, publish: { x, y } | null, age } | { ok: false, code, detail }
export function readAnswerWindow({ network, page, commentPage, author, text, own }) {
  const refused = pageOfComment({ network, page, commentPage, author });
  if (refused) return refused;
  const unclear = (why) => no("replyBoxUnclear", `${why}: nothing is typed.`);
  if (page.dialogs !== 1) return unclear(page.dialogs ? "Several windows are open over this comment" : "No window to answer in is open over this comment");
  const lines = page.lines.filter(({ inDialog }) => inDialog);
  const read = linesOn({ lines });
  const { places } = placesOf({ network, read, author, text });
  if (places.length !== 1) return unclear("The window does not show the claimed comment");
  const [place] = places;
  if (CUT.test(read.lines[place.after - 1]) || CUT.test(read.lines[place.after] || "")) return unclear("The window shows only the start of this comment");
  // Down to the box, or to our own name beside it: words added since are not answered unread.
  const end = lines.findIndex((line, at) => at >= place.after && (line.kind !== "text" || isNamed(oneSpace(line.text), normalName(own))));
  if (leftOut(read, place.from + 1, end < 0 ? lines.length : end, place).join(" ").length > MAX_LEFT_OUT_CHARS) return no("incomingPartial", "A part of this comment was left out: waits for a person.");
  const fields = page.dialogFields || [];
  if (fields.length !== 1) return unclear("The window does not have one box to write in");
  const publish = lines.filter(({ kind, text: label }) => kind === "button" && isPublish(label) && !isReplyLabel(label));
  if (publish.length !== 1) return unclear("The window does not show one button that publishes");
  return { ok: true, around: read.lines.slice(place.from + 1).join("\n"), field: fields[0].center, publish: publish[0].center || null, age: ageAbove(read.lines, place) };
}

// The claimed comment on the page in front, wherever its answer is given. box: { answer } once our reply box is open.
export function readClaimed({ network, page, card, own, box = null }) {
  const { author, incomingText: text, postKey, commentPage } = card;
  if (!commentPage) return readIncoming({ network, page, postKey, author, text, own, box });
  const asked = { network, page, commentPage, author, text, own };
  return box ? readAnswerWindow(asked) : readOnItsPage(asked);
}

// After the press: our answer, under our name, just below that comment. On its own page, once the window is gone.
export function provesAnswer({ network, page, card, own, answer }) {
  const { author, incomingText: text, postKey, commentPage } = card;
  if (commentPage && (pageOfComment({ network, page, commentPage, author }) || page.dialogs)) return false;
  return showsAnswer({ network, page, postKey: commentPage?.key || postKey, author, text, own, answer });
}
