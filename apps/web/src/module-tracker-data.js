// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";
import { noyauConfirm } from "./dialog-host.jsx";
import { createSaveQueue } from "./module-tracker-saves.js";
import { sortItems } from "./module-tracker-items.js";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { topLayer } from "./overlay-layers.js";

// The queues outlive the view: a save still on its way, or refused, is found again when the module is opened again.
const queues = new Map();
function queueOf(base, api, config) {
  const known = queues.get(base) || {};
  queues.set(base, known);
  known.api = api;
  known.typed = new Set(config.fields.filter((field) => field.type === "text" || field.type === "longtext").map((field) => field.id));
  known.queue ||= createSaveQueue(
    async (id, values) => (await known.api(`${base}/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(values) })).item,
    (values) => Object.fromEntries(Object.entries(values).filter(([field]) => known.typed.has(field))),
  );
  return known.queue;
}

// Items of a module tracker and every change made to them, shared by its views.
export function useTracker(module, api) {
  const config = module.tracker;
  const base = `/api/modules/${encodeURIComponent(module.id)}/tracker`;
  const queue = queueOf(base, api, config);
  const [items, setItems] = useState(null);
  const [tags, setTags] = useState({});
  const [error, setError] = useState("");
  const [unsaved, setUnsaved] = useState(() => queue.failedIds());
  const [attempt, setAttempt] = useState(0);
  const withPending = (item) => ({ ...item, ...queue.pending(item.id) });
  // An item deleted elsewhere stays as long as it holds text that could not be saved.
  const refresh = (fresh) => setItems((current) => [...fresh.map(withPending), ...(current || []).filter((item) => queue.failedIds().includes(item.id) && !fresh.some((entry) => entry.id === item.id))]);

  useEffect(() => {
    let alive = true;
    const stop = queue.subscribe(({ id, item, error: failure }) => {
      setUnsaved(queue.failedIds());
      if (item) { setItems((current) => current && current.map((entry) => entry.id === id ? withPending(item) : entry)); return; }
      setError(failure.message);
      api(base).then((data) => alive && refresh(data.items || []), () => {});
    });
    setError("");
    queue.settled().then(() => api(base)).then((data) => { if (!alive) return; refresh(data.items || []); setTags(data.tags || {}); }, (failure) => alive && setError(failure.message));
    return () => { alive = false; stop(); };
  }, [base, attempt]);

  async function run(work) {
    setError("");
    try { return await work(); } catch (failure) { setError(failure.message); return null; }
  }
  async function create(values) {
    const data = await run(() => api(`${base}/items`, { method: "POST", body: JSON.stringify(values) }));
    if (data?.item) setItems((current) => [...(current || []), data.item]);
    return data?.item || null;
  }
  function patch(id, values) {
    setError("");
    setItems((current) => current && current.map((item) => item.id === id ? { ...item, ...values } : item));
    return queue.save(id, values);
  }
  async function remove(item) {
    if (!await noyauConfirm(tr("module.deleteCannotUndone", item[config.titleField] || ""), { tone: "danger", confirmLabel: tr("common.delete") })) return false;
    const data = await run(() => api(`${base}/items/${encodeURIComponent(item.id)}`, { method: "DELETE" }));
    if (!data) return false;
    queue.forget(item.id);
    setUnsaved(queue.failedIds());
    setItems((current) => current.filter((entry) => entry.id !== item.id));
    return true;
  }
  async function saveTags(fieldId, list) {
    setTags((current) => ({ ...current, [fieldId]: list }));
    const data = await run(() => api(`${base}/tags/${encodeURIComponent(fieldId)}`, { method: "PUT", body: JSON.stringify({ tags: list }) }));
    if (data?.tags) setTags(data.tags);
  }
  async function uploadImage(id, fieldId, file) {
    const body = new FormData();
    body.append("image", file);
    const data = await run(() => api(`${base}/items/${encodeURIComponent(id)}/image/${encodeURIComponent(fieldId)}`, { method: "POST", body }));
    if (data?.item) setItems((current) => current.map((item) => item.id === id ? withPending(data.item) : item));
  }
  return {
    config, items, setItems, error, unsaved, create, patch, remove, uploadImage,
    reload: () => setAttempt((count) => count + 1),
    retry: () => { setError(""); queue.retry(); },
    saveOrder: (ids) => run(() => api(`${base}/order`, { method: "PUT", body: JSON.stringify({ ids }) })),
    tagProps: { tags, onTags: saveTags },
    imageSrc: (item, field) => item[field.id] ? `${base}/items/${encodeURIComponent(item.id)}/image/${encodeURIComponent(field.id)}?v=${encodeURIComponent(item.updatedAt || "")}` : "",
  };
}

// Drag to reorder the direct [data-id] children of the list: smooth midpoint math on the window so dragging spans the whole list without jumps or sticking.
export function useRowDrag(listRef, { config, items, setItems, saveOrder }) {
  const [dragging, setDragging] = useState(null);
  const dragRef = useRef(null);
  function startDrag(event, id) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(id);

    const initialOrder = sortItems(config, items).active.map((item) => item.id);
    dragRef.current = {
      id,
      order: [...initialOrder],
      initialOrder,
    };

    const move = (moveEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      moveEvent.preventDefault();

      const rows = [...(listRef.current?.querySelectorAll(":scope > [data-id]") || [])];
      const otherRows = rows.filter((node) => node.dataset.id && node.dataset.id !== drag.id);
      if (!otherRows.length) return;

      let targetIndex = 0;
      for (const node of otherRows) {
        const box = node.getBoundingClientRect();
        const midY = box.top + box.height / 2;
        if (moveEvent.clientY > midY) targetIndex++;
      }

      const otherShownIds = otherRows.map((node) => node.dataset.id);
      const targetId = otherShownIds[targetIndex] || null;

      const without = drag.order.filter((entry) => entry !== drag.id);
      let nextOrder;
      if (targetId) {
        const insertAt = without.indexOf(targetId);
        nextOrder = [...without.slice(0, insertAt), drag.id, ...without.slice(insertAt)];
      } else {
        const lastShownId = otherShownIds[otherShownIds.length - 1];
        const lastIndex = without.indexOf(lastShownId);
        nextOrder = lastIndex >= 0
          ? [...without.slice(0, lastIndex + 1), drag.id, ...without.slice(lastIndex + 1)]
          : [...without, drag.id];
      }

      if (nextOrder.join() === drag.order.join()) return;
      drag.order = nextOrder;
      setItems((current) => current ? current.map((item) => nextOrder.includes(item.id) ? { ...item, position: nextOrder.indexOf(item.id) } : item) : current);
    };

    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      const drag = dragRef.current;
      dragRef.current = null;
      setDragging(null);
      if (drag && drag.order.join() !== drag.initialOrder.join()) {
        saveOrder(drag.order);
      }
    };

    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }
  return [dragging, startDrag];
}

export function useMedia(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

// Closes an open item on Escape, and on the phone's back when it covers the page.
export function useClosing(open, sheet, close) {
  const latest = useRef(close);
  latest.current = close;
  useBackLayer(sheet && open, () => latest.current());
  useEffect(() => {
    if (!open) return undefined;
    // Escape belongs first to what is open above the item: image viewer, full-screen script, tag menu, dialog.
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || topLayer()) return;
      if (document.querySelector(".ny-lightbox, .tracker-script.full") || event.target.closest?.(".tracker-tag-menu")) return;
      event.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
}
