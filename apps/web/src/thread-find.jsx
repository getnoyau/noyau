// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

const MAX_MATCHES = 500;
const highlights = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined";

// Occurrences du texte cherché dans le fil, sous forme de plages (surlignées sans toucher au DOM de React).
function findRanges(root, query) {
  if (!root || !query) return [];
  const needle = query.toLocaleLowerCase();
  const ranges = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest("textarea, input, script, style, .thread-find, button:not(.tool-row-main, .tool-group-head, .agent-chat-exchange-marker)") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node && ranges.length < MAX_MATCHES; node = walker.nextNode()) {
    const text = node.nodeValue.toLocaleLowerCase();
    for (let index = text.indexOf(needle); index >= 0 && ranges.length < MAX_MATCHES; index = text.indexOf(needle, index + needle.length)) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

function paint(ranges, current) {
  if (!highlights) return;
  CSS.highlights.set("thread-find", new Highlight(...ranges));
  if (ranges[current]) CSS.highlights.set("thread-find-current", new Highlight(ranges[current])); else CSS.highlights.delete("thread-find-current");
}

function clearPaint() { if (highlights) { CSS.highlights.delete("thread-find"); CSS.highlights.delete("thread-find-current"); } }

// Ctrl+F (ou Cmd+F) dans la conversation : barre de recherche, Entrée / Maj+Entrée pour passer d'une occurrence à l'autre.
export function ThreadFind({ scope, feed, open, onOpenChange }) {
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(0);
  const [current, setCurrent] = useState(0);
  const field = useRef(null);
  const ranges = useRef([]);
  const currentRef = useRef(0);
  currentRef.current = current;

  useEffect(() => {
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "f") return;
      const section = scope.current;
      if (!section || !section.isConnected || section.getClientRects().length === 0) return;
      const active = document.activeElement;
      if (active && active !== document.body && !section.contains(active)) return;
      event.preventDefault();
      onOpenChange(true);
      requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scope, onOpenChange]);

  // Recalcule à chaque frappe et quand le fil change (nouveaux messages, groupes dépliés).
  useEffect(() => {
    if (!open) { clearPaint(); ranges.current = []; return undefined; }
    let timer = 0;
    const run = (keepPosition) => {
      ranges.current = findRanges(feed.current, query.trim());
      const next = keepPosition ? Math.min(currentRef.current, Math.max(0, ranges.current.length - 1)) : 0;
      setCount(ranges.current.length);
      setCurrent(next);
      paint(ranges.current, next);
      if (!keepPosition) ranges.current[next]?.startContainer.parentElement?.scrollIntoView({ block: "center" });
    };
    timer = setTimeout(() => run(false), 80);
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => run(true), 200); });
    if (feed.current) observer.observe(feed.current, { childList: true, subtree: true, characterData: true });
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [open, query, feed]);

  useEffect(() => () => clearPaint(), []);

  const move = (step) => {
    const total = ranges.current.length;
    if (!total) return;
    const next = (currentRef.current + step + total) % total;
    setCurrent(next);
    paint(ranges.current, next);
    ranges.current[next].startContainer.parentElement?.scrollIntoView({ block: "center" });
  };
  const close = () => { onOpenChange(false); setQuery(""); };

  if (!open) return null;
  return <div className="thread-find" role="search">
    <AppIcon name="search" size={14}/>
    <input ref={field} type="search" value={query} placeholder={tr("common.searchConversation")} aria-label={tr("common.searchConversation")}
      onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
        else if (event.key === "Escape") { event.preventDefault(); close(); }
      }}/>
    <span className="thread-find-count" aria-live="polite">{query.trim() ? (count ? tr("common.of", current + 1, count >= MAX_MATCHES ? `${MAX_MATCHES}+` : count) : tr("common.noResults")) : ""}</span>
    <button type="button" onClick={() => move(-1)} disabled={!count} aria-label={tr("threads.previousMatchOccurrence")} title={tr("threads.previousMatchShiftEnter")}>↑</button>
    <button type="button" onClick={() => move(1)} disabled={!count} aria-label={tr("threads.nextMatchOccurrence")} title={tr("threads.nextMatchEnter")}>↓</button>
    <button type="button" className="thread-find-close" onClick={close} aria-label={tr("threads.closeSearch")} title={tr("threads.closeEsc")}><AppIcon name="close" size={13}/><span>{tr("common.cancel")}</span></button>
  </div>;
}
