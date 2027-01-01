// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Networks the "useful comments" playbook writes for: what each one's rules allow (docs/spec-comment-playbook.md).
// Read by the server, which refuses everything else, and by the interface, which only shows it.

export const COMMENT_MODES = ["copy", "tap", "auto", "browser", "browserAuto"];
// Modes with a working path behind them. A network's other modes appear once their sender is shipped.
export const READY_COMMENT_MODES = ["copy", "tap", "auto", "browser", "browserAuto"];

// modes = offered for comments on other accounts' posts; ownModes = offered for answers under our own posts (LinkedIn stays by hand).
// Every network starts on "copy" for others' posts.
export const COMMENT_NETWORKS = {
  youtube: { label: "YouTube", modes: ["copy", "tap", "auto", "browser", "browserAuto"], ownModes: ["copy", "tap", "auto", "browserAuto"], maxTextLength: 600 },
  threads: { label: "Threads", modes: ["copy", "browser", "browserAuto"], ownModes: ["copy", "tap", "auto", "browserAuto"], maxTextLength: 500 },
  instagram: { label: "Instagram", modes: ["copy", "browser", "browserAuto"], ownModes: ["copy", "tap", "auto", "browserAuto"], maxTextLength: 600 },
  facebook: { label: "Facebook", modes: ["copy", "browser", "browserAuto"], ownModes: ["copy", "tap", "auto"], maxTextLength: 600 },
  tiktok: { label: "TikTok", modes: ["copy", "browser", "browserAuto"], ownModes: ["copy", "tap", "auto", "browserAuto"], maxTextLength: 150 },
  x: { label: "X", modes: ["copy", "browser", "browserAuto"], ownModes: ["copy"], maxTextLength: 280 },
  linkedin: { label: "LinkedIn", modes: ["copy", "browserAuto"], ownModes: [], maxTextLength: 600 },
  // Never automatic: Reddit only lets an approved, registered and labelled app act by itself (Responsible Builder Policy).
  reddit: { label: "Reddit", modes: ["copy"], ownModes: ["copy"], maxTextLength: 1000, hasCommunities: true },
};

// Sites whose own menu switches between accounts, channels or pages already signed in. On the others Noyau never switches:
// LinkedIn picks the page inside each comment box, Threads follows Instagram, and TikTok and Reddit have no switcher to rely on.
export const SITE_SWITCHERS = new Set(["instagram", "x", "youtube", "facebook"]);
// Where Noyau can choose the project's account in that menu and prove it afterwards. Facebook's list only opens the page: the person switches there.
export const AUTO_SWITCHERS = new Set(["instagram", "x", "youtube"]);

// Where the profile page of an account lists its posts with their exact address: Noyau can prove there that a post is the project's own.
// and the reply button of one comment. Never Facebook, which gives one post several addresses, nor
// X, LinkedIn and Reddit, whose rules leave these answers to a person.
export const OWN_ON_COMPUTER = new Set(["youtube", "instagram", "tiktok", "threads"]);
// Where each comment has a page of its own, and its answer is written in a window over it: only a reader that tells the two apart can do it.
export const OWN_ON_COMMENT_PAGE = new Set(["threads"]);

// The person's own number is the only daily limit. These are what it starts from, and the number above which the page gives advice.
export const defaultDailyMax = (network) => (network === "reddit" ? 1 : 2);
export const adviceDailyMax = (network) => (network === "reddit" ? 1 : 3);
export const OWN_ANSWER_DEFAULT = 20;
export const OWN_ANSWER_ADVICE = 50;
export const COMMENT_SPACING_MS = 30 * 60_000;
// What the spacing lets through in 24 hours, whatever the number asked for.
export const MOST_BY_SPACING = 86_400_000 / COMMENT_SPACING_MS;
// Modes in which a comment leaves, or is typed on the site, without the person's own click in Noyau: each needs a consent given in Noyau.
export const CONSENT_MODES = ["auto", "browser", "browserAuto"];

