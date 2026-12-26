// SPDX-License-Identifier: AGPL-3.0-only
// Which account a site shows as signed in, read from a page (address, controls, text). Pure: a page never tells what to do.
// Each site has an address of its own that leads to the signed-in account; an unclear page is "unreadable", never a guess.
import { isSameName } from "./comment-rules.js";

const PROFILE_LABEL = /^(?:my |your |mon |mi |mein )?(?:profile|profil|perfil|profilo)$/i;
const LOGIN_PATH = /^\/(?:login|log-in|signin|sign-in|authwall|uas\/login|accounts\/login|checkpoint|i\/flow\/login|account\/login)(?:[/?.]|$)/i;
const LOGIN_LABEL = /^(?:log in|log in to .+|sign in|se connecter|connexion|iniciar sesión|anmelden|einloggen)$/i;
const RESERVED = new Set(["me", "home", "home.php", "login", "login.php", "profile", "profile.php", "explore", "feed", "foryou", "following", "pages", "watch", "settings", "account", "accounts", "search", "notifications", "messages", "i", "unknown"]);

const namePart = (value) => { try { return decodeURIComponent(value); } catch { return ""; } };
const pathName = (pattern) => (url) => {
  const name = namePart(pattern.exec(url.pathname)?.[1] || "");
  return name && !RESERVED.has(name.toLowerCase()) ? name : "";
};
const atPath = pathName(/^\/@([\w.-]{1,60})(?:\/|$)/);
const unique = (names) => { const found = [...new Set(names.map((name) => name.toLowerCase()))]; return found.length === 1 ? names[0] : ""; };

// The site's own link to "my profile": its address holds the account name.
const fromProfileLink = (nameOf) => (page) => unique(page.controls.filter((control) => control.href && PROFILE_LABEL.test(String(control.label).trim())).flatMap((control) => {
  try { return [nameOf(new URL(control.href))].filter(Boolean); } catch { return []; }
}));
// X's own account menu, never another button that ends with somebody's name ("Follow @someone").
const X_MENU = /^(?:account menu|menu du compte|menú de la cuenta|kontomenü)\b/i;
const xMenuName = (page) => unique(page.controls.filter((control) => control.tag === "button" && X_MENU.test(String(control.label).trim())).map((control) => /^[^@]*@(\w{1,15})$/.exec(String(control.label).trim())?.[1] || ""));
// A screen gives names without addresses: the label must hold exactly one account, on a page that shows no other person's.
const fromLabels = (pattern) => (page) => unique(page.controls.map((control) => pattern.exec(String(control.label).trim())?.slice(1).find(Boolean)).filter(Boolean));

const X_NAME = pathName(/^\/(\w{1,15})\/?$/);
const META_NAME = pathName(/^\/([\w.]{1,40})\/?$/);

