// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";
import "./thread-minimap.css";

const RAIL = 14;
const MIN_PROMPTS = 3;

// Mini-carte du fil, au bord droit : un trait par message (demandes en vert), la fenêtre visible, clic pour y aller.
// Aide à la souris seulement : le panneau Demandes et la recherche restent les chemins au clavier.
export function ThreadMinimap({ feed, count }) {
  const [map, setMap] = useState(null);
  const shape = useRef({ height: 0, children: 0 });
  useEffect(() => {
    const el = feed.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let frame = 0;
    const measure = () => {
      const total = el.scrollHeight;
      if (total <= el.clientHeight * 1.5) { setMap(null); shape.current = { height: 0, children: 0 }; return; }
      const box = { left: el.offsetLeft + el.clientWidth - RAIL - 6, top: el.offsetTop + 10, height: el.clientHeight - 20 };
      const thumb = { top: el.scrollTop / total, size: el.clientHeight / total };
      setMap((old) => {
        const moved = !old || shape.current.height !== total || shape.current.children !== el.childElementCount || old.box.left !== box.left || old.box.height !== box.height;
        if (!moved) return { ...old, thumb };
        shape.current = { height: total, children: el.childElementCount };
        const origin = el.getBoundingClientRect().top - el.scrollTop;
        const marks = [...el.querySelectorAll(":scope > article.agent-chat-message[data-chat-id]")].map((node) => {
          const rect = node.getBoundingClientRect();
          return {
            id: node.dataset.chatId,
            user: node.classList.contains("user"),
            top: (rect.top - origin) / total,
            size: rect.height / total,
            text: (node.querySelector(".agent-chat-bubble")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 90),
          };
        });
        if (marks.filter((mark) => mark.user).length < MIN_PROMPTS) return null;
        return { box, thumb, marks };
      });
    };
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    later();
    el.addEventListener("scroll", later, { passive: true });
    const resize = new ResizeObserver(() => { shape.current = { height: 0, children: 0 }; later(); });
    resize.observe(el);
    const mutation = new MutationObserver(later);
    mutation.observe(el, { childList: true });
    return () => { cancelAnimationFrame(frame); el.removeEventListener("scroll", later); resize.disconnect(); mutation.disconnect(); };
  }, [feed]);
  useEffect(() => { shape.current = { height: 0, children: 0 }; feed.current?.dispatchEvent(new Event("scroll")); }, [count, feed]);
  if (!map) return null;
  const goTo = (ratio) => { const el = feed.current; if (el) el.scrollTo({ top: Math.max(0, ratio * el.scrollHeight - el.clientHeight / 3), behavior: "smooth" }); };
  const railClick = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    goTo((event.clientY - rect.top) / rect.height);
  };
  return <div className="ny-minimap" aria-hidden="true" style={{ left: map.box.left, top: map.box.top, height: map.box.height, width: RAIL }} onClick={railClick} title={tr("threads.threadMinimap")}>
    <span className="ny-minimap-thumb" style={{ top: `${map.thumb.top * 100}%`, height: `${Math.max(map.thumb.size * 100, 3)}%` }}/>
    {map.marks.map((mark) => <button
      type="button" tabIndex={-1} key={mark.id}
      className={`ny-minimap-mark${mark.user ? " user" : ""}`}
      style={{ top: `${mark.top * 100}%`, height: mark.user ? undefined : `${Math.max(mark.size * 100, .6)}%` }}
      title={mark.text ? `${mark.user ? tr("common.you") : tr("common.assistant")} · ${mark.text}` : undefined}
      onClick={(event) => { event.stopPropagation(); goTo(mark.top); }}
    />)}
  </div>;
}
