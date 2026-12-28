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

// Is this page still the site that was asked for? Its sign-in page counts.
export function isSiteAsked(asked, address) {
  const network = Object.keys(ACCOUNT_READERS).find((id) => isOnNetwork(id, asked));
  return Boolean(network) && (isOnNetwork(network, address) || (network === "youtube" && addressOf({ url: address })?.hostname === "accounts.google.com"));
}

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

// "Follow @acme", "Mute @acme", "Reply to acme": they name the account and do something else than choosing it. In the languages in which the menu itself is recognised.
const ACTION_WORDS = new Set("follow following unfollow followed subscribe subscribed unsubscribe join joined mute unmute block unblock report message mention reply share remove delete hide add log logout sign story suivre suivi suivie suivis abonner abonné abonnée désabonner masquer bloquer débloquer signaler écrire répondre partager retirer supprimer ajouter déconnecter déconnexion seguir siguiendo suscribirse suscrito silenciar bloquear desbloquear denunciar reportar mensaje responder compartir eliminar quitar agregar añadir cerrar historia folgen folge gefolgt entfolgen abonnieren abonniert stummschalten blockieren melden nachricht antworten teilen entfernen löschen hinzufügen abmelden".split(" "));
const isAction = (words) => words.some((word) => ACTION_WORDS.has(word.toLowerCase()));
const labelOf = (control) => String(control.label || "").trim();
export const labelsOf = (page) => new Set((page.controls || []).map(labelOf));

// The controls that can belong to the open menu. inMenu: the reader saw it inside a menu or a dialog. When no control says so,
// only one that was not there before the menu opened, and never a link: the timeline behind is still loading.
function menuControls(network, page, before) {
  const controls = page.controls || [];
  const { switcher } = ACCOUNT_READERS[network];
  const url = addressOf(page);
  if (!switcher || !url || !isOnNetwork(network, page.url)) return [];
  // A page of its own: anywhere else, a name is only somebody the site suggests.
  if (!switcher.opens) return url.pathname.replace(/\/$/, "") === new URL(switcher.url).pathname.replace(/\/$/, "") ? controls : [];
  const inside = controls.filter((control) => control.inMenu === true);
  if (!inside.length && !before) return [];
  return (inside.length ? inside : controls.filter((control) => !before.has(labelOf(control)))).filter((control) => !control.href && control.tag !== "a");
}

// The one control of the site's switcher that chooses this exact account, or null: two that could be it, or one that names several accounts, choose nothing.
// before: the labels the page showed before the menu opened.
export function switcherControl(network, page, handle, before = null) {
  const found = menuControls(network, page, before).filter((control) => {
    const words = labelOf(control).split(/[\s,;()|•·‧]+/).filter(Boolean);
    if (network === "instagram") return isSameName(network, words[0], handle) && !isAction(words.slice(1));
    const names = words.filter((word) => /^@./.test(word)).map((word) => word.replace(/[.:]+$/, ""));
    return names.length === 1 && isSameName(network, names[0], handle) && !isAction(words.filter((word) => !word.startsWith("@")));
  });
  return found.length === 1 ? found[0] : null;
}

// Is the project's account there to choose? Never read in the text of the page, where anybody can write a name.
export function isInSwitcher(network, page, handle, before = null) {
  if (network !== "facebook") return Boolean(switcherControl(network, page, handle, before));
  // Facebook shows the display names of the pages: only their address says which one it is.
  return menuControls(network, page, before).some((control) => { try { const url = new URL(control.href); return isOn(url, ACCOUNT_READERS.facebook.hosts) && isSameName(network, META_NAME(url), handle); } catch { return false; } });
}

// The account the agent acts with, read on the post itself: only the site's own menu says it, never the address or the author of the post.
const ON_POST = { x: [fromProfileLink(X_NAME), xMenuName], instagram: [fromProfileLink(META_NAME)], tiktok: [fromProfileLink(atPath)], threads: [fromProfileLink(atPath)] };
export const showsAccountOnPost = (network) => Boolean(ON_POST[network]);
export function readAccountOnPost(network, page) {
  if (page.captcha || !isOnNetwork(network, page.url)) return { state: "unreadable" };
  if (LOGIN_PATH.test(addressOf(page).pathname)) return { state: "signedOut" };
  const known = { url: page.url, text: String(page.text || ""), controls: page.controls || [] };
  const names = (ON_POST[network] || []).map((find) => find(known)).filter(Boolean);
  return names.length && names.every((name) => isSameName(network, name, names[0])) ? { state: "signedIn", handle: names[0] } : { state: "unreadable" };
}
