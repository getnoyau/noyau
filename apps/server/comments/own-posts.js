// SPDX-License-Identifier: AGPL-3.0-only
// Is this post the project's own, what did the person write under it, and does our answer show there? Read by the server in Chrome, without an API.
// The agent only says where to look: whatever the pages do not show clearly waits for a person.
import crypto from "node:crypto";
import { parsePostUrl } from "../../../packages/shared/comment-networks.js";
import { isOnNetwork, readOwnAccount } from "./account-readers.js";
import { WEB_ID, isSameName, normalName } from "./comment-rules.js";
import { isActing, isCancel, isPublish, opensField } from "./site-labels.js";

const LOOKS = 5;
const LOOK_EVERY_MS = 1_500;
const MAX_AUTHOR_GAP = 4;
const MAX_COMMENT_LINES = 40;
const ANSWER_LINES = 6;
// The reply box the site opens under a comment, down to its own "Reply"; and how far below a comment its first answer shows.
const REPLY_BOX_LINES = 8;
const SENT_LINES = 12;
// Between the text and the site's "Reply": a date, a count, "Like". More than this is a part of the comment the agent left out.
export const MAX_LEFT_OUT_CHARS = 40;
// The whole line, with a count at most: "Reply asap, I want a refund" is somebody's words.
const REPLY = /^(?:reply|répondre|responder|antworten)(?:\s*\(?\d+\)?)?$/i;
export const isReplyLabel = (label) => REPLY.test(oneSpace(label));
export const mentionOf = (author) => `@${String(author || "").trim().replace(/^@/, "")}`;
export const WITH_REPLY_BUTTON = new Set(["youtube", "instagram", "tiktok"]);
// Where a comment shows the name a person chose, which anybody can take: only the profile behind it says who wrote.
const SHOWS_CHOSEN_NAMES = new Set(["tiktok"]);
// Where the box opened under a comment ends with "Post", like the one of the post itself.
const POSTS_IN_BOX = new Set(["tiktok"]);
// The name a site gives the box of an answer, never the one of a new comment under the post.
export const REPLY_FIELD = /repl(?:y|ies)|répon|respuesta|responder|antwort/i;
// "3 replies", "View all 3 replies": what the site writes under a comment that has answers.
const ANSWERS = /^[—–-]*\s*(?:(?:view|show|hide|voir|afficher|masquer|ver|mostrar|ocultar)\s+)?(?:(?:all|more|les|las)\s+)?\(?\d*\)?\s*(?:more\s+)?(?:replies|reply|réponses?|respuestas?|antworten|antwort)(?:\s*\(?\d+\)?|\s+(?:anzeigen|ansehen|ausblenden))?$/i;
export const ABOUT_ANSWERS = /\brepl(?:y|ies|ied)\b|répon|respuesta|respond|antwort/i;
const HANDLE = /^@?[\w.-]{2,40}$/;
const MAX_DATE_CHARS = 25;
const PROFILE_PATH = { youtube: /^\/@[^/]+$/, instagram: /^\/[\w.]+$/, tiktok: /^\/@[^/]+$/, threads: /^\/@[^/]+$/ };
export const CUT = /(?:^|\s|…|\.{3})(?:see more|show more|read more|more|voir plus|afficher plus|lire la suite|plus|ver más|mostrar más|más|mehr anzeigen|mehr ansehen|mehr)$|(?:…|\.{3})$/i;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const oneSpace = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const linesOf = (text) => String(text ?? "").split(/\r?\n/).map(oneSpace).filter(Boolean);

