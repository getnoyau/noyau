// SPDX-License-Identifier: AGPL-3.0-only
// For the page of a frame view (browser, no Node): what Noyau asks the page to show.
// onItem(show) calls show(item) when the page starts and each time an item arrives while it is open. item is the string of a
// touched notification, or a voice link: { link, params }, where link is the id declared in contributes.voice.links.
// For a link, show returns (or resolves to) the title of what is now on screen: Noyau then says the page is open. Nothing returned:
// Noyau says the page did not confirm. Returns a function that stops listening.
let counter = 0;

export function onItem(show, { page = globalThis.window } = {}) {
  const waiting = new Map();
  const call = (message) => new Promise((resolve, reject) => {
    const id = `noyau-item-${(counter += 1)}`;
    waiting.set(id, { resolve, reject });
    page.parent.postMessage({ ...message, id }, "*");
  });
  const ask = async () => {
    const item = await call({ type: "noyau:item" });
    if (!item) return;
    const showing = await show(item);
    if (item.link && showing) await call({ type: "noyau:opened", link: item.link, showing: String(showing) });
  };
  const quietly = () => { ask().catch((error) => console.error(error)); };
  const listen = ({ source, data }) => {
    if (source !== page.parent) return;
    if (data?.type === "noyau:item" && data.id === undefined) quietly();
    const pending = data?.type === "noyau:result" ? waiting.get(data.id) : null;
    if (!pending) return;
    waiting.delete(data.id);
    if (data.error) pending.reject(new Error(data.error)); else pending.resolve(data.result);
  };
  page.addEventListener("message", listen);
  quietly();
  return () => page.removeEventListener("message", listen);
}
