// SPDX-License-Identifier: AGPL-3.0-only
// The item a notification opens in a plugin page (/?view=plugin:<id>/<view>&item=<item>). It waits here until the page
// takes it, once: the page may still be loading, and reloading Noyau later must not open the item again.
const ITEM_MAX = 200;
export const FRAME_ITEM_EVENT = "noyau:plugin-item";
let waiting = null;
// The voice link each view took last and has not confirmed yet: view -> opening id (kept from the page).
const unconfirmed = new Map();

const cleanParams = (params) => Object.fromEntries(Object.entries(params && typeof params === "object" ? params : {}).filter(([, value]) => ["string", "number"].includes(typeof value)).slice(0, 12).map(([key, value]) => [key, typeof value === "string" ? value.slice(0, ITEM_MAX) : value]));

// voice: a link of the assistant, { link, params, opening }. The page then reads { link, params } instead of a string item:
// link is the id its manifest declares, so a link without any param still says where to go.
export function openFrameItem(view, item, voice = null) {
  if ((!item && !voice?.link) || !/^plugin:[a-z0-9-]+\/[a-z0-9-]+$/.test(view || "")) return;
  waiting = { view, item: item ? String(item).slice(0, ITEM_MAX) : null, voice: voice?.link ? { link: String(voice.link).slice(0, ITEM_MAX), params: cleanParams(voice.params), opening: voice.opening || null } : null };
  window.dispatchEvent(new CustomEvent(FRAME_ITEM_EVENT, { detail: { view } }));
}

export function takeFrameItem(view) {
  const url = new URL(location.href);
  const atAddress = url.searchParams.get("view") === view ? url.searchParams.get("item") : null;
  const mine = waiting?.view === view ? waiting : null;
  const item = mine ? mine.item : atAddress?.slice(0, ITEM_MAX) || null;
  if (mine) waiting = null;
  if (atAddress) {
    url.searchParams.delete("item");
    history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }
  if (!mine?.voice) return item;
  if (mine.voice.opening) unconfirmed.set(view, mine.voice.opening);
  return { link: mine.voice.link, params: mine.voice.params };
}

// The opening a view still has to confirm; `done` forgets it, so a page confirms a link once.
export function frameOpening(view, { done = false } = {}) {
  const opening = unconfirmed.get(view) || null;
  if (done) unconfirmed.delete(view);
  return opening;
}
