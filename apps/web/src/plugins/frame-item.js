// SPDX-License-Identifier: AGPL-3.0-only
// The item a notification opens in a plugin page (/?view=plugin:<id>/<view>&item=<item>). It waits here until the page
// takes it, once: the page may still be loading, and reloading Noyau later must not open the item again.
const ITEM_MAX = 200;
export const FRAME_ITEM_EVENT = "noyau:plugin-item";
let waiting = null;

export function openFrameItem(view, item) {
  if (!item || !/^plugin:[a-z0-9-]+\/[a-z0-9-]+$/.test(view || "")) return;
  waiting = { view, item: String(item).slice(0, ITEM_MAX) };
  window.dispatchEvent(new CustomEvent(FRAME_ITEM_EVENT, { detail: { view } }));
}

export function takeFrameItem(view) {
  const url = new URL(location.href);
  const atAddress = url.searchParams.get("view") === view ? url.searchParams.get("item") : null;
  const item = waiting?.view === view ? waiting.item : atAddress?.slice(0, ITEM_MAX) || null;
  if (waiting?.view === view) waiting = null;
  if (atAddress) {
    url.searchParams.delete("item");
    history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }
  return item;
}