export const ACCOUNT_READERS = {
  reddit: { url: "https://www.reddit.com/user/me/", hosts: ["reddit.com"], own: [(_page, url) => pathName(/^\/(?:user|u)\/([\w-]{3,20})(?:\/|$)/)(url)] },
  facebook: {
    url: "https://www.facebook.com/me", hosts: ["facebook.com"],
    own: [(_page, url) => (url.pathname === "/profile.php" ? /^\d+$/.exec(url.searchParams.get("id") || "")?.[0] || "" : pathName(/^\/([\w.-]{2,80})\/?$/)(url))],
    switcher: { url: "https://www.facebook.com/pages/?category=your_pages" },
  },
  linkedin: { url: "https://www.linkedin.com/in/me/", hosts: ["linkedin.com"], own: [(_page, url) => pathName(/^\/in\/([^/]{2,100})(?:\/|$)/)(url)] },
  tiktok: { url: "https://www.tiktok.com/profile", hosts: ["tiktok.com"], own: [(_page, url) => atPath(url), fromProfileLink(atPath)] },
  youtube: {
    url: "https://www.youtube.com/profile", hosts: ["youtube.com"],
    own: [(_page, url) => atPath(url), (page, url) => (/^\/channel\/UC/.test(url.pathname) ? unique([...page.text.matchAll(/(?:^|\s)@([\w.-]{3,30})\s*[•·‧]/g)].map((match) => match[1])) : "")],
    switcher: { url: "https://www.youtube.com/channel_switcher" },
  },
  x: {
    url: "https://x.com/home", hosts: ["x.com", "twitter.com"],
    own: [fromProfileLink(X_NAME), xMenuName],
    switcher: { opens: () => (label) => X_MENU.test(label) },
  },
  instagram: {
    url: "https://www.instagram.com/accounts/edit/", hosts: ["instagram.com"],
    own: [fromProfileLink(META_NAME), fromLabels(/^(?:([\w.]{1,30})['’]s profile picture|photo de profil de ([\w.]{1,30})|foto del perfil de ([\w.]{1,30})|profilbild von ([\w.]{1,30}))$/i)],
    switcher: { url: "https://www.instagram.com/", opens: () => (label) => /^(?:switch|switch accounts?|basculer|changer de compte|cambiar|cambiar de cuenta|wechseln|konto wechseln)$/i.test(label) },
  },
  threads: { url: "https://www.threads.com/", hosts: ["threads.com", "threads.net"], own: [fromProfileLink(atPath)] },
};

const addressOf = (page) => { try { return new URL(page.url); } catch { return null; } };
const isOn = (url, hosts) => hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
export const isOnNetwork = (network, address) => { const url = addressOf({ url: address }); return Boolean(url && ACCOUNT_READERS[network] && isOn(url, ACCOUNT_READERS[network].hosts)); };

// -> { state: "signedIn", handle } | { state: "signedOut" } | { state: "unreadable" }
export function readOwnAccount(network, page) {
  const reader = ACCOUNT_READERS[network];
  const url = addressOf(page);
  if (!url) return { state: "unreadable" };
  if (url.hostname === "accounts.google.com" && network === "youtube") return { state: "signedOut" };
  if (!isOn(url, reader.hosts)) return { state: "unreadable" };
  if (LOGIN_PATH.test(url.pathname)) return { state: "signedOut" };
  const known = { url: page.url, text: String(page.text || ""), controls: page.controls || [] };
  for (const find of reader.own) {
    const handle = find(known, url);
    if (handle) return { state: "signedIn", handle };
  }
  return known.controls.some((control) => LOGIN_LABEL.test(String(control.label || "").trim())) ? { state: "signedOut" } : { state: "unreadable" };
}

// The exact account on the page of the site's own switcher: a longer, a similar or a display name does not count.
export function isInSwitcher(network, page, handle) {
  const controls = page.controls || [];
  // Facebook shows the display names of the pages: only their address says which one it is.
  if (network === "facebook") {
    return controls.some((control) => { try { const url = new URL(control.href); return isOn(url, ACCOUNT_READERS.facebook.hosts) && isSameName(network, META_NAME(url), handle); } catch { return false; } });
  }
  if (network === "instagram") return controls.some((control) => isSameName(network, String(control.label || "").trim().split(/\s/)[0], handle));
  const words = [page.text, ...controls.map((control) => control.label)].flatMap((text) => String(text || "").split(/[\s,;()|•·‧]+/));
  return words.some((word) => /^@./.test(word) && isSameName(network, word.replace(/[.:]+$/, ""), handle));
}

// The one control of the site's switcher that chooses this exact account, or null: two that could be it, or one that names several accounts, choose nothing.
export function switcherControl(network, page, handle) {
  const found = (page.controls || []).filter((control) => {
    const label = String(control.label || "").trim();
    if (network === "instagram") return isSameName(network, label.split(/\s/)[0], handle);
    const names = label.split(/[\s,;()|•·‧]+/).filter((word) => /^@./.test(word)).map((word) => word.replace(/[.:]+$/, ""));
    return names.length === 1 && isSameName(network, names[0], handle);
  });
  return found.length === 1 ? found[0] : null;
}

// The account the agent acts with, read on the post itself: only the site's own menu says it, never the address or the author of the post.
const ON_POST = { x: [fromProfileLink(X_NAME), xMenuName], instagram: [fromProfileLink(META_NAME)], tiktok: [fromProfileLink(atPath)], threads: [fromProfileLink(atPath)] };
export function readAccountOnPost(network, page) {
  if (page.captcha || !isOnNetwork(network, page.url)) return { state: "unreadable" };
  if (LOGIN_PATH.test(addressOf(page).pathname)) return { state: "signedOut" };
  const known = { url: page.url, text: String(page.text || ""), controls: page.controls || [] };
  const names = (ON_POST[network] || []).map((find) => find(known)).filter(Boolean);
  return names.length && names.every((name) => isSameName(network, name, names[0])) ? { state: "signedIn", handle: names[0] } : { state: "unreadable" };
}