// The pages of an account that list its own posts, and nobody else's comments.
const PROFILE_PAGES = {
  youtube: (name) => [`https://www.youtube.com/@${name}/videos`, `https://www.youtube.com/@${name}/shorts`],
  instagram: (name) => [`https://www.instagram.com/${name}/`],
  tiktok: (name) => [`https://www.tiktok.com/@${name}`],
  threads: (name) => [`https://www.threads.com/@${name}`],
  x: (name) => [`https://x.com/${name}`],
};
// Where a post's address carries its author: a repost on the profile leads to somebody else's name.
const AUTHOR_IN_ADDRESS = { tiktok: /^\/@([^/]+)\/(?:video|photo)\//, threads: /^\/@([^/]+)\/post\//, x: /^\/(\w+)\/status\//, instagram: /^\/([\w.]+)\/(?:p|reels?)\// };

export const profilePagesOf = (network, handle) => (Object.hasOwn(PROFILE_PAGES, network) && handle ? PROFILE_PAGES[network](encodeURIComponent(String(handle).replace(/^@/, ""))) : []);

// The account a post's address names, "" where it names none.
export const authorInAddress = (network, address) => { try { return AUTHOR_IN_ADDRESS[network]?.exec(new URL(address).pathname)?.[1] || ""; } catch { return ""; } };

const pathOf = (address) => { try { return decodeURIComponent(new URL(address).pathname).replace(/\/$/, "").toLowerCase(); } catch { return ""; } };

// The exact id, once the address is brought to its one form: never a part of a longer one, never an address of another site.
export function isLinkToOwnPost(network, href, postKey, handle) {
  const post = parsePostUrl(network, href);
  if (!post || post.key !== postKey) return false;
  const author = AUTHOR_IN_ADDRESS[network]?.exec(new URL(href).pathname)?.[1];
  return author === undefined ? network === "youtube" || network === "instagram" : isSameName(network, author, handle);
}

// -> { outcome: "proven" | "notFound" | "noLinks" | "signedOut" | "otherAccount" | "unreadable" }
export async function proveOwnPost({ network, handle, postKey, browser, timing = {} }) {
  const { looks = LOOKS, everyMs = LOOK_EVERY_MS } = timing;
  let [hasLinks, hasBareLinks] = [false, false];
  for (const address of profilePagesOf(network, handle)) {
    await browser.goto(address);
    for (let look = 0; look < looks; look += 1) {
      if (look) await pause(everyMs);
      const page = await browser.read();
      if (page.captcha) return { outcome: "unreadable" };
      // A profile that sends elsewhere (signed out, another name, a suggestion page) proves nothing.
      if (!isOnNetwork(network, page.url) || pathOf(page.url) !== pathOf(address)) {
        if (isOnNetwork(network, page.url) && readOwnAccount(network, page).state === "signedOut") return { outcome: "signedOut" };
        continue;
      }
      const shown = [...(page.controls || []).filter(({ tag, href }) => href || tag === "a"), ...(page.links || [])];
      const links = shown.map(({ href }) => href).filter(Boolean);
      // Only a page read whole says what a profile does not have: one still loading is read again, and says nothing by itself.
      if (!page.hasGap) { hasLinks ||= links.length > 0; hasBareLinks ||= shown.length > 0; }
      if (links.some((href) => isLinkToOwnPost(network, href, postKey, handle))) return { outcome: "proven" };
    }
  }
  return { outcome: hasLinks ? "notFound" : hasBareLinks ? "noLinks" : "unreadable" };
}

// A page the agent opens to answer our own comments: our profile, or a post that is ours or whose address names nobody. What it holds is proved later.
export function mayBeOwnPage(network, address, handle) {
  if (!Object.hasOwn(PROFILE_PAGES, network) || !handle || !isOnNetwork(network, address)) return false;
  if (profilePagesOf(network, handle).some((own) => pathOf(own) === pathOf(address))) return true;
  if (!parsePostUrl(network, address)) return false;
  const author = AUTHOR_IN_ADDRESS[network]?.exec(new URL(address).pathname)?.[1];
  return author === undefined ? network === "youtube" || network === "instagram" : isSameName(network, author, handle);
}

// One answer for one comment, whatever name the agent gives it.
export const incomingId = ({ postKey, author, text }) => `${WEB_ID}${crypto.createHash("sha256").update([postKey, normalName(author), oneSpace(text).toLowerCase()].join("\n")).digest("hex").slice(0, 24)}`;

// "2h", "5-12", "il y a 3 jours" just after a name. A number alone counts likes or answers, under anybody's words.
export const COUNT = /^[\d.,\s]+[km]?$/i;
const isDate = (line) => line.length <= MAX_DATE_CHARS && /\d/.test(line) && !COUNT.test(line);
const isDated = (lines, at) => lines.slice(at + 1, at + 3).some(isDate);
// The name of a link, alone or with the date on the same line: "Acme here 2h". A date that is not a link itself is read that way.
const isNameLine = (line, label) => Boolean(label) && (line === label || (line.startsWith(`${label} `) && isDate(line.slice(label.length + 1))));
export const isNamed = (line, who) => line.split(" ").some((word) => normalName(word.replace(/[,:•·]+$/, "")) === who) || normalName(line) === who;

// The profiles the links with this name lead to. An address the page does not give counts, as nobody's.
const profilesNamed = (network, page, line) => [...(page.controls || []).filter(({ tag, href }) => href || tag === "a"), ...(page.links || [])]
  .filter(({ label }) => isNameLine(line, oneSpace(label)))
  .map(({ href }) => (isOnNetwork(network, href) && PROFILE_PATH[network]?.test(pathOf(href)) ? normalName(pathOf(href).replace(/^\//, "")) : ""));
// Our account, for sure: not one other profile on the page has the same name.
function isSurelyOurs(network, page, line, own) {
  if (!SHOWS_CHOSEN_NAMES.has(network)) return normalName(line.split(" ")[0]) === normalName(own);
  const found = profilesNamed(network, page, line);
  return found.length > 0 && found.every((name) => name === normalName(own));
}
const mayBeOurs = (network, page, line, own) => isNamed(line, normalName(own)) || (SHOWS_CHOSEN_NAMES.has(network) && profilesNamed(network, page, line).includes(normalName(own)));

// Somebody else's comment starts here: a name that links to its profile, or a handle with its date. A mention alone is a part of the text.
function startsComment({ network, page, lines, at }) {
  const line = lines[at];
  if (network === "x" || network === "threads") return HANDLE.test(line) && (network === "threads" || line.startsWith("@")) && isDated(lines, at);
  if (HANDLE.test(line) && isDated(lines, at)) return true;
  return !line.startsWith("@") && [...(page.controls || []), ...(page.links || [])].some(({ label, href }) => oneSpace(label) === line && isOnNetwork(network, href) && PROFILE_PATH[network].test(pathOf(href)));
}

// The same, for a name and its date on one line. Only to stop looking for our answer: a line of a comment can be written that way too.
const startsWithProfile = (network, page, line) => [...(page.controls || []), ...(page.links || [])].some(({ label, href }) => isNameLine(line, oneSpace(label)) && isOnNetwork(network, href) && Boolean(PROFILE_PATH[network]?.test(pathOf(href))));

// Every line of the page, and what the page says of each: isButton is null where it does not tell what its lines are.
export function linesOn(page) {
  const lines = page.lines ? page.lines.map((line) => oneSpace(line.text)) : linesOf(page.text);
  return { lines, kindOf: (at) => page.lines?.[at]?.kind || null, isButton: (at) => (page.lines && lines[at] !== undefined ? page.lines[at].kind === "button" : null) };
}

// The button that publishes the answer to this person, on a page that gives its text and its controls apart: the only reply box is under
// a link to their profile, and nobody else's link comes before its button.
function postOfReplyBox(network, page, author) {
  const controls = page.controls || [];
  const boxes = controls.flatMap(({ tag, href, label }, index) => (!href && tag !== "button" && REPLY_FIELD.test(oneSpace(label)) ? [index] : []));
  if (boxes.length !== 1) return null;
  const isProfile = ({ href }) => Boolean(href) && isOnNetwork(network, href) && PROFILE_PATH[network].test(pathOf(href));
  const above = controls.slice(0, boxes[0]).findLast(isProfile);
  const next = controls.slice(boxes[0] + 1).find((control) => isProfile(control) || (!control.href && isPublish(control.label) && !isReplyLabel(control.label)));
  return above && next && !next.href && isProfileOf(network, above, author) ? next : null;
}

// The same as replyBoxAfter, where the box ends with "Post": its field comes first, named as the box of an answer.
function postBoxAfter({ network, page, read: { lines, kindOf, isButton }, at, box: { author, own, answer } }) {
  if (!page.lines && !postOfReplyBox(network, page, author)) return -1;
  const ours = new Set([answer, `${mentionOf(author)} ${answer}`, mentionOf(author), mentionOf(own)].map((line) => oneSpace(line).toLowerCase()));
  let hasField = !page.lines;
  for (let next = at + 1; next < Math.min(lines.length, at + REPLY_BOX_LINES); next += 1) {
    const line = lines[next];
    if (kindOf(next) === "field") { if (!REPLY_FIELD.test(line)) return -1; hasField = true; continue; }
    if (REPLY.test(line)) return -1;
    if (isPublish(line) && isButton(next) !== false) return hasField ? next : -1;
    const isLikes = next === at + 1 && COUNT.test(line);
    if (!isLikes && !isButton(next) && !(isButton(next) === null && (isCancel(line) || opensField(line))) && !ours.has(line.toLowerCase())) return -1;
  }
  return -1;
}

// Our own reply box, open under the comment at the line of its "Reply": the lines it adds are the site's or ours, down to its publish button.
// -> the line of that button, or -1. Anything else in between is somebody's words, and the box is not one.
function replyBoxAfter({ lines, kindOf, isButton }, at, { author, own, answer }) {
  const ours = new Set([answer, `${mentionOf(author)} ${answer}`, mentionOf(author), mentionOf(own)].map((line) => oneSpace(line).toLowerCase()));
  let hasCancel = false;
  for (let next = at + 1; next < Math.min(lines.length, at + REPLY_BOX_LINES); next += 1) {
    const line = lines[next];
    if (hasCancel && REPLY.test(line) && isButton(next) !== false) return next;
    if (isCancel(line) && isButton(next) !== false) hasCancel = true;
    else if (kindOf(next) !== "field" && !ours.has(line.toLowerCase()) && !(opensField(line) && !REPLY.test(line))) return -1;
  }
  return -1;
}

// Where the comment ends: { end: the line after its last one, or -1 when the page does not say so clearly; hasAnswers: the site says it has some;
// publishAt: the button of our own reply box, when it is open there }.
function endOfComment({ network, page, read, after, box }) {
  const { lines, isButton } = read;
  const last = Math.min(lines.length, after + MAX_COMMENT_LINES);
  for (let at = after; at < last; at += 1) {
    if (!WITH_REPLY_BUTTON.has(network)) {
      // X writes the name above the handle: that line belongs to the next comment, and does no harm in this one.
      if (startsComment({ network, page, lines, at })) return { end: at };
    } else if (REPLY.test(lines[at]) && isButton(at) !== false) {
      const publishAt = !box ? -1 : POSTS_IN_BOX.has(network) ? postBoxAfter({ network, page, read, at, box }) : replyBoxAfter(read, at, box);
      const from = publishAt < 0 ? at : publishAt;
      // A commenter can write "Reply" too: after the site's own button comes the next comment, its answers, or nothing.
      const next = COUNT.test(lines[from + 1] || "") ? from + 2 : from + 1;
      if (/\d/.test(lines[at]) || ANSWERS.test(lines[next] || "")) return { end: at, publishAt, hasAnswers: true };
      if (next >= lines.length) return { end: page.isTruncated ? -1 : at, publishAt };
      if (startsComment({ network, page, lines, at: next })) return { end: at, publishAt };
      // The last comment of a page read to its end: its own button comes after all its words, so with no other one below, this is it.
      const isLast = !page.isTruncated && !lines.some((line, later) => later > from && REPLY.test(line) && isButton(later) !== false);
      return { end: isLast && !lines.slice(from + 1, from + 1 + ANSWER_LINES).some((line) => ABOUT_ANSWERS.test(line)) ? at : -1, publishAt };
    }
  }
  return { end: -1 };
}

// Each place where this person wrote these words: { from: the line of the name, start, after }. Twice the same is two places.
export function placesOf({ network, read: { lines, isButton }, author, text }) {
  const wanted = linesOf(text);
  const name = normalName(author);
  const places = [];
  if (!wanted.length || !name) return { wanted, places };
  for (let start = 0; start + wanted.length <= lines.length; start += 1) {
    if (!wanted.every((line, index) => lines[start + index] === line && !isButton(start + index))) continue;
    for (let above = start - 1; above >= Math.max(0, start - MAX_AUTHOR_GAP); above -= 1) {
      if (isNamed(lines[above], name)) { if (places.at(-1)?.from !== above) places.push({ from: above, start, after: start + wanted.length }); break; }
      // Above another comment's own button is another comment.
      if (WITH_REPLY_BUTTON.has(network) && REPLY.test(lines[above]) && isButton(above) !== false) break;
    }
  }
  return { wanted, places };
}

export const no = (code, detail) => ({ ok: false, code, detail });
export const pageRefusal = (network, page, postKey) => {
  if (!isOnNetwork(network, page?.url) || parsePostUrl(network, page.url)?.key !== postKey) return no("otherPage", "The page in front is not this post: waits for a person.");
  // A hole anywhere may be in this very comment. A page that only lacks its end is read as far as it goes.
  return page.hasGap ? no("pagePartial", "Only a part of this page could be read: waits for a person.") : null;
};

// The comment as the page shows it, found from what the agent said of it. around: all of it, from the name to its end, for the safety rules
// and the check model. An end that is not clear waits for a person: what follows could be the rest of the comment.
// -> { ok: true, around, replyAt: the line of its own "Reply" button, publishAt } | { ok: false, code, detail }
// own: our handle. Our name just under the comment may be an answer already given. box: { answer } once our reply box is open under it.
export function readIncoming({ network, page, postKey, author, text, own = "", box = null }) {
  const refused = pageRefusal(network, page, postKey);
  if (refused) return refused;
  const read = linesOn(page);
  const { lines, isButton } = read;
  const { wanted, places } = placesOf({ network, read, author, text });
  if (!places.length) return no("parentUnreadable", "The comment was not found on the page as written: waits for a person.");
  if (places.length > 1) return no("severalAlike", "This person wrote the same words more than once here, and Noyau cannot tell which one to answer: waits for a person.");
  const [{ from, start, after }] = places;
  if (own && SHOWS_CHOSEN_NAMES.has(network) && profilesNamed(network, page, lines[from]).includes(normalName(own))) {
    return { ...no("ownComment", "This comment may be from our own account: waits for a person."), isOwnComment: isSurelyOurs(network, page, lines[from], own) };
  }
  if (CUT.test(wanted.at(-1)) || (lines[after] && CUT.test(lines[after]))) return no("incomingCut", "The page shows only the start of this comment: open it in full, or it waits for a person.");
  const { end, hasAnswers, publishAt = -1 } = endOfComment({ network, page, read, after, box: box && { author, own, answer: box.answer } });
  if (end < 0) return no("incomingEndUnclear", "The page does not show clearly where this comment ends: waits for a person.");
  // The site's own buttons ("Like this comment") are nobody's words. They stay in what the rules read, all the same.
  const left = lines.filter((_line, at) => ((at > from && at < start) || (at >= after && at < end)) && !isButton(at));
  if (left.join(" ").length > MAX_LEFT_OUT_CHARS) return no("incomingPartial", "A part of this comment was left out: waits for a person.");
  // Folded or further down, ours may be among them: nobody is answered twice in public.
  if (hasAnswers) return no("hasAnswers", "This comment already has answers, and ours may be one of them: waits for a person.");
  const below = publishAt < 0 ? end : publishAt + 1;
  if (own && lines.slice(below, below + ANSWER_LINES).some((line) => mayBeOurs(network, page, line, own))) return no("maybeAnswered", "Our account already shows under this comment: waits for a person.");
  const hasReply = WITH_REPLY_BUTTON.has(network);
  // Without a button the line that ends it is read too: if it was a part of the comment after all, the rules have seen it.
  return { ok: true, around: lines.slice(from + 1, hasReply ? end : end + 1).join("\n"), replyAt: hasReply ? end : -1, publishAt };
}

// After the press: the site shows our answer, under our name, just below that very comment. Only this proves that it left.
// The text of a field is never a line of the page, so what is still waiting in the reply box proves nothing here.
export function showsAnswer({ network, page, postKey, author, text, own, answer }) {
  if (pageRefusal(network, page, postKey)) return false;
  const read = linesOn(page);
  const { lines, isButton } = read;
  const { places } = placesOf({ network, read, author, text });
  if (places.length !== 1 || !own) return false;
  const replyAt = lines.findIndex((line, at) => at >= places[0].after && REPLY.test(line) && isButton(at) !== false);
  if (replyAt < 0) return false;
  const expected = new Set([answer, `${mentionOf(author)} ${answer}`].map((line) => oneSpace(line)));
  for (let at = replyAt + 1; at < Math.min(lines.length, replyAt + SENT_LINES); at += 1) {
    if (!isSurelyOurs(network, page, lines[at], own)) {
      // Somebody else's words come first: ours, further down, may be under another comment.
      if (startsWithProfile(network, page, lines[at])) return false;
      // The site's own "Share", just above our name and its date, is not a handle.
      if (!(isButton(at) && isActing(lines[at])) && startsComment({ network, page, lines, at })) return false;
      continue;
    }
    for (let start = at + 1; start <= at + MAX_AUTHOR_GAP; start += 1) {
      for (let end = start + 1; end <= Math.min(lines.length, start + ANSWER_LINES); end += 1) if (expected.has(oneSpace(lines.slice(start, end).join(" ")))) return true;
    }
    return false;
  }
  return false;
}

const isProfileOf = (network, { label, href }, author) => isOnNetwork(network, href) && Boolean(PROFILE_PATH[network]?.test(pathOf(href))) && (isNamed(oneSpace(label), normalName(author)) || normalName(pathOf(href).replace(/^\//, "")) === normalName(author));

// Where to click for the button of one line. A page that names its lines gives the place itself. Noyau for Chrome gives lines and controls
// apart: the same buttons in the same order, and the name just above it is the author's, or nothing is clicked.
// -> { x, y } | null when it is out of view, or when the page does not say which button it is.
export function buttonAt({ network, page, at, author }) {
  if (page.lines) return page.lines[at]?.center || null;
  const { lines } = linesOn(page);
  if (POSTS_IN_BOX.has(network) && !REPLY.test(lines[at] || "")) return postOfReplyBox(network, page, author)?.center || null;
  const controls = page.controls || [];
  const written = lines.flatMap((line, index) => (REPLY.test(line) ? [index] : []));
  const buttons = controls.flatMap(({ label, href }, index) => (!href && REPLY.test(oneSpace(label)) ? [index] : []));
  const order = written.indexOf(at);
  if (order < 0 || written.length !== buttons.length) return null;
  const above = controls.slice(0, buttons[order]).findLast((control) => control.href && isOnNetwork(network, control.href) && PROFILE_PATH[network]?.test(pathOf(control.href)));
  return above && isProfileOf(network, above, author) ? controls[buttons[order]].center : null;
}