const id = (pattern) => (url) => url.pathname.match(pattern)?.[1] || null;
const fromQuery = (name) => (url) => (/^[\w-]+$/.test(url.searchParams.get(name) || "") ? url.searchParams.get(name) : null);

// Per network: its hosts and the ways its addresses name one post.
const POST_ADDRESSES = {
  youtube: { hosts: ["youtube.com", "youtu.be"], ids: [(url) => (url.pathname === "/watch" ? fromQuery("v")(url) : null), id(/^\/shorts\/([\w-]+)/), (url) => (url.hostname === "youtu.be" ? id(/^\/([\w-]+)/)(url) : null)], open: (key) => `https://www.youtube.com/watch?v=${key}` },
  threads: { hosts: ["threads.net", "threads.com"], ids: [id(/^\/@[^/]+\/post\/([\w-]+)/)] },
  instagram: { hosts: ["instagram.com"], ids: [id(/^\/(?:[\w.]+\/)?(?:p|reels?)\/([\w-]+)/)] },
  facebook: { hosts: ["facebook.com"], ids: [id(/\/posts\/(?:[^/]+\/)?(\w+)\/?$/), id(/^\/reel\/(\d+)/), id(/\/videos\/(?:[^/]+\/)?(\d+)/), (url) => (/^\/(?:permalink|story)\.php$/.test(url.pathname) ? fromQuery("story_fbid")(url) : null), (url) => (/^\/watch\/?$/.test(url.pathname) ? fromQuery("v")(url) : null)], keepQuery: ["story_fbid", "id", "v"] },
  tiktok: { hosts: ["tiktok.com"], ids: [id(/^\/@[^/]+\/(?:video|photo)\/(\d+)/)] },
  x: { hosts: ["x.com", "twitter.com"], ids: [id(/^\/\w+\/status\/(\d+)/)] },
  linkedin: { hosts: ["linkedin.com"], ids: [id(/^\/feed\/update\/urn:li:(?:activity|share|ugcPost):(\d+)/), id(/^\/posts\/.*?-(\d{15,})/)] },
  reddit: { hosts: ["reddit.com"], ids: [id(/^\/r\/\w+\/comments\/(\w+)/)] },
};

const isHost = (hostname, allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`);

// { key, url, community } for the address of one post on that network, else null. The key is the same for every form of the address.
export function parsePostUrl(network, value) {
  const rule = Object.hasOwn(POST_ADDRESSES, network) ? POST_ADDRESSES[network] : null;
  let url;
  try { url = new URL(String(value || "")); } catch { return null; }
  if (!rule || url.protocol !== "https:" || url.port || url.username || url.password || !rule.hosts.some((host) => isHost(url.hostname, host))) return null;
  const key = rule.ids.map((read) => read(url)).find(Boolean);
  if (!key) return null;
  const community = network === "reddit" ? url.pathname.match(/^\/r\/(\w+)/)[1].toLowerCase() : null;
  if (rule.open) return { key, url: rule.open(key), community };
  // Tracking parameters go: the address a person opens names the post and nothing else.
  for (const name of [...url.searchParams.keys()]) if (!rule.keepQuery?.includes(name)) url.searchParams.delete(name);
  url.hash = "";
  return { key, url: url.toString(), community };
}

/** Sites where a comment is read or posted, by network; subdomains included. */
export const NETWORK_HOSTS = {
  youtube: ["youtube.com", "youtu.be"],
  threads: ["threads.net", "threads.com"],
  instagram: ["instagram.com"],
  facebook: ["facebook.com"],
  tiktok: ["tiktok.com"],
  x: ["x.com", "twitter.com"],
};
// Reddit has no sender and LinkedIn's picks its page itself: neither goes through the send guard above.
const POST_HOSTS = [...Object.values(NETWORK_HOSTS).flat(), "reddit.com", "linkedin.com"];

/** @param {string} host */
export const isPostHost = (host) => POST_HOSTS.some((site) => host === site || host.endsWith(`.${site}`));
